import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { sendMedia } from './media';
import type { RunControl } from './messages';
import type { SessionPatch } from './session';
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
export async function startWebServer(studio: Studio, editorDirectory: string, addressFile: string) {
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
      response.writeHead(303, { Location: '/' }).end();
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
        disconnect = studio.connect(clientId, (message) => send(`data: ${JSON.stringify(message)}\n\n`));
        return;
      }
      case 'POST /api/patch':
        studio.patch(clientId, url.searchParams.get('session') ?? '', await readJson<SessionPatch>(request));
        return json(response, 200, {});
      case 'GET /api/media': {
        const { media } = studio.open;
        if (!media || media.id !== url.searchParams.get('id')) return json(response, 404, { error: 'Not found' });
        return sendMedia(request, response, media.path);
      }
      case 'GET /api/media/choices':
        return json(response, 200, await studio.mediaChoices());
      case 'POST /api/media': {
        const { name, size } = await readJson<{ name: string; size?: number }>(request);
        return json(response, 200, { linked: await studio.chooseMedia(String(name), size) });
      }
      case 'GET /api/subtitles':
        return json(response, 200, await studio.subtitleChoices());
      case 'POST /api/subtitles': {
        // `content` is base64: the file may be in any encoding.
        const { name, content } = await readJson<{ name: string; content?: string }>(request);
        await studio.openFromEditor(
          String(name),
          content === undefined ? undefined : new Uint8Array(Buffer.from(content, 'base64')),
        );
        return json(response, 200, {});
      }
      case 'POST /api/run': {
        const { action } = await readJson<{ action: RunControl }>(request);
        studio.controlRun(url.searchParams.get('session') ?? '', action);
        return json(response, 200, {});
      }
      case 'POST /api/save':
        return json(response, 200, await studio.save());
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
      else json(response, 400, { error: error instanceof Error ? error.message : String(error) });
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
