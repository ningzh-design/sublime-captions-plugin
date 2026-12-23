import { describe, expect, it } from 'vitest';
import { decodeSubtitleBytes } from './encoding';

/** Encodes text in a legacy double-byte encoding by searching the decoder's table. */
function encodeLegacy(text: string, encoding: string): Uint8Array {
  const decoder = new TextDecoder(encoding);
  const table = new Map<string, number[]>();
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (let trail = 0x40; trail <= 0xfe; trail++) {
      const char = decoder.decode(new Uint8Array([lead, trail]));
      if (char.length === 1 && !table.has(char)) table.set(char, [lead, trail]);
    }
  }
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code < 0x80) bytes.push(code);
    else bytes.push(...table.get(char)!);
  }
  return new Uint8Array(bytes);
}

const SIMPLIFIED = '1\n00:00:01,000 --> 00:00:02,000\n我们是你的朋友，这个时候说什么都可以。\n';
const TRADITIONAL = '1\n00:00:01,000 --> 00:00:02,000\n我們是你的朋友，這個時候說什麼都可以。\n';

describe('decodeSubtitleBytes', () => {
  it('decodes UTF-8 and drops the BOM', () => {
    const bytes = new TextEncoder().encode(`\uFEFF${SIMPLIFIED}`);
    expect(decodeSubtitleBytes(bytes)).toBe(SIMPLIFIED);
  });

  it('decodes UTF-16 with a BOM', () => {
    const body = new Uint16Array([...SIMPLIFIED].map((char) => char.charCodeAt(0)));
    const bytes = new Uint8Array(2 + body.byteLength);
    bytes.set([0xff, 0xfe]);
    bytes.set(new Uint8Array(body.buffer), 2);
    expect(decodeSubtitleBytes(bytes)).toBe(SIMPLIFIED);
  });

  it('decodes GBK subtitles', () => {
    expect(decodeSubtitleBytes(encodeLegacy(SIMPLIFIED, 'gbk'))).toBe(SIMPLIFIED);
  });

  it('decodes Big5 subtitles', () => {
    expect(decodeSubtitleBytes(encodeLegacy(TRADITIONAL, 'big5'))).toBe(TRADITIONAL);
  });
});
