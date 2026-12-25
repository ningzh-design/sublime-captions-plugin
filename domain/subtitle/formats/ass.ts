import type { ParsedCue } from '../model';
import { normalizeNewlines, normalizeTimestamp, toAssTimestamp } from './time';

/** A text field taken apart: what viewers read, and what stands between its characters. */
interface AssText {
  text: string;
  /** Override blocks and the commands of drawings. `at` counts characters of `text`. */
  tags: { raw: string; at: number }[];
  hasDrawing: boolean;
}

function readAssText(raw: string): AssText {
  let text = '';
  let isDrawing = false;
  let hasDrawing = false;
  const tags: AssText['tags'] = [];
  for (const part of raw.split(/(\{.*?\})/)) {
    if (!part) continue;
    const isTag = /^\{.*\}$/.test(part);
    if (isTag || isDrawing) tags.push({ raw: part, at: [...text].length });
    // `\h` is a space that does not break, `\n` one that may.
    else text += part.replace(/\\N/g, '\n').replace(/\\[hn]/g, ' ');
    if (!isTag && isDrawing) hasDrawing = true;
    // `{\p1}` turns what follows into a drawing, `{\p0}` back into text.
    const scale = isTag ? [...part.matchAll(/\\p(\d+)/g)].at(-1)?.[1] : undefined;
    if (scale !== undefined) isDrawing = Number(scale) > 0;
  }
  return { text, tags, hasDrawing };
}

/** The text viewers read: without override blocks such as `{\an8}` and without drawings, with real line breaks. */
export const stripAssText = (raw: string): string => readAssText(raw).text;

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
 * Parses the Dialogue events of an ASS/SSA file, except those that only draw a shape. Each cue remembers its line so the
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
    const { text, hasDrawing } = readAssText(body.substring(textStart));
    // Nothing to read or translate. The line stays in the file as it is.
    if (hasDrawing && !text.trim()) return;
    const fields = body.substring(0, textStart).split(',');

    cues.push({
      start: normalizeTimestamp(fields[startColumn]),
      end: normalizeTimestamp(fields[endColumn]),
      text,
      format: { assLineIndex: lineIndex },
    });
  });

  return cues;
}

/** Karaoke times belong to syllables. Without all of them, the line would light up at the wrong moments. */
const withoutKaraoke = (tag: string) => {
  const rest = tag.replace(/\\(?:K|k[fot]?)\d+/g, '');
  return rest === '{}' ? '' : rest;
};

const leadingTags = (raw: string) =>
  readAssText(raw)
    .tags.filter(({ at }) => at === 0)
    .map((tag) => withoutKaraoke(tag.raw))
    .join('');

const lineCount = (text: string) => text.split('\n').length;

/**
 * Puts every tag back where it was, if the text around each is still there: a corrected word leaves the italics and
 * karaoke times of the others alone. Null when one of them has lost its place.
 */
function keepTags({ text: before, tags }: AssText, after: string): string | null {
  if (lineCount(before) !== lineCount(after)) return null;
  const [from, to] = [[...before], [...after]];
  const shorter = Math.min(from.length, to.length);
  let head = 0;
  while (head < shorter && from[head] === to[head]) head++;
  let tail = 0;
  while (tail < shorter - head && from.at(-1 - tail) === to.at(-1 - tail)) tail++;
  const changed = from.length - head - tail;
  // As many characters as before in a line that is mostly the same: corrected one by one.
  const isInPlace = from.length === to.length && changed * 2 <= from.length;

  const added = new Map<number, string>();
  for (const { raw, at } of tags) {
    let place: number;
    if (at === from.length && at > 0) place = to.length;
    else if (at <= head || isInPlace) place = at;
    else if (at >= from.length - tail) place = at + to.length - from.length;
    else return null;
    added.set(place, (added.get(place) ?? '') + raw);
  }
  return [...to, ''].map((character, index) => (added.get(index) ?? '') + character.replace('\n', '\\N')).join('');
}

/**
 * Puts new text into a raw ASS text field. Tags stay where the text around them did. If one of them cannot be placed,
 * only the override blocks that open the field are kept and, when the number of lines is unchanged, those that open
 * each line, e.g. the second language's style in `中文\N{\rEng}English`.
 */
export function replaceAssText(original: string, text: string): string {
  const kept = keepTags(readAssText(original), text);
  if (kept !== null) return kept;
  const originalLines = original.split('\\N');
  const lines = text.split('\n');
  if (originalLines.length !== lines.length) return leadingTags(original) + lines.join('\\N');
  return lines.map((line, index) => leadingTags(originalLines[index]) + line).join('\\N');
}

/** Puts changed times into the fields before the text. Without a change, they stay as the file writes them. */
function replaceTimes(fields: string, columns: string[], times: { start?: string; end?: string }): string {
  const parts = fields.split(',');
  for (const name of ['start', 'end'] as const) {
    const index = columns.indexOf(name);
    const [time, old] = [times[name], parts[index]?.replace(/^Dialogue:/, '')];
    if (time === undefined || old === undefined || normalizeTimestamp(old) === time) continue;
    parts[index] = parts[index].replace(old.trim(), toAssTimestamp(time));
  }
  return parts.join(',');
}

/**
 * Writes cue text and changed times back into the original file. Deleted cues drop their Dialogue line,
 * unchanged lines stay verbatim (with inline tags), and changed lines keep the tags
 * described in `replaceAssText`.
 */
export function serializeAss(
  originalContent: string,
  cues: { text: string; deleted: boolean; start?: string; end?: string; format?: { assLineIndex?: number } }[],
): string {
  const lines = normalizeNewlines(originalContent).split('\n');
  const cueByLine = new Map(
    cues.filter((cue) => cue.format?.assLineIndex !== undefined).map((cue) => [cue.format!.assLineIndex!, cue]),
  );
  const output: string[] = [];
  let columns: string[] = [];
  let inEvents = false;

  lines.forEach((line, lineIndex) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) inEvents = trimmed.toLowerCase() === '[events]';
    if (inEvents && trimmed.startsWith('Format:')) columns = parseFormat(trimmed);
    const textColumn = columns.indexOf('text');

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

    const fields = replaceTimes(line.substring(0, textStart), columns, cue);
    const originalText = line.substring(textStart);
    const isSameText = stripAssText(originalText.trimEnd()) === cue.text;
    output.push(fields + (isSameText ? originalText : replaceAssText(originalText, cue.text)));
  });

  return output.join('\n');
}
