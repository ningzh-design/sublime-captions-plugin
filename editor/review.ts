import { create } from 'zustand';
import { currentText, editCue } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { isTyped, useEditorStore, withEditedTimes, type Inserting } from './store';
import { changeOf, keepCue, revertCue, seconds, withTimesOf, type ReviewCue } from '../src/changes';
import { estimateEnd, formatTime } from './lineTime';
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

/** Everything the line could say: as it is now, the other readings, and always last the file's own text. */
export function choicesOf(cue: ReviewCue): Choice[] {
  const { base } = changeOf(cue);
  const now = currentText(cue);
  // The source of a translation is no wording for it.
  const isTranslation = cue.revision.mode === 'translate';
  const texts = new Set([now, ...(cue.check?.options ?? [])]);
  if (!isTranslation) {
    texts.delete(base);
    texts.add(base);
  }
  return [...texts].map((text) => ({
    text,
    source: text === base && !isTranslation ? 'original' : text === now ? 'ai' : 'other',
  }));
}

/** Brings a line into view and gives it the keyboard. */
export function goTo(id: number) {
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

/**
 * Brings the line that is heard to the middle of the list, gives it the keyboard and lights it up for a moment: it can be
 * far from what was on screen. Rows get their real height only once they are near, so it takes a few frames.
 */
export function pointOut(id: number) {
  const center = (frames: number) => {
    const row = document.querySelector(`[data-cue-id="${id}"]`);
    row?.scrollIntoView({ block: 'center', behavior: 'instant' });
    if (frames > 0) requestAnimationFrame(() => center(frames - 1));
  };
  // A list that did not have the line is replaced first.
  requestAnimationFrame(() => {
    const row = document.querySelector(`[data-cue-id="${id}"]`);
    const target = row?.querySelector<HTMLElement>('textarea') ?? row?.querySelector<HTMLElement>('[data-play]');
    target?.focus({ preventScroll: true });
    center(5);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      row?.animate([{ backgroundColor: 'rgb(50 205 50 / 0.3)' }, {}], { duration: 1200, easing: 'ease-out' });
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
 * One update for both, so a video that waits for the edit does not start in between. With a choice, the edit starts from
 * that wording.
 */
export function leaveEdit(nextId?: number, choice?: string) {
  const { cues, editing } = useEditorStore.getState();
  const before = cues.find((cue) => cue.id === editing?.id);
  const wanted: ReviewCue | undefined = cues.find((cue) => cue.id === nextId);
  // An added line has times of its own to change, so it opens as the form it was made with.
  const next = wanted?.added ? undefined : wanted;
  const timed = before && editing ? withEditedTimes(editing, before) : before;
  const after = timed && editing && isTyped(editing, before!) ? editCue(timed, editing.text) : timed;
  const isChanged = after !== before;
  if (isChanged && before && after && isWaiting(before) && !isWaiting(after))
    useReview.setState(({ history }) => ({ history: [...history, { before, after }] }));
  useEditorStore.setState({
    editing: next ? { id: next.id, text: choice ?? currentText(next), choice } : null,
    ...(isChanged && after && { cues: cues.map((cue) => (cue === before ? after : cue)) }),
    ...(wanted?.added && canAddLines() && { inserting: formOf(wanted) }),
  });
}

/** The server takes no line while it cannot be reached, and ASS files cannot take new lines yet. */
const canAddLines = () => useConnection.getState().online && useEditorStore.getState().document?.format !== 'ass';

const formOf = (cue: ReviewCue): Inserting => ({
  id: cue.id,
  after: cue.id,
  start: cue.start,
  end: cue.end,
  text: currentText(cue),
  isEndSet: true,
});

/** Opens the form for a line that was added, with its text and its times. */
export function editAdded(cue: ReviewCue) {
  if (!canAddLines()) return;
  // What was typed into another line is kept first.
  leaveEdit();
  useEditorStore.setState({ inserting: formOf(cue) });
}

/** The lead a line put above another one gets, and what it gets when nothing is said before it. */
const LEAD = 0.5;
const FIRST_LEAD = 2;

/**
 * Opens the form for a line the file misses, below or above a line of the list; without a line, before the first.
 * It starts where the line above it ends, and above a line shortly before that one.
 */
export function startInsert(anchor: ReviewCue | null, where: 'below' | 'above' = 'below') {
  if (!canAddLines()) return;
  leaveEdit();
  const { cues } = useEditorStore.getState();
  const previous = anchor && where === 'above' ? cues[cues.findIndex((cue) => cue.id === anchor.id) - 1] : undefined;
  let after = 0;
  let start = formatTime(0);
  if (anchor && where === 'below') {
    after = anchor.id;
    start = anchor.end;
  } else if (anchor) {
    const anchorStart = seconds(anchor.start);
    after = previous?.id ?? 0;
    start = formatTime(
      Math.max(0, previous ? Math.min(seconds(previous.end), anchorStart - LEAD) : anchorStart - FIRST_LEAD),
    );
  }
  const end = formatTime(estimateEnd(seconds(start), '', cues));
  useEditorStore.setState({ inserting: { after, start, end, text: '', isEndSet: false } });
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
  const isAsLeft =
    cue?.deleted === after.deleted &&
    cue.base === after.base &&
    cue.revision.mode === after.revision.mode &&
    currentText(cue) === currentText(after);
  if (!isAsLeft) return undoDecision();
  // Only the decision: the times may have been changed since.
  updateCues([before.id], (now) => withTimesOf(now, before));
  if (usePlayer.getState().isReviewing) playLine(before);
  goTo(before.id);
}

/**
 * Arrow keys move between lines and E edits one: the line that has the focus or, while deciding, the one in turn.
 * There, number keys choose too, and with Shift they open a choice for changes. Cmd/Ctrl+Z takes the last decision back. Where lines can be added, I adds one below
 * that line and Shift+I one above it.
 */
export function handleReviewKey(
  event: KeyboardEvent,
  shown: ReviewCue[],
  currentId: number | undefined,
  canEdit = true,
  canInsert = false,
) {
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
  if (event.key.toLowerCase() === 'e' && canEdit && !shown[index].deleted) {
    event.preventDefault();
    leaveEdit(shown[index].id);
    return;
  }
  // A form that is open may have text in it, which another one would replace.
  if (event.key.toLowerCase() === 'i' && canInsert && !useEditorStore.getState().inserting) {
    event.preventDefault();
    startInsert(shown[index], event.shiftKey ? 'above' : 'below');
    return;
  }
  if (!isList || event.repeat) return;
  const choices = isWaiting(shown[index]) ? choicesOf(shown[index]) : [];
  // By the place of the key: with Shift it types a sign. Where digits need Shift, as on French keyboards, they still choose.
  const isDigit = /^[1-9]$/.test(event.key);
  const opened = event.shiftKey && !isDigit && choices[Number(/^Digit([1-9])$/.exec(event.code)?.[1]) - 1];
  if (opened) {
    event.preventDefault();
    leaveEdit(shown[index].id, opened.text);
    return;
  }
  const choice = isDigit && choices[Number(event.key) - 1];
  if (choice) {
    event.preventDefault();
    choose(shown[index], choice);
  }
}

// While listening, the line being heard is the one to decide on.
usePlayer.subscribe(({ activeId, isReviewing }, previous) => {
  if (isReviewing && activeId !== null && activeId !== previous.activeId) goTo(activeId);
});
