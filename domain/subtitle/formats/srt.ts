import type { ParsedCue } from '../model';
import { normalizeNewlines, normalizeTimestamp } from './time';

const TIMING = /^\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{1,3})/;

/**
 * Parses SRT. Index lines are optional, blank lines between cues may contain
 * whitespace, and a leading BOM is ignored.
 */
export function parseSrt(content: string): ParsedCue[] {
  const blocks = normalizeNewlines(content).split(/\n(?:[ \t]*\n)+/);
  const cues: ParsedCue[] = [];

  for (const block of blocks) {
    const lines = block.replace(/^\n+/, '').split('\n');
    const timingIndex = TIMING.test(lines[0] ?? '') ? 0 : TIMING.test(lines[1] ?? '') ? 1 : -1;
    if (timingIndex === -1) continue;

    const [, start, end] = lines[timingIndex].match(TIMING)!;
    cues.push({
      start: normalizeTimestamp(start),
      end: normalizeTimestamp(end),
      text: lines
        .slice(timingIndex + 1)
        .join('\n')
        .trimEnd(),
    });
  }

  return cues;
}

/** Writes SRT, numbering cues from 1. */
export function serializeSrt(cues: { start: string; end: string; text: string }[]): string {
  return cues.map((cue, index) => `${index + 1}\n${cue.start} --> ${cue.end}\n${cue.text}`).join('\n\n') + '\n';
}
