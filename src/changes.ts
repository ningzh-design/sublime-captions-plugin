import type { Cue } from '../domain/subtitle/model';
import { baseText, beginTask, currentText, editCue, restoreCue } from '../domain/subtitle/cueOps';

/** Why the AI wants the user to decide on a line. */
export interface Check {
  reason: string;
  /** Other wordings the user can pick with one click. */
  options?: string[];
  /** The user kept the line as it is. */
  done?: boolean;
}

/** A cue as the plugin stores it. Cue operations keep the extra field. */
/**
 * A line the user added, because the file misses something that was said. `after` is the id of the line of the file it
 * follows, 0 before the first; `label` is what stands for a number, like `37a`.
 */
export interface Added {
  after: number;
  label: string;
}

/** The start and the end of a line, as `00:01:02,500`. */
export interface Times {
  start: string;
  end: string;
}

/** `fileTimes` are those of the file, for a line whose times the user changed. */
export type ReviewCue = Cue & { check?: Check; added?: Added; fileTimes?: Times };

/** A line with other times. Those of the file are kept, to go back to. */
export function withTimes(cue: ReviewCue, { start, end }: Times): ReviewCue {
  const { fileTimes = { start: cue.start, end: cue.end }, ...rest } = cue;
  const isBack = start === fileTimes.start && end === fileTimes.end;
  return { ...rest, start, end, ...(!isBack && { fileTimes }) };
}

/** `edited` with the times `cue` has now. */
export function withTimesOf(cue: ReviewCue, edited: ReviewCue): ReviewCue {
  const { fileTimes: _before, ...rest } = edited;
  return { ...rest, start: cue.start, end: cue.end, ...(cue.fileTimes && { fileTimes: cue.fileTimes }) };
}

/** What a line is called: its number in the file, or `37a` for one added after line 37. */
export const labelOf = (cue: ReviewCue): string => cue.added?.label ?? String(cue.id);

/** How a stretch of text was changed. */
export type EditKind = 'wording' | 'cut' | 'grammar' | 'punctuation' | 'cleanup';

/** What a line is marked as, most important first. Only the kinds of edits can come together. */
export const CHANGE_KINDS = [
  'check',
  'deleted',
  'fast',
  'manual',
  'added',
  'wording',
  'cut',
  'grammar',
  'punctuation',
  'cleanup',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

const EDIT_KINDS: readonly EditKind[] = ['wording', 'cut', 'grammar', 'punctuation', 'cleanup'];
export const isEditKind = (kind: ChangeKind): kind is EditKind => (EDIT_KINDS as readonly string[]).includes(kind);

/** A stretch of a line: unchanged when `kind` is missing. */
export interface Segment {
  before: string;
  after: string;
  kind?: EditKind;
  /** The user went back to `before` here. */
  undone?: boolean;
}

export interface Change {
  /** The most important mark. */
  kind: ChangeKind | null;
  /** All marks: a line can have, say, a filler removed and a word corrected. */
  kinds: ChangeKind[];
  /** Those of its edits that were undone and can be applied again. */
  undone: EditKind[];
  /** The text the change is compared with. */
  base: string;
  /** Empty when a word-by-word comparison makes no sense, as for translations. */
  segments: Segment[];
  /** All of the AI's change was undone and can be applied again. */
  reverted: boolean;
  /** Reading speed in characters per second, and what suits the text, for lines marked `fast`. */
  speed?: number;
  maxSpeed?: number;
}

/**
 * Characters per second a viewer can comfortably read. Chinese follows Netflix's guide for adult programmes.
 * Kana and Hangul say less per character than Chinese does, so they may go by faster.
 */
const MAX_SPEED = { latin: 25, chinese: 9, japaneseOrKorean: 12.5 };
const WIDE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
const KANA_OR_HANGUL = /[\u3040-\u30ff\uac00-\ud7af]/;

const FILLERS =
  /^(?:[嗯啊呃哦噢诶欸哎唉呀呢嘛哈吧喔]|那个|那個|这个|這個|就是|然后|然後|u+m+|u+h+|e+r+m*|a+h+|h+m+|mm+|like|you know|e+u+h+|ben|du coup)+$/i;
/** Fillers that are words too in some languages: only punctuation tells them from the words after them. */
const AMBIGUOUS_FILLERS = /\b(?:like|you know|ben|du coup)\b/i;
const PRONOUNS_AND_PARTICLES = /^[他她它牠祂的地得]+$/;

const tokenize = (text: string) => text.match(/[\p{Script=Latin}\p{M}\p{N}'’]+|[^]/gu) ?? [];
const lettersOf = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** Longest common subsequence of tokens, returned as alternating kept and changed stretches. */
function align(before: string, after: string): Omit<Segment, 'kind'>[] {
  const a = tokenize(before);
  const b = tokenize(after);
  const width = b.length + 1;
  const lengths = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lengths[i * width + j] =
        a[i] === b[j]
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);

  const segments: (Omit<Segment, 'kind'> & { kept: boolean })[] = [];
  const add = (kept: boolean, left: string, right: string) => {
    const last = segments.at(-1);
    if (last?.kept === kept) {
      last.before += left;
      last.after += right;
    } else segments.push({ kept, before: left, after: right });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) add(true, a[i++], b[j++]);
    else if (j === b.length || (i < a.length && lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]))
      add(false, a[i++], '');
    else add(false, '', b[j++]);
  }
  return segments;
}

/** The removed text only repeats what stands next to it: "也没也没办成" → "也没办成". */
function isRepeat(left: string, removed: string, right: string): boolean {
  const all = lettersOf(left) + lettersOf(removed) + lettersOf(right);
  const { length } = lettersOf(removed);
  const from = lettersOf(left).length;
  const unit = /^(.+?)\1*$/.exec(lettersOf(removed))![1].length;
  const repeatsBy = (start: number) =>
    all.slice(start, start + unit) === all.slice(start + length, start + length + unit) ||
    (start >= unit && all.slice(start - unit, start) === all.slice(start, start + unit));
  // The comparison may cut a repetition anywhere: "也[没也]没办成" is the same deletion.
  for (let start = from; start >= 0; start--) {
    if (repeatsBy(start)) return true;
    if (all[start - 1] !== all[start - 1 + length]) return false;
  }
  return false;
}

function classify(before: string, after: string, left: string, right: string): EditKind {
  const removed = lettersOf(before);
  const added = lettersOf(after);
  if (removed === added) return 'punctuation';
  // Other words that are only taken out may have meant something, so they are not called fillers.
  if (!added) return isFiller(before) || isRepeat(left, before, right) ? 'cleanup' : 'cut';
  if (removed.length === added.length && PRONOUNS_AND_PARTICLES.test(removed + added)) return 'grammar';
  return 'wording';
}

const isFiller = (text: string) => FILLERS.test(text.replace(/[^\p{L}\p{N} ]/gu, '').trim());

/** Where a filler or a repetition ends that was removed together with a correction: "嗯他" → "她". */
function splitCleanup(before: string, after: string): [string, string, 'head' | 'tail'] | null {
  const tokens = tokenize(before);
  const wanted = lettersOf(after).length;
  const isApart = (filler: string, rest: string) =>
    /[^\p{L}\p{N}\s]/u.test(filler) || (!AMBIGUOUS_FILLERS.test(filler) && lettersOf(rest).length === wanted);
  for (let cut = tokens.length - 1; cut > 0; cut--) {
    const [head, rest] = [tokens.slice(0, cut).join(''), tokens.slice(cut).join('')];
    if (/^[\p{L}\p{N}]/u.test(rest) && isFiller(head) && isApart(head, rest)) return [head, rest, 'head'];
  }
  for (let cut = 1; cut < tokens.length; cut++) {
    const [rest, tail] = [tokens.slice(0, cut).join(''), tokens.slice(cut).join('')];
    if (/[\p{L}\p{N}]$/u.test(rest) && isFiller(tail) && isApart(tail, rest)) return [rest, tail, 'tail'];
  }
  // "他他" → "她": one of them was corrected, the others were removed.
  const unit = /^(.+?)[\s,，、]*(?:\1[\s,，、]*)*\1$/iu.exec(before)?.[1];
  if (unit && wanted > 0 && lettersOf(unit).length === wanted)
    return [before.slice(0, -unit.length), before.slice(-unit.length), 'head'];
  return null;
}

/** Cuts a changed stretch into parts that make sense on their own, so that each can be undone without the others. */
function split(before: string, after: string, left: string, right: string): Segment[] {
  // What is left once a repetition is cut off: "TT" → "T".
  if (before === after) return [{ before, after }];
  const kind = classify(before, after, left, right);
  if (kind === 'punctuation' || kind === 'cleanup') return [{ before, after, kind }];

  const cut = splitCleanup(before, after);
  if (cut) {
    const [first, second, side] = cut;
    return side === 'head'
      ? [{ before: first, after: '', kind: 'cleanup' }, ...split(second, after, left + first, right)]
      : [...split(first, after, left, second + right), { before: second, after: '', kind: 'cleanup' }];
  }

  // Punctuation around a corrected word. Spaces hold words apart, so they must not change with it.
  const edges = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su;
  const [, headBefore, coreBefore, tailBefore] = edges.exec(before)!;
  const [, headAfter, coreAfter, tailAfter] = edges.exec(after)!;
  const spacesOf = (text: string) => text.replace(/\S/g, '');
  if (!coreBefore || !coreAfter) return [{ before, after, kind }];
  if (spacesOf(headBefore) !== spacesOf(headAfter) || spacesOf(tailBefore) !== spacesOf(tailAfter))
    return [{ before, after, kind }];
  const edge = (from: string, to: string): Segment[] =>
    from === to ? (from ? [{ before: from, after: to }] : []) : [{ before: from, after: to, kind: 'punctuation' }];
  return [
    ...edge(headBefore, headAfter),
    { before: coreBefore, after: coreAfter, kind: classify(coreBefore, coreAfter, left, right) },
    ...edge(tailBefore, tailAfter),
  ];
}

/**
 * The comparison keeps the first match, which can cut a removed filler in two: "[然]后[后]来" → "[然后]后来".
 * Half of it would leave nonsense when undone.
 */
function joinFillers(parts: Segment[]): Segment[] {
  const joined = [...parts];
  for (let i = 0; i + 2 < joined.length; i++) {
    const [first, kept, second] = joined.slice(i, i + 3);
    if (first.before === first.after || first.after || kept.before !== kept.after || second.after) continue;
    const all = first.before + kept.before + second.before;
    const { length } = kept.before;
    if (all.endsWith(kept.before) && isFiller(all.slice(0, -length)))
      joined.splice(i, 3, { before: all.slice(0, -length), after: '' }, kept);
    else if (all.startsWith(kept.before) && isFiller(all.slice(length)))
      joined.splice(i, 3, kept, { before: all.slice(length), after: '' });
  }
  return joined;
}

export function compare(before: string, after: string): Segment[] {
  const parts = joinFillers(align(before, after));
  return parts.flatMap((part, index) => {
    if (part.before === part.after) return [part];
    const left = parts.slice(0, index).map((item) => item.before);
    const right = parts.slice(index + 1).map((item) => item.before);
    return split(part.before, part.after, left.join(''), right.join(''));
  });
}

const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
const HAN = /^\p{Script=Han}+$/u;

/** How far the word around a position reaches: Chinese characters before `from` and after `to`. */
function wordAround(text: string, from: number, to: number): [number, number] {
  let [before, after] = [0, 0];
  for (const { segment, index } of words?.segment(text) ?? []) {
    const end = index + segment.length;
    if (!HAN.test(segment)) continue;
    if (index < from && end > from) before = from - index;
    if (index < to && end > to) after = end - to;
  }
  return [before, after];
}

/**
 * For display: a corrected character takes the rest of its word with it, "模[形→型]" → "[模形→模型]", as half a word
 * is hard to read. What can be undone stays as `compare` cut it.
 */
export function markWords(segments: Segment[]): Segment[] {
  const [before, after] = [segments.map((part) => part.before).join(''), segments.map((part) => part.after).join('')];
  const marked = segments.map((part) => ({ ...part }));
  let [left, right] = [0, 0];
  segments.forEach((part, index) => {
    const [fromLeft, fromRight] = [left, right];
    left += part.before.length;
    right += part.after.length;
    if (part.kind !== 'wording' || part.undone || !part.before || !part.after) return;
    const [headBefore, tailBefore] = wordAround(before, fromLeft, left);
    const [headAfter, tailAfter] = wordAround(after, fromRight, right);
    // Only unchanged text can move into the mark. An earlier mark may have taken it already.
    const target = marked[index];
    const previous = marked[index - 1];
    const head = Math.max(headBefore, headAfter);
    if (previous && !previous.kind && head > 0) {
      const taken = previous.before.slice(-head);
      previous.before = previous.after = previous.before.slice(0, -head);
      target.before = taken + target.before;
      target.after = taken + target.after;
    }
    const next = marked[index + 1];
    const tail = Math.max(tailBefore, tailAfter);
    if (next && !next.kind && tail > 0) {
      const taken = next.before.slice(0, tail);
      next.before = next.after = next.before.slice(tail);
      target.before += taken;
      target.after += taken;
    }
  });
  return marked.filter((part) => part.before || part.after);
}

/** Finds which changes a text has and which it leaves out. Null when it says something else. */
function matchSegments(segments: Segment[], text: string): Segment[] | null {
  const failed = new Set<string>();
  const match = (index: number, from: number): Segment[] | null => {
    if (index === segments.length) return from === text.length ? [] : null;
    const key = `${index},${from}`;
    if (failed.has(key)) return null;
    const segment = segments[index];
    for (const undone of segment.kind ? [false, true] : [false]) {
      const part = undone ? segment.before : segment.after;
      const rest = text.startsWith(part, from) ? match(index + 1, from + part.length) : null;
      if (rest) return [undone ? { ...segment, undone } : segment, ...rest];
    }
    failed.add(key);
    return null;
  };
  return match(0, 0);
}

/** The text of a line with some of its changes undone. */
const textOf = (segments: Segment[]) => segments.map((part) => (part.undone ? part.before : part.after)).join('');

/** Both versions read well in one line: few changes, and most of the text is kept. */
export function fitsOneLine(segments: Segment[]): boolean {
  const lengthOf = (items: Segment[], side: 'before' | 'after') =>
    items.reduce((sum, item) => sum + item[side].length, 0);
  const changed = segments.filter((segment) => segment.kind && !segment.undone);
  const kept = lengthOf(segments, 'before') - lengthOf(changed, 'before');
  return changed.length <= 3 && kept * 2 >= Math.max(lengthOf(segments, 'before'), lengthOf(segments, 'after'));
}

/** Seconds from the start for a time like `00:01:02,500`. */
export const seconds = (time: string) =>
  time
    .replace(',', '.')
    .split(':')
    .reduce((total, part) => total * 60 + Number(part), 0);

/** How many characters of a translation can be read while the line is on screen. */
export function readableLength(cue: Cue, targetLanguage: string): number | null {
  const duration = seconds(cue.end) - seconds(cue.start);
  if (!(duration > 0)) return null;
  const speed =
    targetLanguage === 'zh'
      ? MAX_SPEED.chinese
      : targetLanguage === 'ja' || targetLanguage === 'ko'
        ? MAX_SPEED.japaneseOrKorean
        : MAX_SPEED.latin;
  return Math.max(1, Math.floor(duration * speed + 1e-6));
}

/** Characters per second and the most that suits this mix of scripts, if the line is faster than that. */
export function readingSpeed(cue: Cue): { speed: number; maxSpeed: number } | null {
  const text = currentText(cue).replace(/\s+/g, ' ').trim();
  const duration = seconds(cue.end) - seconds(cue.start);
  if (duration <= 0 || !text) return null;
  const wide = text.match(WIDE)?.length ?? 0;
  const wideSpeed = KANA_OR_HANGUL.test(text) ? MAX_SPEED.japaneseOrKorean : MAX_SPEED.chinese;
  const needed = wide / wideSpeed + (text.length - wide) / MAX_SPEED.latin;
  if (needed <= duration) return null;
  // Rounded apart, so that a line just over the limit does not read "9, at most 9".
  const maxSpeed = Math.floor(text.length / needed + 1e-6);
  return { speed: Math.max(maxSpeed + 1, Math.round(text.length / duration)), maxSpeed };
}

/**
 * The user added the line, and it has no original to compare it with. It has one, like any other line, once the task was
 * switched.
 */
export const isWithoutOriginal = (cue: ReviewCue): boolean => cue.added !== undefined && cue.base === undefined;

function describe(cue: ReviewCue): Change {
  const { mode, generated, edited } = cue.revision;
  const base = baseText(cue);
  const text = currentText(cue);
  const reverted = !cue.deleted && text === base && generated !== undefined && generated !== base;
  const change = { base, segments: [], undone: [], reverted };
  /** A mark that stands alone. */
  const only = (kind: ChangeKind | null) => ({ kind, kinds: kind ? [kind] : [] });

  if (cue.deleted) return { ...change, ...only('deleted') };
  // It has no original to compare with, so its text is all there is to say.
  if (isWithoutOriginal(cue)) return { ...change, ...only('added') };
  const isManual = edited !== undefined && edited !== generated && edited !== base;
  // Any decision by the user, including undoing the change, settles the question.
  const needsCheck = cue.check && !cue.check.done && edited === undefined;

  if (mode === 'translate') {
    const isEmpty = generated === undefined && edited === undefined;
    const tooFast = readingSpeed(cue);
    if (needsCheck) return { ...change, ...only('check') };
    if (tooFast && !isEmpty && !reverted) return { ...change, ...only('fast'), ...tooFast };
    return { ...change, ...only(isManual ? 'manual' : null) };
  }

  if (needsCheck) return { ...change, segments: compare(base, text), ...only('check') };
  // The AI's text with some of its changes undone is still the AI's, unless the user picked it as an answer.
  const isAnswer = isManual && cue.check && !cue.check.done;
  const segments = generated === undefined || isAnswer ? null : matchSegments(compare(base, generated), text);
  if (!segments) return { ...change, segments: compare(base, text), ...only(isManual ? 'manual' : null) };

  const kinds = EDIT_KINDS.filter((item) => segments.some((part) => part.kind === item));
  const undone = kinds.filter((item) => segments.every((part) => part.kind !== item || part.undone));
  const kind = kinds.find((item) => !undone.includes(item)) ?? kinds[0] ?? null;
  return { ...change, segments, kind, kinds, undone };
}

// Cues are replaced, never changed, so a description stays valid for as long as its cue exists.
const cache = new WeakMap<Cue, Change>();

export function changeOf(cue: Cue): Change {
  let change = cache.get(cue);
  if (!change) cache.set(cue, (change = describe(cue)));
  return change;
}

/** Lines per mark. A line with several kinds of edits counts for each, but not for those that were undone. */
export function countChanges(cues: Cue[]): Partial<Record<ChangeKind, number>> {
  const counts: Partial<Record<ChangeKind, number>> = {};
  for (const cue of cues) {
    const { kinds, undone } = changeOf(cue);
    for (const kind of kinds) if (!(undone as ChangeKind[]).includes(kind)) counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}

/** Goes back to the text before the AI's change. A deleted line comes back. */
export const revertCue = (cue: ReviewCue): ReviewCue =>
  cue.deleted ? { ...cue, deleted: false } : isWithoutOriginal(cue) ? cue : editCue(cue, changeOf(cue).base);

/** Applies the AI's text again, dropping what replaced it. */
export const reapplyCue = restoreCue;

function setUndone(cue: Cue, kind: EditKind, undone: boolean): Cue {
  const { segments, kinds } = changeOf(cue);
  if (!kinds.includes(kind)) return cue;
  const text = textOf(segments.map((part) => (part.kind === kind ? { ...part, undone } : part)));
  if (text === currentText(cue)) return cue;
  return text === cue.revision.generated ? restoreCue(cue) : editCue(cue, text);
}

/** Undoes one kind of the AI's edits in a line, or applies it again. The other edits stay as they are. */
export const undoKind = (cue: Cue, kind: EditKind): Cue => setUndone(cue, kind, true);
export const redoKind = (cue: Cue, kind: EditKind): Cue => setUndone(cue, kind, false);

/** Nobody has worked on the line yet, neither the AI nor the user: its current text is only a copy of the file's. */
export const hasNoResult = (cue: ReviewCue): boolean =>
  !cue.deleted &&
  !cue.check &&
  [cue.revision, ...cue.history].every(({ generated, edited }) => generated === undefined && edited === undefined);

/** The line is as the file has it, for any task. */
export const isFresh = (cue: ReviewCue): boolean => hasNoResult(cue) && cue.base === undefined;

/** Nothing at all was done with the line since the file was opened: no run waits for it, and its times are those of the file. */
export const isAsInFile = (cue: ReviewCue): boolean =>
  isFresh(cue) && !cue.added && !cue.fileTimes && cue.revision.status === 'idle';

/** Nothing stands in for the original of this task yet. It is saved as it is. */
export const isUnprocessed = ({ revision, deleted, check }: ReviewCue): boolean =>
  revision.generated === undefined &&
  revision.edited === undefined &&
  (revision.mode === 'translate' || (!deleted && !check));

/** A run has worked on the line. One the user added is done from the start, which says nothing about a run. */
export const isResult = (cue: ReviewCue): boolean => !isWithoutOriginal(cue) && cue.revision.status === 'done';

/** The line has what it needs: a result, or text the user wrote. `stopped` are the lines a stopped run left. */
export const isLineDone = (cue: ReviewCue, stopped: ReadonlySet<number>): boolean =>
  !(cue.revision.status === 'queued' || stopped.has(cue.id) || isUnprocessed(cue));

export const keepCue = (cue: ReviewCue): ReviewCue =>
  cue.check ? { ...cue, check: { ...cue.check, done: true } } : cue;

/**
 * A line the user chose can be done, also if it has a result. Not a translation of one that was added and written as a
 * translation: it has no text to translate, and an empty result would replace it. A proofread is of the text it has.
 */
export const canRedo = (cue: Cue, mode: Cue['revision']['mode']): boolean =>
  !cue.deleted &&
  (mode === 'optimize' || !currentText(cue).trim() || Boolean(beginTask(cue, mode).revision.input.trim()));
