import { describe, expect, it } from 'vitest';
import { currentText } from '../domain/subtitle/cueOps';
import { changeOf, countChanges, labelOf, revertCue, type ReviewCue } from './changes';
import { CaptionSession } from './session';

const encode = (text: string) => new TextEncoder().encode(text);
const time = (second: number, separator = ',') => `00:00:${String(second).padStart(2, '0')}${separator}000`;
/** Three lines, at 10, 20 and 30 seconds, each a second long. */
const starts = [10, 20, 30];
const srt = starts.map((start, i) => `${i + 1}\n${time(start)} --> ${time(start + 1)}\nline ${i + 1}`).join('\n\n');
const vtt = `WEBVTT\n\n${starts.map((start, i) => `${time(start, '.')} --> ${time(start + 1, '.')}\nline ${i + 1}`).join('\n\n')}`;
const ass = [
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:10.00,0:00:11.00,Default,,0,0,0,,line 1',
].join('\n');

const open = () => new CaptionSession('talk.srt', encode(srt));
const at = (start: number, text = 'mine', length = 1) => ({ start: time(start), end: time(start + length), text });
const labels = (session: CaptionSession) => session.data.cues.map(labelOf);
const lineOf = (session: CaptionSession, id: number): ReviewCue => session.data.cues.find((cue) => cue.id === id)!;
const translate = { processingMode: 'translate' as const, targetLanguage: 'fr' };

describe('adding a line the file misses', () => {
  it('puts the line where its start belongs, with a new id and a label', () => {
    const session = open();
    const id = session.addLine(at(22, '  mine  '));
    expect(id).toBe(4);
    expect(labels(session)).toEqual(['1', '2', '2a', '3']);
    expect(lineOf(session, id)).toMatchObject({
      id: 4,
      start: time(22),
      end: time(23),
      source: '',
      deleted: false,
      added: { after: 2, label: '2a' },
    });
    expect(currentText(lineOf(session, id))).toBe('mine');
    // The lines of the file are the same objects as before.
    expect(session.data.cues.filter((cue: ReviewCue) => !cue.added).map((cue) => cue.id)).toEqual([1, 2, 3]);
  });

  it('letters the lines added at the same place, and letters them anew when one goes', () => {
    const session = open();
    const first = session.addLine(at(22, 'first'));
    const third = session.addLine(at(26, 'third'));
    const second = session.addLine(at(24, 'second'));
    expect([first, third, second]).toEqual([4, 5, 6]);
    expect(session.data.cues.map((cue) => cue.id)).toEqual([1, 2, 4, 6, 5, 3]);
    expect(labels(session)).toEqual(['1', '2', '2a', '2b', '2c', '3']);
    expect(lineOf(session, third).added).toEqual({ after: 2, label: '2c' });

    session.removeLine(first);
    expect(session.data.cues.map((cue) => cue.id)).toEqual([1, 2, 6, 5, 3]);
    expect(labels(session)).toEqual(['1', '2', '2a', '2b', '3']);
    expect(lineOf(session, second).added?.label).toBe('2a');
  });

  it('calls a line before the first one 0a, and puts one after the last at the end', () => {
    const session = open();
    const before = session.addLine(at(5));
    const after = session.addLine(at(40));
    expect(labels(session)).toEqual(['0a', '1', '2', '3', '3a']);
    expect(lineOf(session, before).added).toEqual({ after: 0, label: '0a' });
    expect(lineOf(session, after).added).toEqual({ after: 3, label: '3a' });
  });

  it('puts a line that starts with another one after it', () => {
    const session = open();
    session.addLine(at(20));
    expect(labels(session)).toEqual(['1', '2', '2a', '3']);
    session.addLine(at(20, 'again'));
    expect(session.data.cues.map(currentText).slice(2, 4)).toEqual(['mine', 'again']);
  });

  it('goes on with aa after z', () => {
    const session = open();
    for (let i = 0; i < 28; i++)
      session.addLine({ start: `00:00:22,${String(i).padStart(3, '0')}`, end: time(23), text: 'x' });
    expect(labels(session).slice(26, 30)).toEqual(['2y', '2z', '2aa', '2ab']);
  });

  it('changes the text and the end of an added line where it stands', () => {
    const session = open();
    const early = session.addLine(at(22, 'early'));
    const late = session.addLine(at(22, 'late'));
    session.changeLine(early, { start: time(22), end: time(25), text: ' better ' });
    expect(session.data.cues.map((cue) => cue.id)).toEqual([1, 2, early, late, 3]);
    expect(lineOf(session, early)).toMatchObject({ start: time(22), end: time(25), added: { after: 2, label: '2a' } });
    expect(currentText(lineOf(session, early))).toBe('better');
    expect(changeOf(lineOf(session, early)).kind).toBe('added');
  });

  it('moves an added line with its start, and names it after its new place', () => {
    const session = open();
    const moved = session.addLine(at(22, 'moved'));
    const stays = session.addLine(at(24, 'stays'));
    session.changeLine(moved, at(12, 'moved'));
    expect(session.data.cues.map((cue) => cue.id)).toEqual([1, moved, 2, stays, 3]);
    expect(labels(session)).toEqual(['1', '1a', '2', '2a', '3']);
    expect(lineOf(session, moved)).toMatchObject({ start: time(12), end: time(13), added: { after: 1, label: '1a' } });
    expect(lineOf(session, stays).added).toEqual({ after: 2, label: '2a' });

    session.changeLine(moved, at(2, 'moved'));
    expect(labels(session)).toEqual(['0a', '1', '2', '2a', '3']);
  });

  it('brings a deleted added line back when it is changed', () => {
    const session = open();
    const id = session.addLine(at(22));
    session.edit([{ id, deleted: true }]);
    session.changeLine(id, at(22, 'back'));
    expect(lineOf(session, id).deleted).toBe(false);
    expect(currentText(lineOf(session, id))).toBe('back');
  });

  it('takes an added line out, and gives the next one a new id', () => {
    const session = open();
    const id = session.addLine(at(22));
    session.selectedIds = [2, id];
    session.removeLine(id);
    expect(session.data.cues.map((cue) => cue.id)).toEqual([1, 2, 3]);
    expect(session.selectedIds).toEqual([2]);
    expect(session.changedCount).toBe(0);
    expect(() => session.removeLine(id)).toThrow(/not a line that was added/);
    expect(session.addLine(at(5))).toBe(4);
  });

  it('refuses a line without a proper time or text, and changes nothing', () => {
    const session = open();
    const before = session.data.cues;
    const line = at(22);
    expect(() => session.addLine({ ...line, start: '00:00:22.000' })).toThrow(/00:01:02,500/);
    expect(() => session.addLine({ ...line, start: '0:00:22,000' })).toThrow(/00:01:02,500/);
    expect(() => session.addLine({ ...line, end: '00:00:61,000' })).toThrow(/00:01:02,500/);
    expect(() => session.addLine({ ...line, end: '00:00:23' })).toThrow(/00:01:02,500/);
    expect(() => session.addLine({ ...line, end: '' })).toThrow(/00:01:02,500/);
    expect(() => session.addLine({ ...line, end: line.start })).toThrow(/end after it starts/);
    expect(() => session.addLine({ ...line, end: time(21) })).toThrow(/end after it starts/);
    expect(() => session.addLine({ ...line, text: ' \n ' })).toThrow(/no text/);
    expect(session.data.cues).toBe(before);

    const id = session.addLine(line);
    const added = session.data.cues;
    expect(() => session.changeLine(id, { ...line, start: 'soon' })).toThrow(/00:01:02,500/);
    expect(() => session.changeLine(id, { ...line, end: line.start })).toThrow(/end after it starts/);
    expect(() => session.changeLine(id, { ...line, text: '' })).toThrow(/no text/);
    expect(session.data.cues).toBe(added);
  });

  it('takes hours over 99', () => {
    const session = open();
    session.addLine({ start: '100:00:00,000', end: '100:00:01,000', text: 'late' });
    expect(labels(session)).toEqual(['1', '2', '3', '3a']);
  });

  it('does not change or take out a line of the file', () => {
    const session = open();
    const before = session.data.cues;
    expect(() => session.changeLine(2, at(22))).toThrow(/Line 2 is not a line that was added/);
    expect(() => session.removeLine(2)).toThrow(/Line 2 is not a line that was added/);
    expect(() => session.changeLine(9, at(22))).toThrow(/Line 9 is not a line that was added/);
    expect(() => session.removeLine(9)).toThrow(/Line 9 is not a line that was added/);
    expect(session.data.cues).toBe(before);
  });

  it('adds no lines to an ASS file', () => {
    const session = new CaptionSession('talk.ass', encode(ass));
    expect(() => session.addLine(at(22))).toThrow(/ASS/);
    expect(session.data.cues).toHaveLength(1);
  });
});

describe('saving a file with added lines', () => {
  it('writes an added line at its place in an SRT file, and numbers the lines anew', () => {
    const session = open();
    session.addLine(at(22));
    session.addLine(at(5, 'first'));
    const { content, lines, warnings } = session.serialize();
    expect(lines).toBe(5);
    expect(warnings).toEqual([]);
    expect(content.trimEnd()).toBe(
      [
        `1\n${time(5)} --> ${time(6)}\nfirst`,
        `2\n${time(10)} --> ${time(11)}\nline 1`,
        `3\n${time(20)} --> ${time(21)}\nline 2`,
        `4\n${time(22)} --> ${time(23)}\nmine`,
        `5\n${time(30)} --> ${time(31)}\nline 3`,
      ].join('\n\n'),
    );
  });

  it('writes an added line at its place in a VTT file', () => {
    const session = new CaptionSession('talk.vtt', encode(vtt));
    session.addLine(at(22));
    const { content, lines } = session.serialize();
    expect(lines).toBe(4);
    expect(content.trimEnd()).toBe(
      [
        'WEBVTT',
        '00:00:10.000 --> 00:00:11.000\nline 1',
        '00:00:20.000 --> 00:00:21.000\nline 2',
        '00:00:22.000 --> 00:00:23.000\nmine',
        '00:00:30.000 --> 00:00:31.000\nline 3',
      ].join('\n\n'),
    );
  });

  it('writes the new text and time of a line that was changed', () => {
    const session = open();
    const id = session.addLine(at(22));
    session.changeLine(id, { start: time(12), end: time(14), text: 'two\nrows' });
    const { content } = session.serialize();
    expect(content).toContain(`2\n${time(12)} --> ${time(14)}\ntwo\nrows\n\n3\n${time(20)}`);
  });

  it('leaves out an added line that was deleted or taken out', () => {
    const session = open();
    const deleted = session.addLine(at(22, 'deleted'));
    const removed = session.addLine(at(24, 'removed'));
    session.edit([{ id: deleted, deleted: true }]);
    session.removeLine(removed);
    expect(changeOf(lineOf(session, deleted)).kind).toBe('deleted');
    const { content, lines } = session.serialize();
    expect(lines).toBe(3);
    expect(content).not.toMatch(/deleted|removed/);
    expect(content).toContain(`3\n${time(30)} --> ${time(31)}\nline 3`);
  });

  it('writes an added line beside deleted and edited lines of the file', () => {
    const session = open();
    session.addLine(at(22));
    session.edit([
      { id: 1, deleted: true },
      { id: 3, text: 'third' },
    ]);
    const { content, lines } = session.serialize();
    expect(lines).toBe(3);
    expect(content.trimEnd()).toBe(
      [
        `1\n${time(20)} --> ${time(21)}\nline 2`,
        `2\n${time(22)} --> ${time(23)}\nmine`,
        `3\n${time(30)} --> ${time(31)}\nthird`,
      ].join('\n\n'),
    );
  });
});

describe('a run on a file with added lines', () => {
  it('leaves an added line alone when it works on the whole file', () => {
    const session = open();
    const id = session.addLine(at(22));
    const added = lineOf(session, id);
    expect(session.startRun({ processingMode: 'optimize' })).toEqual({ queued: 3, unchanged: 0, keptUserEdits: 1 });
    const batch = session.nextBatch();
    expect(batch?.lines.map((line) => line.id)).toEqual([1, 2, 3]);
    expect(session.submit([1, 2, 3, id].map((line) => ({ id: line, text: `new ${line}` })))).toEqual([1, 2, 3]);
    expect(session.nextBatch()).toBeNull();
    expect(lineOf(session, id)).toBe(added);

    expect(session.startRun({ processingMode: 'optimize', redo: true }).queued).toBe(3);
    expect(session.nextBatch()?.lines.map((line) => line.id)).toEqual([1, 2, 3]);
    session.stopRun();
    expect(lineOf(session, id)).toBe(added);
    expect(session.data.cues.map(currentText)).toEqual(['new 1', 'new 2', 'mine', 'new 3']);
  });

  it('takes an added line for one of the file once another task begins', () => {
    const session = open();
    const id = session.addLine(at(22));
    expect(session.startRun(translate).queued).toBe(4);
    expect(session.nextBatch()?.lines.map((line) => line.text)).toContain('mine');
    session.submit([1, 2, 3, id].map((line) => ({ id: line, text: `fr ${line}` })));
    expect(changeOf(lineOf(session, id))).toMatchObject({ base: 'mine', kind: null });
    expect(labelOf(lineOf(session, id))).toMatch(/[a-z]$/);
    // It is still no line of the file, and can be taken out.
    session.removeLine(id);
    expect(session.data.cues).toHaveLength(3);
  });

  it('leaves a line alone that was added during the run', () => {
    const session = open();
    session.startRun({ processingMode: 'optimize' });
    session.submit([{ id: 1, text: 'new 1' }]);
    const id = session.addLine(at(22));
    expect(session.nextBatch()?.lines.map((line) => line.id)).toEqual([2, 3]);
    expect(session.submit([{ id, text: 'not mine' }])).toEqual([]);
    session.stopRun();
    session.continueRun();
    expect(session.nextBatch()?.lines.map((line) => line.id)).toEqual([2, 3]);
    expect(currentText(lineOf(session, id))).toBe('mine');
  });

  it('does not let the AI correct an added line', () => {
    const session = open();
    const id = session.addLine(at(22));
    expect(session.correct([{ id, text: 'not mine' }])).toEqual([]);
    expect(currentText(lineOf(session, id))).toBe('mine');
  });
});

describe('the mark of an added line', () => {
  it('is “added” and nothing else, whatever its text', () => {
    const session = open();
    const id = session.addLine(at(22, 'a very long line that nobody could read in the second it is shown'));
    expect(changeOf(lineOf(session, id))).toMatchObject({ base: '', segments: [], kind: 'added', kinds: ['added'] });
    session.changeLine(id, at(22, 'short'));
    expect(changeOf(lineOf(session, id)).kinds).toEqual(['added']);
  });

  it('is counted with the other marks', () => {
    const session = open();
    session.addLine(at(22));
    session.addLine(at(24));
    session.edit([{ id: 1, deleted: true }]);
    expect(countChanges(session.data.cues)).toEqual({ added: 2, deleted: 1 });
    expect(session.changedCount).toBe(3);
    expect(session.toCheck).toEqual([]);
  });

  it('stays when the line is reverted, and a deleted one comes back', () => {
    const session = open();
    const id = session.addLine(at(22));
    const added = lineOf(session, id);
    expect(revertCue(added)).toBe(added);
    session.edit([{ id, deleted: true }]);
    const back = revertCue(lineOf(session, id));
    expect(back).toMatchObject({ deleted: false, added: { after: 2, label: '2a' } });
    expect(currentText(back)).toBe('mine');
  });

  it('names a line by its number or its label', () => {
    const session = open();
    const id = session.addLine(at(22));
    expect(labelOf(lineOf(session, 2))).toBe('2');
    expect(labelOf(lineOf(session, id))).toBe('2a');
  });
});
