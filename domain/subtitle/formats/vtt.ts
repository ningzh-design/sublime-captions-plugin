import type { ParsedCue } from '../model';
import { normalizeNewlines, normalizeTimestamp, toVttTimestamp } from './time';

const TIMING = /^\s*((?:\d+:)?\d{2}:\d{2}\.\d{3})\s+-->\s+((?:\d+:)?\d{2}:\d{2}\.\d{3})(.*)$/;

export interface ParsedVtt {
  /** Everything before the first cue: the WEBVTT line and any STYLE, REGION or NOTE blocks. */
  header: string;
  cues: ParsedCue[];
}

/**
 * Parses WebVTT. Cue identifiers and settings are kept so they can be written back.
 * NOTE blocks between cues are not kept.
 */
export function parseVtt(content: string): ParsedVtt {
  const blocks = normalizeNewlines(content).split(/\n(?:[ \t]*\n)+/);
  const headerBlocks: string[] = [];
  const cues: ParsedCue[] = [];

  for (const block of blocks) {
    const lines = block.replace(/^\n+/, '').split('\n');
    const timingIndex = TIMING.test(lines[0] ?? '') ? 0 : TIMING.test(lines[1] ?? '') ? 1 : -1;

    if (timingIndex === -1) {
      if (cues.length === 0 && block.trim()) headerBlocks.push(block.trim());
      continue;
    }

    const [, start, end, settings] = lines[timingIndex].match(TIMING)!;
    cues.push({
      start: normalizeTimestamp(start),
      end: normalizeTimestamp(end),
      text: lines
        .slice(timingIndex + 1)
        .join('\n')
        .trimEnd(),
      format: {
        vttIdentifier: timingIndex === 1 ? lines[0] : undefined,
        vttSettings: settings.trim() || undefined,
      },
    });
  }

  return { header: headerBlocks.join('\n\n') || 'WEBVTT', cues };
}

export function serializeVtt(header: string | undefined, cues: ParsedCue[]): string {
  const blocks = cues.map((cue) => {
    const settings = cue.format?.vttSettings ? ` ${cue.format.vttSettings}` : '';
    const timing = `${toVttTimestamp(cue.start)} --> ${toVttTimestamp(cue.end)}${settings}`;
    return [cue.format?.vttIdentifier, timing, cue.text].filter((line) => line !== undefined).join('\n');
  });
  return [header || 'WEBVTT', ...blocks].join('\n\n') + '\n';
}
