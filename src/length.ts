import type { Cue } from '../domain/subtitle/model';
import { seconds } from './changes';

/** Subtitles may end slightly after the picture. */
const TOLERANCE = 2;
/** Room for an ending without speech: seconds, or a share of the subtitles when that is more. */
const ENDING = 30;
const ENDING_SHARE = 0.1;

export const lastEnd = (cues: Cue[]) => cues.reduce((latest, cue) => Math.max(latest, seconds(cue.end)), 0);

/**
 * Whether a recording can be the cut the subtitles were made for: `long` is typical of the raw footage,
 * `short` of another version. Small differences cannot be told from the length.
 */
export function compareLength(subtitles: number, recording: number): 'fits' | 'short' | 'long' {
  if (subtitles > recording + TOLERANCE) return 'short';
  return recording > subtitles + Math.max(ENDING, subtitles * ENDING_SHARE) ? 'long' : 'fits';
}
