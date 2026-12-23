import { create } from 'zustand';
import { currentText, editCue } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { useEditorStore } from './store';
import { changeOf, keepCue, revertCue, type ReviewCue } from '../src/changes';
import { isWaiting, nextWaiting, playLine, usePlayer } from './player';
import { updateCues, useConnection } from './sync';

/** One text the user can settle on. */
export interface Choice {
  text: string;
  source: 'original' | 'ai' | 'other';
}

interface ReviewState {
  /** The line the number keys act on. Null until the user picks one: then it is the first. */
  currentId: number | null;
  /** Whether the list shows only the lines that wait for a decision. */
  isList: boolean;
  /** Settled lines, newest last, as they were before and after. */
  history: { before: Cue; after: Cue }[];
}

export const useReview = create<ReviewState>()(() => ({ currentId: null, isList: false, history: [] }));

export const setCurrent = (currentId: number) => useReview.setState({ currentId });

/** Everything the line could say, side by side: as it is now, the other readings, and the file's own text. */
export function choicesOf(cue: ReviewCue): Choice[] {
  const { base } = changeOf(cue);
  const now = currentText(cue);
  // The source of a translation is no wording for it.
  const isTranslation = cue.revision.mode === 'translate';
  const texts = [now, ...(cue.check?.options ?? []), ...(isTranslation ? [] : [base])];
  return [...new Set(texts)].map((text) => ({
    text,
    source: text === base && !isTranslation ? 'original' : text === now ? 'ai' : 'other',
  }));
}

/** Brings a line into view and gives it the keyboard. */
function goTo(id: number) {
  setCurrent(id);
  // Settled lines leave the list first.
  requestAnimationFrame(() => {
    const row = document.querySelector(`[data-cue-id="${id}"]`);
    row?.scrollIntoView({ block: useReview.getState().isList ? 'center' : 'nearest' });
    // Space then plays the line; without a video the first choice is next in line.
    const target = ['[data-play]', '[data-choice]', 'button'].map((item) => row?.querySelector<HTMLElement>(item));
    target.find(Boolean)?.focus({ preventScroll: true });
  });
}

/** Runs an update of one line. If that settles the line, it can be undone and the next open one follows. */
export function settle(id: number, update: () => void) {
  const find = () => useEditorStore.getState().cues.find((cue) => cue.id === id);
  const before = find();
  update();
  const after = find();
  if (!before || !after) return;
  if (!isWaiting(before) || isWaiting(after)) return goTo(id);
  useReview.setState(({ history }) => ({ history: [...history, { before, after }] }));
  // While listening, the player moves on by itself.
  if (usePlayer.getState().isReviewing) return;
  const next = useReview.getState().isList ? nextWaiting(useEditorStore.getState().cues, id) : after;
  if (next) goTo(next.id);
}

/**
 * Leaves the line that is being edited without losing what was typed, and opens another one if given.
 * One update for both, so a video that waits for the edit does not start in between.
 */
export function leaveEdit(nextId?: number) {
  const { cues, editing } = useEditorStore.getState();
  const before = cues.find((cue) => cue.id === editing?.id);
  const next = cues.find((cue) => cue.id === nextId);
  const isChanged = before !== undefined && editing !== null && editing.text !== currentText(before);
  const after = isChanged ? editCue(before, editing.text) : before;
  if (isChanged && after && isWaiting(before) && !isWaiting(after))
    useReview.setState(({ history }) => ({ history: [...history, { before, after }] }));
  useEditorStore.setState({
    editing: next ? { id: next.id, text: currentText(next) } : null,
    ...(isChanged && after && { cues: cues.map((cue) => (cue === before ? after : cue)) }),
  });
}

export function choose(cue: ReviewCue, { text }: Choice) {
  const update = (item: Cue) =>
    text === currentText(item) ? keepCue(item) : text === changeOf(item).base ? revertCue(item) : editCue(item, text);
  settle(cue.id, () => updateCues([cue.id], update));
}

/** Opens the last settled line again. Lines that were changed since are left alone. */
export function undoDecision() {
  const { history } = useReview.getState();
  const last = history.at(-1);
  if (!last) return;
  useReview.setState({ history: history.slice(0, -1) });
  const { before, after } = last;
  const cue = useEditorStore.getState().cues.find((item) => item.id === before.id);
  if (!cue || cue.deleted !== after.deleted || currentText(cue) !== currentText(after)) return undoDecision();
  updateCues([before.id], () => before);
  if (usePlayer.getState().isReviewing) playLine(before);
  goTo(before.id);
}

/**
 * Arrow keys move between lines and E edits one: the line that has the focus or, while deciding, the one in turn.
 * There, number keys choose too. Cmd/Ctrl+Z takes the last decision back.
 */
export function handleReviewKey(event: KeyboardEvent, shown: ReviewCue[], currentId: number | undefined) {
  if (!useConnection.getState().online) return;
  const target = event.target as HTMLElement;
  // Menus, panels and the video have keys of their own.
  if (target !== document.body && !target.closest('main, header')) return;
  if (target.closest('textarea, input:not([type="checkbox"]), select, [role="menu"], [popover], dialog')) return;
  if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
    if (useReview.getState().history.length === 0) return;
    event.preventDefault();
    undoDecision();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const { isList } = useReview.getState();
  const focusedId = Number(target.closest<HTMLElement>('[data-cue-id]')?.dataset.cueId);
  const index = shown.findIndex((cue) => cue.id === (isList ? currentId : focusedId));
  if (index === -1 || useEditorStore.getState().editing) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    event.preventDefault();
    const next = shown[index + step];
    if (next) goTo(next.id);
    return;
  }
  if (event.key.toLowerCase() === 'e' && !shown[index].deleted) {
    event.preventDefault();
    leaveEdit(shown[index].id);
    return;
  }
  const choice = isList && /^[1-9]$/.test(event.key) && !event.repeat && choicesOf(shown[index])[Number(event.key) - 1];
  if (choice) {
    event.preventDefault();
    choose(shown[index], choice);
  }
}

// While listening, the line being heard is the one to decide on.
usePlayer.subscribe(({ activeId, isReviewing }, previous) => {
  if (isReviewing && activeId !== null && activeId !== previous.activeId) goTo(activeId);
});
