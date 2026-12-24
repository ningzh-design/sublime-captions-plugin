import type { PunctuationMode } from '../../types';

interface BatchItem {
  id: number;
  text: string;
}

const TRAILING_PUNCTUATION = /[.,?!;:，。？！；：、]+$/;
// Everything except single quotes and hyphens; single quotes are handled separately.
const PUNCTUATION = /[.,?!;:，。？！；：、…"“”「」『』【】《》〈〉]/g;
const SINGLE_QUOTES = /['‘’]/g;

function removeFromLine(text: string): string {
  return (
    text
      // Keep separators between digits: decimals, thousands, times and ratios.
      .replace(PUNCTUATION, (match, offset: number, source: string) =>
        [',', '.', ':'].includes(match) && /\d/.test(source[offset - 1] ?? '') && /\d/.test(source[offset + 1] ?? '')
          ? match
          : ' ',
      )
      // Keep apostrophes inside words (I’d, don’t); drop quotation marks.
      .replace(SINGLE_QUOTES, (match, offset: number, source: string) =>
        /[a-zA-Z]/.test(source[offset - 1] ?? '') && /[a-zA-Z]/.test(source[offset + 1] ?? '') ? match : ' ',
      )
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** Line breaks stay: they can separate two speakers or two languages. */
const removeAllPunctuation = (text: string) => text.split(/\r?\n/).map(removeFromLine).filter(Boolean).join('\n');

/** Applies the user's punctuation preference to model output. */
export function postProcessPunctuation(items: BatchItem[], mode: PunctuationMode = 'keep'): BatchItem[] {
  if (mode === 'keep') return items;
  return items.map((item) => ({
    ...item,
    text: mode === 'remove-trailing' ? item.text.replace(TRAILING_PUNCTUATION, '') : removeAllPunctuation(item.text),
  }));
}
