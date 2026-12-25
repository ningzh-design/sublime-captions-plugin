import {
  currentText,
  hasTranslation,
  isPostTranslationProofread,
  settleRun,
  textChanged,
  translationSource,
} from '../domain/subtitle/cueOps';
import type { Cue, SubtitleFormat } from '../domain/subtitle/model';

/**
 * What a saved file can have in it. The website offers the same.
 * - current: the text as it is now, which is the translation once there is one
 * - translation-first, original-first: both languages in every line, named by what is on top
 * - original: the text the translation was made from
 * - unproofread: the translation as it was before it was proofread
 */
export const VERSIONS = ['current', 'translation-first', 'original-first', 'original', 'unproofread'] as const;
export type Version = (typeof VERSIONS)[number];

export const FORMATS = ['srt', 'vtt', 'ass'] as const satisfies SubtitleFormat[];

/** Files for one editing program, which cannot be opened here again: Final Cut Pro and After Effects. */
export const HANDOFFS = ['fcpxml', 'jsx'] as const;
export type Handoff = (typeof HANDOFFS)[number];
export type SaveFormat = SubtitleFormat | Handoff;
export const SAVE_FORMATS = [...FORMATS, ...HANDOFFS] as const satisfies SaveFormat[];

export const isHandoff = (format: SaveFormat): format is Handoff => HANDOFFS.some((item) => item === format);

/** The formats a file can be saved in, its own first. ASS files have styles to keep; others have none to make one from. */
export const formatsFor = (own: SubtitleFormat): SaveFormat[] => [
  own,
  ...SAVE_FORMATS.filter((format) => format !== own && format !== 'ass'),
];

/** A line that is being proofread again has not lost its translation, but only a settled one tells. */
const originalOf = (cue: Cue): string => translationSource(settleRun([cue])[0]);

/** A line the user added to a translation has a text of its own and nothing it was translated from. */
export const isTranslated = (cue: Cue): boolean => hasTranslation(cue) && originalOf(cue).trim() !== '';

/** From the translation itself, as proofreading some lines again starts from the text that was proofread before. */
function unproofreadText(cue: Cue): string {
  const translation = isPostTranslationProofread(cue)
    ? cue.history.filter(({ mode }) => mode === 'translate').at(-1)
    : undefined;
  return translation ? (translation.edited ?? translation.generated ?? translation.input) : currentText(cue);
}

const WIDE = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** One language on one line, so that two languages take two. Speakers in dialogue keep a line each. */
export function toSingleLine(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.some((line) => /^[-–—]/.test(line))) return lines.join('\n');
  return lines.reduce((joined, line) => {
    // Chinese and Japanese have no space between words.
    const isWide = WIDE.test(joined.at(-1) ?? '') && WIDE.test(line[0]);
    return joined ? joined + (isWide ? '' : ' ') + line : line;
  }, '');
}

/** The text of a line in a version. */
export function versionText(cue: Cue, version: Version): string {
  const text = currentText(cue);
  if (version === 'current') return text;
  if (version === 'unproofread') return unproofreadText(cue);
  // The one text of a line the user added is in every version: without it, the line would be empty.
  const original = originalOf(cue) || (cue.source ? '' : text);
  if (version === 'original') return original;

  // A name or a number that stays the same, or a line without a translation yet, is written once.
  if (!textChanged(original, text)) return text;
  const pair = [toSingleLine(text), toSingleLine(original)].filter(Boolean);
  return (version === 'translation-first' ? pair : pair.reverse()).join('\n');
}

/** The versions there are. Only the current text until something is translated. */
export function versionsOf(cues: Cue[]): Version[] {
  const kept = cues.filter((cue) => !cue.deleted);
  if (!kept.some(isTranslated)) return ['current'];
  const isProofread = kept.some((cue) => textChanged(unproofreadText(cue), currentText(cue)));
  return VERSIONS.filter((version) => version !== 'unproofread' || isProofread);
}

/** The original was proofread before it was translated. */
export const isOriginalProofread = (cues: Cue[]): boolean =>
  cues.some((cue) => !cue.deleted && cue.source !== '' && textChanged(cue.source, originalOf(cue)));

/** Names a file by what is in it, without the extension: `talk_proofread`, `talk_EN` or `talk_EN-original`. */
export function versionName(fileName: string, cues: Cue[], version: Version): string {
  const translated = cues.filter((cue) => !cue.deleted && isTranslated(cue));
  const target = translated
    .flatMap((cue) => [cue.revision, ...cue.history])
    .find(({ mode, targetLanguage }) => mode === 'translate' && targetLanguage);
  const language = (target?.targetLanguage ?? 'translation').toUpperCase();
  const suffix = {
    current: translated.length > 0 ? language : 'proofread',
    'translation-first': `${language}-original`,
    'original-first': `original-${language}`,
    original: 'original',
    unproofread: `${language}_unproofread`,
  }[version];
  return `${fileName.replace(/\.(srt|vtt|ass|ssa)$/i, '')}_${suffix}`;
}
