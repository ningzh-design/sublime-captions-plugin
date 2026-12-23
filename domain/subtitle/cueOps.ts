import type { Cue, ProcessingMode, Revision } from './model';

/** Text shown for the cue right now. */
export const currentText = (cue: Cue): string => cue.revision.edited ?? cue.revision.generated ?? cue.revision.input;

/** Whitespace-insensitive comparison used for change counts. */
export const textChanged = (before: string, after: string): boolean => before.trim() !== after.trim();

export const isModified = (cue: Cue): boolean => cue.deleted || currentText(cue) !== cue.revision.input;

/** True after the user discarded a model change that can be brought back. */
export const canRestore = (cue: Cue): boolean =>
  !cue.deleted &&
  cue.revision.generated !== undefined &&
  cue.revision.generated !== cue.revision.input &&
  currentText(cue) === cue.revision.input;

/** The line has a result in the current stage, from the model or the user. */
export const isProcessed = (cue: Cue): boolean => cue.revision.status === 'done' || cue.revision.edited !== undefined;

/** A translation stage that produced text, from the model or the user. */
const isTranslated = (revision: Revision): boolean =>
  revision.mode === 'translate' && (revision.generated !== undefined || revision.edited !== undefined);

/**
 * A proofread stage that runs on translated text. Switching to Translate and back without
 * running leaves an untouched translation stage in history, which does not count.
 */
export const isPostTranslationProofread = (cue: Cue): boolean =>
  cue.revision.mode === 'optimize' && cue.history.some(isTranslated);

/** The file text changed in an earlier stage and again in this one. */
export const hasDualProcessing = (cue: Cue): boolean =>
  cue.history.length > 0 &&
  textChanged(cue.source, cue.revision.input) &&
  textChanged(cue.revision.input, currentText(cue));

const withRevision = (cue: Cue, changes: Partial<Revision>): Cue => ({
  ...cue,
  revision: { ...cue.revision, ...changes },
});

export const editCue = (cue: Cue, text: string): Cue => withRevision(cue, { edited: text });

/** Undeletes a deleted cue; otherwise keeps the stage input instead of the model's change. */
export const discardCue = (cue: Cue): Cue =>
  cue.deleted ? { ...cue, deleted: false } : editCue(cue, cue.revision.input);

/** Discard used for batches: also undeletes. */
export const resetCue = (cue: Cue): Cue => ({ ...editCue(cue, cue.revision.input), deleted: false });

export const restoreCue = (cue: Cue): Cue =>
  cue.revision.generated === undefined ? cue : withRevision(cue, { edited: undefined });

export const setDeleted = (cue: Cue, deleted: boolean): Cue => (cue.deleted === deleted ? cue : { ...cue, deleted });

/**
 * Starts a new stage whose input is the current text. Earlier stages move to history,
 * so the left column always shows the result of the previous stage.
 */
export const switchMode = (cue: Cue, mode: ProcessingMode): Cue => {
  if (cue.revision.mode === mode) return cue;
  return {
    ...cue,
    history: [...cue.history, cue.revision],
    revision: { mode, input: currentText(cue), status: 'idle' },
  };
};

export interface RunOptions {
  mode: ProcessingMode;
  targetLanguage?: string;
  /** When non-empty, only these cues are (re)processed. */
  selectedIds?: ReadonlySet<number>;
}

/**
 * Marks the cues a run will process as queued and returns their ids in order.
 *
 * - Full run: lines without a result, plus translations into a different language.
 *   Manual edits are kept.
 * - Refine (selection): selected lines are processed again. Proofreading starts from
 *   the current text; translation starts again from the translation source.
 */
export function prepareRun(cues: Cue[], { mode, targetLanguage, selectedIds }: RunOptions) {
  const refine = !!selectedIds && selectedIds.size > 0;
  const queuedIds: number[] = [];
  const isTranslate = mode === 'translate';
  const target = isTranslate ? targetLanguage : undefined;

  const next = cues.map((cue) => {
    if (cue.deleted) return cue;

    let revision: Revision | null = null;
    if (refine) {
      if (!selectedIds.has(cue.id)) return cue;
      revision = isTranslate
        ? { mode, input: cue.revision.input, status: 'queued', targetLanguage: target }
        : { mode, input: currentText(cue), status: 'queued' };
    } else {
      if (cue.revision.edited !== undefined) return cue;
      const languageChanged = isTranslate && cue.revision.targetLanguage !== target;
      if (cue.revision.status === 'done' && !languageChanged) return cue;
      revision = { mode, input: cue.revision.input, status: 'queued', targetLanguage: target };
    }

    queuedIds.push(cue.id);
    return { ...cue, revision };
  });

  return { cues: next, queuedIds };
}

/** Applies model results to queued cues. Results for cues that are no longer queued are ignored. */
export function applyResults(cues: Cue[], results: ReadonlyMap<number, string>) {
  const appliedIds: number[] = [];
  const next = cues.map((cue) => {
    const text = results.get(cue.id);
    if (text === undefined || cue.revision.status !== 'queued') return cue;
    appliedIds.push(cue.id);
    return withRevision(cue, { generated: text, status: 'done' });
  });
  return { cues: appliedIds.length > 0 ? next : cues, appliedIds };
}

const setStatusWhere = (
  cues: Cue[],
  ids: ReadonlySet<number> | null,
  from: Revision['status'],
  to: Revision['status'],
) => {
  let changed = false;
  const next = cues.map((cue) => {
    if (cue.revision.status !== from || (ids && !ids.has(cue.id))) return cue;
    changed = true;
    return withRevision(cue, { status: to });
  });
  return changed ? next : cues;
};

export const markFailed = (cues: Cue[], ids: ReadonlySet<number>) => setStatusWhere(cues, ids, 'queued', 'failed');

/** Ends a run: anything still queued returns to idle so the next run picks it up. */
export const settleRun = (cues: Cue[]) => setStatusWhere(cues, null, 'queued', 'idle');
