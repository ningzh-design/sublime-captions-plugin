import { describe, expect, it } from 'vitest';
import type { SubtitleFormat } from '../domain/subtitle/model';
import { CaptionSession } from './session';
import { formatsFor, isOriginalProofread, toSingleLine, versionName, versionsOf, type Version } from './versions';

const SRT = `1
00:00:01,000 --> 00:00:02,000
helo
world

2
00:00:03,000 --> 00:00:04,000
OK

3
00:00:05,000 --> 00:00:06,000
bye
`;
const open = (name = 'talk.srt', content = SRT) => new CaptionSession(name, new TextEncoder().encode(content));
const run = (session: CaptionSession, processingMode: 'optimize' | 'translate', texts: Record<number, string>) => {
  session.startRun({ processingMode, ...(processingMode === 'translate' && { targetLanguage: 'zh' }) });
  session.submit(Object.entries(texts).map(([id, text]) => ({ id: Number(id), text })));
};
const textsOf = (session: CaptionSession, version: Version) =>
  session
    .serialize(version)
    .content.trimEnd()
    .split('\n\n')
    .map((block) => block.split('\n').slice(2).join('\n'));

const TRANSLATION = { 1: '你好，世界', 2: 'OK', 3: '再见' };

describe('versions of a file', () => {
  it('are there once something is translated', () => {
    const session = open();
    expect(versionsOf(session.data.cues)).toEqual(['current']);
    expect(() => session.serialize('original')).toThrow(/nothing is translated/);
    run(session, 'optimize', { 1: 'hello\nworld', 3: 'bye' });
    expect(versionsOf(session.data.cues)).toEqual(['current']);
    run(session, 'translate', TRANSLATION);
    expect(versionsOf(session.data.cues)).toEqual(['current', 'translation-first', 'original-first', 'original']);
    expect(isOriginalProofread(session.data.cues)).toBe(true);
    expect(() => session.serialize('unproofread')).toThrow(/no translation that was proofread/);
  });

  it('have both languages, one line each, and a line that stays the same once', () => {
    const session = open();
    run(session, 'translate', TRANSLATION);
    expect(isOriginalProofread(session.data.cues)).toBe(false);
    expect(textsOf(session, 'current')).toEqual(['你好，世界', 'OK', '再见']);
    expect(textsOf(session, 'translation-first')).toEqual(['你好，世界\nhelo world', 'OK', '再见\nbye']);
    expect(textsOf(session, 'original-first')).toEqual(['helo world\n你好，世界', 'OK', 'bye\n再见']);
    expect(textsOf(session, 'original')).toEqual(['helo\nworld', 'OK', 'bye']);
  });

  it('have a line without a translation once, and no deleted line', () => {
    const session = open();
    run(session, 'translate', { 1: '你好，世界' });
    session.stopRun();
    session.edit([{ id: 2, deleted: true }]);
    expect(textsOf(session, 'translation-first')).toEqual(['你好，世界\nhelo world', 'bye']);
    expect(textsOf(session, 'original')).toEqual(['helo\nworld', 'bye']);
    // With the only translated line deleted, there is no translation to save.
    session.edit([{ id: 1, deleted: true }]);
    expect(versionsOf(session.data.cues)).toEqual(['current']);
  });

  it('keep the original and the translation while it is proofread, and after some lines were done again', () => {
    const session = open();
    run(session, 'translate', TRANSLATION);
    session.startRun({ processingMode: 'optimize' });
    expect(textsOf(session, 'original')).toEqual(['helo\nworld', 'OK', 'bye']);
    expect(textsOf(session, 'translation-first')[0]).toBe('你好，世界\nhelo world');

    session.submit([
      { id: 1, text: '世界，你好' },
      { id: 3, text: '再见' },
    ]);
    session.startRun({ processingMode: 'optimize', lineIds: [1] });
    session.submit([{ id: 1, text: '世界你好' }]);
    expect(textsOf(session, 'current')[0]).toBe('世界你好');
    expect(textsOf(session, 'unproofread')).toEqual(['你好，世界', 'OK', '再见']);
    expect(textsOf(session, 'original')[0]).toBe('helo\nworld');
  });

  it('all have a line the user added, with its one text', () => {
    const at = { start: '00:00:02,200', end: '00:00:02,800' };
    const session = open();
    session.addLine({ ...at, text: 'before' });
    run(session, 'translate', TRANSLATION);
    session.addLine({ start: '00:00:07,000', end: '00:00:08,000', text: '之后' });
    for (const version of ['current', 'translation-first', 'original-first', 'original'] as const) {
      const texts = textsOf(session, version);
      expect(texts).toHaveLength(5);
      expect([texts[1], texts[4]]).toEqual(['before', '之后']);
    }
    // Typed during a translation that has no result yet, it does not make the file a translated one.
    const other = open();
    other.startRun({ processingMode: 'translate', targetLanguage: 'zh' });
    other.addLine({ ...at, text: '中' });
    other.edit([{ id: 2, deleted: true }]);
    expect(versionsOf(other.data.cues)).toEqual(['current']);
  });

  it('are named by what is in them, whatever task is chosen', () => {
    const session = open();
    const name = (version: Version) => versionName('talk.srt', session.data.cues, version);
    run(session, 'optimize', { 1: 'hello', 3: 'bye' });
    expect(name('current')).toBe('talk_proofread');
    run(session, 'translate', TRANSLATION);
    run(session, 'optimize', { 1: '世界，你好', 3: '再见' });
    expect((['current', 'translation-first', 'original-first', 'original', 'unproofread'] as const).map(name)).toEqual([
      'talk_ZH',
      'talk_ZH-original',
      'talk_original-ZH',
      'talk_original',
      'talk_ZH_unproofread',
    ]);
  });
});

it('joins wrapped lines, but not the lines of two speakers', () => {
  expect(toSingleLine('今天我们\n去公园')).toBe('今天我们去公园');
  expect(toSingleLine('- Hi.\n- Hello.')).toBe('- Hi.\n- Hello.');
});

describe('other formats', () => {
  const ass = [
    '[Script Info]',
    '[Events]',
    'Format: Layer, Start, End, Style, Text',
    'Dialogue: 0,0:00:05.00,0:00:06.00,Default,{\\an8}second {\\i1}one{\\i0}',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,first',
  ].join('\n');
  const write = (name: string, content: string, version: Version, format?: SubtitleFormat) => {
    const session = open(name, content);
    run(session, 'translate', { 1: '二', 2: '一' });
    return session.serialize(version, format);
  };

  it('make ASS only from ASS', () => {
    expect(formatsFor('srt')).toEqual(['srt', 'vtt', 'fcpxml', 'jsx']);
    expect(formatsFor('ass')).toEqual(['ass', 'srt', 'vtt', 'fcpxml', 'jsx']);
    expect(() => open().serialize('current', 'ass')).toThrow(/only ASS/);
  });

  it('write an ASS file in place with the lost tags named, or as SRT in order of time', () => {
    const bilingual = write('a.ass', ass, 'translation-first');
    expect(bilingual.content).toContain('Default,{\\an8}二\\Nsecond one');
    expect(bilingual.warnings).toEqual([{ code: 'styleTagsLost', lineIds: [1] }]);
    // The original is as it was in the file, so it loses nothing.
    expect(write('a.ass', ass, 'original')).toMatchObject({ content: ass, warnings: [] });
    expect(write('a.ass', ass, 'translation-first', 'srt')).toEqual({
      content: '1\n00:00:01,000 --> 00:00:02,000\n一\nfirst\n\n2\n00:00:05,000 --> 00:00:06,000\n二\nsecond one\n',
      lines: 2,
      warnings: [],
    });
  });

  it('convert the markup of VTT and SRT', () => {
    const vtt = 'WEBVTT\n\n00:01.000 --> 00:02.000 align:start\n<v Ann><c.big>Tom</c> &amp; <i>Jo</i></v>\n';
    expect(open('a.vtt', vtt).serialize('current', 'srt').content).toBe(
      '1\n00:00:01,000 --> 00:00:02,000\nTom & <i>Jo</i>\n',
    );
    const srt = '1\n00:00:01,000 --> 00:00:02,000\n{\\an8}<font color="red">1 < 2</font> & <b>so</b>\n';
    expect(open('a.srt', srt).serialize('current', 'vtt').content).toBe(
      'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n1 &lt; 2 &amp; <b>so</b>\n',
    );
  });
});
