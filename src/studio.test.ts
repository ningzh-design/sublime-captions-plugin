import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Inbox } from './inbox';
import type { ServerMessage } from './messages';
import { Studio } from './studio';

const srt = (text: string) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`;

async function setUp() {
  const folder = mkdtempSync(path.join(tmpdir(), 'captions-'));
  const data = path.join(folder, 'data');
  for (const name of ['a', 'b']) writeFileSync(path.join(folder, `${name}.srt`), srt(name));
  const inbox = new Inbox(path.join(data, 'inbox'));
  const studio = new Studio(data, inbox);
  await studio.openFile(path.join(folder, 'a.srt'), false);
  return { folder: path.dirname(studio.open.source), inbox, studio };
}

afterEach(() => vi.restoreAllMocks());

describe('opening a file in the editor', () => {
  it('lists the subtitles in the folder and opens one by name', async () => {
    const { folder, studio } = await setUp();
    expect(await studio.subtitleChoices()).toEqual([
      { name: 'a.srt', isOpen: true },
      { name: 'b.srt', isOpen: false },
    ]);
    await studio.openFromEditor('b.srt');
    expect(studio.open.source).toBe(path.join(folder, 'b.srt'));
    await expect(studio.openFromEditor('../a.srt')).rejects.toThrow();
  });

  it('leaves a message for the AI client and keeps its old work out of the new file', async () => {
    const { inbox, studio } = await setUp();
    studio.startRun({ processingMode: 'optimize' });
    await studio.openFromEditor('b.srt');
    expect(studio.handover).toBe('unheard');
    expect(readFileSync(inbox.file, 'utf8')).toContain('b.srt');
    expect(() => studio.requireTakenOver()).toThrow(/b\.srt/);

    studio.takeOver();
    expect(readFileSync(inbox.file, 'utf8')).toBe('');
    expect(() => studio.requireTakenOver()).not.toThrow();
    expect(studio.handover).toBe('seen');
    studio.startRun({ processingMode: 'optimize' });
    expect(studio.handover).toBe('none');
  });

  it('knows whether anything tells the AI client', async () => {
    const { inbox, studio } = await setUp();
    vi.spyOn(inbox, 'isWatched', 'get').mockReturnValue(true);
    const messages: ServerMessage[] = [];
    studio.connect('tab', (message) => messages.push(message));
    await studio.openFromEditor('b.srt');
    expect(messages.at(-1)).toMatchObject({ type: 'session', handover: 'told' });
  });

  it('tells editors which lines the AI client has now', async () => {
    const { studio } = await setUp();
    const messages: ServerMessage[] = [];
    studio.startRun({ processingMode: 'optimize' });
    studio.connect('tab', (message) => messages.push(message));
    studio.nextBatch();
    expect(messages.at(-1)).toMatchObject({ type: 'activity', activity: { lineIds: [1] } });
    studio.submit([{ id: 1, text: 'A' }]);
    studio.nextBatch();
    expect(messages.at(-1)).toMatchObject({ type: 'activity', activity: { lineIds: [] } });
  });

  it('tells the AI client that the user wants to go on after a stop', async () => {
    const { inbox, studio } = await setUp();
    studio.startRun({ processingMode: 'optimize' });
    studio.nextBatch();
    studio.controlRun(studio.open.id, 'stop');
    expect(studio.nextBatch()).toBeNull();
    studio.controlRun(studio.open.id, 'continue');
    expect(studio.resuming).toBe('unheard');
    expect(readFileSync(inbox.file, 'utf8')).toContain('continue_run');
    studio.continueRun();
    expect(studio.nextBatch()?.lines).toHaveLength(1);
    expect(studio.resuming).toBeNull();
    expect(readFileSync(inbox.file, 'utf8')).toBe('');
  });

  it('finds the original of a file from the browser, or keeps a copy', async () => {
    const { folder, studio } = await setUp();
    const bytes = (text: string) => new TextEncoder().encode(srt(text));
    await studio.openFromEditor('b.srt', bytes('b'));
    expect(studio.open.source).toBe(path.join(folder, 'b.srt'));

    await studio.openFromEditor('b.srt', bytes('another b'));
    expect(studio.open.source).toContain(`${path.sep}imports${path.sep}`);
    expect(studio.open.outputDirectory).not.toBe(path.dirname(studio.open.source));
    expect(readFileSync(path.join(folder, 'b.srt'), 'utf8')).toBe(srt('b'));
    await expect(studio.openFromEditor('../evil.srt', bytes('x'))).rejects.toThrow();
    expect(existsSync(path.join(folder, 'evil.srt'))).toBe(false);
  });
});
