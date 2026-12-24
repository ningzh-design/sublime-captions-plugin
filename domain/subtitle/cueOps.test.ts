import { describe, expect, it } from 'vitest';
import { createCue, type Cue } from './model';
import {
  applyResults,
  canRestore,
  currentText,
  discardCue,
  editCue,
  isModified,
  isPostTranslationProofread,
  lineStates,
  markFailed,
  prepareRun,
  resetCue,
  restoreCue,
  settleRun,
  switchMode,
  taskProgress,
  type RunOptions,
} from './cueOps';

const cue = (id: number, text: string): Cue => createCue(id, { start: '00:00:00,000', end: '00:00:01,000', text });
const ids = (...values: number[]) => new Set(values);

describe('editing a single cue', () => {
  const generated = applyResults(prepareRun([cue(1, 'helo')], { mode: 'optimize' }).cues, new Map([[1, 'hello']]))
    .cues[0];

  it('shows the model result as a modification', () => {
    expect(currentText(generated)).toBe('hello');
    expect(isModified(generated)).toBe(true);
    expect(canRestore(generated)).toBe(false);
  });

  it('discard keeps the input and allows restoring the result', () => {
    const discarded = discardCue(generated);
    expect(currentText(discarded)).toBe('helo');
    expect(isModified(discarded)).toBe(false);
    expect(canRestore(discarded)).toBe(true);
    expect(currentText(restoreCue(discarded))).toBe('hello');
  });

  it('manual edits win over the model result', () => {
    const edited = editCue(generated, 'Hello!');
    expect(currentText(edited)).toBe('Hello!');
    expect(currentText(restoreCue(edited))).toBe('hello');
  });

  it('discard on a deleted cue undeletes it; reset does both', () => {
    const deleted = { ...generated, deleted: true };
    expect(discardCue(deleted)).toMatchObject({ deleted: false });
    expect(currentText(discardCue(deleted))).toBe('hello');
    const reset = resetCue(deleted);
    expect(reset.deleted).toBe(false);
    expect(currentText(reset)).toBe('helo');
  });
});

describe('prepareRun', () => {
  it('queues unprocessed lines and keeps finished and edited ones', () => {
    const [done] = applyResults(prepareRun([cue(1, 'a')], { mode: 'optimize' }).cues, new Map([[1, 'A']])).cues;
    const edited = editCue(cue(2, 'b'), 'B');
    const fresh = cue(3, 'c');
    const deleted = { ...cue(4, 'd'), deleted: true };

    const { queuedIds, cues } = prepareRun([done, edited, fresh, deleted], { mode: 'optimize' });
    expect(queuedIds).toEqual([3]);
    expect(cues[2].revision.status).toBe('queued');
    expect(cues[0]).toBe(done);
  });

  it('retries failed lines on the next full run', () => {
    const queued = prepareRun([cue(1, 'a')], { mode: 'optimize' }).cues;
    const failed = settleRun(markFailed(queued, ids(1)));
    expect(failed[0].revision.status).toBe('failed');
    expect(prepareRun(failed, { mode: 'optimize' }).queuedIds).toEqual([1]);
  });

  it('re-translates lines when the target language changes', () => {
    const translated = applyResults(
      prepareRun([switchMode(cue(1, 'hello'), 'translate')], { mode: 'translate', targetLanguage: 'fr' }).cues,
      new Map([[1, 'bonjour']]),
    ).cues;
    expect(prepareRun(translated, { mode: 'translate', targetLanguage: 'fr' }).queuedIds).toEqual([]);
    const { cues, queuedIds } = prepareRun(translated, { mode: 'translate', targetLanguage: 'de' });
    expect(queuedIds).toEqual([1]);
    expect(cues[0].revision).toEqual({ mode: 'translate', input: 'hello', status: 'queued', targetLanguage: 'de' });
  });

  it('refine proofreads selected lines from their current text', () => {
    const edited = editCue(cue(1, 'a'), 'A!');
    const { cues, queuedIds } = prepareRun([edited, cue(2, 'b')], { mode: 'optimize', selectedIds: ids(1) });
    expect(queuedIds).toEqual([1]);
    expect(cues[0].revision).toEqual({ mode: 'optimize', input: 'A!', status: 'queued' });
  });

  it('refine re-translates selected lines from the translation source', () => {
    const translating = switchMode(cue(1, 'hello'), 'translate');
    const translated = editCue(
      applyResults(prepareRun([translating], { mode: 'translate', targetLanguage: 'fr' }).cues, new Map([[1, 'salut']]))
        .cues[0],
      'Salut !',
    );
    const { cues } = prepareRun([translated], { mode: 'translate', targetLanguage: 'fr', selectedIds: ids(1) });
    expect(cues[0].revision).toEqual({ mode: 'translate', input: 'hello', status: 'queued', targetLanguage: 'fr' });
  });
});

describe('switching modes', () => {
  it('starts a new stage from the current text and keeps history', () => {
    const proofread = applyResults(prepareRun([cue(1, 'helo')], { mode: 'optimize' }).cues, new Map([[1, 'hello']]))
      .cues[0];
    const translating = switchMode(proofread, 'translate');
    expect(translating.revision).toEqual({ mode: 'translate', input: 'hello', status: 'idle' });
    expect(translating.history).toHaveLength(1);
    expect(isModified(translating)).toBe(false);

    const translated = applyResults(
      prepareRun([translating], { mode: 'translate', targetLanguage: 'fr' }).cues,
      new Map([[1, 'bonjour']]),
    ).cues[0];

    const postProofread = switchMode(translated, 'optimize');
    expect(isPostTranslationProofread(postProofread)).toBe(true);
    expect(postProofread.revision.input).toBe('bonjour');
    expect(switchMode(postProofread, 'optimize')).toBe(postProofread);
  });

  it('is not post-translation proofreading after toggling Translate and back without running', () => {
    const toggled = switchMode(switchMode(cue(1, 'hello'), 'translate'), 'optimize');
    expect(toggled.history).toEqual([]);
    expect(isPostTranslationProofread(toggled)).toBe(false);
  });

  it('is not post-translation proofreading when the translation run produced nothing', () => {
    const translating = switchMode(cue(1, 'hello'), 'translate');
    const settled = settleRun(prepareRun([translating], { mode: 'translate', targetLanguage: 'fr' }).cues)[0];
    expect(isPostTranslationProofread(switchMode(settled, 'optimize'))).toBe(false);
  });

  it('is post-translation proofreading after a translation was generated or typed', () => {
    const translating = switchMode(cue(1, 'hello'), 'translate');
    const translated = applyResults(
      prepareRun([translating], { mode: 'translate', targetLanguage: 'fr' }).cues,
      new Map([[1, 'bonjour']]),
    ).cues[0];
    expect(isPostTranslationProofread(switchMode(translated, 'optimize'))).toBe(true);
    expect(isPostTranslationProofread(switchMode(editCue(translating, 'salut'), 'optimize'))).toBe(true);
    expect(isPostTranslationProofread(translated)).toBe(false);
  });
});

describe('run results', () => {
  it('ignores results for cues that are no longer queued', () => {
    const queued = prepareRun([cue(1, 'a'), cue(2, 'b')], { mode: 'optimize' }).cues;
    const settled = settleRun(queued);
    const { appliedIds, cues } = applyResults(settled, new Map([[1, 'A']]));
    expect(appliedIds).toEqual([]);
    expect(cues).toBe(settled);
    expect(settled.every((item) => item.revision.status === 'idle')).toBe(true);
  });
});

describe('going back and forth between proofreading and translating', () => {
  const lines = () => [1, 2, 3, 4].map((id) => cue(id, `line ${id}`));
  const fr = { mode: 'translate' as const, targetLanguage: 'fr' };
  const de = { mode: 'translate' as const, targetLanguage: 'de' };
  const proofread = { mode: 'optimize' as const };
  /** Runs a task and gives results for these lines only, as if it was stopped then. */
  const run = (cues: Cue[], task: RunOptions, done: number[], prefix: string) => {
    const prepared = prepareRun(cues, task);
    const results = prepared.cues
      .filter(({ id }) => done.includes(id))
      .map((item) => [item.id, `${prefix} ${item.revision.input}`] as const);
    return settleRun(applyResults(prepared.cues, new Map(results)).cues);
  };
  const all = [1, 2, 3, 4];

  it('loses nothing and changes no text when nothing is run', () => {
    const half = run(lines(), proofread, [1, 2], 'pf');
    const toggled = half.map((item) => switchMode(switchMode(item, 'translate'), 'optimize'));
    expect(toggled).toEqual(half);
    expect(half.map((item) => currentText(switchMode(item, 'translate')))).toEqual(half.map(currentText));
    expect(prepareRun(toggled, proofread).queuedIds).toEqual([3, 4]);
  });

  it('translates the proofread text, and the original where there is none', () => {
    const half = run(lines(), proofread, [1, 2], 'pf');
    expect(taskProgress(half, fr)).toMatchObject({ done: 0, left: 4, unproofread: 2 });
    const { cues } = prepareRun(half, fr);
    expect(cues.map(({ revision }) => revision.input)).toEqual(['pf line 1', 'pf line 2', 'line 3', 'line 4']);
  });

  it('proofreads only what is translated, and goes on with the rest afterwards', () => {
    const half = run(lines(), fr, [1, 2], 'fr');
    expect(lineStates(half, proofread)).toEqual(['left', 'left', 'untranslated', 'untranslated']);
    const polished = run(half, proofread, all, 'pf');
    expect(polished.map(currentText)).toEqual(['pf fr line 1', 'pf fr line 2', 'line 3', 'line 4']);
    expect(taskProgress(polished, proofread)).toMatchObject({ done: 2, left: 0, total: 2, untranslated: 2 });

    const next = prepareRun(polished, fr);
    expect(next.queuedIds).toEqual([3, 4]);
    expect(currentText(next.cues[0])).toBe('pf fr line 1');
    expect(switchMode(polished[0], 'translate')).toMatchObject({
      revision: { mode: 'translate', input: 'line 1', generated: 'fr line 1', edited: 'pf fr line 1' },
    });
  });

  it('counts every line without a translation as waiting for it, also proofread ones', () => {
    const half = run(run(lines(), proofread, [1, 2, 3], 'pf'), fr, [1], 'fr');
    expect(taskProgress(half, proofread)).toMatchObject({ done: 0, left: 1, untranslated: 3 });
    expect(taskProgress(half, fr)).toMatchObject({ done: 1, left: 3, unproofread: 1 });
  });

  it('starts another language from the text before the first translation', () => {
    const translated = run(run(lines(), proofread, all, 'pf'), fr, all, 'fr');
    const polished = run(translated, proofread, all, 'pf2');
    const { cues, queuedIds } = prepareRun(polished, de);
    expect(queuedIds).toEqual(all);
    expect(cues[0].revision.input).toBe('pf line 1');
    expect(cues[0].history.map(({ mode }) => mode)).toEqual(['optimize']);
  });

  it('keeps a translation the user edited, but translates an original they edited', () => {
    const translated = run(lines(), fr, all, 'fr');
    translated[0] = editCue(translated[0], 'mine');
    expect(lineStates(translated, proofread)).toEqual(['done', 'left', 'left', 'left']);
    expect(lineStates(translated, fr)).toEqual(['done', 'done', 'done', 'done']);

    const { cues } = prepareRun([editCue(cue(1, 'hello'), 'my hello')], fr);
    expect(cues[0].revision).toMatchObject({ input: 'my hello', status: 'queued' });
  });

  it('does lines again from the text before the task, except those of the user', () => {
    const translated = run(lines(), fr, all, 'fr');
    translated[0] = editCue(translated[0], 'mine');
    const { cues, queuedIds } = prepareRun(translated, { ...fr, redo: true });
    expect(queuedIds).toEqual([2, 3, 4]);
    expect(cues[1].revision.input).toBe('line 2');
  });

  it('leaves lines outside a selection in the stage they are in', () => {
    const translated = run(lines(), fr, all, 'fr');
    const { cues } = prepareRun(translated, { ...proofread, selectedIds: new Set([2]) });
    expect(cues[0]).toBe(translated[0]);
    expect(cues[1].revision).toMatchObject({ mode: 'optimize', input: 'fr line 2' });
  });

  it('does not take a file for a translated one because of a typed line', () => {
    const typed = lines();
    typed[0] = editCue(switchMode(typed[0], 'translate'), 'salut');
    expect(lineStates(typed, proofread)).toEqual(['done', 'left', 'left', 'left']);
  });
});
