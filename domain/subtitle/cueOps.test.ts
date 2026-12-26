import { describe, expect, it } from 'vitest';
import { createCue, type Cue } from './model';
import {
  applyResults,
  baseText,
  beginAnew,
  beginTask,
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
      prepareRun([beginTask(cue(1, 'hello'), 'translate')], { mode: 'translate', targetLanguage: 'fr' }).cues,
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
    const translating = beginTask(cue(1, 'hello'), 'translate');
    const translated = editCue(
      applyResults(prepareRun([translating], { mode: 'translate', targetLanguage: 'fr' }).cues, new Map([[1, 'salut']]))
        .cues[0],
      'Salut !',
    );
    const { cues } = prepareRun([translated], { mode: 'translate', targetLanguage: 'fr', selectedIds: ids(1) });
    expect(cues[0].revision).toEqual({ mode: 'translate', input: 'hello', status: 'queued', targetLanguage: 'fr' });
  });
});

describe('beginning another task', () => {
  const [proofread] = applyResults(
    prepareRun([cue(1, 'helo')], { mode: 'optimize' }).cues,
    new Map([[1, 'hello']]),
  ).cues;

  it('makes the current text the original and keeps the stages before', () => {
    const translating = beginTask(proofread, 'translate');
    expect(translating.revision).toEqual({ mode: 'translate', input: 'hello', status: 'idle' });
    expect(translating.history).toHaveLength(1);
    expect(isModified(translating)).toBe(false);
    expect([translating.source, baseText(translating)]).toEqual(['helo', 'hello']);
    expect(beginTask(translating, 'translate')).toBe(translating);

    const [translated] = applyResults(
      prepareRun([translating], { mode: 'translate', targetLanguage: 'fr' }).cues,
      new Map([[1, 'bonjour']]),
    ).cues;
    const again = beginTask(translated, 'optimize');
    expect(isPostTranslationProofread(again)).toBe(true);
    expect([again.revision.input, baseText(again)]).toEqual(['bonjour', 'bonjour']);
  });

  it('leaves a line without any work as the file has it', () => {
    const toggled = beginTask(beginTask(cue(1, 'hello'), 'translate'), 'optimize');
    expect(toggled).toEqual(cue(1, 'hello'));
  });

  it('can begin the same task anew', () => {
    const anew = beginAnew(editCue(proofread, 'Hello'), 'optimize');
    expect(anew.revision).toEqual({ mode: 'optimize', input: 'Hello', status: 'idle' });
    expect(prepareRun([anew], { mode: 'optimize' }).queuedIds).toEqual([1]);
  });

  it('takes no translation for one that was not made', () => {
    const translating = beginTask(cue(1, 'hello'), 'translate');
    const [settled] = settleRun(prepareRun([translating], { mode: 'translate', targetLanguage: 'fr' }).cues);
    expect(isPostTranslationProofread(beginTask(settled, 'optimize'))).toBe(false);
    // Typed before any language was asked for, it is a change of the original.
    expect(isPostTranslationProofread(beginTask(editCue(translating, 'Hello'), 'optimize'))).toBe(false);
    expect(isPostTranslationProofread(beginTask(editCue(settled, 'salut'), 'optimize'))).toBe(true);
  });

  it('knows the original in drafts from before there was a base', () => {
    const old = {
      ...proofread,
      history: [{ ...proofread.revision, mode: 'translate' as const, targetLanguage: 'fr' }],
    };
    expect(baseText({ ...old, revision: { mode: 'optimize', input: 'bonjour', status: 'idle' } })).toBe('bonjour');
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

  it('processes every line again, from the text each has', () => {
    const half = run(lines(), proofread, [1, 2], 'pf');
    half[3] = editCue(half[3], 'mine');
    expect(taskProgress(half, fr)).toEqual({ done: 0, left: 4, total: 4 });
    const { cues } = prepareRun(half, fr);
    expect(cues.map(({ revision }) => revision.input)).toEqual(['pf line 1', 'pf line 2', 'line 3', 'mine']);

    const translated = run(half, fr, [1, 4], 'fr');
    const next = prepareRun(translated, proofread);
    expect(next.queuedIds).toEqual(all);
    expect(next.cues.map(({ revision }) => revision.input)).toEqual(['fr pf line 1', 'pf line 2', 'line 3', 'fr mine']);
  });

  it('translates the translation when it is switched back', () => {
    const polished = run(run(lines(), fr, all, 'fr'), proofread, all, 'pf');
    for (const task of [fr, de]) {
      const { cues, queuedIds } = prepareRun(polished, task);
      expect(queuedIds).toEqual(all);
      expect(cues[0].revision.input).toBe('pf fr line 1');
    }
  });

  it('translates into another language from the text the task began with, also what the user edited', () => {
    const translated = run(run(lines(), proofread, all, 'pf'), fr, all, 'fr');
    translated[0] = editCue(translated[0], 'mine');
    expect(lineStates(translated, fr)).toEqual(['done', 'done', 'done', 'done']);
    const { cues, queuedIds } = prepareRun(translated, de);
    expect(queuedIds).toEqual(all);
    expect(cues.map(({ revision }) => revision.input)).toEqual(all.map((id) => `pf line ${id}`));
  });

  it('does lines again from the text before the task, except those of the user', () => {
    const translated = run(lines(), fr, all, 'fr');
    translated[0] = editCue(translated[0], 'mine');
    const { cues, queuedIds } = prepareRun(translated, { ...fr, redo: true });
    expect(queuedIds).toEqual([2, 3, 4]);
    expect(cues[1].revision.input).toBe('line 2');
  });

  it('leaves lines outside a selection as they are', () => {
    const translated = run(lines(), fr, all, 'fr');
    const { cues, queuedIds } = prepareRun(translated, { ...proofread, selectedIds: new Set([2]) });
    expect(queuedIds).toEqual([2]);
    expect(cues.map(currentText)).toEqual(all.map((id) => `fr line ${id}`));
    expect(cues[1].revision).toMatchObject({ mode: 'optimize', input: 'fr line 2' });
  });

  it('takes a line typed before the first translation for a change of the original', () => {
    const typed = lines();
    typed[0] = editCue(beginTask(typed[0], 'translate'), 'Line one');
    const { cues, queuedIds } = prepareRun(typed, fr);
    expect(queuedIds).toEqual(all);
    expect(cues[0].revision.input).toBe('Line one');
  });
});
