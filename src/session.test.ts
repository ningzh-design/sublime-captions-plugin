import { describe, expect, it } from 'vitest';
import { currentText, editCue } from '../domain/subtitle/cueOps';
import { CaptionSession } from './session';

const encode = (text: string) => new TextEncoder().encode(text);
const srt = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const second = String(i % 60).padStart(2, '0');
    const minute = String(Math.floor(i / 60)).padStart(2, '0');
    return `${i + 1}\n00:${minute}:${second},000 --> 00:${minute}:${second},900\nline number ${i + 1}`;
  }).join('\n\n');
const open = (count = 3) => new CaptionSession('talk.srt', encode(srt(count)));
const translate = { processingMode: 'translate' as const, targetLanguage: 'fr' };

describe('CaptionSession', () => {
  it('hands out every line once, in order, and finishes', () => {
    const session = open(130);
    session.startRun(translate);
    const seen: number[] = [];
    for (let batch = session.nextBatch(); batch; batch = session.nextBatch()) {
      seen.push(...batch.lines.map((line) => line.id));
      session.submit(batch.lines.map(({ id }) => ({ id, text: `fr ${id}` })));
    }
    expect(seen).toEqual(Array.from({ length: 130 }, (_, i) => i + 1));
    expect(session.remaining).toBe(0);
    expect(currentText(session.data.cues[129])).toBe('fr 130');
  });

  it('begins a long run with a small batch, also after a stop, but does not split a short one', () => {
    const sizeOf = (session: CaptionSession) => session.nextBatch()?.lines.length;
    const finish = (session: CaptionSession) =>
      session.submit(session.batchIds.map((id) => ({ id, text: `fr ${id}` })));
    const session = open(200);
    session.startRun(translate);
    expect(sizeOf(session)).toBe(15);
    finish(session);
    expect(sizeOf(session)).toBe(60);
    session.stopRun();
    session.continueRun();
    expect(sizeOf(session)).toBe(15);
    // Asked for once more, for example when the editor has moved: the run is on already.
    session.continueRun();
    expect(sizeOf(session)).toBe(60);

    const short = open(30);
    short.startRun(translate);
    expect(sizeOf(short)).toBe(30);
  });

  it('knows the unchanged lines only up to a line of the batch', () => {
    const session = open(100);
    session.startRun({ processingMode: 'optimize' });
    session.nextBatch();
    expect(session.unchangedUpTo(2)).toEqual([
      { id: 1, text: 'line number 1' },
      { id: 2, text: 'line number 2' },
    ]);
    expect(session.unchangedUpTo(15)).toHaveLength(15);
    expect(session.unchangedUpTo(16)).toEqual([]);
    session.stopRun();
    expect(session.unchangedUpTo(2)).toEqual([]);
  });

  it('says how long a translation may be, but not a proofread line', () => {
    const session = open(1);
    session.startRun(translate);
    expect(session.nextBatch()?.lines[0].max).toBe(22);
    session.startRun({ processingMode: 'translate', targetLanguage: 'zh' });
    expect(session.nextBatch()?.lines[0].max).toBe(8);
    session.startRun({ processingMode: 'optimize' });
    expect(session.nextBatch()?.lines[0]).not.toHaveProperty('max');
  });

  it('returns lines the AI left out again', () => {
    const session = open();
    session.startRun(translate);
    session.submit([{ id: 2, text: 'deux' }]);
    expect(session.nextBatch()?.lines.map((line) => line.id)).toEqual([1, 3]);
    expect(session.remaining).toBe(2);
  });

  it('stops, keeps what is done and goes on with the rest', () => {
    const session = open();
    session.startRun(translate);
    session.submit([{ id: 1, text: 'un' }]);
    session.stopRun();
    expect(session.submit([{ id: 2, text: 'deux' }])).toEqual([]);
    expect(session.nextBatch()).toBeNull();
    expect(session.stoppedIds).toEqual([2, 3]);
    session.edit([{ id: 2, text: 'mine' }]);
    session.continueRun();
    expect(session.nextBatch()?.lines.map((line) => line.id)).toEqual([3]);
    session.submit([{ id: 3, text: 'trois' }]);
    expect(session.data.cues.map(currentText)).toEqual(['un', 'mine', 'trois']);
  });

  it('remembers after a restart where a run was stopped', () => {
    const reopen = (session: CaptionSession) =>
      new CaptionSession('talk.srt', encode(srt(3)), JSON.parse(JSON.stringify(session.saved)));
    const session = open();
    session.startRun(translate);
    session.submit([{ id: 1, text: 'un' }]);
    // The client was closed during the run, and after a stop.
    const interrupted = reopen(session);
    session.stopRun();
    for (const restored of [interrupted, reopen(session), reopen(reopen(session))]) {
      expect(restored.stoppedIds).toEqual([2, 3]);
      expect(restored.remaining).toBe(0);
      expect(restored.data).not.toHaveProperty('stopped');
      restored.continueRun();
      expect(restored.nextBatch()?.lines.map((line) => line.id)).toEqual([2, 3]);
      restored.submit([2, 3].map((id) => ({ id, text: `fr ${id}` })));
      expect(restored.data.cues.map(currentText)).toEqual(['un', 'fr 2', 'fr 3']);
      expect(restored.data.cues[1].revision.targetLanguage).toBe('fr');
      expect(reopen(restored).stoppedIds).toEqual([]);
    }
  });

  it('keeps the earlier result of a line when a redo is cut off by a restart', () => {
    const session = open();
    session.startRun(translate);
    session.submit([1, 2, 3].map((id) => ({ id, text: `fr ${id}` })));
    session.startRun({ ...translate, lineIds: [2] });
    const restored = new CaptionSession('talk.srt', encode(srt(3)), session.saved);
    expect(currentText(restored.data.cues[1])).toBe('fr 2');
    expect(restored.stoppedIds).toEqual([2]);
    expect(session.remaining).toBe(1);
  });

  it('finds the lines left over in a draft from before they were kept', () => {
    const session = open();
    const reopen = () => new CaptionSession('talk.srt', encode(srt(3)), session.data).stoppedIds;
    expect(reopen()).toEqual([]);
    session.startRun(translate);
    session.submit([{ id: 1, text: 'un' }]);
    session.stopRun();
    expect(reopen()).toEqual([2, 3]);
    session.edit([{ id: 3, text: 'mine' }]);
    expect(reopen()).toEqual([2]);
    session.startRun({ ...translate, lineIds: [2] });
    session.submit([{ id: 2, text: 'deux' }]);
    expect(reopen()).toEqual([]);
  });

  it('gives lines their earlier result back when redoing them is stopped', () => {
    const session = open();
    session.startRun(translate);
    session.submit([1, 2, 3].map((id) => ({ id, text: `fr ${id}` })));
    session.startRun({ ...translate, lineIds: [2] });
    session.stopRun();
    expect(currentText(session.data.cues[1])).toBe('fr 2');
    expect(session.data.cues[1].revision.status).toBe('done');
  });

  it('does finished lines again from the original, but not those the user edited', () => {
    const session = open();
    session.startRun({ processingMode: 'optimize' });
    session.submit([1, 2, 3].map((id) => ({ id, text: `new ${id}` })));
    session.applyPatch({ cues: [editCue(session.data.cues[1], 'mine')] });
    expect(session.startRun({ processingMode: 'optimize' }).queued).toBe(0);
    expect(session.startRun({ processingMode: 'optimize', redo: true }).queued).toBe(2);
    expect(session.nextBatch()?.lines.map(({ text }) => text)).toEqual(['line number 1', 'line number 3']);
    session.stopRun();
    expect(session.data.cues.map(currentText)).toEqual(['new 1', 'mine', 'new 3']);
  });

  it('begins another task with the text as it is, for every line', () => {
    const session = open(4);
    session.startRun(translate);
    session.submit([1, 2].map((id) => ({ id, text: `fr ${id}` })));
    session.stopRun();
    session.applyPatch({ cues: [editCue(session.data.cues[1], 'mine')] });

    expect(session.startRun({ processingMode: 'optimize' }).queued).toBe(4);
    expect(session.nextBatch()?.lines.map(({ text }) => text)).toEqual([
      'fr 1',
      'mine',
      'line number 3',
      'line number 4',
    ]);
    session.submit([1, 2, 3, 4].map((id) => ({ id, text: `pf ${id}` })));

    expect(session.startRun(translate).queued).toBe(4);
    expect(session.nextBatch()?.lines[0].text).toBe('pf 1');
  });

  it('puts one task in the place of another that is still on', () => {
    const session = open();
    session.startRun(translate);
    session.submit([{ id: 1, text: 'fr 1' }]);
    expect(session.startRun({ processingMode: 'optimize' }).queued).toBe(3);
    expect(session.nextBatch()?.lines.map(({ text }) => text)).toEqual(['fr 1', 'line number 2', 'line number 3']);
  });

  it('brings the work back when the task is switched back before anything was done', () => {
    const session = open(4);
    session.startRun({ processingMode: 'optimize' });
    session.submit([
      { id: 1, text: 'new 1' },
      { id: 2, text: 'line number 2', check: { reason: 'Why?', options: ['x'] } },
    ]);
    session.stopRun();
    const { cues } = session.data;
    const { stopped } = session.saved;
    expect(stopped).toHaveLength(2);

    session.switchTask('translate');
    expect(session.data.context.processingMode).toBe('translate');
    expect(session.data.cues.map(currentText)).toEqual(cues.map(currentText));
    expect(session.data.cues.every(({ revision }) => revision.status === 'idle')).toBe(true);
    expect([session.toCheck, session.saved.stopped]).toEqual([[], []]);
    expect(session.changedCount).toBe(1);

    // Also after the file was closed in between.
    const reopened = new CaptionSession('talk.srt', encode(srt(4)), JSON.parse(JSON.stringify(session.saved)));
    for (const one of [session, reopened]) {
      one.switchTask('optimize');
      expect(one.data.cues).toEqual(cues);
      expect(one.saved.stopped).toEqual(stopped);
      expect(one.toCheck.map(({ id }) => id)).toEqual([2]);
    }
  });

  it.each([
    ['an edit', (session: CaptionSession) => session.edit([{ id: 3, text: 'mine' }])],
    ['a deleted line', (session: CaptionSession) => session.edit([{ id: 3, deleted: true }])],
    [
      'an added line',
      (session: CaptionSession) => session.addLine({ start: '00:00:01,950', end: '00:00:01,990', text: 'x' }),
    ],
  ])('begins anew when the task is switched back after %s', (_name, change) => {
    const session = open();
    session.startRun({ processingMode: 'optimize' });
    session.submit([1, 2, 3].map((id) => ({ id, text: `new ${id}` })));
    session.switchTask('translate');
    change(session);
    const texts = session.data.cues.map(currentText);
    session.switchTask('optimize');
    expect(session.data.cues.map(currentText)).toEqual(texts);
    expect(session.saved.before?.mode).toBe('translate');
    const kept = session.data.cues.filter(({ deleted }) => !deleted);
    expect(session.startRun({ processingMode: 'optimize' }).queued).toBe(kept.length);
  });

  describe('after a run of some lines only', () => {
    /** Lines 2 and 3 of five are proofread, and line 4 is edited by hand. */
    const partly = () => {
      const session = open(5);
      session.startRun({ processingMode: 'optimize', lineIds: [2, 3] });
      session.submit([2, 3].map((id) => ({ id, text: `new ${id}` })));
      session.applyPatch({ cues: [editCue(session.data.cues[3], 'mine')] });
      return session;
    };
    const texts = ['line number 1', 'new 2', 'new 3', 'mine', 'line number 5'];

    it('begins with every line, done before or not', () => {
      const session = partly();
      session.switchTask('translate');
      expect(session.data.context.lineCount).toBeUndefined();
      expect(session.startRun(translate).queued).toBe(5);
      expect(session.nextBatch()?.lines.map(({ text }) => text)).toEqual(texts);
    });

    it('brings back which lines were done, and does only the others then', () => {
      const session = partly();
      const { cues } = session.data;
      session.switchTask('translate');
      session.switchTask('optimize');
      expect(session.data.cues).toEqual(cues);
      expect(session.startRun({ processingMode: 'optimize' }).queued).toBe(2);
      expect(session.nextBatch()?.lines.map(({ id }) => id)).toEqual([1, 5]);
    });

    it('takes the mixed text when only some lines were done with the other task too', () => {
      const session = partly();
      session.startRun({ ...translate, lineIds: [1, 2] });
      session.submit([1, 2].map((id) => ({ id, text: `fr ${id}` })));
      expect(session.data.cues.map(currentText)).toEqual(['fr 1', 'fr 2', 'new 3', 'mine', 'line number 5']);
      expect(session.startRun({ processingMode: 'optimize' }).queued).toBe(5);
      expect(session.nextBatch()?.lines.map(({ text }) => text)).toEqual([
        'fr 1',
        'fr 2',
        'new 3',
        'mine',
        'line number 5',
      ]);
    });
  });

  it('does not switch a file nothing was done with', () => {
    const session = open();
    const { data } = session;
    session.switchTask('translate');
    expect(session.data).toBe(data);
  });

  it('goes on with the lines of the same task when it is started again', () => {
    const session = open();
    session.startRun({ processingMode: 'optimize' });
    session.submit([1, 2, 3].map((id) => ({ id, text: `new ${id}` })));
    session.startRun({ processingMode: 'optimize', redo: true });
    session.submit([{ id: 1, text: 'newer 1' }]);
    expect(session.startRun({ processingMode: 'optimize' }).queued).toBe(2);
  });

  it('gives back a proofread translation when translating it again is stopped', () => {
    const session = open();
    session.startRun(translate);
    session.submit([1, 2, 3].map((id) => ({ id, text: `fr ${id}` })));
    session.startRun({ processingMode: 'optimize' });
    session.submit([1, 2, 3].map((id) => ({ id, text: `fr ${id}!` })));

    expect(session.startRun(translate).queued).toBe(3);
    expect(session.nextBatch()?.lines[0].text).toBe('fr 1!');
    session.stopRun();
    expect(session.data.cues.map(currentText)).toEqual(['fr 1!', 'fr 2!', 'fr 3!']);
  });

  it('leaves out chosen lines that are deleted or have no text to translate', () => {
    const session = open();
    session.startRun(translate);
    session.submit([1, 2, 3].map((id) => ({ id, text: `fr ${id}` })));
    session.edit([{ id: 1, deleted: true }]);
    const added = session.addLine({ start: '00:00:01,950', end: '00:00:01,990', text: 'ajout' });
    expect(session.startRun({ ...translate, lineIds: [1, added] }).queued).toBe(0);
    expect(session.data.context.lineCount).toBeUndefined();
    expect(session.startRun({ ...translate, lineIds: [1, 2, added] }).queued).toBe(1);
    expect(session.data.context.lineCount).toBe(1);
    session.submit([{ id: 2, text: 'encore' }]);
    expect(session.cuesById([1, 2, added]).map(currentText)).toEqual(['fr 1', 'encore', 'ajout']);
    // A proofread is of the text the added line has.
    expect(session.startRun({ processingMode: 'optimize', lineIds: [1, added] }).queued).toBe(1);
    expect(session.nextBatch()?.lines).toEqual([{ id: added, text: 'ajout' }]);
  });

  it('keeps names and wishes for the file, and those for a few lines apart', () => {
    const session = open();
    session.setNotes({ terms: 'SubLime', wishes: 'casual' });
    session.startRun({ processingMode: 'optimize', lineIds: [1], wishes: 'shorter', userContext: 'SubLime\nNing' });
    expect(session.data.context).toMatchObject({
      userContext: 'SubLime\nNing',
      wishes: 'casual',
      lineWishes: 'shorter',
    });
    session.startRun({ processingMode: 'optimize' });
    expect(session.data.context).toMatchObject({ userContext: 'SubLime\nNing', wishes: 'casual' });
    expect(session.data.context.lineWishes).toBeUndefined();
  });

  it('corrects earlier results during a run, but not lines that are the user’s', () => {
    const session = open(4);
    session.startRun({ processingMode: 'optimize' });
    session.submit([1, 2, 3].map((id) => ({ id, text: `Lee ${id}` })));
    session.applyPatch({ cues: [editCue(session.data.cues[1], 'mine')] });
    expect(session.correct([1, 2, 4].map((id) => ({ id, text: `Li ${id}` })))).toEqual([1]);
    expect(session.data.cues.map(currentText)).toEqual(['Li 1', 'mine', 'Lee 3', 'line number 4']);
    expect(session.data.cues[0].revision.edited).toBeUndefined();
    expect(session.remaining).toBe(1);
  });

  it('ignores ids that are not waiting', () => {
    const session = open();
    session.startRun({ ...translate, lineIds: [1] });
    expect(
      session.submit([
        { id: 1, text: 'un' },
        { id: 2, text: 'deux' },
        { id: 99, text: 'x' },
      ]),
    ).toEqual([1]);
    expect(currentText(session.data.cues[1])).toBe('line number 2');
  });

  it('keeps an edit the user made while the AI was working', () => {
    const session = open();
    session.startRun(translate);
    session.applyPatch({ cues: [editCue(session.data.cues[0], 'mine')] });
    session.submit([{ id: 1, text: 'theirs' }]);
    expect(currentText(session.data.cues[0])).toBe('mine');
  });

  it('accepts results after the editor reloaded and reset the line status', () => {
    const session = open();
    session.startRun(translate);
    const cue = session.data.cues[0];
    session.applyPatch({ cues: [{ ...cue, revision: { ...cue.revision, status: 'idle' } }] });
    session.submit([{ id: 1, text: 'un' }]);
    expect(currentText(session.data.cues[0])).toBe('un');
  });

  it('asks the user about a line until a new result replaces it', () => {
    const session = open();
    const check = { reason: 'Unclear', options: ['one'] };
    session.startRun({ processingMode: 'optimize' });
    session.submit([{ id: 1, text: 'line number 1', check }]);
    session.edit([{ id: 2, check }]);
    expect(session.toCheck.map((cue) => cue.id)).toEqual([1, 2]);
    session.startRun({ processingMode: 'optimize', lineIds: [1] });
    session.submit([{ id: 1, text: 'Line number 1' }]);
    expect(session.toCheck.map((cue) => cue.id)).toEqual([2]);
  });

  it('keeps the selection apart from the lines', () => {
    const session = open();
    const { cues } = session.data;
    session.applyPatch({ selectedIds: [2, 3] });
    expect(session.selectedIds).toEqual([2, 3]);
    expect(session.data.cues).toBe(cues);
  });

  it('changes nothing when an edit names an unknown line', () => {
    const session = open();
    expect(() =>
      session.edit([
        { id: 1, text: 'x' },
        { id: 50, text: 'y' },
      ]),
    ).toThrow(/50/);
    expect(currentText(session.data.cues[0])).toBe('line number 1');
  });

  it('writes deletions and edits with the original timing', () => {
    const session = open();
    session.edit([
      { id: 1, deleted: true },
      { id: 2, text: 'second' },
    ]);
    const { content, lines } = session.serialize();
    expect(lines).toBe(2);
    expect(content).toContain('00:00:01,000 --> 00:00:01,900\nsecond');
    expect(content).not.toContain('line number 1');
  });

  it('warns only about changed ASS lines with tags inside the text', () => {
    const line = (text: string) => `Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,${text}`;
    const ass = [
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      line('{\\an8}Hello, there'),
      line('Hello, {\\i1}big{\\i0} world'),
      line('Not {\\i1}changed{\\i0}'),
    ].join('\n');
    const session = new CaptionSession('talk.ass', encode(ass));
    session.edit([
      { id: 1, text: 'Salut' },
      { id: 2, text: 'Bonjour' },
    ]);
    const { content, warnings } = session.serialize();
    expect(warnings).toEqual([{ code: 'styleTagsLost', lineIds: [2] }]);
    expect(content).toContain('{\\an8}Salut');
    expect(content).toContain('Not {\\i1}changed{\\i0}');
  });
});

it('opens a draft from before drawings were left out', () => {
  const event = (text: string) => `Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,${text}`;
  const content = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    event('{\\p1}m 0 0 l 9 9'),
    event('上\\h下'),
  ].join('\n');
  const bytes = new TextEncoder().encode(content);
  const { data } = new CaptionSession('a.ass', bytes);
  const [line] = data.cues;
  const old = (id: number, text: string, assLineIndex: number) => ({
    ...line,
    id,
    source: text,
    revision: { ...line.revision, input: text },
    format: { assLineIndex },
  });
  const cues = [old(1, 'm 0 0 l 9 9', 2), old(2, '上\\h下', 3)];
  const session = new CaptionSession('a.ass', bytes, { ...data, cues });
  expect(session.data.cues.map(({ id, source }) => [id, source])).toEqual([[2, '上 下']]);
  expect(session.serialize().content).toBe(content);
});
