// Frequent characters in Simplified and Traditional Chinese. Text decoded with the
// right legacy encoding contains many of them; the wrong one produces unrelated glyphs.
const FREQUENT_CJK = new Set(
  '的一是不了在人有我他这這个個们們中来來上大为為和国國地到以说說时時要就出会會可也你对對生能而子那得于於着著下自之年过過发發后後作里裡用道行所然家种種事成方多经經么麼去法学學如都同现現当當没沒动動面起看定天分还還进進好小部其些主样樣理心她本前开開但因只从從想实實日',
);

const decode = (bytes: Uint8Array, encoding: string, fatal = false): string | null => {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes);
  } catch {
    return null;
  }
};

const frequentCount = (text: string): number => {
  let count = 0;
  for (const char of text) if (FREQUENT_CJK.has(char)) count++;
  return count;
};

/**
 * Decodes subtitle file bytes. Handles UTF-8 and UTF-16 (with BOM), and falls back to
 * GB18030 (covers GBK/GB2312) or Big5 for legacy Chinese subtitles.
 */
export function decodeSubtitleBytes(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode(bytes, 'utf-16le') ?? '';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode(bytes, 'utf-16be') ?? '';

  const utf8 = decode(bytes, 'utf-8', true);
  if (utf8 !== null) return utf8.replace(/^\uFEFF/, '');

  const candidates = ['gb18030', 'big5']
    .map((encoding) => decode(bytes, encoding))
    .filter((text): text is string => text !== null);
  if (candidates.length === 0) return decode(bytes, 'utf-8') ?? '';

  return candidates.reduce((best, text) => (frequentCount(text) > frequentCount(best) ? text : best));
}
