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

/**
 * A translation stage that produced text, from the model or the user. What the user types before a run has asked for a
 * language is a change of the original.
 */
const isTranslated = (revision: Revision): boolean =>
  revision.mode === 'translate' &&
  (revision.generated !== undefined || (revision.edited !== undefined && revision.targetLanguage !== undefined));

/** A proofread stage that runs on translated text. A translation stage without a result does not count. */
export const isPostTranslationProofread = (cue: Cue): boolean =>
  cue.revision.mode === 'optimize' && cue.history.some(isTranslated);

/** What the line is compared with: its text when the task was last switched, or that of the file. */
export const baseText = (cue: Cue): string =>
  // Work from before there was a base has it where the translation was proofread.
  cue.base ?? (isPostTranslationProofread(cue) ? cue.revision.input : cue.source);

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

const textOf = (revision: Revision): string => revision.edited ?? revision.generated ?? revision.input;

/** The model or the user gave this stage a text. */
const hasResult = (revision: Revision): boolean => revision.generated !== undefined || revision.edited !== undefined;

/** The stages that led to the current text. Those that were entered but never got a result do not count. */
const stagesOf = (cue: Cue): Revision[] => [...cue.history, cue.revision].filter(hasResult);

/**
 * The line at the beginning of another task: its text as it is now becomes the original, as if it came from a new file.
 * The stages before are only kept for what can be saved, such as both languages.
 */
export const beginAnew = (cue: Cue, mode: ProcessingMode): Cue => {
  const input = currentText(cue);
  const history = stagesOf(cue);
  const isNew = history.length === 0 && cue.base === undefined;
  return { ...cue, ...(!isNew && { base: input }), history, revision: { mode, input, status: 'idle' } };
};

/** The line in this task: as it is, or at its beginning when another task is on. */
export const beginTask = (cue: Cue, mode: ProcessingMode): Cue =>
  cue.revision.mode === mode ? cue : beginAnew(cue, mode);

export interface Task {
  mode: ProcessingMode;
  targetLanguage?: string;
}

/**
 * What a run on the whole file means for a line:
 * - done: it has the result of this task, or a text of the user's that is kept
 * - left: the run processes it
 * - deleted
 */
export type LineState = 'done' | 'left' | 'deleted';

function lineState(cue: Cue, { mode, targetLanguage }: Task): LineState {
  if (cue.deleted) return 'deleted';
  const { revision } = cue;
  // Another task begins with every line.
  if (revision.mode !== mode || !hasResult(revision)) return 'left';
  // A line that was added and written as a translation has nothing to start from.
  if (mode === 'optimize' || !baseText(cue).trim()) return 'done';
  return isTranslated(revision) && revision.targetLanguage === targetLanguage ? 'done' : 'left';
}

/** The state of every line for a task, in order. It does not depend on which task is chosen at the moment. */
export const lineStates = (cues: Cue[], task: Task): LineState[] => cues.map((cue) => lineState(cue, task));

export interface RunOptions extends Task {
  /** When non-empty, only these cues are (re)processed. */
  selectedIds?: ReadonlySet<number>;
  /** Full run: also lines that have a result, again from the text they had before it. Manual edits are kept. */
  redo?: boolean;
}

/** Whether the line's text is the user's own, which a run on the whole file keeps once the line is done. */
export const isUsersText = (cue: Cue): boolean => cue.revision.edited !== undefined;

/**
 * Marks the cues a run will process as queued and returns their ids in order. With another task than before, every line
 * begins it with the text it has now; see `beginTask`.
 *
 * - Full run: the lines that are left for this task, see `lineStates`. A translation into another language starts
 *   again from the text the earlier one started from.
 * - Refine (selection): selected lines are processed again. Proofreading starts from the current text; translation
 *   starts again from the translation source.
 */
export function prepareRun(cues: Cue[], { mode, targetLanguage, selectedIds, redo = false }: RunOptions) {
  const refine = !!selectedIds && selectedIds.size > 0;
  const queuedIds: number[] = [];
  const isTranslate = mode === 'translate';

  const next = cues.map((before) => {
    const cue = beginTask(before, mode);
    const state = lineState(cue, { mode, targetLanguage });
    const isWanted = refine
      ? selectedIds.has(cue.id) && !cue.deleted
      : state === 'left' || (redo && state === 'done' && !isUsersText(cue));
    if (!isWanted) return cue;

    const isFromInput = isTranslate ? isTranslated(cue.revision) : !refine && !isUsersText(cue);
    const revision: Revision = {
      mode,
      input: isFromInput ? cue.revision.input : currentText(cue),
      status: 'queued',
      targetLanguage: isTranslate ? targetLanguage : undefined,
    };
    queuedIds.push(cue.id);
    return { ...cue, revision };
  });

  return { cues: next, queuedIds };
}

/** The numbers of a task, over the lines it concerns. */
export function taskProgress(cues: Cue[], task: Task) {
  const states = lineStates(cues, task);
  const count = (state: LineState) => states.filter((item) => item === state).length;
  const [done, left] = [count('done'), count('left')];
  return { done, left, total: done + left };
}

/** The latest translation, also if the line was proofread or edited since. */
const lastTranslation = (cue: Cue): Revision | undefined => stagesOf(cue).filter(isTranslated).at(-1);

/** The line has a translation, also if it was proofread or edited since. */
export const hasTranslation = (cue: Cue): boolean => lastTranslation(cue) !== undefined;

/** The language of the latest translation. */
export const translatedInto = (cue: Cue): string | undefined => lastTranslation(cue)?.targetLanguage;

/** The text the latest translation was made from, or the current text without one. */
export const translationSource = (cue: Cue): string => lastTranslation(cue)?.input ?? currentText(cue);

/** The latest translation as it was before it was proofread, or the current text without one. */
export const unproofreadText = (cue: Cue): string => {
  const translation = lastTranslation(cue);
  return translation ? textOf(translation) : currentText(cue);
};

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
