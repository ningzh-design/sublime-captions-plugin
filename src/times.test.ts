import { describe, expect, it } from 'vitest';
import { editCue } from '../domain/subtitle/cueOps';
import { carryOver } from './carry';
import type { ReviewCue } from './changes';
import { CaptionSession } from './session';

const encode = (text: string) => new TextEncoder().encode(text);
const time = (second: number) => `00:00:${String(second).padStart(2, '0')},000`;
const at = (start: number, end = start + 1) => ({ start: time(start), end: time(end) });
/** Lines of a second each. */
const srt = (starts: number[]) =>
  starts.map((start, i) => `${i + 1}\n${time(start)} --> ${time(start + 1)}\nline number ${i + 1}`).join('\n\n');
const ass = [
  '[Events]',
  'Format: Layer, Start, End, Style, Text',
  'Dialogue: 0,0:00:10.00,0:00:11.00,Default,{\\i1}one, two',
  'Dialogue: 0,0:00:20.00,0:00:21.00,Default,three',
].join('\n');

const open = (content = srt([10, 20, 30]), name = 'talk.srt') => new CaptionSession(name, encode(content));
const ids = (session: CaptionSession) => session.data.cues.map((cue) => cue.id);
const lineOf = (session: CaptionSession, id: number): ReviewCue => session.data.cues.find((cue) => cue.id === id)!;

describe('changing the times of a line of the file', () => {
  it('keeps the times of the file, and goes back to them', () => {
    const session = open();
    session.changeTimes(2, at(21, 23));
    session.changeTimes(2, at(22, 24));
    expect(lineOf(session, 2)).toMatchObject({ ...at(22, 24), fileTimes: at(20) });
    expect(session.changedCount).toBe(1);
    expect(session.serialize().content).toContain('2\n00:00:22,000 --> 00:00:24,000\nline number 2');

    session.changeTimes(2, at(20));
    expect(lineOf(session, 2)).toMatchObject(at(20));
    expect(lineOf(session, 2)).not.toHaveProperty('fileTimes');
    expect(session.changedCount).toBe(0);
  });

  it('moves a line that passes another one, and back', () => {
    const session = open();
    const added = session.addLine({ ...at(25), text: 'mine' });
    session.changeTimes(1, at(27));
    expect(ids(session)).toEqual([2, added, 1, 3]);
    expect(lineOf(session, added).added?.label).toBe('2a');
    expect(session.serialize().lines).toBe(4);
    session.changeTimes(1, at(10));
    expect(ids(session)).toEqual([1, 2, added, 3]);
  });

  it('leaves the order of a file that is not in the order of time', () => {
    const session = open(srt([10, 20, 10, 20]));
    session.changeTimes(1, at(22));
    expect(ids(session)).toEqual([1, 2, 3, 4]);
  });

  it('refuses times that are none, and changes nothing', () => {
    const session = open();
    const before = session.data;
    expect(() => session.changeTimes(1, { start: 'soon', end: time(11) })).toThrow(/00:01:02,500/);
    expect(() => session.changeTimes(1, at(11, 11))).toThrow(/end after it starts/);
    expect(() => session.changeTimes(9, at(11))).toThrow(/Unknown line/);
    expect(session.data).toBe(before);
  });

  it('writes them into the line of an ASS file, whose other fields stay', () => {
    const session = open(ass, 'talk.ass');
    session.changeTimes(1, { start: '00:00:25,128', end: '01:00:26,500' });
    expect(lineOf(session, 1)).toMatchObject({ start: '00:00:25,120', end: '01:00:26,500' });
    expect(session.serialize().content).toBe(ass.replace('0:00:10.00,0:00:11.00', '0:00:25.12,1:00:26.50'));
    // Too short to be told apart in hundredths.
    expect(() => session.changeTimes(1, { start: '00:00:25,121', end: '00:00:25,128' })).toThrow(/end after/);
  });

  it('is not taken back by an edit from a tab with the earlier times', () => {
    const session = open();
    const stale = lineOf(session, 2);
    session.changeTimes(2, at(22));
    session.applyPatch({ cues: [editCue(stale, 'better')] });
    expect(lineOf(session, 2)).toMatchObject({ ...at(22), fileTimes: at(20), revision: { edited: 'better' } });
  });

  it('is not taken back when a stopped run goes on', () => {
    const session = open();
    session.startRun({ processingMode: 'optimize' });
    session.stopRun();
    session.changeTimes(2, at(22));
    session.continueRun();
    expect(session.remaining).toBe(3);
    expect(lineOf(session, 2)).toMatchObject({ ...at(22), fileTimes: at(20) });
  });

  it('cannot happen in any other way', () => {
    const session = open();
    const write = (cues: ReviewCue[]) => () => Object.assign(session, { data: { ...session.data, cues } });
    const { cues } = session.data;
    const [first, second, third] = cues;
    expect(write([{ ...first, start: time(9) }, second, third])).toThrow(/only the user/);
    expect(write([{ ...first, end: time(12) }, second, third])).toThrow(/only the user/);
    expect(write([{ ...first, fileTimes: at(1) }, second, third])).toThrow(/only the user/);
    expect(write([second, first, third])).toThrow(/only the user/);
    expect(write([first, second])).toThrow(/only the user/);
    expect(session.data.cues).toBe(cues);
    expect(write([editCue(first, 'better'), second, third])).not.toThrow();
  });

  it('comes along to a new export, unless that has other times for the line', () => {
    const session = open();
    session.changeTimes(1, at(12));
    session.changeTimes(3, at(33));
    const { data, carried } = carryOver(session.saved, open(srt([10, 20, 31])).data)!;
    expect(data.cues[0]).toMatchObject({ ...at(12), fileTimes: at(10) });
    expect(data.cues[2]).toMatchObject(at(31));
    expect(data.cues[2]).not.toHaveProperty('fileTimes');
    expect(carried).toMatchObject({ lines: 1, lost: [] });
  });
});
