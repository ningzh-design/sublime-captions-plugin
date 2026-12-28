/**
 * Tests the built plugin the way it is used: a real MCP client plays the AI, and a real browser plays the user.
 *
 *   npm run test:full                     everything
 *   npm run test:full -- editor video     only groups whose name contains one of these words
 *   npm run test:full -- --headed         shows the browser
 *   npm run test:full -- --shots=folder   keeps a picture of the page where a test failed
 *
 * It works in a temporary folder with data of its own. Your drafts, glossaries, settings and browser are not touched.
 * It needs Google Chrome or the Chromium of Playwright. Without ffmpeg, the tests with a video are skipped.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { chromium } from 'playwright-core';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(repository, 'plugin/dist/server.cjs');
const words = process.argv.slice(2).filter((word) => !word.startsWith('--'));
const shots = process.argv.find((word) => word.startsWith('--shots='))?.slice('--shots='.length);
const isHeaded = process.argv.includes('--headed');
/** Tests that run at the same time. */
const AT_ONCE = 4;
const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'captions-full-test-')));
/** What each test started, so that tests can run at the same time and each cleans up after itself. */
const current = new AsyncLocalStorage();
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// --- Helpers ---

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(what, check, ms = 10_000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try {
      const value = await check();
      if (value) return value;
      last = undefined;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) throw new Error(`Waited in vain: ${what}${last ? ` (${last.message.split('\n')[0]})` : ''}`);
    await wait(60);
  }
}

let folders = 0;
function newFolder() {
  const folder = path.join(root, `f${++folders}`, 'show');
  mkdirSync(folder, { recursive: true });
  return folder;
}
const write = (folder, name, content) => {
  const file = path.join(folder, name);
  writeFileSync(file, content);
  return file;
};
const read = (file) => readFileSync(file, 'utf8');

const stamp = (seconds, mark = ',') => {
  const ms = Math.round(seconds * 1000);
  const pad = (value, length = 2) => String(value).padStart(length, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${mark}${pad(ms % 1000, 3)}`;
};
/** Lines of `length` seconds one after another, or `[start, end, text]`. */
const srt = (lines, { from = 0, length = 2 } = {}) =>
  lines
    .map((line, index) => {
      const [start, end, text] = Array.isArray(line)
        ? line
        : [from + index * length, from + (index + 1) * length, line];
      return `${index + 1}\n${stamp(start)} --> ${stamp(end)}\n${text}\n`;
    })
    .join('\n');

const ASS = `[Script Info]
; A comment that has to stay
Title: Sample
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour
Style: Default,Arial,48,&H00FFFFFF

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,not a line
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\i1}Helo{\\i0} world, again
Dialogue: 0,0:00:03.00,0:00:05.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}
Dialogue: 0,0:00:05.00,0:00:07.00,Default,,0,0,0,,Second\\Nline
`;

/** Programs that open something on the user's screen are replaced, and say what they were asked to open. */
const bin = path.join(root, 'bin');
mkdirSync(bin);
for (const name of ['open', 'xdg-open']) {
  writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '%s\\n' "$1" >> "$CAPTIONS_TEST_OPENED"\n`);
  chmodSync(path.join(bin, name), 0o755);
}
const openedLinks = () => {
  const { opened } = current.getStore();
  return existsSync(opened) ? read(opened).trim().split('\n') : [];
};

/** An AI client with its own server. `data` is shared by the sessions of one user. */
async function startAi({ data = path.join(root, `data${++folders}`), onAsk, server = SERVER } = {}) {
  const test = current.getStore();
  const client = new Client(
    { name: 'full-test', version: '1' },
    { capabilities: onAsk ? { elicitation: { form: {} } } : {} },
  );
  if (onAsk) client.setRequestHandler(ElicitRequestSchema, ({ params }) => onAsk(params));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [server],
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      CAPTIONS_DATA_DIR: data,
      CAPTIONS_TEST_OPENED: test.opened,
    },
    stderr: 'pipe',
  });
  const errors = [];
  transport.stderr?.on('data', (chunk) => errors.push(String(chunk)));
  await client.connect(transport);
  const ai = {
    client,
    data,
    errors,
    async call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args });
      const text = result.content[0].text;
      if (result.isError) throw new Error(text);
      return JSON.parse(text);
    },
    /** Answers batch after batch. `answer` gets a line and returns its text, or a whole result. */
    async work(first, answer = ({ text }) => text) {
      let [next, last] = [first, null];
      while (next) {
        const lines = next.lines.map((line) => {
          const result = answer(line);
          return typeof result === 'string' ? { id: line.id, text: result } : { id: line.id, ...result };
        });
        last = await ai.call('submit_lines', { lines });
        next = last.next;
      }
      return last;
    },
    async lines(args = {}) {
      return (await ai.call('get_lines', args)).lines;
    },
    async texts(args) {
      return (await ai.lines(args)).map((line) => line.text ?? line.source);
    },
    state: () => ai.call('get_editor_state'),
    async close() {
      if (!test.ais.delete(ai)) return;
      await client.close();
    },
  };
  test.ais.add(ai);
  return ai;
}

const refused = (promise, pattern) =>
  assert.rejects(promise, (error) => {
    assert.match(error.message, pattern);
    return true;
  });

let browser;
function launch() {
  const settings = { headless: !isHeaded, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] };
  // Chrome plays H.264, which Playwright's own Chromium does not.
  return chromium.launch({ ...settings, channel: 'chrome' }).catch(() => chromium.launch(settings));
}
async function newPage({ builtIn = false, ...options } = {}) {
  browser ??= launch();
  const context = await (
    await browser
  ).newContext({
    locale: 'en-US',
    viewport: { width: 1280, height: 860 },
    ...(builtIn && { userAgent: 'Mozilla/5.0 Claude/1.0 Chrome/150 Safari/537.36' }),
    ...options,
  });
  current.getStore().contexts.push(context);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.problems = [];
  page.on('pageerror', (error) => page.problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource|net::ERR/.test(message.text()))
      page.problems.push(message.text());
  });
  return page;
}

/** Waits until what has just opened has its full size: before, places in it cannot be measured or pressed exactly. */
const settled = (target) =>
  until('the end of the transition', () =>
    target.evaluate((element) => !element.closest('.appear, dialog').getAnimations().length),
  );

/** Waits until the lines of the list stand still. */
const listSettled = (page) =>
  until('the lines to stand still', () =>
    page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      return ![...document.querySelectorAll('.line-list > *')].some((row) => row.getAnimations().length);
    }),
  );

/** The editor in a browser, with what the user can do in it. */
async function openEditor(ai, options = {}) {
  const { url } = await ai.call('open_editor', { browser: 'built-in' });
  const page = await newPage({ builtIn: true, ...options });
  await page.goto(url);
  return Object.assign(page, { url, ui: uiOf(page) });
}

function uiOf(page) {
  const row = (id) => page.locator(`[data-cue-id="${id}"]`);
  const button = (name, within = page) => within.getByRole('button', { name, exact: typeof name === 'string' });
  return {
    row,
    button,
    ids: () => page.locator('main [data-cue-id]').evaluateAll((rows) => rows.map((item) => Number(item.dataset.cueId))),
    /** With a new file the menu for the first run is open, over the lines. */
    async closeRunMenu() {
      if (!(await this.isRunMenuOpen())) return;
      await page.keyboard.press('Escape');
      await this.panel().waitFor({ state: 'hidden' });
    },
    /** Row actions only show when the row is pointed at. */
    async act(id, name) {
      await this.closeRunMenu();
      await row(id).hover();
      await button(name, row(id)).click();
    },
    async edit(id, text) {
      await this.act(id, 'Edit');
      await row(id).locator('textarea').fill(text);
      await button(/^Save/, row(id)).click();
    },
    async closeMenu() {
      await page.keyboard.press('Escape');
    },
    /** Picks a view or a kind of change. `segment` is the button that has it. */
    async filter(segment, item) {
      const group = page.getByRole('group', { name: 'What the list shows' });
      const target = group.getByRole('button', { name: segment }).first();
      if ((await target.getAttribute('aria-pressed')) !== 'true') await target.click();
      if (!item) return;
      if ((await target.getAttribute('aria-expanded')) !== 'true') await target.click();
      await page.getByRole('menuitemradio', { name: item }).click();
    },
    panel: () => page.getByRole('radiogroup', { name: 'Let the AI work on the subtitles' }),
    /** Not whether it can be seen: it fades out for a moment. */
    isRunMenuOpen: () =>
      page.evaluate(
        () =>
          [...document.querySelectorAll('header button[aria-haspopup="dialog"][aria-expanded]')]
            .at(-1)
            ?.getAttribute('aria-expanded') === 'true',
      ),
    async openRunMenu() {
      if (!(await this.isRunMenuOpen()))
        await page.locator('header button[aria-haspopup="dialog"][aria-expanded]').last().click();
      await this.panel().waitFor();
    },
    async notice(pattern) {
      await page.getByText(pattern).first().waitFor();
    },
    async save({ format, version, name, folder } = {}) {
      await button('Save file').click();
      const dialog = page.getByRole('dialog', { name: 'Save file' });
      await dialog.waitFor();
      if (version) await dialog.getByText(version, { exact: true }).click();
      if (format) await dialog.getByLabel('File format').selectOption(format);
      if (name) await dialog.getByLabel('File name').fill(name);
      if (folder) await dialog.getByLabel('Location').fill(folder);
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    },
  };
}

/** The command that wakes the AI client. */
function watch(command) {
  const [, script, inbox] = /^node "(.+)" --watch "(.+)"$/.exec(command);
  const child = spawn(process.execPath, [script, '--watch', inbox], { stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  const ended = new Promise((resolve) => child.on('exit', () => resolve(output)));
  return {
    kill: () => child.kill(),
    message: (ms = 6000) =>
      Promise.race([
        ended,
        wait(ms).then(() => {
          child.kill();
          throw new Error('The watch command did not end.');
        }),
      ]),
    isRunning: () => child.exitCode === null,
  };
}

const videos = {};
function video(seconds, { size = '320x180', rate = '25', extension = 'mp4', audioOnly = false } = {}) {
  const key = [seconds, size, rate, extension, audioOnly].join(' ');
  if (videos[key]) return videos[key];
  const file = path.join(root, `video${Object.keys(videos).length}.${extension}`);
  const picture = ['-f', 'lavfi', '-i', `testsrc=s=${size}:r=${rate}:d=${seconds}`];
  const sound = ['-f', 'lavfi', '-i', `sine=frequency=440:d=${seconds}`];
  const codecs = audioOnly ? [] : ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '10'];
  execFileSync('ffmpeg', ['-loglevel', 'error', ...(audioOnly ? [] : picture), ...sound, ...codecs, file]);
  return (videos[key] = file);
}
const copyVideo = (folder, name, ...args) => write(folder, name, readFileSync(video(...args)));

// --- The tests ---

const tests = [];
let group = '';
const describe = (name, define) => {
  group = name;
  define();
};
const it = (name, run, { needsVideo = false, isAlone = false } = {}) =>
  tests.push({ group, name, run, needsVideo, isAlone });

describe('Opening files', () => {
  it('reads SRT with a byte order mark, Windows line ends and several lines of text', async () => {
    const file = write(newFolder(), 'a.srt', `\ufeff${srt(['one', 'two\nmore'])}`.replace(/\n/g, '\r\n'));
    const ai = await startAi();
    const opened = await ai.call('open_subtitles', { path: file });
    assert.equal(opened.format, 'srt');
    assert.equal(opened.lines, 2);
    assert.deepEqual(await ai.texts(), ['one', 'two\nmore']);
  });
  it('reads VTT, ASS and SSA, and lists no drawings or comments', async () => {
    const folder = newFolder();
    const ai = await startAi();
    const vtt = write(
      folder,
      'a.vtt',
      'WEBVTT\n\nNOTE hello\n\nid1\n00:01.000 --> 00:02.000 align:start\nHi <i>you</i>\n',
    );
    assert.equal((await ai.call('open_subtitles', { path: vtt })).lines, 1);
    for (const name of ['a.ass', 'a.ssa']) {
      const opened = await ai.call('open_subtitles', { path: write(folder, name, ASS) });
      assert.equal(opened.format, 'ass');
      assert.deepEqual(await ai.texts(), ['Helo world, again', 'Second\nline']);
    }
  });
  it('reads UTF-16 and GB18030 files', async () => {
    const folder = newFolder();
    const ai = await startAi();
    const utf16 = write(folder, 'utf16.srt', Buffer.from(`\ufeff${srt(['你好'])}`, 'utf16le'));
    await ai.call('open_subtitles', { path: utf16 });
    assert.deepEqual(await ai.texts(), ['你好']);
    const [before, after] = srt(['X']).split('X');
    const gbk = Buffer.concat([Buffer.from(before), Buffer.from('c4e3bac3cac0bde7', 'hex'), Buffer.from(after)]);
    await ai.call('open_subtitles', { path: write(folder, 'gbk.srt', gbk) });
    assert.deepEqual(await ai.texts(), ['你好世界']);
  });
  it('refuses other files, empty ones, missing ones and very large ones', async () => {
    const folder = newFolder();
    const ai = await startAi();
    await refused(ai.call('open_subtitles', { path: write(folder, 'a.txt', 'hello') }), /subtitle|SRT/i);
    await refused(ai.call('open_subtitles', { path: write(folder, 'a.srt', 'hello') }), /No subtitles/i);
    await refused(ai.call('open_subtitles', { path: path.join(folder, 'none.srt') }), /no|not/i);
    await refused(ai.call('open_subtitles', { path: write(folder, 'big.srt', 'x'.repeat(10_500_000)) }), /10 MB/);
    await refused(ai.call('start_run', { mode: 'proofread' }), /No subtitle file is open/);
  });
  it('opens names with spaces, quotes and Chinese', async () => {
    const ai = await startAi();
    const file = write(newFolder(), '第 1 集 “终”.srt', srt(['一']));
    await ai.call('open_subtitles', { path: file });
    assert.equal(path.basename((await ai.call('save_subtitles')).path), '第 1 集 “终”_proofread.srt');
  });
});

describe('Proofreading', () => {
  const open = async (lines, options) => {
    const ai = await startAi();
    const file = write(newFolder(), 'talk.srt', srt(lines, options));
    await ai.call('open_subtitles', { path: file });
    return Object.assign(ai, { file });
  };
  it('goes through a long file in batches with context, and does not start finished lines again', async () => {
    const ai = await open(Array.from({ length: 300 }, (_, i) => `line ${i + 1}`));
    const run = await ai.call('start_run', { mode: 'proofread' });
    assert.ok(run.next.lines.length < 300, 'more than one batch');
    assert.ok(JSON.stringify(run.next.after ?? '').includes('line'), 'the text that follows is given');
    assert.ok(run.next.rules.length > 5);
    const seen = [];
    const last = await ai.work(run.next, ({ id, text }) => (seen.push(id), text.replace('line', 'Line')));
    assert.deepEqual(
      seen,
      Array.from({ length: 300 }, (_, i) => i + 1),
    );
    assert.equal(last.remainingInRun, 0);
    assert.equal((await ai.texts({ from: 300 }))[0], 'Line 300');
    assert.equal((await ai.call('start_run', { mode: 'proofread' })).next, null);
  });
  it('puts the settings into the rules', async () => {
    const ai = await open(['um one', 'two']);
    const usual = (await ai.call('start_run', { mode: 'proofread' })).next.rules.join('\n');
    assert.match(usual, /Remove words that are only fillers/);
    assert.match(usual, /Remove accidental repetitions/);
    assert.match(usual, /Profanity stays/);
    const all = { keep_fillers: true, keep_stutters: true, keep_profanity: false, redo: true };
    const other = await ai.call('start_run', { mode: 'proofread', ...all });
    assert.match(other.next.rules.join('\n'), /Filler words stay[\s\S]*Repeated words stay[\s\S]*Soften profanity/);
    assert.equal(other.settings.keep_fillers, true);
  });
  it('keeps, trims or removes punctuation', async () => {
    const expected = {
      keep: '好的，我们走。',
      'remove-trailing': '好的，我们走',
      'remove-all': '好的 我们走',
    };
    for (const [punctuation, text] of Object.entries(expected)) {
      const ai = await open(['好的，我们走。']);
      await ai.work((await ai.call('start_run', { mode: 'proofread', punctuation })).next);
      assert.deepEqual(await ai.texts(), [text], punctuation);
    }
  });
  it('gives terms and notes to every batch, also when they come halfway', async () => {
    const ai = await open(Array.from({ length: 200 }, (_, i) => `Lee Lay ${i}`));
    const { next } = await ai.call('start_run', { mode: 'proofread', terms: 'Li Lei', notes: 'casual' });
    assert.equal(next.terms, 'Li Lei');
    assert.equal(next.notes, 'casual');
    const noted = await ai.call('set_notes', { terms: 'Li Lei\nHan Mei', notes: 'formal' });
    assert.equal(noted.terms, 'Li Lei\nHan Mei');
    const second = await ai.call('submit_lines', { lines: next.lines.map(({ id, text }) => ({ id, text })) });
    assert.equal(second.next.terms, 'Li Lei\nHan Mei');
    assert.equal(second.next.notes, 'formal');
    const fixed = await ai.call('correct_lines', { lines: [{ id: 1, text: 'Li Lei 0' }] });
    assert.equal(fixed.corrected, 1);
    assert.equal((await ai.texts({ to: 1 }))[0], 'Li Lei 0');
  });
  it('takes the changed lines of a proofread alone, and begins with a small batch', async () => {
    const ai = await open(Array.from({ length: 100 }, (_, i) => (i % 10 ? `line ${i}` : `lien ${i}`)));
    let { next } = await ai.call('start_run', { mode: 'proofread' });
    assert.equal(next.lines.length, 15);
    let last;
    while (next) {
      const lines = next.lines
        .filter(({ text }) => text.startsWith('lien'))
        .map(({ id, text }) => ({ id, text: text.replace('lien', 'line') }));
      last = await ai.call('submit_lines', { lines, checked_to: next.lines.at(-1).id });
      next = last.next;
    }
    assert.equal(last.remainingInRun, 0);
    assert.deepEqual(
      await ai.texts(),
      Array.from({ length: 100 }, (_, i) => `line ${i}`),
    );
    assert.equal((await ai.lines({ filter: 'changed' })).length, 10);
  });
  it('ignores results nobody waits for, and refuses changed times', async () => {
    const ai = await open(['one', 'two']);
    await ai.call('start_run', { mode: 'proofread' });
    const result = await ai.call('submit_lines', {
      lines: [
        { id: 1, text: 'One' },
        { id: 99, text: 'x' },
      ],
    });
    assert.deepEqual([result.accepted, result.ignored], [1, [99]]);
    await refused(ai.call('edit_lines', { edits: [{ id: 1, start: '00:00:09,000' }] }), /time|start/i);
    await refused(ai.call('correct_lines', { lines: [{ id: 1, text: 'x', end: '1' }] }), /time|end/i);
  });
  it('works on named lines with wishes of their own, and leaves edited lines alone otherwise', async () => {
    const ai = await open(['one', 'two', 'three']);
    await ai.work((await ai.call('start_run', { mode: 'proofread', notes: 'all' })).next);
    await ai.call('edit_lines', { edits: [{ id: 2, text: 'MINE' }] });
    const part = await ai.call('start_run', { mode: 'proofread', line_ids: [1], notes: 'short' });
    assert.deepEqual(
      part.next.lines.map(({ id }) => id),
      [1],
    );
    assert.equal(part.next.notes, 'all\nshort');
    await ai.work(part.next, () => 'ONE');
    const redo = await ai.call('start_run', { mode: 'proofread', redo: true });
    assert.deepEqual(
      redo.next.lines.map(({ id }) => id),
      [1, 3],
    );
    assert.equal(redo.next.notes, 'all');
    assert.deepEqual(
      redo.next.lines.map(({ text }) => text),
      ['one', 'three'],
    );
    await ai.work(redo.next);
    assert.deepEqual(await ai.texts(), ['one', 'MINE', 'three']);
  });
  it('keeps questions for the user', async () => {
    const ai = await open(['one', 'two']);
    const { next } = await ai.call('start_run', { mode: 'proofread' });
    const last = await ai.work(next, ({ id, text }) =>
      id === 2 ? { text, check: { reason: 'Two or too?', options: ['too', 'to'] } } : text,
    );
    assert.equal(last.changes.check, 1);
    assert.deepEqual((await ai.state()).waitingForDecision, [2]);
    assert.deepEqual(
      (await ai.lines({ mark: 'check' })).map(({ id }) => id),
      [2],
    );
    await ai.call('edit_lines', { edits: [{ id: 2, text: 'too' }] });
    assert.deepEqual((await ai.state()).waitingForDecision, []);
  });
});

describe('Translating', () => {
  const LANGUAGES = [
    'zh',
    'zh-Hant',
    'en',
    'ja',
    'ko',
    'fr',
    'de',
    'es',
    'pt',
    'ru',
    'it',
    'ar',
    'hi',
    'th',
    'vi',
    'id',
  ];
  const open = async (lines) => {
    const ai = await startAi();
    const file = write(newFolder(), 'talk.srt', srt(lines));
    await ai.call('open_subtitles', { path: file });
    return Object.assign(ai, { file, folder: path.dirname(file) });
  };
  it('asks for a language and knows all of them', async () => {
    const ai = await open(['one']);
    await refused(ai.call('start_run', { mode: 'translate' }), /target_language is required/);
    await refused(ai.call('start_run', { mode: 'translate', target_language: 'xx' }), /target_language|invalid/i);
    const goals = new Set();
    for (const language of LANGUAGES) {
      const { next } = await ai.call('start_run', { mode: 'translate', target_language: language, redo: true });
      goals.add(next.rules[0]);
    }
    assert.equal(goals.size, LANGUAGES.length);
    assert.ok([...goals].some((goal) => /Traditional/.test(goal)));
  });
  it('puts the style into the rules and gives each line a length', async () => {
    const ai = await open(['one']);
    for (const style of ['faithful', 'natural', 'localized']) {
      const { next } = await ai.call('start_run', { mode: 'translate', target_language: 'fr', style, redo: true });
      assert.match(next.rules.join('\n'), new RegExp(`Style: ${style}`));
      assert.ok(next.lines[0].max > 0);
    }
  });
  it('takes no empty translation', async () => {
    const ai = await open(['one', 'two']);
    await ai.call('start_run', { mode: 'translate', target_language: 'fr' });
    const result = await ai.call('submit_lines', {
      lines: [
        { id: 1, text: ' ' },
        { id: 2, text: 'deux' },
      ],
    });
    assert.deepEqual([result.accepted, result.rejectedEmpty, result.remainingInRun], [1, [1], 1]);
  });
  it('proofreads before and after, and saves every version', async () => {
    const ai = await open(['helo\nthere', 'two']);
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ text }) =>
      text.replace('helo', 'hello'),
    );
    const run = await ai.call('start_run', { mode: 'translate', target_language: 'zh' });
    assert.equal(run.next.lines[0].text, 'hello\nthere', 'translates the proofread text');
    await ai.work(run.next, ({ id }) => ['你好', '二'][id - 1]);
    const again = await ai.call('start_run', { mode: 'proofread' });
    assert.equal(again.next.lines[0].text, '你好', 'proofreads the translation');
    await ai.work(again.next, ({ text }) => text.replace('你好', '您好'));

    const saved = async (version) => {
      const { path: file } = await ai.call('save_subtitles', version ? { version } : {});
      return [path.basename(file), read(file).split('\n').slice(2, 4)];
    };
    assert.deepEqual(await saved(), ['talk_ZH.srt', ['您好', '']]);
    assert.deepEqual(await saved('translation-first'), ['talk_ZH-original.srt', ['您好', 'hello there']]);
    assert.deepEqual(await saved('original-first'), ['talk_original-ZH.srt', ['hello there', '您好']]);
    assert.deepEqual(await saved('original'), ['talk_original.srt', ['hello', 'there']]);
    assert.deepEqual(await saved('unproofread'), ['talk_ZH_unproofread.srt', ['你好', '']]);
  });
});

describe('Reading and editing lines', () => {
  it('finds lines by number, text, mark, problem and what the user did', async () => {
    const ai = await startAi();
    const long = '这一行的字数实在太多观众根本没有办法在这么短的时间里面全部读完';
    const lines = [
      [0, 2, 'helo, um'],
      [2, 4, 'two'],
      [4, 5, long],
      [4.5, 6, 'overlap'],
      [6, 6.2, 'blink'],
      [7, 9, 'last'],
    ];
    await ai.call('open_subtitles', { path: write(newFolder(), 'a.srt', srt(lines)) });
    const last = await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ id, text }) =>
      id === 1 ? 'hello,' : text,
    );
    assert.deepEqual(Object.keys(last.problems).sort(), ['fast', 'overlap', 'short']);
    await ai.call('edit_lines', {
      edits: [
        { id: 2, text: 'TWO' },
        { id: 6, deleted: true },
      ],
    });
    const ids = async (args) => (await ai.lines(args)).map(({ id }) => id);
    assert.deepEqual(await ids({ from: 2, to: 3 }), [2, 3]);
    assert.deepEqual(await ids({ search: 'HELO' }), [1]);
    assert.deepEqual(await ids({ filter: 'changed' }), [1, 2, 6]);
    assert.deepEqual(await ids({ filter: 'user_edited' }), [2]);
    assert.deepEqual(await ids({ mark: 'deleted' }), [6]);
    assert.deepEqual(await ids({ mark: 'wording' }), [1]);
    assert.deepEqual(await ids({ problem: 'fast' }), [3]);
    assert.deepEqual(await ids({ problem: 'overlap' }), [4]);
    assert.deepEqual(await ids({ problem: 'short' }), [5]);
    await ai.call('edit_lines', {
      edits: [
        { id: 6, deleted: false },
        { id: 5, text: '' },
      ],
    });
    assert.deepEqual(await ids({ problem: 'empty' }), [5]);
    assert.deepEqual(await ids({ mark: 'deleted' }), []);
  });
  it('gives long files in parts', async () => {
    const ai = await startAi();
    const file = write(newFolder(), 'a.srt', srt(Array.from({ length: 1000 }, (_, i) => `n${i + 1}`)));
    await ai.call('open_subtitles', { path: file });
    const seen = [];
    let from = 1;
    while (from) {
      const part = await ai.call('get_lines', { from });
      assert.equal(part.total, 1000 - from + 1);
      seen.push(...part.lines.map(({ id }) => id));
      from = part.nextFrom;
    }
    assert.equal(new Set(seen).size, 1000);
  });
});

describe('Saving', () => {
  const open = async (name, content) => {
    const ai = await startAi();
    const file = write(newFolder(), name, content);
    await ai.call('open_subtitles', { path: file });
    return Object.assign(ai, { file, folder: path.dirname(file) });
  };
  it('writes a new file, replaces only its own and never the original', async () => {
    const content = srt(['one', 'two']);
    const ai = await open('a.srt', content);
    write(ai.folder, 'a_proofread.srt', 'of someone else');
    await ai.call('edit_lines', { edits: [{ id: 1, text: 'ONE' }] });
    assert.equal((await ai.state()).unsavedChanges, true);
    const first = await ai.call('save_subtitles');
    assert.notEqual(path.basename(first.path), 'a_proofread.srt');
    assert.equal(read(first.path), content.replace('one', 'ONE'));
    assert.equal((await ai.state()).unsavedChanges, false);
    await ai.call('edit_lines', { edits: [{ id: 2, deleted: true }] });
    assert.equal((await ai.call('save_subtitles')).path, first.path);
    assert.equal(read(first.path), srt(['ONE']));
    assert.equal(read(path.join(ai.folder, 'a_proofread.srt')), 'of someone else');
    assert.equal(read(ai.file), content);
    await refused(ai.call('save_subtitles', { path: ai.file, overwrite: true }), /original|source/i);
  });
  it('saves at a path, and asks before it replaces a file', async () => {
    const ai = await open('a.srt', srt(['one']));
    const target = path.join(ai.folder, 'out.srt');
    assert.equal((await ai.call('save_subtitles', { path: target })).path, target);
    const other = write(ai.folder, 'other.srt', 'x');
    await refused(ai.call('save_subtitles', { path: other }), /exist|overwrite/i);
    await ai.call('save_subtitles', { path: other, overwrite: true });
    assert.equal(read(other), srt(['one']));
    await refused(ai.call('save_subtitles', { path: path.join(ai.folder, 'no/such/a.srt') }), /folder|directory/i);
  });
  it('converts between SRT and VTT, and from ASS', async () => {
    const ai = await open('a.srt', srt(['a < b & <i>c</i>']));
    const vtt = await ai.call('save_subtitles', { format: 'vtt' });
    assert.match(read(vtt.path), /^WEBVTT\n\n[\s\S]*00:00:00\.000 --> 00:00:02\.000\na &lt; b &amp; <i>c<\/i>/);
    assert.ok(vtt.unsavedChanges === undefined || /extra file/.test(vtt.unsavedChanges));
    await refused(ai.call('save_subtitles', { format: 'ass' }), /only ASS/);
    await ai.call('open_subtitles', { path: vtt.path });
    const back = await ai.call('save_subtitles', { format: 'srt' });
    assert.equal(read(back.path), srt(['a < b & <i>c</i>']));
    await ai.call('open_subtitles', { path: write(ai.folder, 'b.ass', ASS) });
    assert.match(
      read((await ai.call('save_subtitles', { format: 'srt' })).path),
      /00:00:05,000 --> 00:00:07,000\nSecond\nline/,
    );
  });
  it('keeps everything else of VTT and ASS files', async () => {
    const vtt = 'WEBVTT - title\n\nSTYLE\n::cue { color: red }\n\n1\n00:00:01.000 --> 00:00:02.000 align:start\nHelo\n';
    const ai = await open('a.vtt', vtt);
    await ai.call('edit_lines', { edits: [{ id: 1, text: 'Hello' }] });
    assert.equal(read((await ai.call('save_subtitles')).path).trim(), vtt.replace('Helo', 'Hello').trim());
    await ai.call('open_subtitles', { path: write(ai.folder, 'b.ass', ASS) });
    await ai.call('edit_lines', { edits: [{ id: 1, text: 'Hello world, again' }] });
    const saved = await ai.call('save_subtitles');
    assert.equal(path.extname(saved.path), '.ass');
    assert.equal(read(saved.path), ASS.replace('Helo', 'Hello'));
    await ai.call('edit_lines', { edits: [{ id: 1, text: 'Something else' }] });
    assert.match((await ai.call('save_subtitles')).warnings.join(), /style tags were removed.*1/);
  });
  it('names lines viewers may stumble over, and says what is unfinished', async () => {
    const ai = await open(
      'a.srt',
      srt([
        [0, 0.2, 'a'],
        [0.1, 2, 'b'],
      ]),
    );
    await ai.call('start_run', { mode: 'proofread' });
    const saved = await ai.call('save_subtitles');
    assert.deepEqual(Object.keys(saved.problems).sort(), ['overlap', 'short']);
    assert.equal(saved.unfinishedLines, 2);
  });
  it('writes a valid Final Cut Pro project', async () => {
    const ai = await open(
      'a.srt',
      srt([
        [0, 2, 'A & <b>B</b>'],
        [1, 3, '第二\n行'],
        [3, 4, 'c'],
      ]),
    );
    const saved = await ai.call('save_subtitles', { format: 'fcpxml' });
    assert.match(saved.howToUse, /Final Cut Pro/);
    assert.match(saved.frame, /1920x1080, 30 fps/);
    assert.ok(saved.frameNote);
    const xml = read(saved.path);
    assert.equal(xml.match(/<title /g).length, 3);
    assert.match(xml, />A &amp; B</);
    const dtd =
      '/Applications/Final Cut Pro.app/Contents/Frameworks/Interchange.framework/Versions/A/Resources/FCPXMLv1_10.dtd';
    if (!existsSync(dtd)) return 'Final Cut Pro is not here, so its own definition of the format was not used';
    const copy = write(ai.folder, 'fcp.dtd', readFileSync(dtd));
    const check = spawnSync('xmllint', ['--noout', '--dtdvalid', copy, saved.path], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
  });
  it('writes an After Effects script that any system can read', async () => {
    const ai = await open('a.srt', srt(['你好\n“世界”', 'b']));
    const saved = await ai.call('save_subtitles', { format: 'jsx' });
    assert.match(saved.howToUse, /After Effects/);
    assert.match(read(saved.path), /^[\n\x20-\x7e]*$/);
    assert.match(read(saved.path), /\[0, 2, "\\u4f60\\u597d\\r/);
    new Function(read(saved.path));
  });
});

describe('Drafts and new exports', () => {
  it('has the unsaved work after a restart, until a fresh start is asked for', async () => {
    const data = path.join(root, `data${++folders}`);
    const file = write(newFolder(), 'a.srt', srt(['one', 'two']));
    const first = await startAi({ data });
    await first.call('open_subtitles', { path: file });
    await first.call('set_notes', { terms: 'Ann' });
    await first.call('edit_lines', { edits: [{ id: 1, text: 'ONE' }] });
    await wait(1500);
    await first.close();
    const second = await startAi({ data });
    const opened = await second.call('open_subtitles', { path: file });
    assert.deepEqual([opened.resumedUnsavedWork, opened.changedLines], [true, 1]);
    assert.equal((await second.state()).terms, 'Ann');
    assert.equal((await second.call('open_subtitles', { path: file, fresh: true })).resumedUnsavedWork, false);
    assert.deepEqual(await second.texts(), ['one', 'two']);
  });
  it('goes on with a run that was cut off', async () => {
    const data = path.join(root, `data${++folders}`);
    const file = write(newFolder(), 'a.srt', srt(Array.from({ length: 200 }, (_, i) => `l${i}`)));
    const first = await startAi({ data });
    await first.call('open_subtitles', { path: file });
    const { next } = await first.call('start_run', { mode: 'proofread' });
    await first.call('submit_lines', { lines: next.lines.map(({ id, text }) => ({ id, text })) });
    await first.close();
    const second = await startAi({ data });
    await second.call('open_subtitles', { path: file });
    const again = await second.call('start_run', { mode: 'proofread' });
    assert.equal(again.next.lines[0].id, next.lines.at(-1).id + 1);
  });
  it('carries the work over to a new export', async () => {
    const ai = await startAi();
    const folder = newFolder();
    const file = write(folder, 'a.srt', srt(['wun', 'two', 'three', 'four']));
    await ai.call('open_subtitles', { path: file });
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ text }) => text.replace('wun', 'one'));
    await ai.call('edit_lines', { edits: [{ id: 4, text: 'MINE' }] });
    await ai.call('save_subtitles');
    writeFileSync(file, srt(['wun', 'new', 'two', 'three'], { from: 5 }));
    assert.ok((await ai.state()).sourceChanged);
    assert.ok((await ai.call('save_subtitles')).sourceChanged);
    const { carriedOver } = await ai.call('open_subtitles', { path: file });
    assert.deepEqual([carriedOver.lines, carriedOver.left, carriedOver.lost[0].text], [3, 1, 'MINE']);
    const lines = await ai.lines();
    assert.deepEqual(
      lines.map((line) => line.text ?? line.source),
      ['one', 'new', 'two', 'three'],
    );
    assert.match(lines[0].time, /^00:00:05,000/);
    const run = await ai.call('start_run', { mode: 'proofread' });
    assert.deepEqual(
      run.next.lines.map(({ text }) => text),
      ['new'],
    );
  });
  it('finds the earlier work under another name only when told', async () => {
    const ai = await startAi();
    const folder = newFolder();
    const old = write(folder, 'a.srt', srt(['one', 'two']));
    await ai.call('open_subtitles', { path: old });
    await ai.call('edit_lines', { edits: [{ id: 1, text: 'ONE' }] });
    const next = write(folder, 'b.srt', srt(['one', 'two'], { from: 3 }));
    const opened = await ai.call('open_subtitles', { path: next, work_from: old });
    assert.equal(opened.carriedOver.lines, 1);
    const other = write(folder, 'c.srt', srt(['x', 'y']));
    assert.ok((await ai.call('open_subtitles', { path: other, work_from: old })).workFromNote);
  });
});

describe('Glossary', () => {
  it('goes along to other files in the folder and by name to other folders', async () => {
    const data = path.join(root, `data${++folders}`);
    const [folder, elsewhere] = [newFolder(), newFolder()];
    const first = await startAi({ data });
    await first.call('open_subtitles', { path: write(folder, '1.srt', srt(['one'])) });
    const made = await first.call('glossary', { name: 'Show', add: 'Li Lei\nHan Mei' });
    assert.deepEqual(made.glossary.terms, ['Li Lei', 'Han Mei']);
    await first.close();

    const ai = await startAi({ data });
    mkdirSync(path.join(folder, 'inside'));
    const opened = await ai.call('open_subtitles', { path: write(folder, 'inside/2.srt', srt(['two'])) });
    assert.equal(opened.glossary.name, 'Show');
    assert.equal((await ai.call('start_run', { mode: 'proofread' })).next.terms, 'Li Lei\nHan Mei');
    const other = await ai.call('open_subtitles', { path: write(elsewhere, '3.srt', srt(['three'])) });
    assert.deepEqual([other.glossary, other.otherGlossaries], [undefined, ['Show']]);
    await ai.call('glossary', { name: 'show' });
    assert.equal((await ai.state()).terms, 'Li Lei\nHan Mei');
    await ai.call('glossary', { remove: 'Li Lei', add: 'Lucy' });
    assert.equal((await ai.state()).terms, 'Han Mei\nLucy');
    assert.equal((await ai.call('glossary')).glossary.name, 'Show');
    assert.equal((await ai.call('glossary', { remove: 'Han Mei\nLucy' })).glossary, null);
  });
});

describe('Linking a video', () => {
  const lines = ['one', 'two', 'three', 'four'];
  it(
    'links the one with the same name, and lists others with what their length says',
    async () => {
      const folder = newFolder();
      const ai = await startAi();
      copyVideo(folder, 'a.mp4', 8);
      copyVideo(folder, 'raw.mp4', 60);
      const file = write(folder, 'a.srt', srt(lines));
      assert.equal((await ai.call('open_subtitles', { path: file })).video, path.join(folder, 'a.mp4'));
      const opened = await ai.call('open_subtitles', { path: write(folder, 'b.srt', srt(lines)) });
      assert.equal(opened.video, null);
      assert.deepEqual(
        opened.videoCandidates.map((item) => [path.basename(item.path), item.seconds]),
        [
          ['a.mp4', 8],
          ['raw.mp4', 60],
        ],
      );
      const linked = await ai.call('link_video', { path: path.join(folder, 'raw.mp4') });
      assert.match(linked.length, /long|raw/i);
      await refused(ai.call('link_video', { path: file }), /not a supported/);
      await refused(ai.call('link_video', { path: path.join(folder, 'no.mp4') }), /no|not/i);
    },
    { needsVideo: true },
  );
  it(
    'takes sound alone',
    async () => {
      const folder = newFolder();
      const ai = await startAi();
      copyVideo(folder, 'a.m4a', 8, { extension: 'm4a', audioOnly: true });
      assert.match((await ai.call('open_subtitles', { path: write(folder, 'a.srt', srt(lines)) })).video, /a\.m4a$/);
    },
    { needsVideo: true },
  );
  it(
    'reads size and frame rate for Final Cut Pro',
    async () => {
      const folder = newFolder();
      const ai = await startAi();
      copyVideo(folder, 'a.mp4', 8, { size: '180x320', rate: '30000/1001' });
      await ai.call('open_subtitles', { path: write(folder, 'a.srt', srt(lines)) });
      const saved = await ai.call('save_subtitles', { format: 'fcpxml' });
      assert.deepEqual([saved.frame, saved.frameNote], ['180x320, 29.97 fps', undefined]);
    },
    { needsVideo: true },
  );
});

describe('Local server', () => {
  const request = (url, options = {}) =>
    new Promise((resolve, reject) => {
      const { method = 'GET', headers = {}, body } = options;
      const call = http.request(url, { method, headers }, (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text }));
      });
      call.on('error', reject);
      call.end(body);
    });
  it('lets nobody in without the key, and no other website', async () => {
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'a.srt', srt(['secret'])) });
    const { url } = await ai.call('open_editor', { browser: 'built-in' });
    const { origin, host } = new URL(url);
    assert.match(origin, /^http:\/\/127\.0\.0\.1:/);
    assert.equal((await request(origin)).status, 401);
    assert.equal((await request(`${origin}/api/events`)).status, 401);
    assert.equal((await request(`${origin}/?key=wrong`)).status, 401);
    const entry = await request(url);
    assert.equal(entry.status, 303);
    assert.match(entry.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
    const cookie = entry.headers['set-cookie'][0].split(';')[0];
    const page = await request(origin, { headers: { cookie } });
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal((await request(origin, { headers: { cookie, host: 'evil.example' } })).status, 403);
    assert.equal((await request(origin, { headers: { cookie, origin: 'https://evil.example' } })).status, 403);
    assert.equal((await request(`${origin}/..%2f..%2fserver.cjs`, { headers: { cookie } })).status, 404);
    assert.equal(
      (await request(`${origin}/api/start`, { method: 'POST', headers: { cookie, host }, body: '{}' })).status,
      400,
    );
  });
  it('gives two AI sessions an editor each', async () => {
    const data = path.join(root, `data${++folders}`);
    const [one, two] = [await startAi({ data }), await startAi({ data })];
    const first = (await one.call('open_editor', { browser: 'built-in' })).url;
    const second = (await two.call('open_editor', { browser: 'built-in' })).url;
    assert.notEqual(new URL(first).port, new URL(second).port);
  });
});

describe('Editor: runs', () => {
  const start = async (lines, { locale = 'en-US', ...options } = {}) => {
    const ai = await startAi(options);
    const file = write(newFolder(), 'talk.srt', srt(lines));
    await ai.call('open_subtitles', { path: file });
    const page = await openEditor(ai, { locale });
    await page.ui.row(1).waitFor();
    return { ai, page, ui: page.ui, file };
  };
  it('starts a run with the chosen settings, wakes the AI and shows results as they come', async () => {
    const { ai, page, ui } = await start(['helo.', 'two.']);
    const { watch: command } = await ai.call('open_editor');
    const watcher = watch(command);
    await wait(700);
    await ui.panel().waitFor();
    await page.getByLabel(/^Punctuation/).selectOption('remove-trailing');
    await page.getByText('Remove filler words').click();
    await page.getByText('Soften profanity').click();
    await ui.button('Start proofreading').click();
    assert.match(await watcher.message(), /continue_run/);
    await page
      .getByText(/The AI has been told|Waiting for/)
      .first()
      .waitFor();
    await until('the request', async () => (await ai.state()).continueAsked);
    const run = await ai.call('continue_run');
    assert.equal(run.settings.punctuation, 'remove-trailing');
    assert.deepEqual([run.settings.keep_fillers, run.settings.keep_profanity], [true, false]);
    await page.getByText('Proofreading', { exact: true }).first().waitFor();
    await ai.work(run.next, ({ text }) => text.replace('helo', 'hello'));
    await until('the result', async () => /hello/.test(await ui.row(1).innerText()));
    assert.deepEqual(await ai.texts(), ['hello', 'two']);
    await until('the count', async () =>
      /Proofreading finished · 2 \/ 2/.test(await page.locator('header').innerText()),
    );
    // The header says it, so nothing comes up over the list; screen readers are told.
    const told = (words) =>
      page.locator('header').getByRole('status').filter({ hasText: words }).waitFor({ state: 'attached' });
    const bar = page.locator('main [role="status"] [data-tone]');
    await told('Proofreading finished. Lines: 2.');
    await wait(300);
    assert.equal(await bar.count(), 0);
    // Not for a run of a few lines either, or with something left to decide.
    const { next } = await ai.call('start_run', { mode: 'proofread', line_ids: [2] });
    await ai.work(next, ({ text }) => ({ text, check: { reason: 'Why?', options: ['too'] } }));
    await told('Proofreading finished. Lines: 1. Lines that need review: 1.');
    await page.getByRole('button', { name: /^Needs review/ }).waitFor();
    await wait(300);
    assert.equal(await bar.count(), 0);
  });
  it('stops and goes on', async () => {
    const { ai, page, ui } = await start(Array.from({ length: 200 }, (_, i) => `l${i}`));
    // While the AI works, the edge of the list says so, behind the buttons of the header.
    const edge = page.locator('.working-edge');
    assert.equal(await edge.count(), 0);
    const first = await ai.call('start_run', { mode: 'proofread' });
    await edge.waitFor();
    assert.equal(await edge.evaluate((item) => getComputedStyle(item).zIndex), '-1');
    const asIs = ({ id, text }) => ({ id, text });
    const { next } = await ai.call('submit_lines', { lines: first.next.lines.map(asIs) });
    await ui.button('Stop').click();
    await until('the stop', async () => (await ai.state()).stoppedByUser);
    await edge.waitFor({ state: 'detached' });
    const late = await ai.call('submit_lines', { lines: next.lines.map(asIs) });
    assert.ok(late.stoppedByUser);
    assert.equal(late.next, null);
    await page.getByText(/stopped at #/).waitFor();
    assert.equal(await page.getByText(/finished/).count(), 0);
    await ui.button('Continue').click();
    await until('the request', async () => (await ai.state()).continueAsked);
    const again = await ai.call('continue_run');
    assert.ok(again.remainingInRun > 0 && again.next.lines.length > 0);
  });
  it('goes back to the line the AI is at with a button over the end of the list', async () => {
    const { ai, page, ui } = await start(Array.from({ length: 200 }, (_, i) => `l${i}`));
    const first = await ai.call('start_run', { mode: 'proofread' });
    await ai.call('submit_lines', { lines: first.next.lines.map(({ id, text }) => ({ id, text })) });
    const line = first.next.lines.length + 1;
    const isInView = () => ui.row(line).evaluate((item) => item.getBoundingClientRect().top < innerHeight - 100);
    const boxOf = (target) => target.evaluate((item) => item.getBoundingClientRect().toJSON());
    const isStill = () =>
      page.evaluate(
        () =>
          !document
            .querySelector('main')
            .getAnimations({ subtree: true })
            .some((item) => item instanceof CSSTransition),
      );
    const follow = ui.button('Follow');
    const message = page.locator('main [role=status] [data-tone]');
    await until('the line', isInView);
    assert.equal(await follow.count(), 0);
    await page.mouse.move(600, 500);
    await page.mouse.wheel(0, 9000);
    await follow.waitFor();
    await until('the end of the move', isStill);
    const low = await boxOf(follow);
    assert.ok(Math.abs(low.x + low.width / 2 - 640) < 2, `the middle is at ${low.x + low.width / 2}`);
    // A message comes above the list: it covers neither the lines nor this button, and moves neither of them.
    const lastLine = ui.row(200);
    const before = await boxOf(lastLine);
    const stays = async () => {
      await until('the end of the move', isStill);
      assert.ok(Math.abs((await boxOf(lastLine)).y - before.y) < 1.5, 'the lines moved');
      assert.ok(Math.abs((await boxOf(follow)).y - low.y) < 1, 'the button moved');
    };
    await ui.save();
    await message.waitFor();
    await stays();
    const [shown, list] = await Promise.all([boxOf(message), boxOf(page.locator('main .overflow-y-auto'))]);
    assert.ok(shown.height > 40 && Math.abs(shown.bottom - list.top) < 1, `${shown.bottom} ${list.top}`);
    await ui.button('Close message').click();
    await message.waitFor({ state: 'detached' });
    await stays();
    await follow.click();
    await until('the button to go', async () => (await follow.count()) === 0);
    await until('the line', () =>
      ui.row(line).evaluate((item) => Math.abs(item.getBoundingClientRect().top - innerHeight / 2) < 200),
    );
  });
  it('follows the AI again when the user scrolls back to its line', async () => {
    const { ai, page, ui } = await start(Array.from({ length: 200 }, (_, i) => `l${i}`));
    const submit = async ({ lines }) =>
      (await ai.call('submit_lines', { lines: lines.map(({ id, text }) => ({ id, text })) })).next;
    const next = await submit((await ai.call('start_run', { mode: 'proofread' })).next);
    const follow = ui.button('Follow');
    const list = page.locator('main .overflow-y-auto');
    const topOf = () => list.evaluate((item) => item.scrollTop);
    const scroll = async (distance) => {
      await page.mouse.wheel(0, distance);
      await wait(500);
    };
    await until('the line', async () => (await topOf()) > 0);
    await wait(500);
    const place = await topOf();
    await page.mouse.move(600, 500);
    // A little further is not away, so the list does not start to move under the user again.
    await scroll(60);
    await follow.waitFor();
    // Past the line without a stop, up and down.
    await scroll(3000);
    await page.mouse.wheel(0, -3000);
    await page.mouse.wheel(0, -9000);
    await wait(500);
    assert.equal(await topOf(), 0);
    assert.equal(await follow.count(), 1);
    // A jump of the editor to the line is not a scroll of the user.
    await list.evaluate((item, top) => item.scrollTo(0, top), place);
    await wait(500);
    assert.equal(await follow.count(), 1);
    await scroll(3000);
    await scroll(place - (await topOf()) + 40);
    await until('the button to go', async () => (await follow.count()) === 0);
    assert.ok(Math.abs((await topOf()) - place - 40) < 3, 'the list jumped');
    await submit(next);
    await until('the list to go on', async () => (await topOf()) > place + 100);
    assert.equal(await follow.count(), 0);
  });
  it('starts a translation from its menu', async () => {
    const { ai, page, ui } = await start(['one']);
    await ui.panel().getByText('Translate').click();
    await page.getByLabel('Target language').selectOption({ label: '繁體中文' });
    await page.getByLabel('Translation style').selectOption({ label: 'Localized' });
    await ui.button('Start translating').click();
    await until('the request', async () => (await ai.state()).continueAsked);
    const run = await ai.call('continue_run');
    assert.match(run.next.rules.join('\n'), /Traditional[\s\S]*Style: localized/);
    await ai.work(run.next, () => '一');
    await until('the translation', async () => /一/.test(await ui.row(1).innerText()));
    await ui.openRunMenu();
    await page.getByText(/again from the original and replaces the results/).waitFor();
  });
  it('keeps the text of its button whole, with the arrow after it, however long the text is', async () => {
    const check = async (page, name) => {
      const trigger = page.locator('header button[aria-haspopup="dialog"][aria-expanded]').last();
      for (const width of [1280, 900, 600, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await until('the width', () => page.evaluate(() => !document.querySelector('header [data-resizing]')));
        // The arrow turns when the menu closes.
        await until('the arrow', () => trigger.evaluate((item) => !item.lastElementChild.getAnimations().length));
        const at = await trigger.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const label = element.querySelector('[data-name]');
          const first = element.querySelector(':scope > :not(.sr-only)');
          const arrow = element.lastElementChild.getBoundingClientRect();
          const text = label.getBoundingClientRect();
          return {
            left: first.getBoundingClientRect().left - box.left,
            right: box.right - arrow.right,
            gap: arrow.left - text.right,
            isCut: label.scrollWidth > label.clientWidth + 1,
            // How far the round button at the end is from the edges of the shape around it.
            end: (() => {
              const [round, shape] = [
                element.parentElement.querySelector(':scope > button:last-of-type'),
                element.parentElement,
              ].map((item) => item.getBoundingClientRect());
              return [
                round.top - shape.top,
                shape.bottom - round.bottom,
                shape.right - round.right,
                round.width - shape.height,
              ];
            })(),
          };
        });
        const about = `${name}, ${width} wide: ${JSON.stringify(at)}`;
        // Both are in the middle in a wide window. With less room, the arrow has a place of its own.
        const right = width >= 1024 ? at.left : width >= 480 ? 24 : 14;
        assert.ok(Math.abs(at.right - right) <= 1 && at.left >= 7.5, about);
        assert.ok(Math.abs(at.gap - 6) <= 1 && !at.isCut, about);
        assert.ok(
          at.end.every((distance) => Math.abs(distance) < 0.5),
          about,
        );
      }
    };
    await Promise.all(
      ['en-US', 'zh-CN', 'fr-FR'].map(async (locale) => {
        const { ai, page } = await start(['one', 'two'], { locale });
        assert.equal((await page.evaluate(() => document.documentElement.lang)).slice(0, 2), locale.slice(0, 2));
        await page.keyboard.press('Escape');
        await check(page, `${locale}, proofread`);
        await ai.call('start_run', { mode: 'translate', target_language: 'de' });
        await page.locator('header [role="progressbar"]').waitFor({ state: 'attached' });
        await check(page, `${locale}, translating`);
        assert.deepEqual(page.problems, []);
      }),
    );
  });
  it('keeps the arrow of a select field right after its text, with both in the middle', async () => {
    const check = async (page, select, name) => {
      const values = await select.evaluate((item) => [...item.options].map((option) => option.value));
      for (const value of values.slice(0, 6)) {
        await select.selectOption(value);
        const at = await select.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          const [copy, arrow] = [...element.nextElementSibling.children].map((item) => item.getBoundingClientRect());
          const [start, end] = [box.left + parseFloat(style.paddingLeft), box.right - parseFloat(style.paddingRight)];
          return {
            isSame: element.nextElementSibling.textContent === element.selectedOptions[0].text,
            left: copy.left - box.left,
            right: box.right - arrow.right,
            gap: arrow.left - copy.right,
            // The browser centres its text between the paddings: the copy has to stand there too.
            offset: (copy.left + copy.right) / 2 - (start + end) / 2,
          };
        });
        const about = `${name}, ${value}: ${JSON.stringify(at)}`;
        assert.ok(at.isSame && Math.abs(at.left - at.right) <= 1 && at.left >= 11.5, about);
        assert.ok(Math.abs(at.gap - 6) <= 1 && Math.abs(at.offset) <= 1, about);
      }
    };
    await Promise.all(
      ['en-US', 'zh-CN', 'fr-FR'].map(async (locale) => {
        const { page } = await start(['one', 'two'], { locale });
        const menu = page.locator('[aria-labelledby="start-title"]');
        await settled(menu);
        await menu.locator('input[value="translate"]').check({ force: true });
        const fields = menu.locator('select');
        assert.equal(await fields.count(), 3);
        for (const [index, name] of ['language', 'style', 'punctuation'].entries())
          await check(page, fields.nth(index), `${locale}, ${name}`);
        await page.keyboard.press('Escape');
        await page.locator('button[popovertarget]').first().click();
        await settled(page.locator('[popover]').first());
        const [language, switching] = [0, 1].map((index) => page.locator('[popover] select').nth(index));
        await check(page, switching, `${locale}, switching tasks`);
        // Last, as it changes the language of all.
        await check(page, language, `${locale}, language of the editor`);
        assert.deepEqual(page.problems, []);
      }),
    );
  });
  it('slides the ground of a choice to the next one, and goes on from there when it is pressed again', async () => {
    const { page } = await start(['one', 'two']);
    const group = page.locator('[aria-labelledby="start-title"] [role="radiogroup"]').first();
    await settled(group);
    /** Presses a choice and stops the slide at some point, to see where the thumb is between the two. */
    const press = (value, time) =>
      group.evaluate(
        async (element, [value, time]) => {
          const thumbAt = () => {
            const thumb = element.querySelector('[data-thumb]').getBoundingClientRect();
            const [first, last] = [...element.querySelectorAll('label')].map(
              (item) => item.getBoundingClientRect().left,
            );
            return (thumb.left - first) / (last - first);
          };
          const before = thumbAt();
          element.querySelector(`input[value="${value}"]`).click();
          await Promise.resolve();
          const [slide] = element.querySelector('[data-thumb]').getAnimations();
          if (!slide) return { before, at: thumbAt(), hasSlide: false };
          slide.pause();
          slide.currentTime = 0;
          const start = thumbAt();
          slide.currentTime = time;
          return { before, start, at: thumbAt(), hasSlide: true };
        },
        [value, time],
      );
    const there = await press('translate', 60);
    assert.ok(Math.abs(there.start) < 0.01 && there.at > 0.1 && there.at < 0.9, JSON.stringify(there));
    const back = await press('optimize', 199.9);
    assert.ok(Math.abs(back.start - there.at) < 0.01 && Math.abs(back.at) < 0.02, JSON.stringify({ there, back }));
    // At once for those who want less motion.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await press('translate', 0);
    assert.deepEqual([still.hasSlide, Math.round(still.at * 100)], [false, 100]);
    assert.ok(await group.locator('input[value="translate"]').isChecked());
    assert.deepEqual(page.problems, []);
  });
  it('changes smoothly between the settings of the two tasks', async () => {
    const { page } = await start(['one', 'two']);
    const menu = page.locator('[aria-labelledby="start-title"]');
    await settled(menu);
    /** Presses a task and follows the menu frame by frame: its height, and where the row that both tasks have stands. */
    const press = (task) =>
      menu.evaluate(async (element, task) => {
        const shared = [...element.querySelectorAll('select')].at(-1);
        const look = () => ({
          height: element.getBoundingClientRect().height,
          top: shared.getBoundingClientRect().top - element.getBoundingClientRect().top,
        });
        const seen = [look()];
        element.querySelector(`input[value="${task}"]`).click();
        const until = performance.now() + 350;
        while (performance.now() < until) {
          await new Promise(requestAnimationFrame);
          seen.push(look());
        }
        return seen;
      }, task);
    const follow = (seen, key) => {
      const values = seen.map((look) => look[key]);
      const [first, last] = [values[0], values.at(-1)];
      const way = Math.sign(last - first);
      const about = `${key}: ${values.map((value) => value.toFixed(1)).join(' ')}`;
      assert.ok(Math.abs(last - first) > 20, about);
      assert.ok(
        values.some((value) => Math.abs(value - first) > 3 && Math.abs(value - last) > 3),
        about,
      );
      // Straight there, without a jump back.
      assert.ok(
        values.every((value, index) => !index || (value - values[index - 1]) * way > -0.6),
        about,
      );
    };
    const isReachable = async (name) => (await menu.getByRole(name[0], { name: name[1] }).count()) > 0;
    const language = ['combobox', 'Target language'];
    const fillers = ['switch', /filler/i];
    assert.deepEqual([await isReachable(language), await isReachable(fillers)], [false, true]);
    const there = await press('translate');
    for (const key of ['height', 'top']) follow(there, key);
    assert.deepEqual([await isReachable(language), await isReachable(fillers)], [true, false]);
    const back = await press('optimize');
    for (const key of ['height', 'top']) follow(back, key);
    // The rows that are folded away leave no gap.
    assert.ok(Math.abs(back.at(-1).height - there[0].height) < 0.5);
    const gaps = await menu.locator('fieldset').evaluate((element) => {
      const rows = [...element.children].filter((item) => item.dataset.fold !== 'closed');
      const boxes = rows.map((item) => {
        const { top, bottom } = item.getBoundingClientRect();
        return item.dataset.fold ? [top + 4, bottom - 4] : [top, bottom];
      });
      return boxes.slice(1).map(([top], index) => Math.round(top - boxes[index][1]));
    });
    assert.ok(gaps.length > 1 && gaps.every((gap) => gap === 10), gaps.join(' '));
    assert.deepEqual(page.problems, []);
  });
  it('fades menus, panels and dialogs in and out', async () => {
    const { page, ui } = await start(['one', 'two']);
    await ui.closeRunMenu();
    /** Does something and follows how visible the element is, frame by frame, until it stands still or is gone. */
    const follow = async (selector, act, ms = 420) => {
      await page.evaluate(
        ([selector, ms]) => {
          const seen = (window.seen = []);
          const until = performance.now() + ms;
          const look = () => {
            const element = document.querySelector(selector);
            const isThere = element && getComputedStyle(element).display !== 'none';
            seen.push(isThere ? Number(getComputedStyle(element).opacity) : null);
            if (performance.now() < until) requestAnimationFrame(look);
          };
          look();
        },
        [selector, ms],
      );
      await act();
      await wait(ms + 40);
      return page.evaluate(() => window.seen);
    };
    const isBetween = (value) => value !== null && value > 0.02 && value < 0.98;
    const opens = async (name, selector, act, ms) => {
      const seen = await follow(selector, act, ms);
      assert.ok(seen[0] === null && seen.some(isBetween) && seen.at(-1) === 1, `${name} opens: ${seen.join(' ')}`);
    };
    const closes = async (name, selector, act) => {
      const seen = await follow(selector, act);
      assert.ok(seen[0] === 1 && seen.some(isBetween) && seen.at(-1) === null, `${name} closes: ${seen.join(' ')}`);
    };
    const escape = () => page.keyboard.press('Escape');
    const runMenu = '[aria-labelledby="start-title"]';
    const trigger = page.locator('header button[aria-haspopup="dialog"][aria-expanded]').last();
    await opens('the run menu', runMenu, () => trigger.click());
    await closes('the run menu', runMenu, escape);
    await opens('a menu', '[role="menu"]', () => ui.button('Selection actions').click());
    await closes('a menu', '[role="menu"]', escape);
    await opens('the panel', '[popover]', () => page.locator('button[popovertarget]').first().click());
    await closes('the panel', '[popover]', escape);
    await opens('the dialog', 'dialog[open]', () => ui.button('Save file').click());
    await closes('the dialog', 'dialog:has(h2)', escape);
    // What is closed cannot be pressed or reached any more, although it can still be seen.
    await trigger.click();
    await settled(page.locator(runMenu));
    const closing = await page.locator(runMenu).evaluate(async (element) => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise(requestAnimationFrame);
      return { isThere: element.isConnected, isInert: element.inert };
    });
    assert.deepEqual(closing, { isThere: true, isInert: true });
    // Opened again on the way, it stays, and works.
    await trigger.click();
    await wait(400);
    assert.equal(await page.locator(runMenu).evaluate((element) => element.inert), false);
    await escape();
    await page.locator(runMenu).waitFor({ state: 'detached' });

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const still = await follow(runMenu, () => trigger.click());
    assert.ok(!still.some(isBetween) && still.at(-1) === 1, still.join(' '));
    assert.deepEqual(page.problems, []);
  });
  it('moves what is below along when something in the page opens or closes', async () => {
    const texts = ['helo there', 'for the visa', 'he goes at noon', 'fine', 'also fine'];
    const long = 'there was so much more to say about it that nobody in the room could keep up with all of it at once';
    const { ai, page, ui } = await start([`${texts[0]} ${long}`, ...texts.slice(1)]);
    const { next } = await ai.call('start_run', { mode: 'proofread', line_ids: [1, 2, 3] });
    await ai.work(next, ({ id, text }) =>
      id === 1 ? text.replace('helo', 'hello') : { text, check: { reason: 'Why?', options: [`${text} A`] } },
    );
    await until('the results', async () => (await ai.state()).waitingForDecision.length === 2);
    await ui.closeRunMenu();
    /** Does something and follows a number, frame by frame. */
    const follow = async (name, selector, side, act, ms = 420) => {
      const read = ([selector, side]) => document.querySelector(selector).getBoundingClientRect()[side];
      await page.evaluate(
        ([selector, side, read, ms]) => {
          const look = eval(read);
          const seen = (window.seen = [look([selector, side])]);
          const until = performance.now() + ms;
          const next = () => {
            seen.push(look([selector, side]));
            if (performance.now() < until) requestAnimationFrame(next);
          };
          requestAnimationFrame(next);
        },
        [selector, side, `(${read})`, ms],
      );
      await act();
      await wait(ms + 40);
      const seen = await page.evaluate(() => window.seen);
      const [first, last] = [seen[0], seen.at(-1)];
      const about = `${name}: ${seen.map((value) => value.toFixed(1)).join(' ')}`;
      assert.ok(Math.abs(last - first) > 15, about);
      assert.ok(
        seen.some((value) => Math.abs(value - first) > 2 && Math.abs(value - last) > 2),
        about,
      );
      assert.ok(
        seen.every((value, index) => !index || (value - seen[index - 1]) * (last - first) > -30),
        about,
      );
      return last - first;
    };
    // The strip above the list.
    const list = 'main .overflow-y-auto';
    const opened = await follow('a strip opens', list, 'top', () => ui.filter(/^Needs review/));
    const closed = await follow('a strip closes', list, 'top', () => ui.filter(/^All/));
    assert.ok(opened > 0 && Math.abs(opened + closed) < 1, `${opened} ${closed}`);
    // A message is in a strip of the same kind, and at the start of the list the lines make room for it.
    await ui.button('Save file').click();
    const save = page.getByRole('dialog', { name: 'Save file' }).getByRole('button', { name: 'Save', exact: true });
    const told = await follow('a message comes', list, 'top', () => save.click(), 1200);
    // It stands on the grid of the lines: the icon under their boxes, the text under theirs.
    const places = await page.evaluate(() => {
      const left = (selector) => document.querySelector(selector).getBoundingClientRect().left;
      const strip = 'main [role="status"] [data-tone]';
      return [
        left(`${strip} > svg`) - left('[data-cue-id] [aria-pressed] > span'),
        left(`${strip} > div`) - left('[data-cue-id] > div'),
      ];
    });
    assert.ok(
      places.every((value) => Math.abs(value) < 1),
      places.join(' '),
    );
    const gone = await follow('a message goes', list, 'top', () => ui.button('Close message').click());
    // With a long path it takes two lines.
    assert.ok(told > opened - 1 && Math.abs(told + gone) < 1, `${opened} ${told} ${gone}`);
    // The whole line before one that waits for a decision, which moves the choices along.
    await ui.filter(/^Needs review/);
    await wait(250);
    const choice = '[data-cue-id="2"] [data-choice]';
    const line = ui.row(2).locator('button[aria-expanded]').first();
    const grown = await follow('the line before opens', choice, 'top', () => line.click());
    const shrunk = await follow('the line before closes', choice, 'top', () => line.click());
    assert.ok(grown > 0 && Math.abs(grown + shrunk) < 1, `${grown} ${shrunk}`);
    // The question before all is done again. It takes the focus, and gives it back.
    await ui.openRunMenu();
    await settled(page.locator('[aria-labelledby="start-title"]'));
    const redo = ui.button('Redo all');
    const settings = '[aria-labelledby="start-title"] [role="radiogroup"]';
    const down = await follow('the question opens', settings, 'top', () => redo.click());
    const cancel = page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' });
    assert.ok(await cancel.evaluate((item) => item === document.activeElement));
    const up = await follow('the question closes', settings, 'top', () => cancel.click());
    assert.ok(down > 0 && Math.abs(down + up) < 1, `${down} ${up}`);
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    assert.ok(await redo.evaluate((item) => item === document.activeElement));
    assert.deepEqual(page.problems, []);
  });
  it('asks for instructions in a form of the chat', async () => {
    const asked = [];
    const onAsk = (params) => {
      asked.push(params);
      const [instructions, then] = Object.keys(params.requestedSchema.properties);
      const choice = params.requestedSchema.properties[then];
      const values = choice.enum ?? choice.oneOf?.map((item) => item.const);
      return { action: 'accept', content: { [instructions]: 'Write Li Lei', [then]: values[0] } };
    };
    const { ai, page } = await start(['one'], { onAsk });
    const row = page.getByRole('button', { name: /^Custom instructions/ });
    await settled(row);
    // As wide as the fields above it. It says where it leads until something is set, and then what.
    const field = row.locator('> span').last();
    const [box, above] = await Promise.all([
      field.boundingBox(),
      page.locator('[aria-labelledby="start-title"] select').last().boundingBox(),
    ]);
    assert.deepEqual([box.x, box.width, box.height], [above.x, above.width, above.height]);
    assert.equal(await field.innerText(), 'Add in the chat');
    // By keyboard, the ring is around the field and not also around the row.
    await page.locator('[aria-labelledby="start-title"] select').last().focus();
    for (let presses = 0; presses < 12; presses++) {
      if (await row.evaluate((item) => item === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    const { outline, shadow } = await row.evaluate((item) => ({
      outline: getComputedStyle(item).outlineColor,
      shadow: getComputedStyle(item.lastElementChild).boxShadow,
    }));
    assert.match(outline, /rgba\(0, 0, 0, 0\)/);
    assert.match(shadow, /50, 205, 50/);
    await row.click();
    await until('the form', () => asked.length === 1);
    assert.match(asked[0].message, /instruction/);
    await until('the start', async () => (await ai.state()).continueAsked);
    const { next } = await ai.call('continue_run');
    assert.match(`${next.terms}\n${next.notes}`, /Write Li Lei/);
  });
  it('sends the user to the chat when the client has no form, and shows what was said there', async () => {
    const { ai, page, ui } = await start(['one']);
    await page.getByText('Custom instructions are optional. Say them in the chat.').waitFor();
    await ai.call('set_notes', { terms: 'Li Lei', notes: 'casual' });
    await ui.panel().waitFor();
    for (const known of ['Li Lei', 'casual']) await page.locator('header').getByText(known).waitFor();
    await page
      .locator('header')
      .getByRole('button', { name: /^Remove: / })
      .first()
      .click();
    await until('the terms to go', async () => !(await ai.state()).terms);
    assert.equal((await ai.state()).notes, 'casual');
  });
});

describe('Editor: reviewing', () => {
  const LINES = ['helo um there', 'he said it', 'too', 'four', 'five', 'six.'];
  const RESULTS = { 1: 'hello there', 6: 'six' };
  const start = async () => {
    const ai = await startAi();
    const file = write(newFolder(), 'talk.srt', srt(LINES));
    await ai.call('open_subtitles', { path: file });
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ id, text }) =>
      id === 3 || id === 4
        ? { text, check: { reason: `Why ${id}?`, options: [`${text} A`, `${text} B`] } }
        : (RESULTS[id] ?? text),
    );
    const page = await openEditor(ai);
    await page.ui.row(1).waitFor();
    return { ai, page, ui: page.ui, file };
  };
  it('marks what changed and undoes and reapplies one line', async () => {
    const { ai, ui } = await start();
    assert.ok((await ui.row(1).locator('del').count()) > 0);
    assert.ok((await ui.row(1).locator('ins').count()) > 0);
    await ui.act(1, 'Use the original');
    await until('the original', async () => (await ai.texts({ to: 1 }))[0] === LINES[0]);
    await ui.act(1, 'Restore');
    await until('the result', async () => (await ai.texts({ to: 1 }))[0] === RESULTS[1]);
  });
  it('moves the lines below along when one opens, closes, comes or goes', async () => {
    const { ai, page, ui } = await start();
    await ui.closeRunMenu();
    const cue = (id) => `[data-cue-id="${id}"]`;
    /** Does something and follows the places of some elements, frame by frame. */
    const follow = async (selectors, act, ms = 420) => {
      await page.evaluate(
        ([selectors, ms]) => {
          const look = () =>
            selectors.map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? null);
          const seen = (window.seen = [look()]);
          const until = performance.now() + ms;
          // After the frame is drawn: before, the rows are already where they will end.
          const next = () =>
            setTimeout(() => {
              seen.push(look());
              if (performance.now() < until) requestAnimationFrame(next);
            });
          requestAnimationFrame(next);
        },
        [selectors, ms],
      );
      await act();
      await wait(ms + 40);
      const seen = await page.evaluate(() => window.seen);
      return selectors.map((_, index) => seen.map((look) => look[index]));
    };
    /** From its first to its last place without a jump, in one direction. */
    const glides = (name, seen) => {
      const [first, last] = [seen[0], seen.at(-1)];
      const about = `${name}: ${seen.map((value) => value?.toFixed(1)).join(' ')}`;
      assert.ok(Math.abs(last - first) > 15, about);
      assert.ok(seen.filter((value) => Math.abs(value - first) > 2 && Math.abs(value - last) > 2).length > 2, about);
      assert.ok(
        seen.every((value, index) => !index || (value - seen[index - 1]) * Math.sign(last - first) > -1),
        about,
      );
      return last - first;
    };
    const stays = (name, seen) =>
      assert.ok(
        seen.every((value) => value === null || Math.abs(value - seen.find((item) => item !== null)) < 1),
        `${name}: ${seen.join(' ')}`,
      );
    const press = (id, name) =>
      ui
        .row(id)
        .getByRole('button', { name, exact: true })
        .first()
        .evaluate((button) => button.click());

    let [line, below] = await follow([cue(2), cue(3)], () => press(2, 'Edit'));
    stays('the line that is edited', line);
    const opened = glides('a line opens', below);
    // Clicks and the keyboard need no wait: what is typed at once arrives.
    [line, below] = await follow([`${cue(2)} textarea`, cue(3)], () => page.keyboard.press('Escape'));
    stays('the text', line);
    assert.ok(Math.abs(opened + glides('a line closes', below)) < 1);

    // From one line to another below it, which moves up under the pointer.
    await press(1, 'Edit');
    await wait(300);
    [below] = await follow([cue(2)], () => press(2, 'Edit'));
    glides('the next line', below);
    await page.keyboard.press('Escape');
    await wait(300);

    // While it opens, no text lies over another: the line shows only what the one below has made room for.
    await press(2, 'Edit');
    const gaps = await page.evaluate(async (selector) => {
      const row = document.querySelector(selector);
      const gaps = [];
      for (let frame = 0; frame < 8; frame++) {
        await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
        const hidden = Number(/inset\(0px 0px ([\d.]+)px/.exec(getComputedStyle(row).clipPath)?.[1] ?? 0);
        const next = row.nextElementSibling.getBoundingClientRect().top;
        gaps.push([hidden, next - (row.getBoundingClientRect().bottom - hidden)]);
      }
      return gaps;
    }, cue(2));
    assert.ok(
      gaps.some(([hidden]) => hidden > 2) && gaps.every(([, gap]) => Math.abs(gap) < 1.5),
      JSON.stringify(gaps),
    );
    await page.keyboard.press('Escape');
    await wait(300);

    // Closed again on the way, it goes on from there.
    await press(2, 'Edit');
    await wait(80);
    const [turned] = await follow([cue(3)], () => page.keyboard.press('Escape'));
    const jump = Math.max(...turned.slice(1).map((value, index) => Math.abs(value - turned[index])));
    assert.ok(jump < opened * 0.6, turned.join(' '));

    // A new line, first the form and then the line itself, and its end.
    [line, below] = await follow([cue(2), cue(3)], () => press(2, 'Add a line below'));
    stays('the line above the form', line);
    glides('the form opens', below);
    await page.keyboard.type('brand new');
    [below] = await follow([cue(3)], () => ui.button('Add', page.locator('[data-insert-row]')).click(), 700);
    glides('the form becomes a line', below);
    // It starts with line 3 and stands below it.
    const added = ui.row(7);
    await added.waitFor();
    [below] = await follow(
      [cue(4)],
      () => added.getByRole('button', { name: 'Remove this line' }).evaluate((button) => button.click()),
      700,
    );
    glides('the line goes', below);

    // A decision: the choices go, or the whole line goes.
    [line, below] = await follow([cue(3), cue(4)], () => ui.row(3).locator('[data-choice]').first().click());
    stays('the line that is settled', line);
    glides('the choices close', below);
    await until('the decision', async () => (await ai.state()).waitingForDecision.length === 1);

    // Without motion it is there at once.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    [below] = await follow([cue(3)], () => press(2, 'Edit'));
    assert.equal(new Set(below.map((value) => value.toFixed())).size, 2, below.join(' '));
    assert.deepEqual(page.problems, []);
  });
  it('scrolls to the same place with and without motion', async () => {
    const places = [];
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const ai = await startAi();
      const file = write(newFolder(), 'talk.srt', srt(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)));
      await ai.call('open_subtitles', { path: file });
      await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ text }) => ({
        text,
        check: { reason: 'Why?', options: [`${text} A`] },
      }));
      const page = await openEditor(ai);
      await page.emulateMedia({ reducedMotion });
      const { ui } = page;
      await ui.row(1).waitFor();
      await ui.closeRunMenu();
      await ui.filter(/^Needs review/);
      await wait(300);
      const place = [];
      const look = async () =>
        place.push(
          await page.evaluate(() => {
            const { activeElement } = document;
            const row = activeElement.closest('[data-cue-id]');
            return [row?.dataset.cueId, activeElement.tagName, Math.round(row?.getBoundingClientRect().top)].join(' ');
          }),
        );
      // Quickly one after the other, so each starts in the middle of the last one.
      for (let turn = 0; turn < 8; turn++) {
        await page.keyboard.press('2');
        await wait(60);
      }
      await wait(400);
      await look();
      await page.keyboard.press('e');
      await wait(400);
      await look();
      await page.keyboard.press('Escape');
      await wait(400);
      await look();
      places.push(place);
    }
    assert.deepEqual(places[0], places[1]);
    assert.match(places[0][0], /^9 /);
    return places[0].join(', ');
  });
  it('edits, deletes and restores lines, also by keyboard', async () => {
    const { ai, page, ui } = await start();
    await ui.edit(2, 'she said it');
    await until('the edit', async () => (await ai.texts({ from: 2, to: 2 }))[0] === 'she said it');
    await ui.row(5).dblclick({ position: { x: 200, y: 32 } });
    await ui.row(5).locator('textarea').fill('not kept');
    await page.keyboard.press('Escape');
    assert.equal((await ai.texts({ from: 5, to: 5 }))[0], 'five');
    await ui.act(5, 'Edit');
    await ui.button('Delete line', ui.row(5)).click();
    await until('the deletion', async () => (await ai.state()).deleted.includes(5));
    await ui.act(5, 'Restore');
    await until('the line', async () => !(await ai.state()).deleted.includes(5));
    await ui.button(/Select line #1$/).focus();
    await page.keyboard.press('ArrowDown');
    await until('the focus', () => ui.row(2).evaluate((item) => item.contains(document.activeElement)));
    await page.keyboard.press('e');
    await ui.row(2).locator('textarea').fill('by key');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
    await until('the edit by key', async () => (await ai.texts({ from: 2, to: 2 }))[0] === 'by key');
  });
  it('edits a line where its text stands, and closes it with the same button', async () => {
    const long = 'and then they went on for quite a while about the weather and the way home';
    const texts = [`helo ${long}`, long, 'too', 'short', `${long}, ${long}`];
    const { page: untouched, ui: before } = await (async () => {
      const ai = await startAi();
      await ai.call('open_subtitles', { path: write(newFolder(), 'new.srt', srt(texts)) });
      const page = await openEditor(ai);
      await page.ui.row(1).waitFor();
      return { page, ui: page.ui };
    })();
    const started = async (mode) => {
      const ai = await startAi();
      await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(texts)) });
      const { next } = await ai.call('start_run', { mode, ...(mode === 'translate' && { target_language: 'fr' }) });
      await ai.work(next, ({ id, text }) =>
        mode === 'translate'
          ? id === 2
            ? text
            : `fr ${text}`
          : id === 3
            ? { text: 'to', check: { reason: 'Why?', options: ['two'] } }
            : text.replace('helo', 'hello'),
      );
      const page = await openEditor(ai);
      await page.ui.row(1).waitFor();
      return { page, ui: page.ui };
    };
    const proofread = await started('proofread');
    const translated = await started('translate');

    /** Where the parts of a row are, from its top. `text` is the last place that shows it, or the field that has it. */
    const placesOf = (row, text) =>
      row.evaluate((element, wanted) => {
        const top = element.getBoundingClientRect().top;
        const at = (rect) => [rect.left, rect.top - top].map(Math.round);
        const field = element.querySelector('textarea');
        const places = {
          number: at(
            [...element.querySelectorAll('span')].find((item) => /^#\d/.test(item.textContent)).getBoundingClientRect(),
          ),
          checkbox: at(element.querySelector('button').getBoundingClientRect()),
          // A line to review has one for each choice instead.
          ...(element.querySelector('[aria-label="Edit"]') && {
            pencil: at(element.querySelector('[aria-label="Edit"]').getBoundingClientRect()),
          }),
        };
        if (field) {
          const { left, top: fieldTop, width, height } = field.getBoundingClientRect();
          const style = getComputedStyle(field);
          const zoom = field.currentCSSZoom ?? 1;
          const inset = (side) =>
            (parseFloat(style[`padding${side}`]) + parseFloat(style[`border${side}Width`])) * zoom;
          return {
            ...places,
            value: field.value,
            text: at({ left: left + inset('Left'), top: fieldTop + inset('Top') }),
            size: [width - 2 * inset('Left'), height - 2 * inset('Top')].map(Math.round),
          };
        }
        const shown = [...element.querySelectorAll('div, p, span')].filter(
          (item) =>
            item.checkVisibility() && item.textContent.includes(wanted) && getComputedStyle(item).display === 'block',
        );
        const range = document.createRange();
        const walker = document.createTreeWalker(shown.at(-1), NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (
          node &&
          (!node.parentElement.checkVisibility() || node.parentElement.closest('.sr-only') || !node.data.trim())
        )
          node = walker.nextNode();
        range.setStart(node, 0);
        range.setEnd(node, 1);
        const line =
          parseFloat(getComputedStyle(node.parentElement).lineHeight) * (node.parentElement.currentCSSZoom ?? 1);
        const letter = range.getBoundingClientRect();
        return { ...places, text: at({ left: letter.left, top: letter.top + letter.height / 2 - line / 2 }) };
      }, text);

    const moved = [];
    const same = (found, wanted, name) => {
      if (found.some((value, index) => Math.abs(value - wanted[index]) > 1))
        moved.push(`${name}: ${wanted} → ${found}`);
    };
    const check = async ({ page, ui }, cases, view) => {
      for (const [width, size] of [
        [1700, 1],
        [1280, 1.3],
        [700, 1],
        [390, 1],
      ]) {
        await page.setViewportSize({ width, height: 860 });
        await page.evaluate((value) => document.documentElement.style.setProperty('--text-size', value), size);
        for (const [id, text] of cases) {
          const name = `${view}, line ${id}, ${width} wide`;
          await ui.closeRunMenu();
          await ui.row(id).hover();
          const closed = await placesOf(ui.row(id), text);
          const hasChoices = closed.pencil === undefined;
          await (hasChoices ? ui.button('Edit this wording', ui.row(id)).first().click() : ui.act(id, 'Edit'));
          const open = await placesOf(ui.row(id), text);
          assert.equal(open.value, text, name);
          for (const part of Object.keys(closed)) same(open[part], closed[part], `${name}, ${part}`);
          // The same button closes it, without what was typed.
          await ui.row(id).locator('textarea').fill('not kept');
          await (hasChoices ? page.keyboard.press('Escape') : ui.act(id, 'Edit'));
          await ui.row(id).locator('textarea').waitFor({ state: 'detached' });
          const after = await placesOf(ui.row(id), text);
          for (const part of Object.keys(closed)) same(after[part], closed[part], `${name}, closed again, ${part}`);
        }
      }
    };
    await check(
      { page: untouched, ui: before },
      [
        [1, texts[0]],
        [4, 'short'],
      ],
      'untouched',
    );
    const results = [
      [1, `hello ${long}`],
      [2, long],
      [3, 'to'],
      [5, texts[4]],
    ];
    await check(proofread, results, 'proofread');
    await check(
      translated,
      [
        [1, `fr ${texts[0]}`],
        [2, long],
        [4, 'fr short'],
      ],
      'translated',
    );
    await proofread.ui.filter(/^All/, /Result/);
    await check(proofread, results, 'result');
    assert.deepEqual(moved, []);
    assert.deepEqual(proofread.page.problems, []);
  });
  it('puts the kind of a change over the result wherever there are two columns', async () => {
    const texts = ['tree new bee, is that so?', 'helo there and more, right?', 'fine'];
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(texts)) });
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ id, text }) =>
      id === 1 ? 'tree new bee is that so' : id === 2 ? 'hello there and more right' : text,
    );
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    await ui.closeRunMenu();
    for (const width of [1700, 1280, 900, 700, 639, 600, 560, 520, 480, 420]) {
      await page.setViewportSize({ width, height: 860 });
      for (const id of [1, 2]) {
        await ui.row(id).hover();
        const { labels, time, result } = await ui.row(id).evaluate((row) => {
          const head = row.querySelector('.text-l7');
          const [times, kinds] = head.children;
          const shown = [...row.querySelectorAll('.line-text')].filter((item) => item.offsetWidth > 0);
          return {
            labels: [...kinds.children].map((item) => item.getBoundingClientRect().toJSON()),
            time: times.lastElementChild.getBoundingClientRect().toJSON(),
            result: shown.at(-1).getBoundingClientRect().toJSON(),
          };
        });
        const name = `line ${id}, ${width} wide`;
        assert.equal(labels.length, id, name);
        assert.ok(labels[0].left >= time.right + 6, `${name}: the label touches the time`);
        assert.ok(labels.at(-1).right <= result.right + 1, `${name}: the label is cut`);
        // On a phone there is one column, so the label follows the time. In the narrowest two columns the time is wider
        // than one, and moves the label along a little.
        const away = labels[0].left - result.left;
        if (width >= 520) assert.ok(Math.abs(away) <= 1, `${name}: ${away}`);
        else if (width >= 480) assert.ok(away >= -1 && away <= 14, `${name}: ${away}`);
      }
    }
    assert.deepEqual(page.problems, []);
  });
  it('lines the label up with the ground of the choices, and their text with the results of other lines', async () => {
    const long = 'there was so much more to say about it that nobody in the room could keep up with all of it at once';
    const texts = [`helo ${long}`, 'for the visa', 'he goes at noon', 'fine'];
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(texts)) });
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ id, text }) =>
      id === 1
        ? `hello ${long}`
        : id === 2
          ? { text, check: { reason: 'Why 2?', options: ['for the interview', 'for the view'] } }
          : id === 3
            ? { text: 'he went at noon', check: { reason: 'Why 3?', options: ['he goes at one'] } }
            : text,
    );
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    await ui.closeRunMenu();
    /** Left edge and middle of the first letter that shows of a text. */
    const letter = (locator) =>
      locator.evaluate((element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node.parentElement.closest('.sr-only, kbd') || !node.data.trim()) node = walker.nextNode();
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, 1);
        const { left, top, height } = range.getBoundingClientRect();
        return { left, middle: top + height / 2 };
      });
    const near = (one, other, name) => assert.ok(Math.abs(one - other) <= 1.5, `${name}: ${one}, ${other}`);
    for (const [width, size] of [
      [1700, 1],
      [1280, 1.3],
      [900, 1],
      [700, 1],
      [390, 1],
    ]) {
      await page.setViewportSize({ width, height: 860 });
      await page.evaluate((value) => document.documentElement.style.setProperty('--text-size', value), size);
      const result = await letter(ui.row(1).locator('ins').first());
      for (const id of [2, 3]) {
        const name = `line ${id}, ${width} wide`;
        const group = ui.row(id).getByRole('group');
        const label = await group.getByText('Alternative', { exact: true }).first().boundingBox();
        const choices = await group.locator('[data-choice]').all();
        assert.equal(choices.length, 3);
        assert.deepEqual(await group.locator('kbd').allInnerTexts(), ['1', '2', '3']);
        const letters = await Promise.all(choices.map(letter));
        for (const { left } of letters) near(left, letters[0].left, `${name}, texts`);
        const box = await choices[0].boundingBox();
        near(label.x, box.x, `${name}, label and ground`);
        const checkbox = await ui.row(id).locator('button').first().boundingBox();
        assert.ok(box.x >= checkbox.x + checkbox.width - 8, `${name}: the checkbox is too close`);
        // With less room, a row with more buttons has narrower columns.
        if (width >= 1100) near(letters[0].left, result.left, `${name}, text and result`);
        if (width >= 900) {
          const original = await letter(ui.row(id).locator('.line-text').first());
          near(letters[0].middle, original.middle, `${name}, text and original`);
        }
        // Its text and its number stay where they are while a wording is edited.
        await ui.row(id).hover();
        await ui.button('Edit this wording', ui.row(id)).first().click();
        const field = ui.row(id).locator('textarea');
        await field.waitFor();
        await listSettled(page);
        const [{ x, y }, number] = await Promise.all([field.boundingBox(), group.locator('kbd').first().boundingBox()]);
        near(x + 9 * size, letters[0].left, `${name}, field`);
        near(y, box.y, `${name}, top of the field`);
        await page.keyboard.press('Escape');
        await field.waitFor({ state: 'detached' });
        await listSettled(page);
        assert.ok(number.x + 7 <= x, `${name}: the number touches the field`);
        near(number.y, (await group.locator('kbd').first().boundingBox()).y, `${name}, number`);
      }
    }
    // In the list of lines to review, the line before stands over the original, and can be opened to its full length.
    await ui.filter(/^Needs review/);
    // The strip above the list opens and moves it, while the two sides are measured one after the other.
    await until('the strip to open', () =>
      page.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
        const folds = [...document.querySelectorAll('main [data-fold]')];
        return !folds.some((fold) => fold.getAnimations({ subtree: true }).length);
      }),
    );
    for (const [width, size] of [
      [1700, 1],
      [1280, 1.3],
      [900, 1],
      [500, 1],
    ]) {
      await page.setViewportSize({ width, height: 860 });
      await page.evaluate((value) => document.documentElement.style.setProperty('--text-size', value), size);
      for (const id of [2, 3]) {
        const row = ui.row(id);
        const original = row.locator('.line-text', { hasText: texts[id - 1] }).first();
        const first = row.locator('[data-choice]').first();
        const level = async (name) =>
          near((await letter(original)).middle, (await letter(first)).middle, `line ${id}, ${width} wide, ${name}`);
        await level('text and original');
        const [context, ground] = await Promise.all([
          row.locator('.line-text').first().locator('> *').boundingBox(),
          first.boundingBox(),
        ]);
        assert.ok(context.x + context.width + 8 <= ground.x, `line ${id}, ${width} wide: too close to the choices`);
        const more = row.locator('button[aria-expanded="false"]').first();
        if (await more.count()) {
          await more.click();
          await until('the line before to open', () => row.evaluate((item) => !item.querySelector('[data-resizing]')));
          await level('with all of the line before');
          await row.locator('button[aria-expanded="true"]').first().click();
          await until('the line before to close', () => row.evaluate((item) => !item.querySelector('[data-resizing]')));
        }
        await row.locator('button').first().focus();
        await page.keyboard.press('e');
        const field = row.locator('textarea');
        await field.waitFor();
        await listSettled(page);
        const { y, height } = await field.boundingBox();
        near(y + height / 2, (await letter(id === 2 ? first : original)).middle, `line ${id}, ${width} wide, field`);
        await page.keyboard.press('Escape');
        await field.waitFor({ state: 'detached' });
        await listSettled(page);
        await until('the focus', () => row.evaluate((item) => item.contains(document.activeElement)));
      }
    }
    assert.deepEqual(page.problems, []);
  });
  it('shows one kind of change, and undoes and reapplies all of it', async () => {
    const { ai, page, ui } = await start();
    await ui.filter(/^Changed/);
    assert.deepEqual(await ui.ids(), [1, 6]);
    await ui.filter(/^Changed/, /^Punctuation/);
    assert.deepEqual(await ui.ids(), [6]);
    await ui.button('Undo these 1').click();
    await until('the undo', async () => (await ai.texts({ from: 6 }))[0] === 'six.');
    await ui.button('Apply these 1 again').click();
    await until('the redo', async () => (await ai.texts({ from: 6 }))[0] === 'six');
    await ui.button('Undo these 1').click();
    await ui.filter(/^Punctuation/, /^Undone/);
    assert.deepEqual(await ui.ids(), [6]);
    await page
      .getByRole('group', { name: 'What the list shows' })
      .getByRole('button', { name: 'All', exact: true })
      .click();
    assert.equal((await ui.ids()).length, 6);
  });
  it('settles open questions with a click, a key, an own wording, and takes them back', async () => {
    const { ai, page, ui } = await start();
    const waiting = async () => (await ai.state()).waitingForDecision;
    await ui.filter(/^Needs review/);
    assert.deepEqual(await ui.ids(), [3, 4]);
    const shown = await ui.row(3).innerText();
    assert.match(shown, /Why 3\?/);
    assert.match(shown, /he said it/, 'the line before');
    await ui.row(3).locator('[data-choice]').filter({ hasText: 'A' }).first().click();
    await until('the click', async () => (await ai.texts({ from: 3, to: 3 }))[0] === 'too A');
    assert.deepEqual(await waiting(), [4]);
    await ui.button('Undo last').click();
    await until('the undo', async () => (await waiting()).length === 2);
    await ui.row(3).locator('button').first().focus();
    await page.keyboard.press('2');
    await until('the key', async () => (await waiting()).length === 1);
    assert.match((await ai.texts({ from: 3, to: 3 }))[0], /^too [AB]$/);
    await ui.button('Edit this wording', ui.row(4)).first().click();
    await ui.row(4).locator('textarea').fill('my own');
    await ui.button(/^Save/, ui.row(4)).click();
    await until('the wording', async () => (await ai.texts({ from: 4, to: 4 }))[0] === 'my own');
    assert.deepEqual(await waiting(), []);
    await page.getByText('Nothing left to review.').waitFor();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await until('the undo by key', async () => (await waiting()).length === 1);
  });
  it('edits any of the choices, or starts from the original', async () => {
    const texts = ['for the visa', 'he goes at noon', 'fine too'];
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(texts)) });
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ id, text }) =>
      id === 2
        ? { text: 'he went at noon', check: { reason: 'Why 2?', options: ['he goes at one'] } }
        : { text, check: { reason: `Why ${id}?`, options: [`${text} A`, `${text} B`] } },
    );
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    await ui.filter(/^Needs review/);
    await page.mouse.move(5, 5);
    const waiting = async () => (await ai.state()).waitingForDecision;
    const textOf = async (id) => (await ai.texts({ from: id, to: id }))[0];
    const field = (id) => ui.row(id).locator('textarea');
    // One for each, without pointing at them, and none for the whole line.
    for (const id of [1, 2, 3]) {
      assert.equal(await ui.button('Edit', ui.row(id)).count(), 0);
      const pencils = ui.row(id).getByRole('button', { name: /^(Edit this wording|Start from the original)$/ });
      assert.equal(await pencils.count(), 3);
      for (const pencil of await pencils.all())
        assert.equal(await pencil.evaluate((item) => getComputedStyle(item).opacity), '1');
    }
    await ui.button('Edit this wording', ui.row(1)).nth(1).click();
    assert.equal(await field(1).inputValue(), 'for the visa B');
    await page.keyboard.press('Escape');
    assert.deepEqual(await waiting(), [1, 2, 3]);

    // The AI has changed this line, so the original is not what it says now. New times do not lose the wording.
    await ui.button('Start from the original', ui.row(2)).click();
    assert.equal(await field(2).inputValue(), texts[1]);
    await ui.row(2).getByLabel('End', { exact: true }).fill(stamp(3.5));
    await ui.button(/^Save/, ui.row(2)).click();
    await until('the original', async () => (await textOf(2)) === texts[1]);
    assert.deepEqual(await waiting(), [1, 3]);

    // By key: Shift and the number edit, the number alone picks.
    await ui.row(3).locator('button').first().focus();
    await page.keyboard.press('Shift+Digit3');
    assert.equal(await field(3).inputValue(), texts[2]);
    await field(3).fill('fine two');
    await ui.button(/^Save/, ui.row(3)).click();
    await until('the change', async () => (await textOf(3)) === 'fine two');
    await ui.row(1).locator('button').first().focus();
    await page.keyboard.press('Shift+Digit1');
    assert.equal(await field(1).inputValue(), 'for the visa A');
    await ui.button('Delete line', ui.row(1)).click();
    await until('the deletion', async () => (await ai.state()).deleted.includes(1));
    assert.deepEqual(await waiting(), []);
    assert.deepEqual(page.problems, []);
  });
  it('searches by text, number and time', async () => {
    const { page, ui } = await start();
    await ui.button('Search').click();
    const field = page.getByPlaceholder(/Search by text/);
    for (const [query, ids] of [
      ['HELLO', [1]],
      ['helo', [1]],
      ['#4', [4]],
      ['00:00:08', [5]],
      ['nothing', []],
    ]) {
      await field.fill(query);
      await until(`the lines for ${query}`, async () => JSON.stringify(await ui.ids()) === JSON.stringify(ids));
    }
    await page.getByText('No matching lines.').waitFor();
  });
  it('shows the result and the original alone', async () => {
    const { page, ui } = await start();
    await ui.edit(5, '');
    await ui.act(6, 'Edit');
    await ui.button('Delete line', ui.row(6)).click();
    await ui.filter('All', 'Result');
    await page.getByText(/As it will be saved: 5 lines/).waitFor();
    await ui.row(1).getByText('hello there').waitFor();
    await ui.filter('Result', 'Original');
    await page.getByText(/The original: 6 lines/).waitFor();
    await ui.row(1).getByText('helo um there').waitFor();
  });
  it('tells the AI which lines are selected', async () => {
    const { ai, page, ui } = await start();
    await ui.button('Select line #2').click();
    await ui.button('Select line #4').click();
    await page.getByText('2 lines', { exact: true }).waitFor();
    await until('the selection', async () => (await ai.state()).selectedIds.join() === '2,4');
    assert.deepEqual(
      (await ai.state()).selected.map(({ id }) => id),
      [2, 4],
    );
    // Nothing covers the list for it.
    assert.equal(await page.locator('main [role="status"] [data-tone]').count(), 0);
    await page.locator('header input[type="checkbox"]').press('Space');
    await page
      .locator('label')
      .filter({ has: page.getByRole('checkbox', { name: 'All' }) })
      .click();
    await until('all lines', async () => (await ai.state()).selectedIds.length === 6);
  });
  it('shows in the box above the list whether some or all lines are selected', async () => {
    const { page, ui } = await start();
    const box = page.locator('header input[type="checkbox"]');
    const press = () =>
      page
        .locator('header label')
        .filter({ has: page.locator('input[type="checkbox"]') })
        .click();
    const is = (what) =>
      until(what, () =>
        box.evaluate(
          (element, what) =>
            (element.indeterminate ? 'some' : element.checked ? 'all' : 'none') === what &&
            // What is drawn: a line for some, a check mark for all.
            [...element.nextElementSibling.children].map(({ tagName }) => tagName.toLowerCase()).join() ===
              { some: 'span', all: 'svg', none: '' }[what],
          what,
        ),
      );
    await ui.closeRunMenu();
    await is('none');
    await ui.button('Select line #2').click();
    await is('some');
    // With a selection it clears it, and without one it selects all.
    await press();
    await is('none');
    await press();
    await is('all');
    await ui.button('Deselect line #3').click();
    await is('some');
    await ui.button('Select line #3').click();
    await is('all');
    // By keyboard too.
    await box.press('Space');
    await is('none');

    // The menu next to it: all, none, and the other lines.
    const choose = async (name) => {
      await ui.button('Selection actions').click();
      await page.getByRole('menuitem', { name, exact: true }).click();
      await page.getByRole('menu').waitFor({ state: 'detached' });
    };
    const said = page.locator('header [role="status"]');
    await choose('All');
    await is('all');
    await choose('None');
    await is('none');
    await ui.button('Select line #1').click();
    await ui.button('Select line #2').click();
    await choose('Invert selection');
    await said.getByText('Lines 3–6').waitFor();
    await is('some');
    // By keyboard, with the focus back on the arrow.
    await ui.button('Selection actions').press('Enter');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await said.getByText('Lines 1–2').waitFor();
    await until('the focus on the arrow', () =>
      page.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Selection actions'),
    );
    assert.deepEqual(page.problems, []);
  });
  it('has only the selected lines done with the arrow, and says so in its button and its menu', async () => {
    const { ai, page, ui } = await start();
    const before = await ai.texts();
    await ui.edit(5, 'typed by hand');
    const { watch: command } = await ai.call('open_editor');
    const watcher = watch(command);
    await wait(700);
    const menuButton = page.locator('header button[aria-haspopup="dialog"][aria-expanded]').last();
    // It shows only the number, and a screen reader hears all of it.
    const says = (name) =>
      until(name, async () => {
        const [heard, shown] = await menuButton.locator('> span').allInnerTexts();
        return heard === name && shown.trim() === name.replace(/ lines?$/, '');
      });
    const scope = page.locator('#start-scope');
    await says('Proofread');
    await ui.openRunMenu();
    assert.equal(await scope.innerText(), 'All lines');
    // Opened with the mouse, no choice is marked, also not after a key such as the one for a screenshot.
    const panel = page.locator('[aria-labelledby="start-title"]');
    await until('the focus in the menu', () => panel.evaluate((item) => item === document.activeElement));
    await page.keyboard.press('Shift');
    const ring = await panel.evaluate((item) => {
      const { outlineStyle, outlineColor } = getComputedStyle(item);
      return { outlineStyle, outlineColor };
    });
    assert.ok(ring.outlineStyle === 'none' || ring.outlineColor === 'rgba(0, 0, 0, 0)', JSON.stringify(ring));
    await ui.closeRunMenu();
    await ui.button('Select line #5').click();
    await says('Proofread 1 line');
    await ui.button('Select line #6').click();
    await says('Proofread 2 lines');

    // One of them was edited by hand, so the first press only opens the menu, which says what becomes of it.
    await ui.button('Start proofreading · Lines 5–6').click();
    await page.getByText('Lines you edited are done again too.').waitFor();
    assert.equal((await ai.state()).startAsked, undefined);
    assert.equal(await scope.innerText(), 'Lines 5–6');

    await ui.button('Start proofreading · Lines 5–6').click();
    assert.match(await watcher.message(), /only these proofread \(2 in all\)/);
    const run = await ai.call('continue_run');
    assert.equal(run.first, undefined);
    assert.deepEqual(
      run.next.lines.map(({ id }) => id),
      [5, 6],
    );
    assert.equal(run.next.lines[0].text, 'typed by hand');
    await ai.work(run.next, ({ id }) => `again ${id}`);
    await says('Proofread 2 lines');
    assert.deepEqual(await ai.texts(), [...before.slice(0, 4), 'again 5', 'again 6']);

    // A deleted line is left out, and the button, the menu and its remark agree on the number.
    await ai.call('edit_lines', { edits: [{ id: 3, deleted: true }] });
    for (const id of [1, 3]) await ui.button(`Select line #${id}`).click();
    await says('Proofread 3 lines');
    await ui.openRunMenu();
    assert.equal(await scope.innerText(), '3 lines');
    await page.getByText('Selected lines left out, deleted or without an original: 1.').waitFor();
    await ui.closeRunMenu();

    // Those that a filter keeps out of the list are done too, which the menu says.
    await ui.button('Search').click();
    await page.getByPlaceholder(/Search by text/).fill('he said');
    await ui.openRunMenu();
    await page.getByText(/^\d of them are not in this list\.$/).waitFor();
    await ui.closeRunMenu();
    await page.getByPlaceholder(/Search by text/).press('Escape');
    // The search gives the focus back a moment later, which would take the next key along.
    await until('the focus back', () => ui.button('Search').evaluate((item) => item === document.activeElement));

    await page.locator('header input[type="checkbox"]').press('Space');
    await says('Proofread');
    assert.deepEqual(page.problems, []);
  });
  it('goes on with the selected lines after a stop, or starts with others', async () => {
    const { ai, page, ui } = await start();
    const next = async () => {
      await until('the request', async () => (await ai.state()).continueAsked);
      return (await ai.call('continue_run')).next.lines.map(({ id }) => id);
    };
    await ui.closeRunMenu();
    await ui.button('Select line #1').click();
    await ui.button('Select line #2').click();
    // Nothing of it is by hand, so it starts at once.
    await ui.button('Start proofreading · Lines 1–2').click();
    assert.deepEqual(await next(), [1, 2]);
    await ai.call('submit_lines', { lines: [{ id: 1, text: 'one' }] });
    await ui.button('Stop').click();
    await ui.button('Continue').click();
    assert.deepEqual(await next(), [2]);
    await ui.button('Stop').click();
    await ui.button('Continue').waitFor();
    await ui.button('Select line #3').click();
    await ui.button('Start proofreading · Lines 1–3').click();
    assert.deepEqual(await next(), [1, 2, 3]);
    assert.deepEqual(page.problems, []);
  });
  it('starts nothing when the plugin was updated since the session began', async () => {
    const folder = path.join(newFolder(), 'dist');
    cpSync(path.dirname(SERVER), folder, { recursive: true });
    const server = path.join(folder, path.basename(SERVER));
    const ai = await startAi({ server });
    await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(LINES)) });
    const page = await newPage();
    await page.goto((await ai.call('open_editor', { browser: 'built-in' })).url);
    const ui = uiOf(page);
    await ui.row(2).waitFor();
    await ui.closeRunMenu();
    await ui.button('Select line #2').click();
    appendFileSync(server, '\n// An update.');
    await ui.button('Start proofreading · Line 2').click();
    await page.getByText(/The plugin was updated/).waitFor();
    assert.ok(!(await ai.state()).continueAsked);
    // The version that runs is there again.
    cpSync(SERVER, server);
    await ui.button('Start proofreading · Line 2').click();
    await until('the start', async () => (await ai.state()).continueAsked);
    assert.deepEqual(
      (await ai.call('continue_run')).next.lines.map(({ id }) => id),
      [2],
    );
  });
  it('goes to the selected lines group by group, and takes back an undo of all of them', async () => {
    const { ai, page, ui } = await start();
    await ui.edit(2, 'typed by hand');
    const before = await until('the edit', async () => {
      const texts = await ai.texts();
      return texts[1] === 'typed by hand' && texts;
    });
    await ui.button('Select line #1').click();
    await ui.button('Select line #2').click();
    await ui.button('Select line #6').click();
    const item = (name) => page.getByRole('menuitem', { name, exact: true });
    const choose = async (name) => {
      await ui.button('Selection actions').click();
      await item(name).click();
      await page.getByRole('menu').waitFor({ state: 'detached' });
    };
    await choose('Use the original');
    const undone = await until('the original', async () => {
      const texts = await ai.texts();
      return texts[1] !== 'typed by hand' && texts;
    });
    assert.notEqual(undone[0], before[0]);
    await choose('Restore');
    await until('what was there', async () => (await ai.texts()).join('|') === before.join('|'));

    // Another selection forgets the undo.
    await choose('Use the original');
    await ui.button('Deselect line #6').click();
    await ui.button('Selection actions').click();
    assert.ok(await item('Use the original').isDisabled());
    assert.equal(await item('Restore').count(), 0);
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'detached' });

    await ui.button('Select line #6').click();
    await page.setViewportSize({ width: 1000, height: 420 });
    const isInView = (id) =>
      ui.row(id).evaluate((row) => {
        const list = row.closest('.line-list').parentElement.getBoundingClientRect();
        const { top, bottom } = row.getBoundingClientRect();
        return top >= list.top && bottom <= list.bottom;
      });
    // The menu names them, and a press on that goes there.
    await ui.openRunMenu();
    const place = page.locator('#start-scope');
    assert.equal(await place.innerText(), '3 lines');
    for (const id of [1, 6, 1]) {
      await place.click();
      await until(`line ${id}`, () => isInView(id));
    }
    // In a narrow window the menu would cover them, so it closes.
    await page.setViewportSize({ width: 420, height: 420 });
    await place.click();
    await page.locator('[aria-labelledby="start-title"]').waitFor({ state: 'detached' });
    await until('line 6', () => isInView(6));
  });
  it('changes the times of a line where its text is edited, and goes back to those of the file', async () => {
    const { ai, page, ui, file } = await start();
    const lineOf = async (id) => (await ai.call('get_lines', { from: id, to: id })).lines[0];
    const times = async (id) => (await lineOf(id)).time;
    const before = await lineOf(2);
    const field = (id, name) => ui.row(id).getByLabel(name, { exact: true });

    // Only the pencil opens them.
    await ui
      .row(2)
      .getByText(/00:00:02,000 →/)
      .click();
    assert.equal(await field(2, 'Start').count(), 0);
    await ui.act(2, 'Edit');
    await field(2, 'End').fill('nonsense');
    await ui
      .row(2)
      .getByText(/Times are written like/)
      .waitFor();
    assert.ok(await ui.button(/^Save/, ui.row(2)).isDisabled());
    await field(2, 'End').press('Escape');
    await field(2, 'End').waitFor({ state: 'detached' });
    assert.equal(await times(2), before.time);

    await ui.act(2, 'Edit');
    await field(2, 'Start').fill(stamp(2.3));
    await field(2, 'Start').press('ArrowUp');
    await field(2, 'End').fill(stamp(3.5));
    await field(2, 'End').press('Enter');
    await until('the times', async () => (await times(2)) === `${stamp(2.4)} --> ${stamp(3.5)}`);
    assert.match(await ui.row(2).innerText(), /00:00:02,400 → 00:00:03,500/);
    // The text was left alone, and counts as such.
    assert.equal((await lineOf(2)).userEdited, before.userEdited);

    // Text and times go together, also when the user goes on to another line or saves the file.
    await ui.act(5, 'Edit');
    await field(5, 'End').fill(stamp(9.5));
    await ui.row(5).locator('textarea').fill('both');
    await ui.act(6, 'Edit');
    await until('the other line', async () => (await times(5)).endsWith(stamp(9.5)));
    assert.equal((await ai.texts({ from: 5, to: 5 }))[0], 'both');
    await field(6, 'End').fill(stamp(12.5));
    await ui.save();
    const saved = readdirSync(path.dirname(file)).find((name) => name !== 'talk.srt');
    const content = read(path.join(path.dirname(file), saved));
    for (const [from, to] of [
      [2.4, 3.5],
      [8, 9.5],
      [10, 12.5],
    ])
      assert.ok(content.includes(`${stamp(from)} --> ${stamp(to)}`), content);

    await ui.act(2, 'Edit');
    await ui.button('Use the times of the file', ui.row(2)).click();
    await ui.button(/^Save/, ui.row(2)).click();
    await until('the times of the file', async () => (await times(2)) === before.time);
    assert.deepEqual(page.problems, []);
  });
  it('adds a line, changes it and takes it out', async () => {
    const { ai, page, ui } = await start();
    await ui.act(2, 'Add a line below');
    const form = page.locator('[data-insert-row]');
    await form.getByPlaceholder('What the file misses here').fill('missed');
    assert.equal(await form.getByLabel('Start', { exact: true }).inputValue(), stamp(4));
    await form.getByLabel('End', { exact: true }).fill('nonsense');
    await form.getByText(/Times are written like/).waitFor();
    await form.getByLabel('End', { exact: true }).fill(stamp(3));
    await form.getByText(/has to end after it starts/).waitFor();
    await form.getByLabel('End', { exact: true }).fill(stamp(5));
    await form.getByText(/shares time with a line/).waitFor();
    await ui.button(/^Add/, form).click();
    const added = await until('the line', async () => (await ai.lines({ search: 'missed' }))[0]);
    // Line 3 starts at the same time, and what was added goes after it.
    await until('its place', async () => (await ui.ids()).join() === `1,2,3,${added.id},4,5,6`);
    const { path: saved } = await ai.call('save_subtitles');
    assert.match(read(saved), /\n4\n00:00:04,000 --> 00:00:05,000\nmissed\n\n5\n/);
    await ui.act(added.id, 'Edit');
    await form.getByPlaceholder('What the file misses here').fill('found');
    await ui.button(/^Save/, form).click();
    await until('the change', async () => (await ai.lines({ search: 'found' })).length === 1);
    await ui.act(added.id, 'Remove this line');
    await until('the removal', async () => (await ai.lines()).length === 6);
    await wait(100);
    await ui.button('Select line #2').focus();
    // Closed again, the form gives the keyboard to the line above it.
    for (const [key, start, above] of [
      ['i', 4, 2],
      ['Shift+I', 1.5, 1],
    ]) {
      await page.keyboard.press(key);
      assert.equal(await form.getByLabel('Start', { exact: true }).inputValue(), stamp(start), key);
      await page.keyboard.press('Escape');
      await form.waitFor({ state: 'hidden' });
      await until('the focus', () => ui.row(above).evaluate((item) => item.contains(document.activeElement)));
    }
  });
  it('shows the buttons of a line only while it is pointed at, edited or reached with the keyboard', async () => {
    const { page, ui } = await start();
    const form = page.locator('[data-insert-row]');
    const isShown = async (id, wanted) =>
      until(`the buttons of line ${id} to be ${wanted ? 'shown' : 'hidden'}`, () =>
        ui
          .button('Add a line below', ui.row(id))
          .evaluate((item, value) => getComputedStyle(item.parentElement).opacity === value, wanted ? '1' : '0'),
      );
    const away = () => page.mouse.move(640, 5);
    for (const typed of ['', 'typed']) {
      await ui.act(2, 'Add a line below');
      if (typed) await form.locator('textarea').pressSequentially(typed);
      await ui.button(/^Cancel/, form).click();
      // The line has the focus again, but nobody points at it.
      await until('the focus', () => ui.row(2).evaluate((item) => item.contains(document.activeElement)));
      await away();
      await isShown(2, false);
    }
    await page.keyboard.press('ArrowDown');
    await isShown(3, true);
    await ui.act(5, 'Edit');
    await away();
    await isShown(5, true);
    await isShown(3, false);
  });
  it('has no errors in the console, also on a phone width', async () => {
    const { page, ui } = await start();
    await page.setViewportSize({ width: 375, height: 760 });
    await ui.filter(/^Needs review/);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 375, `the page is ${width} wide`);
    for (const name of ['Save file', 'Open subtitles', 'Search', 'Link video'])
      assert.ok(await ui.button(name).first().isVisible(), name);
    assert.deepEqual(page.problems, []);
  });
});

describe('Editor: files', () => {
  it('fills the button for what comes next: first the start, then the save button until all is saved', async () => {
    const [solid, white, light] = ['rgb(50, 205, 50)', 'rgb(255, 255, 255)', 'rgb(220, 252, 231)'];
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(['helo', 'fine', 'godo'])) });
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    await ui.closeRunMenu();
    const run = page.locator('header').getByRole('button', { name: /^(Start|Continue|Stop)/ });
    const save = ui.button('Save file');
    const groundOf = (button) => button.evaluate((item) => getComputedStyle(item).backgroundColor);
    const shows = async (name, start, saving) => {
      await page.mouse.move(5, 700);
      await until(`${name}: ${start}, ${saving}`, async () => {
        const grounds = [await groundOf(run), await groundOf(save)];
        return (start === null || grounds[0] === start) && grounds[1] === saving;
      });
    };
    await shows('just opened', solid, white);
    // It can be pressed all the same, and shows it.
    assert.ok(await save.isEnabled());
    await save.hover();
    await until('the pointer', async () => (await groundOf(save)) === solid);
    const { next } = await ai.call('start_run', { mode: 'proofread' });
    await shows('no result yet', null, white);
    await ai.work(next, ({ text }) => text.replace('helo', 'hello').replace('godo', 'good'));
    await shows('all done', light, solid);
    await ui.save();
    await shows('saved', light, white);
    await ui.edit(2, 'fine too');
    await shows('changed', light, solid);
    await ui.edit(2, 'fine');
    await shows('changed back', light, white);
    // Another task has all of its lines left.
    await ui.openRunMenu();
    await ui.panel().getByText('Translate').click();
    await ui.closeRunMenu();
    await shows('another task', solid, white);
    assert.deepEqual(page.problems, []);
  });
  it('has the button that opens a file before its name, in line with the boxes and the corner of the list', async () => {
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(['one', 'two', 'three'])) });
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    await ui.closeRunMenu();
    const open = ui.button('Open subtitles');
    // It has a ground only when it is pointed at.
    const ground = () => open.evaluate((item) => getComputedStyle(item).backgroundColor);
    await page.mouse.move(5, 700);
    await until('no ground', async () => (await ground()) === 'rgba(0, 0, 0, 0)');
    await open.hover();
    await until('the ground', async () => (await ground()) === 'rgb(255, 255, 255)');
    for (const width of [375, 520, 800, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const at = await page.evaluate(() => {
        const middle = (element) => {
          const { left, top, width, height } = element.getBoundingClientRect();
          return [left + width / 2, top + height / 2];
        };
        const main = document.querySelector('main');
        const open = document.querySelector('header button[aria-label="Open subtitles"]');
        const box = open.getBoundingClientRect();
        const save = document.querySelector('header button[aria-label="Save file"]').getBoundingClientRect();
        const all = document.querySelector('header input[type=checkbox] + span');
        const left = (element) => element.getBoundingClientRect().left;
        return {
          size: [box.width, box.height, save.height],
          edges: [box.left, innerWidth - save.right],
          columns: [open, all, ...document.querySelectorAll('[data-cue-id] > button:first-child > span')].map(
            (element) => middle(element)[0],
          ),
          rows: [middle(open)[1], save.top + save.height / 2],
          corner: parseFloat(getComputedStyle(main).borderTopLeftRadius),
          first: middle(document.querySelector('[data-cue-id] > button > span'))[1] - main.getBoundingClientRect().top,
          names: [
            left(document.querySelector('header h1, header [role=heading]')),
            left(document.querySelector('header [role=group]')),
          ],
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      const near = (values) => Math.max(...values) - Math.min(...values) < 1;
      const where = `at ${width}: ${JSON.stringify(at)}`;
      assert.deepEqual(at.size, [36, 36, 36], where);
      assert.ok(at.columns.length > 4 && near([...at.columns, at.corner, 32]), `one column, and the corner ${where}`);
      assert.ok(near([at.first, 35]), `the first box is right under the centre of the corner ${where}`);
      assert.ok(near([...at.edges, 14]) && near([...at.rows, 32]) && near(at.names), where);
      assert.equal(at.overflow, 0, where);
      // One press is enough: the window of the system to choose a file opens.
      await Promise.all([page.waitForEvent('filechooser'), open.click()]);
    }
    assert.deepEqual(page.problems, []);
  });
  it('lines the buttons at the end of the header up, with short names in every language', async () => {
    const texts = Array.from({ length: 12 }, (_, index) => `line ${index}`);
    await Promise.all(
      ['en-US', 'zh-CN', 'zh-TW', 'fr-FR'].map(async (locale) => {
        const ai = await startAi();
        await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(texts)) });
        await ai.work((await ai.call('start_run', { mode: 'translate', target_language: 'de' })).next, () => 'x');
        const page = await openEditor(ai, { locale });
        await page.ui.row(1).waitFor();
        const widths = {};
        const check = async (state) => {
          for (const width of [400, 480, 580, 700, 1000, 1280]) {
            await page.setViewportSize({ width, height: 700 });
            await until('the width to stand still', () =>
              page.evaluate(() => !document.querySelector('header [data-resizing]')),
            );
            const at = await page.evaluate(() => {
              const middle = (range) => {
                const { left, right } = range.getBoundingClientRect();
                return (left + right) / 2;
              };
              const name = document.querySelector('header [data-name]');
              const words = document.createRange();
              words.selectNodeContents(name);
              const pill = name.closest('button').parentElement;
              const buttons = [...document.querySelectorAll('header button')].filter((item) => item.offsetWidth > 0);
              const above = buttons.filter((item) => item.getBoundingClientRect().bottom < 60);
              return {
                above: above.slice(-3).map(middle),
                below: [
                  middle(words),
                  middle(name.nextElementSibling),
                  middle(pill.lastElementChild.previousElementSibling),
                ],
                width: pill.offsetWidth,
                isCut: name.scrollWidth > name.clientWidth,
                overflow: document.documentElement.scrollWidth - innerWidth,
              };
            });
            const where = `${locale}, ${state}, at ${width}: ${JSON.stringify(at)}`;
            const near = (index) => Math.abs(at.above[index] - at.below[index]) <= 1;
            assert.equal(at.overflow, 0, where);
            assert.equal(at.isCut, false, where);
            assert.ok(at.width <= 200, where);
            // In a wide window both rows have one width instead.
            if (width < 1024) assert.ok(near(1) && near(2), where);
            if (width >= 480 && width < 1024 && state === 'done') assert.ok(near(0) && at.width === 162, where);
            widths[`${state} ${width}`] = at.width;
          }
        };
        await page.ui.closeRunMenu();
        await check('done');
        for (const id of [1, 2, 3]) await page.locator(`[data-cue-id="${id}"] button`).first().click();
        await check('selected');
        const next = await ai.call('start_run', { mode: 'translate', target_language: 'fr' });
        await page.locator('header [role=progressbar]').waitFor({ state: 'attached' });
        await check('running');
        assert.ok(next.next, 'a run is on');
        assert.deepEqual(page.problems, []);
      }),
    );
  });
  it('starts without a file, and opens one from the disk', async () => {
    const ai = await startAi();
    const { watch: command } = await ai.call('open_editor', { browser: 'built-in' });
    const page = await openEditor(ai);
    const watcher = watch(command);
    await page.getByText(/No subtitle file is open/).waitFor();
    assert.equal((await ai.state()).file, null);
    await page
      .locator('input[type=file][accept*=".srt"]')
      .first()
      .setInputFiles({ name: 'mine.srt', mimeType: '', buffer: Buffer.from(srt(['one', 'two'])) });
    await page.ui.row(1).waitFor();
    const state = await ai.state();
    assert.match(state.file, /mine\.srt$/);
    assert.ok(state.openedByUser && state.ask);
    watcher.kill();
  });
  it('takes subtitles that are dropped on the page', async () => {
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'a.srt', srt(['one'])) });
    const page = await openEditor(ai);
    await page.ui.row(1).waitFor();
    const dropped = await page.evaluateHandle(
      (content) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([content], 'dropped.srt'));
        return transfer;
      },
      srt(['x', 'y', 'z']),
    );
    for (const type of ['dragenter', 'dragover', 'drop'])
      await page.locator('main').dispatchEvent(type, { dataTransfer: dropped });
    await page.ui.row(3).waitFor();
    assert.match((await ai.state()).file, /dropped\.srt$/);
  });
  it('switches between the files of the folder and keeps the work of each', async () => {
    const folder = newFolder();
    const ai = await startAi();
    const [a, b] = [write(folder, 'a.srt', srt(['one', 'two'])), write(folder, 'b.srt', srt(['bee']))];
    await ai.call('open_subtitles', { path: a });
    const page = await openEditor(ai);
    const { ui } = page;
    const question = page.getByRole('alertdialog', { name: 'Open other subtitles?' });
    const press = () => ui.button('Open subtitles').click();
    const shows = (text) => until(text, async () => new RegExp(text).test(await ui.row(1).innerText()));
    await ui.edit(1, 'ONE');
    await until('the change', async () => (await ai.texts())[0] === 'ONE');
    const earlier = page.getByRole('alertdialog', { name: 'Continue your earlier work?' });
    const pick = async (file) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()]);
      await chooser.setFiles(file);
    };

    // Nothing is asked before the window of the system. Afterwards it says that the changes are kept.
    await pick(b);
    await shows('bee');
    await page.getByText('The progress of “a.srt” is kept').waitFor();
    assert.ok((await question.isHidden()) && (await earlier.isHidden()));
    assert.equal((await ai.state()).file, b);

    // That file has work from before, so the user decides whether to go on with it.
    await pick(a);
    await ui.button('Cancel', earlier).click();
    await earlier.waitFor({ state: 'hidden' });
    assert.equal((await ai.state()).file, b);
    await pick(a);
    await ui.button('Continue', earlier).click();
    await shows('ONE');
    assert.match(await page.title(), /^a\.srt/);

    // The AI is at work: it says how many lines are left. The AI looks at the file the user has opened before it goes on.
    assert.equal((await ai.state()).file, a);
    await ai.call('start_run', { mode: 'proofread' });
    await page.getByRole('progressbar').waitFor({ state: 'attached' });
    await pick(b);
    await question.getByText(/The AI is working\. Lines left: [12]\./).waitFor();
    assert.deepEqual(await question.getByRole('button').allInnerTexts(), ['Cancel', 'Stop and open']);
    await page.keyboard.press('Escape');
    await question.waitFor({ state: 'hidden' });
    // Going on with the open file does not stop the run.
    await pick(a);
    await earlier.getByText(/Starting over stops it/).waitFor();
    await ui.button('Continue', earlier).click();
    await earlier.waitFor({ state: 'hidden' });
    await page.getByRole('progressbar').waitFor({ state: 'attached' });
    assert.ok((await ai.state()).file === a);
    const dropped = await page.evaluateHandle(
      (content) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([content], 'b.srt'));
        return transfer;
      },
      srt(['bee']),
    );
    const drop = () => page.locator('main').dispatchEvent('drop', { dataTransfer: dropped });
    await drop();
    await ui.button('Cancel', question).click();
    await question.waitFor({ state: 'hidden' });
    assert.equal((await ai.state()).file, a);
    await drop();
    await ui.button('Stop and open', question).click();
    await shows('bee');
    assert.deepEqual(page.problems, []);
  });
  it('asks once whether to continue or start over, and takes a restart back', async () => {
    const folder = newFolder();
    const ai = await startAi();
    const [a, b] = [write(folder, 'a.srt', srt(['one', 'two'])), write(folder, 'b.srt', srt(['bee']))];
    await ai.call('open_subtitles', { path: a });
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ({ text }) => text.toUpperCase());
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    const question = page.getByRole('alertdialog');
    const open = async (file) => page.locator('input[type=file][accept*=".srt"]').first().setInputFiles(file);
    const shows = (text) => until(text, async () => (await ui.row(1).innerText()).includes(text));
    const undo = page.getByRole('status').getByRole('button', { name: 'Undo', exact: true });

    // The open file itself, with work that is not saved.
    await open(a);
    await question.getByText('Lines done: 2 of 2.').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Continue');
    assert.deepEqual(await question.getByRole('button').allInnerTexts(), ['Cancel', 'Start over', 'Continue']);
    await page.keyboard.press('Enter');
    await question.waitFor({ state: 'hidden' });
    assert.deepEqual(await ai.texts(), ['ONE', 'TWO']);

    await open(a);
    await ui.button('Start over', question).click();
    await undo.waitFor();
    await question.waitFor({ state: 'hidden' });
    assert.ok(!(await ui.row(1).innerText()).includes('ONE'));
    // The menu for the first run would cover it.
    assert.equal(await ui.isRunMenuOpen(), false);
    if (shots) await page.screenshot({ path: path.join(shots, 'restarted.png') });
    // The offer outlives a reload.
    await page.reload();
    await undo.click();
    await shows('ONE');
    await ai.state();
    assert.deepEqual(await ai.texts(), ['ONE', 'TWO']);

    // From another file, whose changes are not saved: still one question.
    await open(b);
    await shows('bee');
    await ui.edit(1, 'BEE');
    await until('the change', async () => (await ai.state()) && (await ai.texts())[0] === 'BEE');
    await open(a);
    await question.getByText('The progress of “b.srt” is kept').waitFor();
    if (shots) {
      await settled(question);
      await page.screenshot({ path: path.join(shots, 'question.png') });
      await page.setViewportSize({ width: 340, height: 700 });
      await page.screenshot({ path: path.join(shots, 'question-narrow.png') });
      await page.setViewportSize({ width: 1280, height: 860 });
    }
    await ui.button('Start over', question).click();
    await undo.waitFor();
    // Once something is done, it cannot be taken back.
    await ui.edit(1, 'new');
    await undo.waitFor({ state: 'hidden' });
    await ai.state();
    await until('the new work', async () => (await ai.texts())[0] === 'new');
    assert.deepEqual(page.problems, []);
  });
  it('asks to save before the task is switched, and keeps the work either way', async () => {
    const folder = newFolder();
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(folder, 'talk.srt', srt(['helo', 'two', 'three'])) });
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    const chosen = () => ui.panel().locator('input:checked').inputValue();
    const pick = async (task) => {
      await ui.openRunMenu();
      await ui.panel().getByText(task, { exact: true }).click();
    };
    const toTranslation = page.getByRole('alertdialog', { name: 'Switch to translation?' });
    const toProofread = page.getByRole('alertdialog', { name: 'Switch to proofreading?' });
    const closed = (question) => question.waitFor({ state: 'hidden' });

    // Nothing was done yet.
    await pick('Translate');
    await until('the other task', async () => (await chosen()) === 'translate');
    await pick('Proofread');
    await until('the first task', async () => (await chosen()) === 'optimize');

    // Right after an edit, which the server may not know about yet.
    await ui.edit(1, 'hello');
    await pick('Translate');
    await toTranslation.getByText('talk_proofread.srt').waitFor();
    await toTranslation.getByText(/including your edits, becomes the new original/).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Save and switch');
    await page.keyboard.press('Escape');
    await closed(toTranslation);
    assert.equal(await chosen(), 'optimize');
    assert.equal(await ui.isRunMenuOpen(), true, 'only the question closes');
    await until('the focus', () => page.evaluate(() => document.activeElement.value === 'optimize'));

    // Without a file. Going back and forth does not ask again, but does after another change.
    await page.keyboard.press('ArrowRight');
    await ui.button('Switch without saving', toTranslation).click();
    await closed(toTranslation);
    assert.equal(await chosen(), 'translate');
    await pick('Proofread');
    await until('the first task', async () => (await chosen()) === 'optimize');
    assert.equal(await toProofread.isVisible(), false);
    assert.deepEqual(readdirSync(folder), ['talk.srt']);
    await ui.edit(2, 'two by hand');
    await pick('Translate');
    await ui.button('Save and switch', toTranslation).click();
    await closed(toTranslation);
    await until('the other task', async () => (await chosen()) === 'translate');
    assert.match(read(path.join(folder, 'talk_proofread.srt')), /hello[^]*two by hand/);
    await ui.notice(/Saved to .*talk_proofread\.srt/);

    // The translation starts from the edits, and its file is not replaced by the proofread one.
    await ai.state();
    const run = await ai.call('start_run', { mode: 'translate', target_language: 'fr' });
    assert.deepEqual(
      run.next.lines.map(({ text }) => text),
      ['hello', 'two by hand', 'three'],
    );
    await ai.work(run.next, ({ id, text }) =>
      id === 3 ? { text: 'FR three', check: { reason: 'Why?', options: ['x'] } } : `FR ${text}`,
    );
    await ui.filter('All');
    await pick('Proofread');
    await toProofread.getByText('talk_FR_unproofread.srt').waitFor();
    await toProofread.getByText(/including your edits, becomes the new original/).waitFor();
    await toProofread.getByText('Lines that need review: 1.').waitFor();
    await ui.button('Save and switch', toProofread).click();
    await closed(toProofread);
    await until('the first task', async () => (await chosen()) === 'optimize');
    // The translation is the original now, as in a file that was just opened: no line is done, and none waits.
    const header = page.locator('header');
    await header.getByText('3 lines', { exact: true }).waitFor();
    assert.deepEqual((await ai.state()).waitingForDecision, []);
    assert.doesNotMatch(await ui.row(1).innerText(), /hello\n[^]*FR hello/);
    // Nothing was done since, so going back brings all of it back.
    await pick('Translate');
    await until('the other task', async () => (await chosen()) === 'translate');
    await header.getByText(/3 \/ 3/).waitFor();
    assert.match(await ui.row(1).innerText(), /hello\n[^]*FR hello/);
    assert.deepEqual((await ai.state()).waitingForDecision, [3]);
    await pick('Proofread');
    await until('the first task', async () => (await chosen()) === 'optimize');
    const next = await ai.call('start_run', { mode: 'proofread' });
    assert.deepEqual(
      next.next.lines.map(({ text }) => text),
      ['FR hello', 'FR two by hand', 'FR three'],
    );
    await ai.work(next.next, ({ text }) => `${text}!`);
    const saved = await ai.call('save_subtitles');
    assert.equal(path.basename(saved.path), 'talk_FR.srt');
    assert.match(read(path.join(folder, 'talk_FR_unproofread.srt')), /FR hello\n/);
    assert.match(read(saved.path), /FR hello!\n/);
    // Saved, there is nothing to ask.
    await until('the saved state', () =>
      page
        .locator('header')
        .getByText(/· *Saved$/)
        .isVisible(),
    );
    await pick('Translate');
    await until('the other task', async () => (await chosen()) === 'translate');
    assert.equal(await toTranslation.isVisible(), false);
    // The proofread translation is what the next one is made from.
    const last = await ai.call('start_run', { mode: 'translate', target_language: 'de' });
    assert.deepEqual(
      last.next.lines.map(({ text }) => text),
      ['FR hello!', 'FR two by hand!', 'FR three!'],
    );
    assert.deepEqual(page.problems, []);
  });
  it('remembers how to switch, keeps one copy, and still asks while lines need a decision', async () => {
    const [folder, data] = [newFolder(), newFolder()];
    const file = write(folder, 'talk.srt', srt(['one', 'two']));
    const open = async () => {
      const ai = await startAi({ data });
      await ai.call('open_subtitles', { path: file });
      const page = await openEditor(ai);
      await page.ui.row(1).waitFor();
      await page.ui.closeRunMenu();
      const pick = async (task, value) => {
        await page.ui.openRunMenu();
        await page.ui.panel().getByText(task, { exact: true }).click();
        if (value)
          await until(value, async () => (await page.ui.panel().locator('input:checked').inputValue()) === value);
      };
      return { ai, page, pick, ui: page.ui };
    };
    const saved = () => read(path.join(folder, 'talk_proofread.srt'));
    const first = await open();
    const { ai, page, pick, ui } = first;
    const question = page.getByRole('alertdialog', { name: /^Switch to/ });
    const remember = question.getByRole('checkbox', { name: 'Remember my choice and don’t ask again' });
    const never = async () => assert.equal(await question.isVisible(), false);

    // A cancel remembers nothing, and the box starts empty.
    await ui.edit(1, 'ONE');
    await pick('Translate');
    await question.getByText('Remember my choice').click();
    assert.equal(await remember.isChecked(), true);
    await ui.button('Cancel', question).click();
    await question.waitFor({ state: 'hidden' });
    await pick('Translate');
    await question.waitFor();
    assert.equal(await remember.isChecked(), false);
    await remember.press('Space');
    await ui.button('Save and switch', question).click();
    await question.waitFor({ state: 'hidden' });
    assert.match(saved(), /ONE\n[^]*two/);

    // From now on it is saved without a word, in the same file.
    await ui.edit(2, 'TWO');
    await pick('Proofread', 'optimize');
    await never();
    assert.match(saved(), /ONE\n[^]*TWO/);
    await ui.notice(/Saved to .*talk_proofread\.srt/);
    assert.deepEqual(readdirSync(folder).sort(), ['talk.srt', 'talk_proofread.srt']);

    // It cannot be saved: the question says so.
    await ui.edit(2, 'TWO!');
    rmSync(path.join(folder, 'talk_proofread.srt'));
    chmodSync(folder, 0o555);
    try {
      await pick('Translate');
      await question
        .getByRole('alert')
        .getByText(/Could not save/)
        .waitFor();
      assert.equal(await remember.count(), 0);
    } finally {
      chmodSync(folder, 0o755);
    }
    await ui.button('Save and switch', question).click();
    await question.waitFor({ state: 'hidden' });
    assert.match(saved(), /TWO!/);

    // A question about a line is not dropped without asking.
    await pick('Proofread', 'optimize');
    await ai.state();
    await ai.work((await ai.call('start_run', { mode: 'proofread', line_ids: [1, 2] })).next, ({ text }) => ({
      text: `${text}?`,
      check: { reason: 'Why?', options: ['x'] },
    }));
    await ui.filter('All');
    await pick('Translate');
    await question.getByText('Lines that need review: 2.').waitFor();
    assert.equal(await remember.count(), 0);
    await ui.button('Cancel', question).click();
    await question.waitFor({ state: 'hidden' });
    assert.deepEqual(page.problems, []);
    await until('the draft', async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      return true;
    });
    await ai.close();

    // A later session knows the choice and the file.
    const second = await open();
    await second.ai.call('edit_lines', {
      edits: [
        { id: 1, text: 'later' },
        { id: 2, text: 'later too' },
      ],
    });
    await until('the edits', async () => /later too/.test(await second.ui.row(2).innerText()));
    await second.pick('Translate', 'translate');
    assert.match(saved(), /later\n[^]*later too/);
    assert.deepEqual(readdirSync(folder).sort(), ['talk.srt', 'talk_proofread.srt']);

    // It can be changed where the app has its options.
    await second.ui.closeRunMenu();
    await second.ui.button('Settings and about').click();
    const select = second.page.getByLabel('When switching tasks');
    assert.equal(await select.inputValue(), 'save');
    await select.selectOption('skip');
    await second.page.keyboard.press('Escape');
    await second.ui.edit(1, 'not saved');
    await second.pick('Proofread', 'optimize');
    assert.doesNotMatch(saved(), /not saved/);
    await second.ui.closeRunMenu();
    await second.ui.button('Settings and about').click();
    await select.selectOption('ask');
    await second.page.keyboard.press('Escape');
    await second.ui.edit(1, 'once more');
    await second.pick('Translate');
    await second.page.getByRole('alertdialog', { name: 'Switch to translation?' }).waitFor();
    assert.deepEqual(second.page.problems, []);
  });
  it('begins every line anew when the task is switched after only the selected lines were done', async () => {
    const ai = await startAi();
    const lines = ['one', 'two', 'three', 'four', 'five'];
    await ai.call('open_subtitles', { path: write(newFolder(), 'talk.srt', srt(lines)) });
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.row(1).waitFor();
    await ui.closeRunMenu();
    const header = page.locator('header');
    const pick = async (task) => {
      await ui.openRunMenu();
      await ui.panel().getByText(task, { exact: true }).click();
    };
    const chosen = (task) => until(task, async () => (await ui.panel().locator('input:checked').inputValue()) === task);
    /** The run the user starts in the editor, as the AI client gets it. */
    const begin = async () => {
      await until('the request', async () => (await ai.state()).continueAsked);
      return (await ai.call('continue_run')).next;
    };
    const textsOf = (batch) => batch.lines.map(({ text }) => text);

    // Two of five lines are done, and a third one is edited by hand.
    await ui.button('Select line #2').click();
    await ui.button('Select line #3').click();
    await ui.button(/^Start proofreading · /).click();
    const first = await begin();
    assert.deepEqual(textsOf(first), ['two', 'three']);
    await ai.work(first, ({ text }) => `${text}!`);
    await header.getByText('2 / 5').waitFor();
    await ui.button('Deselect line #2').click();
    await ui.button('Deselect line #3').click();
    await ui.edit(4, 'FOUR');
    await header.getByText('3 / 5').waitFor();

    await pick('Translate');
    await ui.button('Switch without saving', page.getByRole('alertdialog', { name: 'Switch to translation?' })).click();
    await chosen('translate');
    await header.getByText('5 lines', { exact: true }).waitFor();

    // Back before anything is done: the same lines are done, and only the others are left.
    await pick('Proofread');
    await chosen('optimize');
    await header.getByText('3 / 5').waitFor();
    await pick('Translate');
    await chosen('translate');

    // The whole file, from the text each line has now.
    await ui.button('Start translating').click();
    const second = await begin();
    assert.deepEqual(textsOf(second), ['one', 'two!', 'three!', 'FOUR', 'five']);
    await ai.work(second, ({ text }) => `FR ${text}`);
    await header.getByText('5 / 5').waitFor();
    assert.deepEqual(await ai.texts(), ['FR one', 'FR two!', 'FR three!', 'FR FOUR', 'FR five']);

    // The other way round, with a selection that is still there while the task is switched.
    await ui.closeRunMenu();
    await ui.button('Select line #5').click();
    await pick('Proofread');
    await ui
      .button('Switch without saving', page.getByRole('alertdialog', { name: 'Switch to proofreading?' }))
      .click();
    await chosen('optimize');
    await ui.button(/^Start proofreading · /).click();
    const third = await begin();
    assert.deepEqual(textsOf(third), ['FR five']);
    await ai.work(third, ({ text }) => `${text}?`);
    await header.getByText('1 / 5').waitFor();
    assert.deepEqual(await ai.texts(), ['FR one', 'FR two!', 'FR three!', 'FR FOUR', 'FR five?']);
    assert.deepEqual(page.problems, []);
  });
  it('stays with the task when the file cannot be saved, and fits a narrow window in every language', async () => {
    const folder = newFolder();
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(folder, 'talk.srt', srt(['one', 'two'])) });
    const page = await openEditor(ai);
    const { ui } = page;
    await ui.edit(1, 'ONE');
    await ui.openRunMenu();
    await ui.panel().getByText('Translate', { exact: true }).click();
    const question = page.getByRole('alertdialog', { name: 'Switch to translation?' });
    await question.waitFor();
    // The main button has the focus, but a ring only for the keyboard: a key held for a screenshot draws none.
    const main = ui.button('Save and switch', question);
    const isRinged = () =>
      main.evaluate((item) => {
        const { outlineStyle, outlineColor } = getComputedStyle(item);
        return outlineStyle !== 'none' && outlineColor === 'rgb(50, 205, 50)';
      });
    await until('the focus', () => main.evaluate((item) => item === document.activeElement));
    for (const key of ['Shift', 'Meta+Shift', 'CapsLock']) {
      await page.keyboard.press(key);
      assert.equal(await isRinged(), false, key);
    }
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await until('the ring', isRinged);
    chmodSync(folder, 0o555);
    try {
      await ui.button('Save and switch', question).click();
      await question
        .getByRole('alert')
        .getByText(/Could not save/)
        .waitFor();
      assert.equal(await ui.panel().locator('input:checked').inputValue(), 'optimize');
    } finally {
      chmodSync(folder, 0o755);
    }
    await ui.button('Save and switch', question).click();
    await question.waitFor({ state: 'hidden' });
    assert.match(read(path.join(folder, 'talk_proofread.srt')), /ONE/);
    await ui.panel().getByText('Proofread', { exact: true }).click();
    await ui.edit(2, 'TWO');

    for (const [locale, name] of [
      ['en-US', 'en'],
      ['zh-CN', 'zh'],
      ['zh-TW', 'tw'],
      ['fr-FR', 'fr'],
    ]) {
      for (const width of [1280, 360]) {
        const other = await startAi();
        const file = write(newFolder(), 'talk.srt', srt(['one', 'two']));
        await other.call('open_subtitles', { path: file });
        const view = await openEditor(other, { locale, viewport: { width, height: 740 } });
        await view.locator('header button[aria-haspopup="dialog"][aria-expanded="true"]').waitFor();
        await other.work((await other.call('start_run', { mode: 'proofread' })).next, () => ({
          text: 'x',
          check: { reason: 'Why?', options: ['y'] },
        }));
        const trigger = view.locator('header button[aria-haspopup="dialog"][aria-expanded]').last();
        if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
        await view.locator('label:has(input[value="translate"])').click();
        const dialog = view.locator('dialog[open]');
        const measure = async () => {
          await dialog.waitFor();
          await settled(dialog.locator('h2'));
          const buttons = await dialog.locator('button').evaluateAll((items) =>
            items.map((item) => ({
              top: item.getBoundingClientRect().top,
              isCut: item.scrollWidth > item.clientWidth,
              isFilled: getComputedStyle(item).backgroundColor !== 'rgba(0, 0, 0, 0)',
            })),
          );
          // One button stands out: the one that goes on, last in a row and on top in a column.
          assert.deepEqual(
            buttons.map(({ isFilled }) => isFilled),
            [false, false, true],
            `${name} ${width}`,
          );
          if (width === 360) assert.ok(buttons[2].top < buttons[1].top && buttons[1].top < buttons[0].top, name);
          assert.equal(
            buttons.some(({ isCut }) => isCut),
            false,
            `${name} ${width}`,
          );
          assert.equal(
            new Set(buttons.map(({ top }) => Math.round(top))).size,
            width === 360 ? 3 : 1,
            `${name} ${width}`,
          );
        };
        await measure();
        await view.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        await view.keyboard.press('Escape');
        // The question before a file is opened looks the same.
        await view.locator('input[type=file][accept*=".srt"]').first().setInputFiles(file);
        await measure();
        await other.close();
      }
    }
  });
  it('says what is wrong with a file', async () => {
    const ai = await startAi();
    const page = await openEditor(ai);
    await page.getByText(/No subtitle file is open/).waitFor();
    await page
      .locator('input[type=file][accept*=".srt"]')
      .first()
      .setInputFiles({ name: 'bad.srt', mimeType: '', buffer: Buffer.from('nothing') });
    await page.getByText(/No subtitles were found in the file/).waitFor();
  });
  it('carries the work over to a file that was exported again', async () => {
    const ai = await startAi();
    const file = write(newFolder(), 'a.srt', srt(['one', 'two', 'three']));
    await ai.call('open_subtitles', { path: file });
    const page = await openEditor(ai);
    await page.ui.edit(1, 'ONE');
    await page.ui.edit(3, 'MINE');
    writeFileSync(file, srt(['one', 'new', 'two'], { from: 4 }));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.ui.button('Open subtitles').click()]);
    await chooser.setFiles(file);
    const earlier = page.getByRole('alertdialog', { name: 'Continue your earlier work?' });
    await page.ui.button('Continue', earlier).click();
    await page.getByText(/keep the earlier work: 1.*still to be processed: 2|keep the earlier work: 1/).waitFor();
    await page.getByText(/not in the new file: 1 \(#3 MINE\)/).waitFor();
    await until('the first line', async () => /00:00:04,000[\s\S]*ONE/.test(await page.ui.row(1).innerText()));
    assert.ok((await ai.state()).carriedOver);
  });
  it('saves with name, folder, format and version, and tells the AI', async () => {
    const folder = newFolder();
    const target = path.join(folder, 'out');
    mkdirSync(target);
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(folder, 'a.srt', srt(['one', [2, 2.2, 'two']])) });
    await ai.work(
      (await ai.call('start_run', { mode: 'translate', target_language: 'fr' })).next,
      ({ id }) => ['un', 'deux'][id - 1],
    );
    const page = await openEditor(ai);
    await page.ui.row(1).waitFor();
    const { watch: command } = await ai.call('open_editor');
    const watcher = watch(command);
    await page.ui.save({ format: 'vtt', version: 'Bilingual, original on top', name: 'both', folder: target });
    assert.match(read(path.join(target, 'both.vtt')), /WEBVTT[\s\S]*one\nun/);
    assert.match(await watcher.message(), /user saved .*both\.vtt/);
    await page.ui.save({ format: 'srt', version: 'Translation only' });
    await page
      .getByText(/Saved to .*a_FR\.srt/)
      .waitFor()
      .catch(() => page.getByText(/Saved to/).waitFor());
    await page.getByText(/less than half a second: 1 \(#2\)/).waitFor();
    await page
      .locator('header')
      .getByText(/· *Saved$/)
      .waitFor();
    for (const format of ['fcpxml', 'jsx']) await page.ui.save({ format });
    assert.equal((await ai.state()).savedFiles.length, 4);
    await page.ui.button('Save file').click();
    const dialog = page.getByRole('dialog', { name: 'Save file' });
    await dialog.getByLabel('File name').fill('a/b');
    await dialog.getByText(/cannot be used as a file name/).waitFor();
  });
});

describe('Editor: video', () => {
  const start = async (ending = ({ text }) => text, options = {}) => {
    const folder = newFolder();
    const ai = await startAi();
    copyVideo(folder, 'talk.mp4', options.seconds ?? 10);
    // The third second to the fourth has no line.
    const lines = options.lines ?? [
      [0.2, 1, 'one'],
      [1.2, 2, 'two'],
      [2.2, 3, 'three'],
      [5, 6, 'four'],
      [6.2, 9.5, 'five'],
    ];
    await ai.call('open_subtitles', { path: write(folder, 'talk.srt', srt(lines)) });
    if (options.link) await ai.call('link_video', { path: path.join(folder, 'talk.mp4') });
    await ai.work((await ai.call('start_run', { mode: 'proofread' })).next, ending);
    const page = await openEditor(ai);
    await page.ui.row(1).waitFor();
    const time = () => page.locator('video').evaluate((video) => video.currentTime);
    const isPaused = () => page.locator('video').evaluate((video) => video.paused);
    return { ai, page, ui: page.ui, folder, time, isPaused, window: page.getByRole('region', { name: 'Video' }) };
  };
  const needsVideo = { needsVideo: true };
  it(
    'plays one line and stops at its end',
    async () => {
      const { page, ui, time, isPaused, window } = await start();
      await ui.act(2, 'Play line 2');
      await until('the picture', async () => (await time()) > 1.2);
      await until('the end', isPaused);
      const stopped = await time();
      assert.ok(stopped >= 1.9 && stopped < 2.3, `it stopped at ${stopped}`);
      assert.match(await window.innerText(), /two/);
      assert.equal(await page.locator('video').evaluate((video) => video.videoWidth), 320);
    },
    needsVideo,
  );
  it(
    'steps to every line and back, also where one follows another without a gap',
    async () => {
      // The browser cuts the time it is given, so that for many of these it stands a little before the line.
      const starts = Array.from({ length: 40 }, (_, index) => Math.round((index + 1) * 233) / 1000);
      const lines = starts.map((from, index) => [from, starts[index + 1] ?? from + 0.233, `line ${index + 1}`]);
      const { page, ui, time, window } = await start(undefined, { lines });
      await ui.button('Show video').click();
      await window.waitFor();
      await until('the video', () => page.locator('video').evaluate((video) => video.readyState > 0));
      const step = async (name, index) => {
        await window.hover({ position: { x: 100, y: 60 } });
        await ui.button(name, window).click();
        await wait(50);
        const now = await time();
        assert.ok(Math.abs(now - starts[index]) < 0.01, `${name} to line ${index + 1} at ${starts[index]}: ${now}`);
      };
      for (let index = 0; index < starts.length; index++) await step('Next line', index);
      for (let index = starts.length - 2; index >= 0; index--) await step('Previous line', index);
    },
    needsVideo,
  );
  it(
    'shows, hides, enlarges, moves and resizes the window',
    async () => {
      const { page, ui, window } = await start();
      await ui.button('Show video').click();
      await window.waitFor();
      const box = () => window.boundingBox();
      const first = await box();
      await ui.button('Larger', window).click();
      await until('the size', async () => (await box()).width > first.width + 100);
      await ui.button('Smaller', window).click();
      await until('the old size', async () => Math.abs((await box()).width - first.width) < 2);
      await ui.button(/Move the video/, window).focus();
      await page.keyboard.press('ArrowUp');
      await until('the move', async () => (await box()).y < first.y - 10);
      await ui.button(/Resize the video/, window).focus();
      await page.keyboard.press('ArrowLeft');
      await until('the resize', async () => (await box()).width > first.width + 10);
      await ui.button('Close the video', window).click();
      await window.waitFor({ state: 'hidden' });
    },
    needsVideo,
  );
  it(
    'floats over the list in a window of any size, with its settings all on the page',
    async () => {
      const { page, ui, window } = await start();
      const top = () => page.evaluate(() => document.querySelector('main').getBoundingClientRect().top);
      const isInside = ({ x, y, width, height }, size) =>
        x >= 0 && y >= 0 && x + width <= size.width && y + height <= size.height;
      const settings = ui.button('Player settings', window);
      const panel = page.getByRole('dialog', { name: 'Player settings' });
      for (const size of [
        { width: 1280, height: 860 },
        { width: 626, height: 760 },
        { width: 626, height: 520 },
        { width: 480, height: 700 },
        { width: 375, height: 667 },
      ]) {
        const where = `at ${size.width} by ${size.height}`;
        await page.setViewportSize(size);
        const before = await top();
        await ui.button('Show video').click();
        await window.waitFor();
        await until(`the picture ${where}`, async () => (await page.locator('video').boundingBox())?.height > 150);
        assert.equal(await top(), before, `the list stays where it is ${where}`);
        const home = await window.boundingBox();
        assert.ok(isInside(home, size), `${where}: ${JSON.stringify(home)}`);
        // The smallest window in the corner at the top left, and back at the lower right.
        for (const [x, y] of [
          [0, 0],
          [-2000, -2000],
          [2000, 2000],
        ]) {
          if (x) {
            const { x: left, y: upper } = await window.boundingBox();
            await page.mouse.move(left + 60, upper + 18);
            await page.mouse.down();
            await page.mouse.move(left + 60 + x, upper + 18 + y, { steps: 3 });
            await page.mouse.up();
          }
          await window.hover({ position: { x: 100, y: 60 } });
          await settings.click();
          await panel.waitFor();
          await until('the panel to stand still', () =>
            panel.evaluate((item) => item.getAnimations().every(({ playState }) => playState !== 'running')),
          );
          const box = await panel.boundingBox();
          assert.ok(isInside(box, size), `the settings ${where}, moved by ${x}: ${JSON.stringify(box)}`);
          await page.keyboard.press('Escape');
          await panel.waitFor({ state: 'hidden' });
        }
        // The last line can be scrolled clear of the video.
        const last = await page.evaluate(() => {
          const row = document.querySelector('[data-cue-id="5"]');
          row.closest('.overflow-y-auto').scrollTop = 1e6;
          return row.getBoundingClientRect().bottom;
        });
        assert.ok(last <= (await window.boundingBox()).y, `the last line ${where} ends at ${last}`);
        await window.hover({ position: { x: 100, y: 60 } });
        await ui.button('Close the video', window).click();
        await window.waitFor({ state: 'hidden' });
      }
      assert.deepEqual(page.problems, []);
    },
    needsVideo,
  );
  it(
    'has larger text and the lines in the middle in a wide window, as far as the video leaves room',
    async () => {
      // Lines with and without a change have a different number of buttons.
      const { page, ui, window } = await start(({ id, text }) => (id % 2 ? text : `${text}!`));
      const layout = () =>
        page.evaluate(() => {
          const row = document.querySelector('[data-cue-id="2"]');
          const list = row.parentElement.getBoundingClientRect();
          const buttons = row.lastElementChild.getBoundingClientRect();
          return {
            font: getComputedStyle(row.querySelector('.line-text')).fontSize,
            left: row.querySelector('button').getBoundingClientRect().left + 8 - list.left,
            right: list.right - buttons.right,
            header:
              document.querySelector('header input[type=checkbox] + span').getBoundingClientRect().left - list.left,
            columns: new Set([...document.querySelectorAll('[data-cue-id] > .flex-1')].map((item) => item.clientWidth))
              .size,
            overflow: document.documentElement.scrollWidth - innerWidth,
          };
        });
      const check = async (width, font, isCentred) => {
        await page.setViewportSize({ width, height: 900 });
        await until(`the text at ${width}`, async () => (await layout()).font === font);
        const { left, right, header, columns, overflow } = await layout();
        const at = `at ${width}: ${JSON.stringify({ left, right, header })}`;
        assert.ok(Math.abs(left - header) < 1, `the header starts with the lines ${at}`);
        assert.equal(left > 25, isCentred, at);
        // The scrollbar takes up to 8px.
        // The boxes stand 10px further in than the buttons on the right, under the button that opens a file.
        if (isCentred) assert.ok(Math.abs(left - right) <= 10, at);
        assert.equal(columns, 1, `the columns line up ${at}`);
        assert.equal(overflow, 0, at);
      };
      await check(1280, '16px', false);
      await check(1500, '18px', false);
      await check(2200, '18px', true);
      await ui.button('Show video').click();
      await window.waitFor();
      await check(2200, '18px', true);
      await check(1500, '16px', false);
    },
    needsVideo,
  );
  it(
    'reviews by ear, one open line after another',
    async () => {
      const ending = ({ id, text }) =>
        id === 1 || id === 4 ? { text, check: { reason: '?', options: [`${text}!`] } } : text;
      const { ai, page, ui, time } = await start(ending);
      await ui.filter(/^Needs review/);
      await ui.button('Review by ear').click();
      await until('the first line', async () => (await time()) > 0.2);
      await ui.row(1).locator('[data-choice]').first().click();
      await until('the next line', async () => (await time()) >= 5);
      await page.keyboard.press('1');
      await until('the end', async () => (await ai.state()).waitingForDecision.length === 0);
    },
    needsVideo,
  );
  it(
    'plays the lines before and after an open line, which keeps its turn',
    async () => {
      const ending = ({ id, text }) =>
        id === 2 || id === 4 ? { text, check: { reason: '?', options: [`${text}!`] } } : text;
      const { page, ui, time, isPaused, window } = await start(ending);
      await ui.filter(/^Needs review/);
      // The button of the line itself stands before its text, and the text stays level with the first choice.
      const play = ui.button('Play line 2', ui.row(2));
      assert.equal(await play.count(), 1);
      const middle = ({ y, height }) => y + height / 2;
      const levels = async () => {
        const boxes = await Promise.all(
          [play, ui.row(2).locator('[data-choice]').first()].map((it) => it.boundingBox()),
        );
        return Math.abs(middle(boxes[0]) - middle(boxes[1]));
      };
      assert.ok((await levels()) <= 2, `the button is ${await levels()} away from the middle of the text`);
      await ui.act(2, 'After: Play line 3');
      await ui.button('After: Pause line 3', ui.row(2)).waitFor();
      await until('the line after', async () => (await time()) > 2.2);
      assert.match(await window.innerText(), /three/);
      assert.equal(await ui.button('Pause line 2', ui.row(2)).count(), 0, 'only one button shows that it plays');
      const lefts = await ui
        .row(2)
        .getByRole('button', { name: /^(Before|After): / })
        .evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().left));
      assert.equal(lefts.length, 2);
      assert.equal(lefts[0], lefts[1], 'the two buttons stand below each other');
      await until('its end', isPaused);
      const stopped = await time();
      assert.ok(stopped >= 2.9 && stopped < 3.4, `it stopped at ${stopped}`);
      await ui.button('Before: Play line 1', ui.row(2)).click();
      await until('the line before', async () => (await time()) < 1.2 && !(await isPaused()));
      await ui.button('Before: Pause line 1', ui.row(2)).click();
      await until('the pause', isPaused);
      // While reviewing by ear, the decision is still about the open line, and the next one follows.
      await ui.button('Review by ear').click();
      await ui.button('Pause line 2', ui.row(2)).waitFor();
      await ui.button('Before: Play line 1', ui.row(2)).click();
      await ui.button('Before: Pause line 1', ui.row(2)).waitFor();
      await page.keyboard.press('1');
      await until('the next open line', async () => (await time()) >= 4.6);
      await ui.button('Pause line 4', ui.row(4)).waitFor();
    },
    needsVideo,
  );
  it(
    'adds a line where the video stands',
    async () => {
      const { ai, page, ui, window } = await start();
      await ui.button('Show video').click();
      await page.locator('video').evaluate(async (video) => {
        if (video.readyState < 1)
          await new Promise((resolve) => video.addEventListener('loadedmetadata', resolve, { once: true }));
        video.currentTime = 3.5;
      });
      await ui.button('Add a subtitle here', window).click();
      const form = page.locator('[data-insert-row]');
      assert.equal(await form.getByLabel('Start', { exact: true }).inputValue(), stamp(3.5));
      await page.locator('video').evaluate((video) => (video.currentTime = 4.2));
      await wait(300);
      await form.getByRole('button', { name: /^End, Take the time/ }).click();
      assert.equal(await form.getByLabel('End', { exact: true }).inputValue(), stamp(4.2));
      await form.getByPlaceholder('What the file misses here').fill('heard');
      await ui.button(/^Add/, form).click();
      const line = await until('the line', async () => (await ai.lines({ search: 'heard' }))[0]);
      assert.equal(line.time, `${stamp(3.5)} --> ${stamp(4.2)}`);
    },
    needsVideo,
  );
  it(
    'shows the translation, the original or both',
    async () => {
      const { ai, page, ui, window } = await start();
      await ui.button('Show video').click();
      await ui.button('Player settings', window).click();
      const choice = window.getByRole('radiogroup', { name: 'Text', exact: true });
      assert.equal(await choice.count(), 0, 'there is no choice without a translation');
      await page.keyboard.press('Escape');
      const { next } = await ai.call('start_run', { mode: 'translate', target_language: 'fr' });
      await ai.work(next, ({ id, text }) => (id === 2 ? 'deux' : text));
      await page.locator('video').evaluate((video) => (video.currentTime = 1.5));
      const caption = window.locator('p.whitespace-pre-line:visible');
      const shows = (text) => until(text, async () => (await caption.innerText()) === text);
      await shows('deux');
      await ui.button('Player settings', window).click();
      await choice.getByText('Both').click();
      await shows('deux\ntwo');
      const height = async () => (await window.boundingBox()).height;
      const withLine = await height();
      await page.locator('video').evaluate((video) => (video.currentTime = 3.5));
      await ui.button('Add a subtitle here', window).waitFor();
      assert.ok(Math.abs((await height()) - withLine) < 1, 'the window keeps its size');
      await page.locator('video').evaluate((video) => (video.currentTime = 1.5));
      await choice.getByText('Original').click();
      await shows('two');
      await page.reload();
      await ui.button('Show video').click();
      await page.locator('video').evaluate((video) => (video.currentTime = 1.5));
      await shows('two');
    },
    needsVideo,
  );
  it(
    'has the button for a new line over the dot of the progress bar',
    async () => {
      const { ai, page, ui, window, time, isPaused } = await start();
      await ui.button('Show video').click();
      const seek = (to) => page.locator('video').evaluate((video, to) => (video.currentTime = to), to);
      const bar = window.getByRole('slider', { name: 'Seek' });
      const add = ui.button('Add a subtitle here', window);
      const middle = async (item) => {
        const box = await item.boundingBox();
        return box.x + box.width / 2;
      };
      for (const to of [3.5, 4.8]) {
        await seek(to);
        await until('the button over the dot', async () => Math.abs((await middle(add)) - (await middle(bar))) < 1);
      }
      await seek(5.5);
      await add.waitFor({ state: 'hidden' });

      // Dragging the dot moves the video and adds nothing.
      await seek(3.5);
      await add.waitFor();
      const dot = await bar.boundingBox();
      const picture = await page.locator('video').boundingBox();
      await page.mouse.move(dot.x + 6, dot.y + 6);
      await page.mouse.down();
      await page.mouse.move(picture.x + picture.width - 14, dot.y + 6, { steps: 5 });
      await page.mouse.up();
      await until('the end of the drag', async () => (await time()) > 9);
      assert.equal(await page.locator('[data-insert-row]').count(), 0);

      // A time of the form that is picked stays picked while the bar is used.
      await seek(3.5);
      await add.click();
      assert.ok(Math.abs((await time()) - 3.5) < 0.05, 'the press on the button does not move the video');
      const form = page.locator('[data-insert-row]');
      const end = form.getByLabel('End', { exact: true });
      await end.focus();
      const before = await end.inputValue();
      const at = await bar.boundingBox();
      await page.mouse.click(at.x + 26, at.y + 6);
      await until('the new end', async () => (await end.inputValue()) !== before);
      assert.equal(await isPaused(), true);
      assert.equal((await ai.lines()).length, 5);
    },
    needsVideo,
  );
  it(
    'changes a time of the form by dragging it to the side',
    async () => {
      const { page, ui, window, time } = await start();
      await ui.button('Show video').click();
      await page.locator('video').evaluate((video) => (video.currentTime = 3.5));
      await ui.button('Add a subtitle here', window).click();
      const form = page.locator('[data-insert-row]');
      const field = (name) => form.getByLabel(name, { exact: true });
      await form.waitFor();
      await listSettled(page);
      const drag = async (name, distance) => {
        const box = await field(name).boundingBox();
        const [x, y] = [box.x + 30, box.y + box.height / 2];
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + distance, y, { steps: 8 });
        await page.mouse.up();
      };
      await drag('Start', 40);
      assert.equal(await field('Start').inputValue(), stamp(3.9));
      await until('the picture', async () => Math.abs((await time()) - 3.9) < 0.05);
      await drag('Start', -20);
      assert.equal(await field('Start').inputValue(), stamp(3.7));
      const end = await field('End').inputValue();
      await page.keyboard.down('Shift');
      await drag('End', 10);
      await page.keyboard.up('Shift');
      const later = await field('End').inputValue();
      const toSeconds = (value) => Number(value.slice(6).replace(',', '.'));
      assert.ok(Math.abs(toSeconds(later) - toSeconds(end) - 1) < 0.002, `${end} became ${later}`);
      await page.keyboard.down('Shift');
      await drag('Start', -60);
      await page.keyboard.up('Shift');
      assert.equal(await field('Start').inputValue(), stamp(0), 'it stops at the start of the video');
      // A click is still a click: the text can be typed.
      await field('Start').click();
      assert.equal(await field('Start').inputValue(), stamp(0));
      await field('Start').fill(stamp(3.2));
      await wait(200);
      assert.equal(await field('Start').inputValue(), stamp(3.2));
      assert.deepEqual(page.problems, []);
    },
    needsVideo,
  );
  it(
    'changes the times of a line of the file with the mouse and from the video',
    async () => {
      const { ai, page, ui, window, time } = await start();
      const times = async () => (await ai.call('get_lines', { from: 4, to: 4 })).lines[0].time;
      await ui.button('Show video').click();
      await ui.act(4, 'Edit');
      const field = (name) => ui.row(4).getByLabel(name, { exact: true });
      await field('Start').click();
      await until('the picture', async () => Math.abs((await time()) - 5) < 0.05);
      const box = await field('Start').boundingBox();
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + 60, y);
      await page.mouse.down();
      await page.mouse.move(box.x + 30, y, { steps: 6 });
      await page.mouse.up();
      assert.equal(await field('Start').inputValue(), stamp(4.7));
      await until('the picture', async () => Math.abs((await time()) - 4.7) < 0.05);
      // The video helps to find the time, so its window does not end the change.
      await field('End').click();
      const seek = window.getByRole('slider', { name: 'Seek' });
      await until('the dot', async () => Math.abs(Number(await seek.getAttribute('aria-valuenow')) - 6) < 0.05);
      const dot = await seek.boundingBox();
      await page.mouse.click(dot.x - 6, dot.y + dot.height / 2);
      await until('the end', async () => (await field('End').inputValue()).startsWith('00:00:05,'));
      const end = await field('End').inputValue();
      await ui.button(/^Save/, ui.row(4)).click();
      await until('the times', async () => (await times()) === `${stamp(4.7)} --> ${end}`);
      await ui.act(4, 'Edit');
      // On a phone, all of it still fits beside the number, so the text stays where it is.
      const topOfText = () =>
        ui
          .row(4)
          .locator('textarea')
          .evaluate((field) => field.offsetTop);
      const top = await topOfText();
      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 860 });
        await ui.button('Use the times of the file', ui.row(4)).waitFor();
        assert.equal(await topOfText(), top, `${width} wide`);
        const [last, pencil] = await Promise.all(
          ['Use the times of the file', 'Edit'].map((name) => ui.button(name, ui.row(4)).boundingBox()),
        );
        assert.ok(last.x + last.width <= pencil.x + 1, `${width} wide: ${last.x + last.width} > ${pencil.x}`);
      }
      await page.setViewportSize({ width: 1280, height: 860 });
      assert.deepEqual(page.problems, []);
    },
    needsVideo,
  );
  it(
    'has controls that work with the mouse and the keyboard, in the language of the editor',
    async () => {
      const { page, ui, window, time, isPaused } = await start();
      await ui.button('Show video').click();
      const video = page.locator('video');
      await ui.button('Play', window).click();
      await until('playing', async () => !(await isPaused()));
      await video.click({ position: { x: 100, y: 40 } });
      await until('the pause', isPaused);
      await page.keyboard.press('Space');
      await until('playing again', async () => !(await isPaused()));
      await ui.button('Pause', window).focus();
      await page.keyboard.press('Space');
      await until('the pause', isPaused);
      await video.evaluate((item) => (item.currentTime = 3));
      const bar = window.getByRole('slider', { name: 'Seek' });
      await until('the bar', async () => Math.round(Number(await bar.getAttribute('aria-valuenow'))) === 3);
      await bar.focus();
      await page.keyboard.press('ArrowRight');
      await until('a second later', async () => Math.abs((await time()) - 4) < 0.05);
      await ui.button(/^Playback rate/, window).click();
      assert.equal(await video.evaluate((item) => item.playbackRate), 1.25);
      await ui.button('Mute', window).click();
      assert.equal(await video.evaluate((item) => item.muted), true);
      await ui.button('Enter fullscreen', window).click();
      await until('the full screen', () => page.evaluate(() => document.fullscreenElement !== null));
      await ui.button('Exit fullscreen').click();
      await until('the window', () => page.evaluate(() => document.fullscreenElement === null));
      await page.locator('button[popovertarget]').first().click();
      const panel = page.locator('[popover]').first();
      for (const [value, name] of [
        ['zh', '播放'],
        ['tw', '播放'],
        ['fr', 'Lecture'],
      ]) {
        await panel.locator('select').first().selectOption(value);
        await page.locator('[data-player]').getByRole('button', { name, exact: true }).waitFor();
      }
    },
    needsVideo,
  );
  it(
    'keeps its buttons inside an upright picture, also with a time over an hour',
    async () => {
      const folder = newFolder();
      const ai = await startAi();
      copyVideo(folder, 'talk.mp4', 3, { size: '90x160' });
      await ai.call('open_subtitles', { path: write(folder, 'talk.srt', srt(['one'])) });
      const page = await openEditor(ai);
      await page.ui.closeRunMenu();
      await page.ui.button('Show video').click();
      const window = page.getByRole('region', { name: 'Video' });
      await until('the shape', async () => (await window.boundingBox()).width === 180);
      const check = async () => {
        const over = await window.evaluate((item) => {
          const row = item.querySelector('.player-row');
          const time = row.querySelector('.player-time > *');
          const now = time.textContent;
          time.textContent = '1:00:01';
          const over = Math.max(
            ...[...row.children].map((part) => part.getBoundingClientRect().right - item.getBoundingClientRect().right),
          );
          time.textContent = now;
          return over;
        });
        const { width } = await window.boundingBox();
        assert.ok(over <= -4, `${width} wide: the last button ends ${over} from the edge`);
      };
      await check();
      await page.ui.button(/Resize the video/, window).focus();
      for (let turn = 0; turn < 5; turn++) await page.keyboard.press('ArrowRight');
      await until('the smallest size', async () => (await window.boundingBox()).width === 160);
      await check();
    },
    needsVideo,
  );
  it(
    'leads from the video to the line that is heard, also when the list does not have it',
    async () => {
      const lines = Array.from({ length: 300 }, (_, i) => [i / 2, i / 2 + 0.4, `line ${i + 1}`]);
      const ending = ({ id, text }) => (id === 2 ? { text, check: { reason: '?', options: [`${text}!`] } } : text);
      const { page, ui, window, isPaused } = await start(ending, { seconds: 150, lines });
      const seek = (to) => page.locator('video').evaluate((video, to) => (video.currentTime = to), to);
      const isFound = (id) =>
        until(`line ${id} in the middle`, () =>
          page.evaluate((id) => {
            const row = document.querySelector(`[data-cue-id="${id}"]`);
            const list = row?.closest('.line-list').parentElement.getBoundingClientRect();
            const box = row?.getBoundingClientRect();
            return (
              row?.contains(document.activeElement) &&
              Math.abs(box.top + box.height / 2 - (list.top + list.height / 2)) < 40
            );
          }, id),
        );
      await ui.button('Show video').click();
      const find = ui.button('Go to this line in the list', window);
      await seek(100.1);
      await ui.button('Play', window).click();
      await until('playing', async () => !(await isPaused()));
      await find.click();
      await until('the pause', isPaused);
      const heard = await until('a line', () =>
        page.evaluate(() => Number(document.activeElement.closest('[data-cue-id]')?.dataset.cueId)),
      );
      assert.ok(heard >= 201 && heard <= 204, `it went to line ${heard}`);
      await isFound(heard);
      // Between two lines, it is the one before.
      await seek(50.45);
      await find.click();
      await isFound(101);
      // The keyboard goes on from there.
      await page.keyboard.press('e');
      await ui.row(101).locator('textarea').waitFor();
      await page.keyboard.press('Escape');
      // This list has only line 2, so the one with all lines comes back.
      await ui.filter(/^Needs review/);
      await seek(120.1);
      await find.click();
      await isFound(241);
      await ui.filter(/^Needs review/);
      await seek(0.6);
      await find.click();
      await until('line 2', () => ui.row(2).evaluate((row) => row.contains(document.activeElement)));
      assert.equal((await ui.ids()).length, 1, 'a list that has the line stays');
      await seek(120.1);
      await ui.button('Enter fullscreen', window).click();
      await until('the full screen', () => page.evaluate(() => document.fullscreenElement !== null));
      await ui.button('Go to this line in the list').click();
      await until('the window', () => page.evaluate(() => document.fullscreenElement === null));
      await isFound(241);
    },
    needsVideo,
  );
  it(
    'changes how the caption looks',
    async () => {
      const { page, ui, window } = await start();
      await ui.act(1, 'Play line 1');
      await window.waitFor();
      const size = () =>
        window
          .getByText('one', { exact: true })
          .first()
          .evaluate((item) => getComputedStyle(item).fontSize);
      const before = await size();
      await ui.button('Player settings', window).click();
      await page.getByText('XL', { exact: true }).click();
      await until('the size', async () => (await size()) !== before);
      await page.getByText('Top', { exact: true }).click();
    },
    needsVideo,
  );
  it(
    'warns about a video of another length, and links another one',
    async () => {
      const { page, ui, folder, window } = await start(undefined, { seconds: 60, link: true });
      copyVideo(folder, 'cut.mp4', 10);
      await ui.button('Show video').click();
      await window.getByText(/much longer than the subtitles/).waitFor();
      await ui.button('Choose another file', window).click();
      await page.getByRole('menuitemradio').filter({ hasText: 'cut.mp4' }).click();
      await until(
        'the other video',
        async () => (await page.locator('video').evaluate((video) => video.duration)) < 11,
      );
      assert.equal(await window.getByText(/much longer/).count(), 0);
    },
    needsVideo,
  );
  it(
    'takes a video the user picks, also from another folder',
    async () => {
      const ai = await startAi();
      await ai.call('open_subtitles', {
        path: write(newFolder(), 'a.srt', srt(['one', 'two', 'three', 'four', 'five'])),
      });
      const page = await openEditor(ai);
      await page.ui.row(1).waitFor();
      // Nothing else to choose from, so one click opens the picker, and a second one by habit changes nothing.
      const picker = page.waitForEvent('filechooser');
      await page.ui.button('Link video').dblclick();
      await (await picker).setFiles(video(10));
      await until('the video', async () => (await page.locator('video').evaluate((item) => item.duration)) > 9);
      assert.equal(await page.getByRole('menu').count(), 0);
    },
    needsVideo,
  );
  it(
    'lists the videos beside the subtitles before the picker',
    async () => {
      const { page, ui, folder } = await start(undefined, { seconds: 60 });
      copyVideo(folder, 'cut.mp4', 10);
      await ui.button('Link video').click();
      await page.getByRole('menuitemradio').filter({ hasText: 'cut.mp4' }).waitFor();
      const picker = page.waitForEvent('filechooser');
      await page.getByRole('menuitem', { name: /^Choose another file/ }).click();
      await picker;
    },
    needsVideo,
  );
});

describe('Editor: browsers, language and connection', () => {
  const start = async (options) => {
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'a.srt', srt(['one', 'two', 'three'])) });
    const page = await openEditor(ai, options);
    await page.ui.row(1).waitFor();
    return { ai, page, ui: page.ui };
  };
  const langOf = (page) => page.evaluate(() => document.documentElement.lang);
  const isDark = (page) => page.evaluate(() => document.documentElement.classList.contains('dark'));
  const settings = async (page) => {
    await page.locator('button[popovertarget]').first().click();
    const panel = page.locator('[popover]').first();
    await settled(panel);
    return panel;
  };
  it('asks for a browser once and remembers it', async () => {
    const ai = await startAi();
    assert.equal((await ai.call('open_editor')).opened, false);
    const count = openedLinks().length;
    assert.equal((await ai.call('open_editor', { browser: 'external' })).browser, 'external');
    await until('the browser', () => openedLinks().length === count + 1);
    assert.equal((await ai.call('open_editor')).browser, 'external');
  });
  it('moves to the other browser and back with everything on screen', async () => {
    const { ai, page, ui } = await start();
    await ui.edit(1, 'ONE');
    await ui.button('Select line #2').click();
    await ui.act(3, 'Edit');
    await ui.row(3).locator('textarea').fill('half typ');
    const count = openedLinks().length;
    await ui.button('Move to external browser').click();
    await until('the link', () => openedLinks().length > count);
    const outside = await newPage();
    await outside.goto(openedLinks().at(-1));
    const there = uiOf(outside);
    await until('the typing', async () => (await there.row(3).locator('textarea').inputValue()) === 'half typ');
    await outside
      .locator('header [role="status"]')
      .getByText(/^Line \d+$/)
      .waitFor();
    assert.match(await there.row(1).innerText(), /ONE/);
    await page.getByText(/now in the external browser/).waitFor();
    assert.equal((await ai.state()).browser, 'external');
    await there.button(/^Save/, there.row(3)).click();
    // Longer than a browser takes to report what it shows.
    await wait(700);
    await ui.button('Move back here').click();
    await ui.row(3).waitFor();
    await until('the text', async () => /half typ/.test(await ui.row(3).innerText()));
    assert.equal((await ai.state()).browser, 'built-in');
  });
  it('asks the AI to open its own browser', async () => {
    const ai = await startAi();
    await ai.call('open_subtitles', { path: write(newFolder(), 'a.srt', srt(['one'])) });
    const { url, watch: command } = await ai.call('open_editor', { browser: 'external' });
    const page = await newPage();
    await page.goto(url);
    const watcher = watch(command);
    await wait(700);
    await uiOf(page).button('Move to built-in browser').click();
    assert.match(await watcher.message(), /open_editor with browser "built-in"/);
    assert.ok((await ai.state()).moveAsked);
  });
  it('keeps language, theme and caption style in every browser and session', async () => {
    const { ai, page, ui } = await start({ locale: 'zh-CN' });
    assert.equal(await langOf(page), 'zh-CN');
    const count = openedLinks().length;
    await ui
      .button('移到外部浏览器')
      .click()
      .catch(() => page.locator('header button[title*="浏览器"]').first().click());
    await until('the link', () => openedLinks().length > count);
    const outside = await newPage({ locale: 'en-US' });
    await outside.goto(openedLinks().at(-1));
    await outside.locator('[data-cue-id]').first().waitFor();
    assert.equal(await langOf(outside), 'zh-CN', 'the language stays');
    const panel = await settings(outside);
    for (const [value, lang] of [
      ['tw', 'zh-TW'],
      ['en', 'en'],
      ['fr', 'fr'],
    ]) {
      await panel.locator('select').first().selectOption(value);
      await until(value, async () => (await langOf(outside)) === lang);
    }
    await panel.locator('input[value=dark]').check({ force: true });
    await until('the other browser', async () => (await langOf(page)) === 'fr' && (await isDark(page)));
    const { data } = ai;
    await ai.close();
    const next = await startAi({ data });
    await next.call('open_subtitles', { path: write(newFolder(), 'b.srt', srt(['one'])) });
    const fresh = await openEditor(next, { locale: 'zh-CN' });
    await until('the choice', async () => (await langOf(fresh)) === 'fr' && (await isDark(fresh)));
  });
  it('makes the text of the lines larger and smaller, and remembers it', async () => {
    const { page } = await start();
    const height = () =>
      page
        .locator('[data-cue-id="1"] .line-text')
        .first()
        .evaluate((item) => item.offsetHeight * item.currentCSSZoom);
    const usual = await height();
    const panel = await settings(page);
    const slider = panel.getByRole('slider', { name: 'Text size' });
    await slider.press('ArrowRight');
    await panel.getByText('105%').waitFor();
    assert.ok((await height()) > usual, 'larger');
    await slider.press('End');
    await panel.getByText('160%').waitFor();
    await page.reload();
    await until('the size after a reload', async () => (await height()) > usual * 1.5);
    await settings(page);
    await panel.getByText('160%').click();
    await panel.getByText('100%').waitFor();
    assert.equal(await height(), usual);
    const bar = await slider.boundingBox();
    // From the usual size to the middle, which is 120%.
    await page.mouse.move(bar.x + bar.width / 4, bar.y + bar.height / 2);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2, { steps: 4 });
    await page.mouse.up();
    await panel.getByText('120%').waitFor();
    await slider.press('Home');
    await panel.getByText('80%').waitFor();
    assert.ok((await height()) < usual, 'smaller');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  });
  it('has every text in every language', async () => {
    const { page } = await start();
    const panel = await settings(page);
    for (const value of ['zh', 'tw', 'fr', 'en']) {
      await panel.locator('select').first().selectOption(value);
      const text = await page.locator('body').innerText();
      assert.doesNotMatch(text, /undefined|\{\w+\}/, value);
    }
  });
  it('comes back after the AI client restarted, with what was typed meanwhile', async () => {
    const { ai, page, ui } = await start();
    const { file } = await ai.state();
    await ui.edit(1, 'ONE');
    await until('the edit', async () => (await ai.texts({ to: 1 }))[0] === 'ONE');
    await wait(1200);
    const { data } = ai;
    await ai.close();
    await page.getByText(/Disconnected/).waitFor();
    const next = await startAi({ data });
    await next.call('open_subtitles', { path: file });
    await next.call('open_editor', { browser: 'built-in' });
    await page.getByText(/Disconnected/).waitFor({ state: 'hidden', timeout: 15000 });
    assert.match(await ui.row(1).innerText(), /ONE/);
    await ui.edit(2, 'TWO');
    await until('the next edit', async () => (await next.texts({ from: 2, to: 2 }))[0] === 'TWO');
  });
});

describe('Long files', () => {
  it(
    'stays quick with 5000 lines',
    async () => {
      const ai = await startAi();
      const file = write(
        newFolder(),
        'long.srt',
        srt(Array.from({ length: 5000 }, (_, i) => `this is line number ${i + 1}`)),
      );
      let from = Date.now();
      await ai.call('open_subtitles', { path: file });
      const opened = Date.now() - from;
      from = Date.now();
      const page = await openEditor(ai);
      await page.ui.row(5000).waitFor({ state: 'attached' });
      const shown = Date.now() - from;
      from = Date.now();
      await page.ui.edit(3, 'quick');
      await until('the edit', async () => (await ai.texts({ from: 3, to: 3 }))[0] === 'quick');
      const edited = Date.now() - from;
      await ai.call('save_subtitles');
      writeFileSync(file, srt(Array.from({ length: 5000 }, (_, i) => `this is line number ${i + 3}`)));
      from = Date.now();
      await ai.call('open_subtitles', { path: file });
      const carried = Date.now() - from;
      const note = `open ${opened} ms, editor ${shown} ms, edit ${edited} ms, new export ${carried} ms`;
      assert.ok(opened < 3000 && shown < 8000 && edited < 4000 && carried < 5000, note);
      return note;
    },
    { isAlone: true },
  );
});

describe('Package', () => {
  it('has the same tools in the server and in the skill, and one version everywhere', async () => {
    const ai = await startAi();
    const { tools } = await ai.client.listTools();
    const names = new Set(tools.map(({ name }) => name));
    assert.equal(names.size, 13);
    const skill = path.join(repository, 'plugin/skills/edit-subtitles');
    const texts = [
      path.join(skill, 'SKILL.md'),
      ...readdirSync(path.join(skill, 'references')).map((name) => path.join(skill, 'references', name)),
    ].map(read);
    const known = /`((?:open|link|start|set|submit|correct|continue|get|edit|save)_[a-z_]+)`/g;
    for (const [, name] of texts.join('\n').matchAll(known))
      if (!/_(ids|language|from|fillers|stutters|profanity|edited)$/.test(name)) assert.ok(names.has(name), name);
    const { version } = JSON.parse(read(path.join(repository, 'package.json')));
    assert.equal(ai.client.getServerVersion().version, version);
  });
  it('has no paths of this computer in the built files', () => {
    const files = readdirSync(path.join(repository, 'plugin/dist'), { recursive: true, withFileTypes: true });
    for (const file of files.filter((item) => item.isFile()))
      assert.doesNotMatch(
        readFileSync(path.join(file.parentPath, file.name), 'latin1'),
        /\/Users\/[a-z]|\/private\/tmp/,
        file.name,
      );
  });
});

// --- Running them ---

const wanted = tests.filter(
  ({ group: name }) => words.length === 0 || words.some((word) => name.toLowerCase().includes(word.toLowerCase())),
);

/** Runs a test and says how it went. */
async function runTest({ name, run, needsVideo }) {
  if (needsVideo && !hasFfmpeg) return { kind: 'skipped', report: `  – ${name} (skipped: no ffmpeg)` };
  const mine = { ais: new Set(), contexts: [], opened: path.join(root, `opened${++folders}.txt`) };
  const from = Date.now();
  let timer;
  const tooLong = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('The test took more than a minute.')), 60_000);
  });
  try {
    const note = await Promise.race([current.run(mine, run), tooLong]);
    return { kind: 'passed', report: `  ✓ ${name} (${Date.now() - from} ms)${note ? `\n      ${note}` : ''}` };
  } catch (error) {
    if (shots)
      for (const [index, page] of mine.contexts.flatMap((context) => context.pages()).entries())
        await page.screenshot({ path: path.join(shots, `${name} ${index + 1}.png`) }).catch(() => {});
    const lines = [...(error.stack ?? '').matchAll(/full-test\.mjs:(\d+)/g)].map((match) => match[1]);
    const message = error.message.split('\n').slice(0, 12).join('\n      ');
    return { kind: 'failed', report: `  ✗ ${name}\n      ${message}\n      line ${lines.join(' < ')}` };
  } finally {
    clearTimeout(timer);
    await Promise.all(mine.contexts.map((context) => context.close().catch(() => {})));
    await Promise.all([...mine.ais].map((ai) => ai.close().catch(() => {})));
  }
}

const started = Date.now();
const results = new Map();
const waiting = wanted.filter(({ isAlone }) => !isAlone);
const work = async () => {
  for (let test = waiting.shift(); test; test = waiting.shift()) results.set(test, await runTest(test));
};
await Promise.all(Array.from({ length: AT_ONCE }, work));
// What is measured must not wait for other tests.
for (const test of wanted.filter(({ isAlone }) => isAlone)) results.set(test, await runTest(test));
await (await browser)?.close();
rmSync(root, { recursive: true, force: true });

let shownGroup = '';
for (const test of wanted) {
  if (test.group !== shownGroup) console.log(`\n${(shownGroup = test.group)}`);
  console.log(results.get(test).report);
}
const count = (kind) => [...results.values()].filter((result) => result.kind === kind).length;
const seconds = Math.round((Date.now() - started) / 1000);
console.log(`\n${count('passed')} passed, ${count('failed')} failed, ${count('skipped')} skipped in ${seconds} s`);
process.exit(count('failed') > 0 ? 1 : 0);
