import { currentText } from '../domain/subtitle/cueOps';
import { changeOf, labelOf, revertCue, withTimesOf, type ReviewCue } from '../src/changes';

/** What is selected, in the fewest words: one line, lines without a gap, all lines, or only how many. */
export type Extent =
  { kind: 'one'; line: string } | { kind: 'range'; from: string; to: string } | { kind: 'all' | 'some'; count: number };

/** `cues` are all lines in the order of the file, whatever the list shows. */
export function extentOf(cues: ReviewCue[], ids: ReadonlySet<number>): Extent {
  const count = ids.size;
  const first = cues.findIndex((cue) => ids.has(cue.id));
  if (count === 1 && first !== -1) return { kind: 'one', line: labelOf(cues[first]) };
  if (count === cues.length) return { kind: 'all', count };
  const block = cues.slice(first, first + count);
  return first !== -1 && block.length === count && block.every((cue) => ids.has(cue.id))
    ? { kind: 'range', from: labelOf(block[0]), to: labelOf(block[count - 1]) }
    : { kind: 'some', count };
}

/** The first line of the next group of selected lines in the list, and after the last group that of the first. */
export function nextGroup(shownIds: number[], ids: ReadonlySet<number>, last: number | null): number | undefined {
  const starts = shownIds.filter((id, index) => ids.has(id) && !ids.has(shownIds[index - 1]));
  return starts[(starts.indexOf(last ?? NaN) + 1) % starts.length];
}

/** Selects the lines of the list that are not selected, and the other way round. Lines outside the list stay as they are. */
export function invert(ids: ReadonlySet<number>, shownIds: number[]): Set<number> {
  const next = new Set(ids);
  for (const id of shownIds) if (!next.delete(id)) next.add(id);
  return next;
}

/** Lines without a change stay as they are, so they are not marked as edited. */
const undoLine = (cue: ReviewCue): ReviewCue =>
  cue.deleted || currentText(cue) !== changeOf(cue).base ? revertCue(cue) : cue;

/** Lines that went back to the original, as they were before and after. */
export type Undone = { before: ReviewCue; after: ReviewCue }[];

/** What going back to the original would change in these lines. */
export const undoOf = (cues: ReviewCue[], ids: ReadonlySet<number>): Undone =>
  cues.flatMap((before) => {
    const after = ids.has(before.id) ? undoLine(before) : before;
    return after === before ? [] : { before, after };
  });

/** Those of the lines that nobody has worked on since, so that taking the undo back loses nothing. */
export function restorable(cues: ReviewCue[], undone: Undone): Undone {
  const byId = new Map(undone.map((entry) => [entry.after.id, entry]));
  return cues.flatMap((cue) => {
    const entry = byId.get(cue.id);
    const after = entry?.after;
    const isAsLeft =
      after &&
      cue.deleted === after.deleted &&
      cue.base === after.base &&
      cue.revision.status === after.revision.status &&
      cue.revision.mode === after.revision.mode &&
      cue.revision.generated === after.revision.generated &&
      currentText(cue) === currentText(after);
    return isAsLeft ? entry : [];
  });
}

/** Applies one side of these lines. The times stay, as they may have been changed since. */
export function applySide(undone: Undone, side: 'before' | 'after') {
  const byId = new Map(undone.map((entry) => [entry.before.id, entry[side]]));
  return (cue: ReviewCue): ReviewCue => {
    const wanted = byId.get(cue.id);
    return wanted ? withTimesOf(cue, wanted) : cue;
  };
}
