import { currentText, hasTranslation, settleRun } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { labelOf, seconds, type ReviewCue } from './changes';
import { matchLines } from './match';
import { inOrder, placed, withLabels, withoutDrawings, type SavedSession, type SessionData } from './session';

/** What became of the work on an earlier export of the same subtitles. */
export interface Carried {
  /** Lines that were worked on before and keep the result. */
  lines: number;
  /** Lines with text that is new or different: nobody has worked on them. */
  left: number;
  /** What the user wrote, in lines the new file does not have. `label` is the number in the earlier file. */
  lost: { label: string; source: string; text: string }[];
}

/** Below this share of the shorter file, the two are about something else. */
const LEAST_SHARE = 1 / 3;

const keyOf = (text: string) => text.replace(/\s+/g, ' ').trim();
const stagesOf = (cue: Cue) => [...cue.history, cue.revision];
const isWorkedOn = (cue: ReviewCue) =>
  cue.deleted ||
  cue.check !== undefined ||
  stagesOf(cue).some(({ generated, edited }) => generated !== undefined || edited !== undefined);
const isUsersWork = (cue: Cue) =>
  !cue.deleted && currentText(cue) !== cue.source && stagesOf(cue).some(({ edited }) => edited !== undefined);

/** The user changed when the line is shown, and the new export has not. */
const keepsTimes = ({ fileTimes }: ReviewCue, cue: Cue) =>
  fileTimes !== undefined && fileTimes.start === cue.start && fileTimes.end === cue.end;
/** What the new file is compared with. */
const fileStartOf = (cue: ReviewCue) => seconds(cue.fileTimes?.start ?? cue.start);

const timeOf = (value: number) => {
  const total = Math.max(0, Math.round(value * 1000));
  const pad = (part: number, length = 2) => String(part).padStart(length, '0');
  const minutes = Math.floor(total / 60_000);
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:${pad(Math.floor(total / 1000) % 60)},${pad(total % 1000, 3)}`;
};

/**
 * Brings the work on an earlier export over to a new one, line by line where the text is the same. Order and the
 * lines there are always come from the new file, and so do times, unless the user changed those of a line and the new
 * file still has the earlier ones. Null when the two have too little in common.
 */
export function carryOver(draft: SavedSession, fresh: SessionData): { data: SessionData; carried: Carried } | null {
  const earlier = withoutDrawings(draft);
  const before: ReviewCue[] = settleRun(earlier.cues);
  const fromFile = before.filter((cue) => !cue.added);
  const wanted = fresh.cues.map((cue) => keyOf(cue.source));

  let matches = matchLines(
    fromFile.map((cue) => keyOf(cue.source)),
    wanted,
  );
  // The times may have been put right in the proofread file: then its text is the original now.
  let isResult = false;
  if (!fromFile.some(hasTranslation)) {
    const results = matchLines(
      fromFile.map((cue) => (cue.deleted ? '' : keyOf(currentText(cue)))),
      wanted,
    );
    if (results.size > matches.size) [matches, isResult] = [results, true];
  }
  const withText = (keys: string[]) => keys.filter(Boolean).length;
  const shorter = Math.min(withText(wanted), withText(fromFile.map((cue) => keyOf(cue.source))));
  if (matches.size === 0 || matches.size < shorter * LEAST_SHARE) return null;

  const newByOld = new Map<number, Cue>();
  const taken = new Set<number>();
  let lines = 0;
  let left = 0;
  let cues: ReviewCue[] = fresh.cues.map((cue, index) => {
    const at = matches.get(index);
    if (at === undefined) {
      if (wanted[index]) left++;
      return cue;
    }
    const old = fromFile[at];
    newByOld.set(old.id, cue);
    taken.add(old.id);
    if (!isWorkedOn(old)) {
      if (keepsTimes(old, cue)) lines++;
      return cue;
    }
    lines++;
    if (!isResult) {
      const { deleted, revision, history, base, check } = old;
      return { ...cue, deleted, revision, history, ...(base !== undefined && { base }), ...(check && { check }) };
    }
    const revision = { ...cue.revision, mode: 'optimize' as const, generated: cue.source, status: 'done' as const };
    return { ...cue, revision, ...(old.check && { check: old.check }) };
  });

  for (const old of fromFile) {
    const cue = newByOld.get(old.id);
    const now = cue && cues.find(({ id }) => id === cue.id);
    if (!now || !keepsTimes(old, cue)) continue;
    const { start, end, fileTimes } = old;
    cues = inOrder(cues, { ...now, start, end, fileTimes } as ReviewCue, fresh.document.format);
  }

  const lost = fromFile.filter((cue) => !taken.has(cue.id) && isUsersWork(cue));
  let nextId = cues.reduce((max, cue) => Math.max(max, cue.id), 0) + 1;
  before.forEach((cue, index) => {
    if (!cue.added || cue.deleted) return;
    // It moves with the line before it, or else with the one after it.
    const isAnchor = (item: ReviewCue) => newByOld.has(item.id);
    const neighbour = before.slice(0, index).reverse().find(isAnchor) ?? before.slice(index + 1).find(isAnchor);
    const shift = neighbour ? seconds(newByOld.get(neighbour.id)!.start) - fileStartOf(neighbour) : 0;
    const [start, end] = [seconds(cue.start) + shift, seconds(cue.end) + shift];
    // The new export may have what was missing.
    const isThere = fresh.cues.some(
      (item) =>
        keyOf(item.source) === keyOf(currentText(cue)) &&
        seconds(item.start) < end + 1 &&
        seconds(item.end) > start - 1,
    );
    if (isThere) return;
    if (!neighbour || start < 0 || fresh.document.format === 'ass') lost.push(cue);
    else {
      cues = placed(cues, { ...cue, id: nextId++, start: timeOf(start), end: timeOf(end) });
      lines++;
    }
  });

  const { lineCount: _count, lineWishes: _wishes, ...context } = earlier.context;
  return {
    data: { document: fresh.document, cues: withLabels(cues), context },
    carried: {
      lines,
      left,
      lost: lost.map((cue) => ({ label: labelOf(cue), source: cue.source, text: currentText(cue) })),
    },
  };
}
