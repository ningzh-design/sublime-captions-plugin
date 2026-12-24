import { createCue, type Cue, type SubtitleDocument, type SubtitleFormat } from '../model';
import { parseAss, serializeAss } from './ass';
import { convertCues } from './convert';
import { parseSrt, serializeSrt } from './srt';
import { parseVtt, serializeVtt } from './vtt';

/** Picks the format from the file extension, then from the content. */
export function detectFormat(fileName: string, content: string): SubtitleFormat {
  const extension = fileName.split('.').pop()?.toLowerCase();
  if (extension === 'vtt') return 'vtt';
  if (extension === 'ass' || extension === 'ssa') return 'ass';

  const trimmed = content.replace(/^\uFEFF/, '').trim();
  if (trimmed.startsWith('WEBVTT')) return 'vtt';
  if (trimmed.includes('[Script Info]') && trimmed.includes('[Events]')) return 'ass';
  return 'srt';
}

/** Parses a subtitle file. Returns a document with no cues when nothing could be read. */
export function parseSubtitleFile(fileName: string, content: string): SubtitleDocument {
  const format = detectFormat(fileName, content);
  let vttHeader: string | undefined;
  let parsed;

  if (format === 'vtt') {
    const result = parseVtt(content);
    vttHeader = result.header;
    parsed = result.cues;
  } else if (format === 'ass') {
    parsed = parseAss(content);
  } else {
    parsed = parseSrt(content);
  }

  return {
    format,
    fileName,
    originalContent: format === 'ass' ? content : '',
    vttHeader,
    cues: parsed.map((cue, index) => createCue(index + 1, cue)),
  };
}

/**
 * Writes the document with the text chosen by `textOf`. Deleted cues are left out;
 * ASS files keep every non-dialogue line of the original. `format` converts to SRT or VTT,
 * which drops what the other format cannot say, such as styles.
 */
export function serializeSubtitleFile(
  document: Pick<SubtitleDocument, 'format' | 'originalContent' | 'vttHeader'>,
  cues: Cue[],
  textOf: (cue: Cue) => string,
  format: SubtitleFormat = document.format,
): string {
  if (format === 'ass') {
    return serializeAss(
      document.originalContent,
      cues.map((cue) => ({ text: textOf(cue), deleted: cue.deleted, format: cue.format })),
    );
  }

  const kept = cues.filter((cue) => !cue.deleted).map((cue) => ({ ...cue, text: textOf(cue) }));
  if (format !== document.format) {
    const converted = convertCues(kept, document.format, format);
    return format === 'vtt' ? serializeVtt(undefined, converted) : serializeSrt(converted);
  }
  return format === 'vtt' ? serializeVtt(document.vttHeader, kept) : serializeSrt(kept);
}
