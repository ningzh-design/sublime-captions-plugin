import type { ParsedCue } from '../model';
import { normalizeNewlines, normalizeTimestamp } from './time';

/** Removes override blocks such as `{\an8}` and converts hard line breaks. */
export const stripAssText = (text: string): string => text.replace(/\{.*?\}/g, '').replace(/\\N/g, '\n');

const parseFormat = (line: string) =>
  line
    .substring(line.indexOf(':') + 1)
    .split(',')
    .map((part) => part.trim().toLowerCase());

/** Index of the character after the `count`-th comma, or -1. */
const indexAfterComma = (line: string, count: number) => {
  let found = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === ',' && ++found === count) return i + 1;
  }
  return -1;
};

/**
 * Parses the Dialogue events of an ASS/SSA file. Each cue remembers its line so the
 * file can be written back in place.
 */
export function parseAss(content: string): ParsedCue[] {
  const lines = normalizeNewlines(content).split('\n');
  const cues: ParsedCue[] = [];
  let inEvents = false;
  let columns: string[] = [];

  lines.forEach((rawLine, lineIndex) => {
    const line = rawLine.trim();
    if (line.startsWith('[')) {
      inEvents = line.toLowerCase() === '[events]';
      return;
    }
    if (!inEvents) return;

    if (line.startsWith('Format:')) {
      columns = parseFormat(line);
      return;
    }
    if (!line.startsWith('Dialogue:')) return;

    const startColumn = columns.indexOf('start');
    const endColumn = columns.indexOf('end');
    const textColumn = columns.indexOf('text');
    if (startColumn === -1 || endColumn === -1 || textColumn === -1) return;

    const body = line.substring('Dialogue:'.length);
    const textStart = indexAfterComma(body, textColumn);
    if (textStart === -1) return;
    const fields = body.substring(0, textStart).split(',');

    cues.push({
      start: normalizeTimestamp(fields[startColumn]),
      end: normalizeTimestamp(fields[endColumn]),
      text: stripAssText(body.substring(textStart)),
      format: { assLineIndex: lineIndex },
    });
  });

  return cues;
}

const leadingTags = (text: string) => text.match(/^(?:\{[^}]*\})+/)?.[0] ?? '';

/**
 * Puts new text into a raw ASS text field. The override blocks that open the field stay. When the
 * number of lines is unchanged, so do those that open each line, e.g. the second language's style
 * in `中文\N{\rEng}English`. Tags in the middle of a line cannot be placed in new text and are dropped.
 */
export function replaceAssText(original: string, text: string): string {
  const originalLines = original.split('\\N');
  const lines = text.split('\n');
  if (originalLines.length !== lines.length) return leadingTags(original) + lines.join('\\N');
  return lines.map((line, index) => leadingTags(originalLines[index]) + line).join('\\N');
}

/**
 * Writes cue text back into the original file. Deleted cues drop their Dialogue line,
 * unchanged lines stay verbatim (with inline tags), and changed lines keep the tags
 * described in `replaceAssText`.
 */
export function serializeAss(
  originalContent: string,
  cues: { text: string; deleted: boolean; format?: { assLineIndex?: number } }[],
): string {
  const lines = normalizeNewlines(originalContent).split('\n');
  const cueByLine = new Map(
    cues.filter((cue) => cue.format?.assLineIndex !== undefined).map((cue) => [cue.format!.assLineIndex!, cue]),
  );
  const output: string[] = [];
  let textColumn = -1;
  let inEvents = false;

  lines.forEach((line, lineIndex) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) inEvents = trimmed.toLowerCase() === '[events]';
    if (inEvents && trimmed.startsWith('Format:')) textColumn = parseFormat(trimmed).indexOf('text');

    const cue = cueByLine.get(lineIndex);
    if (!cue || textColumn === -1) {
      output.push(line);
      return;
    }
    if (cue.deleted) return;

    const textStart = indexAfterComma(line, textColumn);
    if (textStart === -1) {
      output.push(line);
      return;
    }

    const originalText = line.substring(textStart);
    if (stripAssText(originalText.trimEnd()) === cue.text) {
      output.push(line);
      return;
    }

    output.push(line.substring(0, textStart) + replaceAssText(originalText, cue.text));
  });

  return output.join('\n');
}
