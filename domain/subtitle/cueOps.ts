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

/** A proofread stage that runs on translated text. A translation stage without a result does not count. */
export const isPostTranslationProofread = (cue: Cue): boolean =>
  cue.revision.mode === 'optimize' && cue.history.some(isTranslated);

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

/** Where the latest translation is among the stages, or -1. */
const translationIndex = (stages: Revision[]): number =>
  stages.reduce((found, stage, index) => (stage.mode === 'translate' ? index : found), -1);

/**
 * The line as the given task shows it. The text never changes, so the user can go back and forth between the tasks:
 * a stage that has a result is found again, and otherwise a new one waits, starting from the current text.
 */
export const switchMode = (cue: Cue, mode: ProcessingMode): Cue => {
  const { revision } = cue;
  if (revision.status === 'queued' || (revision.mode === mode && hasResult(revision))) return cue;

  const stages = stagesOf(cue);
  const last = stages.at(-1);
  if (revision.mode === mode && last?.mode !== mode) return cue;

  const index = mode === 'translate' ? translationIndex(stages) : last?.mode === mode ? stages.length - 1 : -1;
  if (index === -1) {
    return { ...cue, history: stages, revision: { mode, input: last ? textOf(last) : cue.source, status: 'idle' } };
  }
  // A translation that was proofread since shows the proofread text.
  const stage = stages[index];
  const text = currentText(cue);
  return {
    ...cue,
    history: stages.slice(0, index),
    revision: text === textOf(stage) ? stage : { ...stage, edited: text },
  };
};

export interface Task {
  mode: ProcessingMode;
  targetLanguage?: string;
}

/**
 * What a run on the whole file means for a line:
 * - done: it has the result of this task, or a text of the user's that is kept
 * - left: the run processes it
 * - untranslated: a proofread leaves it out, because the file is being translated and this line is not yet
 * - deleted
 */
export type LineState = 'done' | 'left' | 'untranslated' | 'deleted';

/** The state of every line for a task, in order. It does not depend on which task is chosen at the moment. */
export function lineStates(cues: Cue[], { mode, targetLanguage }: Task): LineState[] {
  // A line the user typed a translation for, or one that needs none, does not make it a translated file.
  const isBeingTranslated = cues.some(
    (cue) =>
      !cue.deleted &&
      stagesOf(cue).some(
        ({ mode: stage, input, generated }) =>
          stage === 'translate' && generated !== undefined && textChanged(input, generated),
      ),
  );
  return cues.map((cue) => {
    if (cue.deleted) return 'deleted';
    const stages = stagesOf(cue);
    const last = stages.at(-1);
    const translation = stages[translationIndex(stages)];
    // A line that is not in the file, but was added, has nothing to start from.
    if (last && !cue.source.trim()) return 'done';
    if (mode === 'translate') {
      if (!translation) return 'left';
      return last?.edited !== undefined || translation.targetLanguage === targetLanguage ? 'done' : 'left';
    }
    if (isBeingTranslated && !translation) return 'untranslated';
    return last?.mode === 'optimize' || last?.edited !== undefined ? 'done' : 'left';
  });
}

export interface RunOptions extends Task {
  /** When non-empty, only these cues are (re)processed. */
  selectedIds?: ReadonlySet<number>;
  /** Full run: also lines that have a result, again from the text they had before it. Manual edits are kept. */
  redo?: boolean;
}

/** Whether the line's text is the user's own, which a run on the whole file keeps once the line is done. */
export const isUsersText = (cue: Cue): boolean => stagesOf(cue).at(-1)?.edited !== undefined;

/**
 * Marks the cues a run will process as queued and returns their ids in order. The other cues stay as they are,
 * in whatever stage they are.
 *
 * - Full run: the lines that are left for this task, see `lineStates`. A translation into another language starts
 *   again from the text before the earlier translation.
 * - Refine (selection): selected lines are processed again. Proofreading starts from
 *   the current text; translation starts again from the translation source.
 */
export function prepareRun(cues: Cue[], { mode, targetLanguage, selectedIds, redo = false }: RunOptions) {
  const refine = !!selectedIds && selectedIds.size > 0;
  const queuedIds: number[] = [];
  const isTranslate = mode === 'translate';
  const states = lineStates(cues, { mode, targetLanguage });

  const next = cues.map((cue, index) => {
    const isWanted = refine
      ? selectedIds.has(cue.id) && !cue.deleted
      : states[index] === 'left' || (redo && states[index] === 'done' && !isUsersText(cue));
    if (!isWanted) return cue;

    const staged = switchMode(cue, mode);
    const input = refine && !isTranslate ? currentText(cue) : staged.revision.input;
    const revision: Revision = {
      mode,
      input,
      status: 'queued',
      targetLanguage: isTranslate ? targetLanguage : undefined,
    };
    queuedIds.push(cue.id);
    return { ...staged, revision };
  });

  return { cues: next, queuedIds };
}

/** The numbers of a task, over the lines it concerns. */
export function taskProgress(cues: Cue[], task: Task) {
  const states = lineStates(cues, task);
  const count = (state: LineState) => states.filter((item) => item === state).length;
  const isProofread = (cue: Cue) => stagesOf(cue).some(({ mode }) => mode === 'optimize');
  const left = cues.filter((_, index) => states[index] === 'left');
  const done = count('done');
  return {
    done,
    left: left.length,
    total: done + left.length,
    /** Proofread: lines left out until they are translated. */
    untranslated: count('untranslated'),
    /** Translation: lines that would be translated without the proofread the others had. */
    unproofread:
      task.mode === 'translate' && cues.some(isProofread) ? left.filter((cue) => !isProofread(cue)).length : 0,
  };
}

/** The line has a translation, also if it was proofread or edited since. */
export const hasTranslation = (cue: Cue): boolean => stagesOf(cue).some(isTranslated);

/** The text a translation starts from: the file's, or its proofread version. */
export const translationSource = (cue: Cue): string => switchMode(cue, 'translate').revision.input;

/** The translation as it was before it was proofread. */
export const textBeforeProofread = (cue: Cue): string =>
  isPostTranslationProofread(cue) ? cue.revision.input : currentText(cue);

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
