import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { TRANSLATION_LANGUAGES } from '../shared/languages';
import { sendMedia } from './media';
import { openInBrowser } from './browser';
import { describeError, UserError } from './errors';
import { BUILT_IN_QUERY, placeOf, type PickedFile, type Place, type RunControl, type View } from './messages';
import { lookSchema } from './look';
import type { SessionPatch } from './session';
import { SAVE_FORMATS, VERSIONS } from './versions';
import type { Studio } from './studio';

const MAX_BODY_BYTES = 50 * 1024 * 1024;
const KEEP_ALIVE_MS = 15_000;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
const CSP = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  // blob: is a video the user picked in the editor.
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const startRequest = z.object({
  processingMode: z.enum(['optimize', 'translate']),
  punctuationMode: z.enum(['keep', 'remove-trailing', 'remove-all']),
  keepFillers: z.boolean(),
  keepStutters: z.boolean(),
  keepProfanity: z.boolean(),
  targetLanguage: z.enum(TRANSLATION_LANGUAGES.map(({ code }) => code)),
  uiLanguage: z.enum(['zh', 'tw']),
  translationStyleLevel: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  redo: z.boolean(),
  /** Only these lines, also those that have a result. */
  lineIds: z.array(z.number().int()).min(1).optional(),
});

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function readJson<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const timesRequest = z.object({ id: z.number().int(), start: z.string().max(20), end: z.string().max(20) });

/** Without `id` a line is added; with `id` and `line` an added line is changed, with `id` alone it is taken out. */
const lineRequest = z
  .object({
    id: z.number().int().optional(),
    line: z.object({ start: z.string().max(20), end: z.string().max(20), text: z.string().max(2000) }).optional(),
  })
  .refine(({ id, line }) => id !== undefined || line !== undefined);

const saveRequest = z.object({
  version: z.enum(VERSIONS).optional(),
  format: z.enum(SAVE_FORMATS).optional(),
  name: z.string().max(250).optional(),
  folder: z.string().max(4000).optional(),
  isBackup: z.boolean().optional(),
});

/** `change`: a choice of the user. `known`: what a tab has from before, and the language it shows. */
const lookRequest = z.object({
  change: lookSchema.optional(),
  known: z.object({ chosen: lookSchema, lang: lookSchema.shape.lang.unwrap() }).optional(),
});

const formField = z.object({ title: z.string(), description: z.string() });
const askRequest = z.object({
  options: startRequest,
  form: z.object({
    language: z.string().max(40),
    message: z.string(),
    instructions: formField,
    then: z.object({ title: z.string(), start: z.string(), save: z.string() }),
  }),
});

const fromBase64 = (content: string) => new Uint8Array(Buffer.from(content, 'base64'));

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
};

/** Opens an event stream with pings, so idle connections stay up. */
function eventStream(response: ServerResponse, onClose: () => void) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  response.write(': open\n\n');
  const ping = setInterval(() => response.write(': ping\n\n'), KEEP_ALIVE_MS);
  response.on('close', () => {
    clearInterval(ping);
    onClose();
  });
  return (chunk: string) => void response.write(chunk);
}

interface Address {
  port: number;
  secret: string;
}

async function readAddress(file: string): Promise<Address | null> {
  try {
    const { port, secret } = JSON.parse(await readFile(file, 'utf8'));
    return Number.isInteger(port) && typeof secret === 'string' && secret.length >= 32 ? { port, secret } : null;
  } catch {
    return null;
  }
}

const listen = (server: http.Server, port: number) =>
  new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

/**
 * Serves the editor on this computer only. Other local programs and websites cannot read the subtitles:
 * every request needs the secret from the editor link, which is swapped for a cookie on first use.
 * The address is kept in `addressFile`, so that open editors find the server again after the AI client restarts it.
 */
export async function startWebServer(
  studio: Studio,
  editorDirectory: string,
  addressFile: string,
  isCurrent: () => boolean,
) {
  const known = await readAddress(addressFile);
  let secret = known?.secret ?? '';
  let origin = '';
  let cookieName = '';

  const isAuthorized = (request: IncomingMessage) =>
    (request.headers.cookie ?? '').split(/;\s*/).some((cookie) => same(cookie, `${cookieName}=${secret}`));

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    // Rejects other host names that resolve to this computer (DNS rebinding) and cross-site requests.
    if (`http://${request.headers.host}` !== origin || (request.headers.origin ?? origin) !== origin) {
      json(response, 403, { error: 'Forbidden' });
      return;
    }
    const url = new URL(request.url ?? '/', origin);
    response.setHeader('Content-Security-Policy', CSP);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');

    if (url.pathname === '/' && same(url.searchParams.get('key') ?? '', secret)) {
      response.setHeader('Set-Cookie', `${cookieName}=${secret}; HttpOnly; SameSite=Strict; Path=/`);
      // The page keeps the mark, also when it is reloaded.
      const isBuiltIn = url.searchParams.get('in') === 'built-in';
      response.writeHead(303, { Location: isBuiltIn ? `/?${BUILT_IN_QUERY}` : '/' }).end();
      return;
    }
    if (!isAuthorized(request)) {
      response.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Open the editor with the link from your AI client.\n请使用 AI 客户端给出的链接打开编辑器。');
      return;
    }

    const clientId = url.searchParams.get('client') ?? '';
    switch (`${request.method} ${url.pathname}`) {
      case 'GET /api/events': {
        let disconnect = () => {};
        const send = eventStream(response, () => disconnect());
        disconnect = studio.connect(
          clientId,
          (message) => send(`data: ${JSON.stringify(message)}\n\n`),
          placeOf(request.headers['user-agent'], url.search),
        );
        return;
      }
      case 'POST /api/patch':
        studio.patch(clientId, url.searchParams.get('session') ?? '', await readJson<SessionPatch>(request));
        return json(response, 200, {});
      case 'POST /api/view':
        studio.setView(clientId, url.searchParams.get('session') ?? '', await readJson<View>(request));
        return json(response, 200, {});
      case 'POST /api/look': {
        const { change, known } = lookRequest.parse(await readJson(request));
        if (change) await studio.changeLook(clientId, change);
        if (known) await studio.reportLook(clientId, known.chosen, known.lang);
        return json(response, 200, {});
      }
      case 'POST /api/move': {
        const { to } = await readJson<{ to: Place }>(request);
        if (to !== 'built-in' && to !== 'external') throw new Error('Unknown browser.');
        const move = await studio.move(clientId, to);
        if (move === 'opening') openInBrowser(`${origin}/?key=${secret}`);
        return json(response, 200, { move });
      }
      case 'GET /api/media': {
        const { media } = studio.open;
        if (!media || media.id !== url.searchParams.get('id')) return json(response, 404, { error: 'Not found' });
        return sendMedia(request, response, media.path);
      }
      case 'GET /api/media/choices':
        return json(response, 200, await studio.mediaChoices());
      case 'POST /api/media': {
        const { name, size, sample } = await readJson<Pick<PickedFile, 'name'> & Partial<PickedFile>>(request);
        const picked = size === undefined ? undefined : { name: String(name), size, sample: String(sample) };
        return json(response, 200, { linked: await studio.chooseMedia(String(name), picked) });
      }
      case 'POST /api/subtitles': {
        // `content` is base64: the file may be in any encoding.
        const { name, content, choice } = await readJson<{ name: string; content?: string; choice?: string }>(request);
        await studio.openFromEditor(
          String(name),
          content === undefined ? undefined : fromBase64(content),
          choice === 'restart' ? 'restart' : 'keep',
        );
        return json(response, 200, {});
      }
      case 'POST /api/subtitles/check': {
        const { name, content } = await readJson<{ name: string; content: string }>(request);
        return json(response, 200, await studio.checkFromEditor(String(name), fromBase64(String(content))));
      }
      case 'POST /api/undo-restart':
        await studio.undoRestart(url.searchParams.get('session') ?? '');
        return json(response, 200, {});
      case 'POST /api/run': {
        const { action } = await readJson<{ action: RunControl }>(request);
        studio.controlRun(url.searchParams.get('session') ?? '', action);
        return json(response, 200, {});
      }
      // A server from before this question answers 404, which is a no as well.
      case 'GET /api/current':
        return json(response, 200, { isCurrent: isCurrent() });
      case 'POST /api/start': {
        const options = startRequest.parse(await readJson(request));
        return json(response, 200, studio.startFromEditor(url.searchParams.get('session') ?? '', options));
      }
      case 'POST /api/task': {
        const { mode } = z.object({ mode: z.enum(['optimize', 'translate']) }).parse(await readJson(request));
        studio.switchTask(url.searchParams.get('session') ?? '', mode);
        return json(response, 200, {});
      }
      case 'POST /api/ask': {
        const { options, form } = askRequest.parse(await readJson(request));
        // The answer takes as long as the user does, and browsers give up on a response that does not begin.
        response.writeHead(200, { 'Content-Type': 'application/json' }).flushHeaders();
        const result = await studio
          .askThenStart(url.searchParams.get('session') ?? '', options, form)
          .catch(describeError);
        return response.end(JSON.stringify(result));
      }
      case 'POST /api/line': {
        const edit = lineRequest.parse(await readJson(request));
        return json(response, 200, studio.editAdded(url.searchParams.get('session') ?? '', edit));
      }
      case 'POST /api/times': {
        const edit = timesRequest.parse(await readJson(request));
        studio.changeTimes(url.searchParams.get('session') ?? '', edit);
        return json(response, 200, {});
      }
      case 'POST /api/drop-notes': {
        const { drop } = z.object({ drop: z.enum(['terms', 'wishes']) }).parse(await readJson(request));
        if (url.searchParams.get('session') !== studio.open.id)
          throw new UserError('otherFile', 'Another file has been opened.');
        studio.setNotes({ [drop]: '' });
        return json(response, 200, {});
      }
      case 'POST /api/save/target':
        return json(response, 200, await studio.saveTarget(saveRequest.parse(await readJson(request))));
      case 'POST /api/save/folder': {
        const { prompt, folder } = z
          .object({ prompt: z.string().max(200), folder: z.string().optional() })
          .parse(await readJson(request));
        // As with the form in the chat, the answer takes as long as the user does.
        response.writeHead(200, { 'Content-Type': 'application/json' }).flushHeaders();
        const closed = new AbortController();
        response.on('close', () => closed.abort());
        const result = await studio
          .pickSaveFolder(prompt, folder, closed.signal)
          .then((picked) => ({ folder: picked }), describeError);
        return response.end(JSON.stringify(result));
      }
      case 'POST /api/save':
        return json(response, 200, await studio.saveFromEditor(saveRequest.parse(await readJson(request))));
    }

    if (request.method !== 'GET') return json(response, 404, { error: 'Not found' });
    const file = path.join(editorDirectory, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (!file.startsWith(editorDirectory + path.sep)) return json(response, 404, { error: 'Not found' });
    const content = await readFile(file).catch(() => null);
    if (!content) return json(response, 404, { error: 'Not found' });
    response.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    response.end(content);
  };

  const server = http.createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent) response.end();
      else json(response, 400, describeError(error));
    });
  });
  // Taken: another AI session has an editor of its own there and keeps the address.
  const isKept =
    known !== null &&
    (await listen(server, known.port).then(
      () => true,
      () => false,
    ));
  if (!isKept) {
    secret = randomBytes(24).toString('base64url');
    await listen(server, 0);
  }
  const { port } = server.address() as AddressInfo;
  if (!known) {
    await mkdir(path.dirname(addressFile), { recursive: true, mode: 0o700 });
    await writeFile(addressFile, JSON.stringify({ port, secret }), { mode: 0o600 });
  }
  origin = `http://127.0.0.1:${port}`;
  cookieName = `captions_${port}`;
  return { url: `${origin}/?key=${secret}`, close: () => server.close() };
}
