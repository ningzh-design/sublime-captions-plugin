import { describe, expect, it } from 'vitest';
import { detectFormat, parseSubtitleFile, serializeSubtitleFile } from './index';
import { parseAss, replaceAssText } from './ass';
import { parseSrt } from './srt';
import { parseVtt } from './vtt';
import { normalizeTimestamp } from './time';
import { currentText, editCue } from '../cueOps';

const BASIC_SRT = `1
00:00:01,000 --> 00:00:02,500
Hello world

2
00:00:03,000 --> 00:00:04,000
Two lines
of text
`;

const BASIC_VTT = `WEBVTT

00:00:01.000 --> 00:00:02.500
Hello world

00:00:03.000 --> 00:00:04.000
Two lines
of text
`;

const STYLED_ASS = [
  '[Script Info]',
  'Title: Demo',
  'ScriptType: v4.00+',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize',
  'Style: Default,Arial,20',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}First, line',
  'Comment: 0,0:00:01.50,0:00:02.00,Default,,0,0,0,,a note',
  'Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,Second line\\Nwrapped',
  'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Third {\\i1}line{\\i0}',
].join('\n');

const roundTrip = (fileName: string, content: string) => {
  const document = parseSubtitleFile(fileName, content);
  return serializeSubtitleFile(document, document.cues, currentText);
};

describe('detectFormat', () => {
  it('uses the extension, then the content', () => {
    expect(detectFormat('a.vtt', '')).toBe('vtt');
    expect(detectFormat('a.SSA', '')).toBe('ass');
    expect(detectFormat('a.txt', '\uFEFFWEBVTT\n')).toBe('vtt');
    expect(detectFormat('a.txt', '[Script Info]\n[Events]\n')).toBe('ass');
    expect(detectFormat('a.srt', BASIC_SRT)).toBe('srt');
  });
});

describe('timestamps', () => {
  it('normalizes SRT, VTT and ASS forms', () => {
    expect(normalizeTimestamp('00:00:01,000')).toBe('00:00:01,000');
    expect(normalizeTimestamp('00:00:01.250')).toBe('00:00:01,250');
    expect(normalizeTimestamp('01:02.000')).toBe('00:01:02,000');
    expect(normalizeTimestamp('0:00:01.50')).toBe('00:00:01,500');
  });
});

describe('SRT', () => {
  it('parses cues with multi-line text', () => {
    const cues = parseSrt(BASIC_SRT);
    expect(cues).toHaveLength(2);
    expect(cues[1]).toEqual({ start: '00:00:03,000', end: '00:00:04,000', text: 'Two lines\nof text' });
  });

  it('round-trips unchanged content', () => {
    expect(roundTrip('a.srt', BASIC_SRT)).toBe(BASIC_SRT);
  });

  it('handles CRLF line endings and a BOM', () => {
    expect(parseSrt(`\uFEFF${BASIC_SRT.replace(/\n/g, '\r\n')}`)).toHaveLength(2);
  });

  it('accepts separator lines that contain whitespace', () => {
    expect(parseSrt(BASIC_SRT.replace('Hello world\n\n', 'Hello world\n  \n'))).toHaveLength(2);
  });

  it('accepts cues without an index line', () => {
    expect(parseSrt('00:00:01,000 --> 00:00:02,000\nNo index')).toEqual([
      { start: '00:00:01,000', end: '00:00:02,000', text: 'No index' },
    ]);
  });

  it('renumbers cues on export after a deletion', () => {
    const document = parseSubtitleFile('a.srt', BASIC_SRT);
    const cues = [{ ...document.cues[0], deleted: true }, document.cues[1]];
    expect(serializeSubtitleFile(document, cues, currentText)).toBe(
      '1\n00:00:03,000 --> 00:00:04,000\nTwo lines\nof text\n',
    );
  });
});

describe('VTT', () => {
  it('parses cues and normalizes times', () => {
    const { cues } = parseVtt(BASIC_VTT);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ start: '00:00:01,000', end: '00:00:02,500', text: 'Hello world' });
  });

  it('round-trips unchanged content', () => {
    expect(roundTrip('a.vtt', BASIC_VTT)).toBe(BASIC_VTT);
  });

  it('pads missing hours', () => {
    expect(parseVtt('WEBVTT\n\n01:02.000 --> 01:03.500\nShort').cues[0]).toMatchObject({
      start: '00:01:02,000',
      end: '00:01:03,500',
    });
  });

  it('keeps the header, cue identifiers and settings on export', () => {
    const input = [
      'WEBVTT - Demo',
      '',
      'STYLE',
      '::cue { color: yellow }',
      '',
      'intro',
      '00:00:01.000 --> 00:00:02.000 align:start position:10%',
      'Hello',
      '',
    ].join('\n');
    expect(roundTrip('a.vtt', input)).toBe(input);
  });
});

describe('ASS', () => {
  it('strips override tags and converts \\N for editing', () => {
    const cues = parseAss(STYLED_ASS);
    expect(cues.map((cue) => cue.text)).toEqual(['First, line', 'Second line\nwrapped', 'Third line']);
    expect(cues[0]).toMatchObject({ start: '00:00:01,000', end: '00:00:02,000' });
  });

  it('round-trips unchanged content verbatim, including inline tags', () => {
    expect(roundTrip('a.ass', STYLED_ASS)).toBe(STYLED_ASS);
  });

  it('keeps the leading override block on edited lines and removes deleted lines in place', () => {
    const document = parseSubtitleFile('a.ass', STYLED_ASS);
    const [first, second, third] = document.cues;
    const cues = [editCue(first, 'First line, fixed'), { ...second, deleted: true }, third];

    const events = serializeSubtitleFile(document, cues, currentText)
      .split('\n')
      .filter((line) => line.startsWith('Dialogue:') || line.startsWith('Comment:'));

    expect(events).toEqual([
      'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}First line, fixed',
      'Comment: 0,0:00:01.50,0:00:02.00,Default,,0,0,0,,a note',
      'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Third {\\i1}line{\\i0}',
    ]);
  });

  it('writes newlines back as \\N', () => {
    const document = parseSubtitleFile('a.ass', STYLED_ASS);
    const cues = document.cues.map((cue, index) => (index === 1 ? editCue(cue, 'Second\nline') : cue));
    expect(serializeSubtitleFile(document, cues, currentText)).toContain(',,Second\\Nline');
  });
});

describe('ASS style tags in changed text', () => {
  it('keeps the tags that open each line of a bilingual subtitle', () => {
    expect(replaceAssText('我没生气\\N{\\rEng}Not angry.', '我不生气\nI am not angry.')).toBe(
      '我不生气\\N{\\rEng}I am not angry.',
    );
  });

  it('keeps only the opening tags when the number of lines changes', () => {
    expect(replaceAssText('{\\an8}一\\N{\\rEng}One', 'One')).toBe('{\\an8}One');
  });

  it('drops tags inside a line', () => {
    expect(replaceAssText('{\\an8}a {\\i1}b{\\i0} c', 'x')).toBe('{\\an8}x');
  });

  it('keeps tags where the text around them is the same', () => {
    expect(replaceAssText('Third {\\i1}line{\\i0} here', 'Third line there')).toBe('Third {\\i1}line{\\i0} there');
    expect(replaceAssText('{\\k20}上{\\k30}字{\\k40}母', '上字幕')).toBe('{\\k20}上{\\k30}字{\\k40}幕');
    expect(replaceAssText('{\\k20}嗯{\\k30}我{\\k40}来', '我来')).toBe('{\\k20}{\\k30}我{\\k40}来');
  });

  it('takes karaoke times out of a line that says something else', () => {
    expect(replaceAssText('{\\an8\\k20}卡{\\kf30}拉', 'Karaoke')).toBe('{\\an8}Karaoke');
    expect(replaceAssText('{\\k20}卡{\\k30}拉', 'Karaoke')).toBe('Karaoke');
  });
});

describe('ASS drawings and spaces', () => {
  const head = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
  const event = (text: string) => `Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,${text}`;
  const shape = event('{\\an7\\pos(0,0)\\p1}m 0 0 l 100 0 100 100{\\p0}');

  it('leaves shapes out of the lines and in the file', () => {
    const document = parseSubtitleFile('a.ass', head + [shape, event('你好')].join('\n'));
    expect(document.cues.map(({ source }) => source)).toEqual(['你好']);
    const edited = document.cues.map((cue) => editCue(cue, 'Hello'));
    expect(serializeSubtitleFile(document, edited, currentText)).toBe(head + [shape, event('Hello')].join('\n'));
    expect(serializeSubtitleFile(document, edited, currentText, 'srt')).not.toContain('m 0 0');
  });

  it('keeps a shape that stands before the text', () => {
    const raw = '{\\p1}m 0 0 l 9 9{\\p0}你好';
    expect(parseAss(head + event(raw))[0].text).toBe('你好');
    expect(replaceAssText(raw, 'Hello')).toBe('{\\p1}m 0 0 l 9 9{\\p0}Hello');
  });

  it('does not take a position for a shape', () => {
    expect(parseAss(head + event('{\\pos(1,2)}你好'))[0].text).toBe('你好');
  });

  it('reads hard spaces as spaces and leaves unchanged lines as they are', () => {
    const content = head + event('上一行\\h文字');
    expect(parseAss(content)[0].text).toBe('上一行 文字');
    expect(roundTrip('a.ass', content)).toBe(content);
  });
});
