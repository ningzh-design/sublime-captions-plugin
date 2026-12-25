import type { Cue } from '../domain/subtitle/model';
import { seconds, type Times } from '../src/changes';

/** The time of a line as subtitle files write it. */
const TIME = /^\d{2,}:[0-5]\d:[0-5]\d,\d{3}$/;

export const isTime = (value: string) => TIME.test(value);

/** Whether a line can be shown from the one to the other. */
export const isSpan = ({ start, end }: Times) => isTime(start) && isTime(end) && seconds(end) > seconds(start);

/** Seconds as `00:01:02,500`. */
export function formatTime(value: number): string {
  const total = Math.max(0, Math.round(value * 1000));
  const pad = (part: number, length = 2) => String(part).padStart(length, '0');
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor(total / 60_000) % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(Math.floor(total / 1000) % 60)},${pad(total % 1000, 3)}`;
}

const SECONDS_PER_CHARACTER = 0.25;
const MIN_LENGTH = 1.2;

/**
 * When a line that starts at `start` probably ends: long enough to read its text, and not into the next line, if that
 * leaves it any time at all.
 */
export function estimateEnd(start: number, text: string, cues: Cue[]): number {
  const length = Math.max(MIN_LENGTH, [...text.replace(/\s/g, '')].length * SECONDS_PER_CHARACTER);
  const next = cues.map((cue) => seconds(cue.start)).find((time) => time > start + 0.3);
  return next === undefined ? start + length : Math.min(start + length, next);
}

/** Whether a stretch shares time with a line of the list, other than the one with `id`. */
export const overlaps = (start: number, end: number, cues: Cue[], id?: number) =>
  cues.some((cue) => cue.id !== id && !cue.deleted && seconds(cue.start) < end && seconds(cue.end) > start);
