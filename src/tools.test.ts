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
  return { file, client, call, studio };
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

  describe('lines that a proofread leaves out', () => {
    const start = async (args: Record<string, unknown>) => {
      const { file, client, call } = await setUp();
      const line = (id: number) => `${id}\n00:00:0${id},000 --> 00:00:0${id},900\nline ${id}.\n`;
      writeFileSync(file, [1, 2, 3, 4].map(line).join('\n'));
      await call('open_subtitles', { path: file });
      await call('start_run', args);
      const texts = async () =>
        (await call('get_lines')).lines.map(({ source, text }: { source: string; text?: string }) => text ?? source);
      const submit = async (submitted: Record<string, unknown>) => (await client.callTool({ name: 'submit_lines', arguments: submitted })) as { isError?: boolean }; // prettier-ignore
      return { call, texts, submit };
    };

    it('finishes them up to checked_to, and hands out the rest again', async () => {
      const { call, texts } = await start({ mode: 'proofread', punctuation: 'remove-trailing' });
      const result = await call('submit_lines', { lines: [{ id: 2, text: 'Line two.' }], checked_to: 3 });
      expect(result).toMatchObject({ accepted: 1, leftAsTheyAre: 2, remainingInRun: 1 });
      expect(result.next.lines).toEqual([{ id: 4, text: 'line 4.' }]);
      // Nothing to change is an answer too. The punctuation setting holds for these lines as well.
      expect(await call('submit_lines', { checked_to: 4 })).toMatchObject({ leftAsTheyAre: 1, next: null });
      expect(await texts()).toEqual(['line 1', 'Line two', 'line 3', 'line 4']);
    });

    it('does not take them for finished without a checked_to from the batch', async () => {
      const { call, submit } = await start({ mode: 'proofread' });
      expect((await call('submit_lines', { lines: [{ id: 4, text: 'four' }] })).remainingInRun).toBe(3);
      const wrong = await call('submit_lines', { lines: [{ id: 1, text: 'one' }], checked_to: 99 });
      expect(wrong).toMatchObject({ accepted: 1, remainingInRun: 2 });
      expect(wrong.checkedToIgnored).toBeDefined();
      expect((await submit({})).isError).toBe(true);
    });

    it('never passes them off as translated', async () => {
      const { call, submit } = await start({ mode: 'translate', target_language: 'fr' });
      const result = await call('submit_lines', { lines: [{ id: 1, text: 'un' }], checked_to: 4 });
      expect(result).toMatchObject({ accepted: 1, remainingInRun: 3 });
      expect(result.checkedToIgnored).toBeDefined();
      expect((await submit({ checked_to: 4 })).isError).toBe(true);
    });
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

  it('has no way to change when lines are shown', async () => {
    const { file, client, call } = await setUp();
    const content = '1\n00:00:01,000 --> 00:00:03,000\none\n\n2\n00:00:04,000 --> 00:00:06,000\ntwo\n';
    writeFileSync(file, content);
    const times = async () => (await call('get_lines')).lines.map(({ time }: { time: string }) => time);
    await call('open_subtitles', { path: file });
    const before = await times();
    const moved = { start: '00:00:09,000', end: '00:00:10,000', time: '00:00:09,000 --> 00:00:10,000' };
    const forged = { ...moved, fileTimes: moved, id: 1, text: 'uno\n\n2\n00:00:09,000 --> 00:00:10,000\nforged' };

    // No tool so much as mentions a time to set.
    const { tools } = await client.listTools();
    for (const { inputSchema } of tools)
      expect(JSON.stringify(inputSchema)).not.toMatch(/"(start|end|time|times|offset|shift|fileTimes)":/);

    await call('start_run', { mode: 'proofread' });
    await call('submit_lines', { lines: [forged, { id: 2, text: 'dos' }] });
    expect(await times()).toEqual(before);
    for (const [name, key] of [
      ['correct_lines', 'lines'],
      ['edit_lines', 'edits'],
    ])
      expect((await client.callTool({ name, arguments: { [key]: [forged] } })).isError).toBe(true);
    expect(await times()).toEqual(before);

    // A text that looks like a line of its own never becomes one.
    for (const format of ['srt', 'fcpxml', 'jsx'])
      expect((await client.callTool({ name: 'save_subtitles', arguments: { format } })).isError).toBe(true);
    const vtt = readFileSync((await call('save_subtitles', { format: 'vtt' })).path, 'utf8');
    expect(vtt.match(/.* --> .*/g)).toEqual(before.map((time: string) => time.replaceAll(',', '.')));
    await call('edit_lines', { edits: [{ id: 1, text: 'uno' }] });
    const { path: saved } = await call('save_subtitles');
    expect(readFileSync(saved, 'utf8')).toBe(content.replace('one', 'uno').replace('two', 'dos'));
    expect(readFileSync(file, 'utf8')).toBe(content);
  });

  it('keeps the times the user changed when it starts afresh', async () => {
    const { file, call, studio } = await setUp();
    await call('open_subtitles', { path: file });
    const times = { start: '00:00:01,500', end: '00:00:02,500' };
    studio.changeTimes(studio.open.id, { id: 1, ...times });
    await call('edit_lines', { edits: [{ id: 1, text: '新' }] });
    const result = await call('open_subtitles', { path: file, fresh: true });
    expect(result.keptTimes).toContain('1 lines');
    expect(result.sample[0]).toMatchObject({ time: '00:00:01,500 --> 00:00:02,500' });
    expect(result.sample[0].text).toBeUndefined();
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
