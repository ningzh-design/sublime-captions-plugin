import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createInitialContext } from '../features/session/initialContext';
import { Inbox } from './inbox';
import { rulesFor } from './rules';
import { Studio } from './studio';
import { createMcpServer } from './tools';

const SRT = '1\n00:00:01,000 --> 00:00:03,000\n嗯，大家好，\n我是小王。\n';

async function setUp() {
  const folder = mkdtempSync(path.join(tmpdir(), 'captions-'));
  const file = path.join(folder, 'a.srt');
  writeFileSync(file, SRT);
  const studio = new Studio(path.join(folder, 'data'), new Inbox(path.join(folder, 'inbox')));
  const server = createMcpServer(studio, async () => 'http://127.0.0.1:1/?key=k', 'watch', '0');
  const client = new Client({ name: 'test', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const { content } = await client.callTool({ name, arguments: args });
    return JSON.parse((content as { text: string }[])[0].text);
  };
  return { file, client, call };
}

describe('MCP server', () => {
  it('tells clients without the skill how to work, the main path within 512 characters', async () => {
    const { client } = await setUp();
    const instructions = client.getInstructions()!;
    expect(instructions.length).toBeLessThan(2048);
    for (const tool of ['open_subtitles', 'start_run', 'submit_lines', 'open_editor', 'save_subtitles'])
      expect(instructions.slice(0, 512)).toContain(tool);
  });

  it('calls only tools read-only that change nothing', async () => {
    const { client } = await setUp();
    const { tools } = await client.listTools();
    expect(tools.filter(({ annotations }) => annotations?.readOnlyHint).map(({ name }) => name)).toEqual(['get_lines']);
    expect(tools.every(({ annotations }) => annotations?.openWorldHint === false)).toBe(true);
  });

  it('marks the link for a built-in browser, and says what to do without a watcher', async () => {
    const { call } = await setUp();
    const result = await call('open_editor', { browser: 'built-in' });
    expect(result.url).toBe('http://127.0.0.1:1/?key=k&in=built-in');
    expect(result.watchHelp).toContain('continue');
  });

  it('saves a bilingual file or another format when asked, and says that the work is not saved', async () => {
    const { file, call } = await setUp();
    await call('open_subtitles', { path: file });
    await call('start_run', { mode: 'translate', target_language: 'en' });
    await call('submit_lines', { lines: [{ id: 1, text: 'Hi, I am Wang.' }] });
    const extra = await call('save_subtitles', { version: 'translation-first', format: 'vtt' });
    expect(path.basename(extra.path)).toBe('a_EN-original.vtt');
    expect(readFileSync(extra.path, 'utf8')).toContain('Hi, I am Wang.\n嗯，大家好，我是小王。');
    expect(extra.unsavedChanges).toBeDefined();
    expect((await call('get_editor_state')).unsavedChanges).toBe(true);

    const result = await call('save_subtitles');
    expect(path.basename(result.path)).toBe('a_EN.srt');
    expect(result.unsavedChanges).toBeUndefined();
  });

  it('refuses times instead of leaving them out in silence', async () => {
    const { file, client, call } = await setUp();
    await call('open_subtitles', { path: file });
    const edits = [{ id: 1, text: '新', start: '00:00:02,000' }];
    const result = await client.callTool({ name: 'edit_lines', arguments: { edits } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('not its start or end');
    expect((await call('get_lines')).lines[0].text).toBeUndefined();
  });

  it('says when the original was written again', async () => {
    const { file, call } = await setUp();
    await call('open_subtitles', { path: file });
    expect((await call('get_editor_state')).sourceChanged).toBeUndefined();
    writeFileSync(file, SRT.replace('01,000', '01,200'));
    expect((await call('get_editor_state')).sourceChanged).toBeDefined();
    expect((await call('start_run', { mode: 'proofread' })).sourceChanged).toBeDefined();
    expect((await call('save_subtitles')).sourceChanged).toBeDefined();
  });

  it('names lines viewers may stumble over at the end of a run and when saving', async () => {
    const { file, call } = await setUp();
    await call('open_subtitles', { path: file });
    await call('start_run', { mode: 'proofread' });
    const text = '大家好我是小王今天我们来聊一下剪辑的流程到底应该怎么走';
    const result = await call('submit_lines', { lines: [{ id: 1, text }] });
    expect(result.problems).toEqual({ fast: { count: 1, lineIds: [1] } });
    expect((await call('get_lines', { problem: 'fast' })).total).toBe(1);
    expect((await call('get_lines', { problem: 'overlap' })).total).toBe(0);
    expect((await call('save_subtitles')).problems).toBeDefined();
  });

  it('removes punctuation with a script and keeps line breaks', async () => {
    const { file, call } = await setUp();
    await call('open_subtitles', { path: file });
    const { next } = await call('start_run', { mode: 'proofread', punctuation: 'remove-all' });
    expect(next.rules.join()).toContain('Punctuation is not your task');
    await call('submit_lines', { lines: [{ id: 1, text: '大家好，\n我是小王。' }] });
    expect((await call('get_lines')).lines[0].text).toBe('大家好\n我是小王');
  });
});

it('gives the model the same rules for every punctuation setting', () => {
  const context = { ...createInitialContext(), targetLanguage: 'en' } as const;
  for (const processingMode of ['optimize', 'translate'] as const) {
    const [keep, ...others] = (['keep', 'remove-trailing', 'remove-all'] as const).map((punctuationMode) =>
      rulesFor({ ...context, processingMode, punctuationMode }),
    );
    others.forEach((rules) => expect(rules).toEqual(keep));
  }
});
