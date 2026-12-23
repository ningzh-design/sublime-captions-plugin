import { describe, expect, it } from 'vitest';
import { createCue, type Cue } from './model';
import {
  applyResults,
  canRestore,
  currentText,
  discardCue,
  editCue,
  hasDualProcessing,
  isModified,
  isPostTranslationProofread,
  markFailed,
  prepareRun,
  resetCue,
  restoreCue,
  settleRun,
  switchMode,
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
    expect(hasDualProcessing(translated)).toBe(true);

    const postProofread = switchMode(translated, 'optimize');
    expect(isPostTranslationProofread(postProofread)).toBe(true);
    expect(postProofread.revision.input).toBe('bonjour');
    expect(switchMode(postProofread, 'optimize')).toBe(postProofread);
  });

  it('is not post-translation proofreading after toggling Translate and back without running', () => {
    const toggled = switchMode(switchMode(cue(1, 'hello'), 'translate'), 'optimize');
    expect(toggled.history.map((revision) => revision.mode)).toEqual(['optimize', 'translate']);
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
