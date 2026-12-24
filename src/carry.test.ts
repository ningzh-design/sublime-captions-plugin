import { describe, expect, it } from 'vitest';
import { currentText } from '../domain/subtitle/cueOps';
import { carryOver } from './carry';
import { matchLines } from './match';
import { CaptionSession } from './session';

const time = (value: number) => `00:00:${value.toFixed(3).padStart(6, '0').replace('.', ',')}`;
const srt = (lines: [number, string][]) =>
  lines.map(([start, text], index) => `${index + 1}\n${time(start)} --> ${time(start + 1)}\n${text}\n`).join('\n');
const open = (lines: [number, string][]) => new CaptionSession('a.srt', new TextEncoder().encode(srt(lines)));

describe('matchLines', () => {
  const pairs = (before: string, after: string) => Object.fromEntries(matchLines(before.split(' '), after.split(' ')));

  it('keeps the order of repeated lines and finds long ones that were moved', () => {
    expect(pairs('yes a yes b', 'yes yes b')).toEqual({ 0: 0, 1: 2, 2: 3 });
    expect(pairs('intro middle ending', 'ending intro middle')).toEqual({ 0: 2, 1: 0, 2: 1 });
    expect(pairs('a b', 'c d')).toEqual({});
  });

  it('is quick with long files', () => {
    const before = Array.from({ length: 30_000 }, (_, i) => (i % 5 === 0 ? 'yes' : `line ${i}`));
    const after = before.filter((_, i) => i % 7 !== 3).map((line, i) => (i % 100 === 50 ? `other ${i}` : line));
    const started = performance.now();
    const found = matchLines(before, after);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(found.size).toBeGreaterThan(after.length * 0.98);
    found.forEach((a, b) => expect(before[a]).toBe(after[b]));
  });
});

describe('carryOver', () => {
  it('brings a translation, deletions and questions along', () => {
    const old = open([[1, '一'], [3, '二'], [5, '三'], [7, '四']]); // prettier-ignore
    old.startRun({ processingMode: 'translate', targetLanguage: 'en' });
    old.submit([
      { id: 1, text: 'one' },
      { id: 2, text: 'two', check: { reason: '?' } },
      { id: 3, text: 'three' },
      { id: 4, text: 'four' },
    ]);
    old.edit([{ id: 4, deleted: true }]);
    const { data, carried } = carryOver(old.saved, open([[2, '一'], [4, '二'], [6, '五'], [8, '四']]).data)!; // prettier-ignore
    expect(carried).toEqual({ lines: 3, left: 1, lost: [] });
    expect(data.cues.map(currentText)).toEqual(['one', 'two', '五', 'four']);
    expect(data.cues[1]).toMatchObject({ start: time(4), check: { reason: '?' } });
    expect(data.cues[3].deleted).toBe(true);

    const next = new CaptionSession('a.srt', new Uint8Array(), { ...data, stopped: [] });
    expect(next.startRun({ processingMode: 'translate', targetLanguage: 'en' }).queued).toBe(1);
  });

  it('knows a file whose text is the proofread one', () => {
    const old = open([[1, 'wun'], [3, 'too'], [5, 'free']]); // prettier-ignore
    old.startRun({ processingMode: 'optimize' });
    old.submit([{ id: 1, text: 'one' }, { id: 2, text: 'two' }, { id: 3, text: 'three' }]); // prettier-ignore
    const { data, carried } = carryOver(old.saved, open([[2, 'one'], [4, 'two'], [6, 'three']]).data)!; // prettier-ignore
    expect(carried).toMatchObject({ lines: 3, left: 0 });
    const next = new CaptionSession('a.srt', new Uint8Array(), { ...data, stopped: [] });
    expect(next.changedCount).toBe(0);
    expect(next.startRun({ processingMode: 'optimize' }).queued).toBe(0);
  });

  it('moves lines the user added with the line before them, unless the new file has them', () => {
    const old = open([[1, 'one'], [5, 'two'], [9, 'three']]); // prettier-ignore
    old.addLine({ start: time(3), end: time(4), text: 'extra' });
    old.addLine({ start: time(7), end: time(8), text: 'found' });
    const fresh = open([[11, 'one'], [15, 'two'], [17, 'found'], [19, 'three']]).data; // prettier-ignore
    const { data, carried } = carryOver(old.saved, fresh)!;
    expect(data.cues.map((cue) => [currentText(cue), cue.start])).toEqual([
      ['one', time(11)],
      ['extra', time(13)],
      ['two', time(15)],
      ['found', time(17)],
      ['three', time(19)],
    ]);
    expect(new Set(data.cues.map((cue) => cue.id)).size).toBe(5);
    expect(carried).toEqual({ lines: 1, left: 1, lost: [] });
  });
});
