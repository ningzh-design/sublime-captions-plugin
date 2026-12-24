import { currentText } from '../domain/subtitle/cueOps';
import type { Cue, SubtitleFormat } from '../domain/subtitle/model';
import { readingSpeed, seconds } from './changes';

/**
 * What a viewer would stumble over in the finished file, whatever the task was:
 * - fast: more text than can be read in the time
 * - overlap: starts while an earlier line is still on screen
 * - short: on screen too briefly to be noticed
 * - empty: takes up time without any text
 */
export const PROBLEM_KINDS = ['fast', 'overlap', 'short', 'empty'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];
/** Ids of the lines, in their order on screen. Kinds without a line are left out. */
export type Problems = Partial<Record<ProblemKind, number[]>>;

const SHORTEST = 0.5;
/** Rounding between formats is no overlap. */
const TOLERANCE = 0.05;

export function findProblems(cues: Cue[], format: SubtitleFormat): Problems {
  const problems: Problems = {};
  const add = (kind: ProblemKind, cue: Cue) => (problems[kind] ??= []).push(cue.id);
  const kept = cues.filter((cue) => !cue.deleted).sort((a, b) => seconds(a.start) - seconds(b.start));
  let longest: Cue | undefined;

  for (const cue of kept) {
    if (!currentText(cue).trim()) {
      add('empty', cue);
      continue;
    }
    if (readingSpeed(cue)) add('fast', cue);
    if (seconds(cue.end) - seconds(cue.start) < SHORTEST) add('short', cue);

    // Signs and titles of an ASS file are meant to be on screen together with the dialogue.
    if (format === 'ass') continue;
    // Two languages can be two lines with the same time.
    const isPair = longest?.start === cue.start && longest.end === cue.end;
    if (longest && !isPair && seconds(cue.start) < seconds(longest.end) - TOLERANCE) add('overlap', cue);
    if (!longest || seconds(cue.end) > seconds(longest.end)) longest = cue;
  }
  return problems;
}
