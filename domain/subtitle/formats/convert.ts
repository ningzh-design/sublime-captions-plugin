import type { SubtitleFormat } from '../model';

interface TextCue {
  start: string;
  end: string;
  text: string;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&nbsp;': '\u00a0',
  '&lrm;': '\u200e',
  '&rlm;': '\u200f',
};

/** Keeps `<b>`, `<i>` and `<u>`, which SRT players know too. Classes, voices and karaoke times go. */
const fromVtt = (text: string) =>
  text
    .replace(/<(\/?)([biu])(?:\.[^\s>]*)?(?:\s[^>]*)?>|<\/?(?:[a-z][^>]*|[\d:.]+)>/g, (_, slash, tag) =>
      tag ? `<${slash}${tag}>` : '',
    )
    .replace(/&(?:amp|lt|gt|nbsp|lrm|rlm);/g, (entity) => ENTITIES[entity]);

/** SRT and ASS text may hold position tags, fonts and bare characters that VTT reads as markup. */
const toVtt = (text: string) =>
  text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?font[^>]*>/gi, '')
    .replace(/&/g, '&amp;')
    .replace(/<(?!\/?[biu]>)/gi, '&lt;')
    .replace(/-->/g, '--&gt;');

/**
 * Prepares cues of one format to be written in another. ASS events may be in any order, and SRT editors
 * expect them by time.
 */
export function convertCues<T extends TextCue>(cues: T[], from: SubtitleFormat, to: SubtitleFormat): TextCue[] {
  return cues
    .map(({ start, end, text }) => {
      const plain = from === 'vtt' ? fromVtt(text) : text;
      return { start, end, text: to === 'vtt' ? toVtt(plain) : plain };
    })
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}
