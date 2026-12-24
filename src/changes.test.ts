import { describe, expect, it } from 'vitest';
import { createCue, type Cue } from '../domain/subtitle/model';
import { currentText, editCue, setDeleted } from '../domain/subtitle/cueOps';
import {
  changeOf,
  compare,
  countChanges,
  fitsOneLine,
  hasNoResult,
  isUnprocessed,
  keepCue,
  markWords,
  redoKind,
  reapplyCue,
  revertCue,
  undoKind,
  type ReviewCue,
} from './changes';

const kindsOf = (before: string, after: string) =>
  compare(before, after).flatMap((segment) => (segment.kind ? [segment.kind] : []));

const proofread = (source: string, generated: string): ReviewCue => {
  const cue = createCue(1, { start: '00:00:01,000', end: '00:00:02,000', text: source });
  return { ...cue, revision: { ...cue.revision, generated, status: 'done' } };
};
const translated = (generated: string, end = '00:00:02,000'): Cue => {
  const cue = createCue(1, { start: '00:00:01,000', end, text: '你好' }, 'translate');
  return { ...cue, revision: { ...cue.revision, generated, status: 'done' } };
};

describe('compare', () => {
  it.each([
    ['那还那还挺好的', '那还挺好的'],
    ['后来也没也没也没办成', '后来也没办成'],
    ['嗯，我觉得可以', '我觉得可以'],
    ['我我们走吧', '我们走吧'],
    ['So um I think', 'So I think'],
    ['I I think so', 'I think so'],
  ])('sees only a clean-up in %s', (before, after) => {
    expect(new Set(kindsOf(before, after))).toEqual(new Set(['cleanup']));
  });

  it.each([
    ['所以他也可以', '所以她也可以', 'grammar'],
    ['跑的很快', '跑得很快', 'grammar'],
    ['Hello world', 'Hello, World.', 'punctuation'],
    ['去大同华买', '去大统华买', 'wording'],
    ['我不想去', '我想去', 'cut'],
    ['我不知道今天的师徒杯', '', 'cut'],
    ['我晚上 就吃完饭', '我晚上吃完饭', 'cut'],
    ['他说', '我说', 'wording'],
  ])('%s → %s is %s', (before, after, kind) => {
    expect(new Set(kindsOf(before, after))).toEqual(new Set([kind]));
  });

  it('keeps both texts complete', () => {
    const [before, after] = ['嗯他他去了大同华', '她去了大统华。'];
    const segments = compare(before, after);
    expect(segments.map((segment) => segment.before).join('')).toBe(before);
    expect(segments.map((segment) => segment.after).join('')).toBe(after);
  });
});

describe('compare, several changes at once', () => {
  const partsOf = (before: string, after: string) =>
    compare(before, after).flatMap((part) => (part.kind ? [[part.before, part.after, part.kind]] : []));

  it.each([
    [
      '嗯他去了',
      '她去了',
      [
        ['嗯', '', 'cleanup'],
        ['他', '她', 'grammar'],
      ],
    ],
    [
      '他他去了',
      '她去了',
      [
        ['他', '', 'cleanup'],
        ['他', '她', 'grammar'],
      ],
    ],
    [
      '他呢去了',
      '她去了',
      [
        ['他', '她', 'grammar'],
        ['呢', '', 'cleanup'],
      ],
    ],
    [
      '去大同',
      '去大统。',
      [
        ['同', '统', 'wording'],
        ['', '。', 'punctuation'],
      ],
    ],
    ['然后后来自己做', '后来自己做', [['然后', '', 'cleanup']]],
    [
      '嗯，其实我去',
      '我去',
      [
        ['嗯，', '', 'cleanup'],
        ['其实', '', 'cut'],
      ],
    ],
    ['TT出口', 'T出口', [['T', '', 'cleanup']]],
    ['like that', 'this', [['like that', 'this', 'wording']]],
    ['那个人去了', '去了', [['那个人', '', 'cut']]],
  ])('%s → %s', (before, after, expected) => {
    expect(partsOf(before, after)).toEqual(expected);
  });
});

describe('markWords', () => {
  const marksOf = (before: string, after: string) =>
    markWords(compare(before, after)).flatMap((part) => (part.kind ? [[part.before, part.after]] : []));

  it.each([
    ['我昨天试了试新出的模形', '我昨天试了试新出的模型', [['模形', '模型']]],
    ['所以我建意大家去', '所以我建议大家去', [['建意', '建议']]],
    // A particle, a pronoun or a filler is read on its own.
    ['跑的很快', '跑得很快', [['的', '得']]],
    ['嗯，我们走吧', '我们走吧', [['嗯，', '']]],
    ['I went to Otawa', 'I went to Ottawa', [['Otawa', 'Ottawa']]],
  ])('%s → %s', (before, after, expected) => {
    expect(marksOf(before, after)).toEqual(expected);
  });

  it.each([
    ['就是，AI到底能不能帮我们剪辑视屏', 'AI 到底能不能帮我们剪辑视频'],
    ['嗯他去大同华买', '她去大统华买。'],
    ['人工只能模形', '人工智能模型'],
  ])('keeps both texts of %s complete', (before, after) => {
    const marked = markWords(compare(before, after));
    expect(marked.map((part) => part.before).join('')).toBe(before);
    expect(marked.map((part) => part.after).join('')).toBe(after);
  });

  it('leaves what was undone alone', () => {
    const cue = undoKind(proofread('新出的模形', '新出的模型'), 'wording');
    expect(markWords(changeOf(cue).segments)).toEqual(changeOf(cue).segments);
  });
});

describe('fitsOneLine', () => {
  it.each([
    ['大的很', '大得很', true],
    ['两年多的的工资', '两年多的工资', true],
    ['他说他觉得他的朋友很好', '她说她觉得她的朋友很棒', false],
    ['好', '不好，算了吧', false],
  ])('%s → %s: %s', (before, after, expected) => {
    expect(fitsOneLine(compare(before, after))).toBe(expected);
  });
});

it('marks only the extra space', () => {
  expect(compare('onto  Canada', 'onto Canada').filter((segment) => segment.kind)).toMatchObject([
    { before: ' ', after: '', kind: 'punctuation' },
  ]);
});

describe('changeOf', () => {
  it('uses the most important kind of a mixed line', () => {
    expect(changeOf(proofread('嗯去大同华', '去大统华')).kind).toBe('wording');
    expect(changeOf(proofread('没有变化', '没有变化')).kind).toBeNull();
  });

  it('keeps a reverted line in its group, so that it can be applied again', () => {
    const cue = proofread('那还那还挺好', '那还挺好');
    const reverted = revertCue(cue);
    expect(changeOf(reverted)).toMatchObject({ kind: 'cleanup', reverted: true });
    expect(changeOf(reapplyCue(reverted))).toMatchObject({ kind: 'cleanup', reverted: false });
  });

  it('undoes one kind of edit and leaves the others', () => {
    const cue = proofread('嗯他去大同华买', '她去大统华买。');
    expect(changeOf(cue).kinds).toEqual(['wording', 'grammar', 'punctuation', 'cleanup']);

    const noCleanup = undoKind(cue, 'cleanup');
    expect(currentText(noCleanup)).toBe('嗯她去大统华买。');
    expect(changeOf(noCleanup)).toMatchObject({ kind: 'wording', undone: ['cleanup'], reverted: false });

    const neither = undoKind(noCleanup, 'wording');
    expect(currentText(neither)).toBe('嗯她去大同华买。');
    expect(currentText(redoKind(neither, 'cleanup'))).toBe('她去大同华买。');
    expect(redoKind(noCleanup, 'cleanup').revision.edited).toBeUndefined();

    const all = (['wording', 'grammar', 'punctuation', 'cleanup'] as const).reduce(undoKind, cue as Cue);
    expect(currentText(all)).toBe('嗯他去大同华买');
    expect(changeOf(all).reverted).toBe(true);
  });

  it('does not touch lines written or decided by the user', () => {
    const byHand = editCue(proofread('嗯去大同华', '去大统华'), '去超市');
    expect(changeOf(byHand).kinds).toEqual(['manual']);
    expect(undoKind(byHand, 'cleanup')).toBe(byHand);

    const check = { reason: '?', options: ['嗯去大统华'] };
    const answered = editCue({ ...proofread('嗯去大同华', '去大统华'), check } as ReviewCue, '嗯去大统华');
    expect(changeOf(answered).kinds).toEqual(['manual']);
  });

  it('asks until the user decides, also for a line the AI left unchanged', () => {
    const cue: ReviewCue = { ...proofread('没个几万块', '没个几万块'), check: { reason: '?', options: ['每个'] } };
    expect(changeOf(cue).kind).toBe('check');
    expect(changeOf(keepCue(cue)).kind).toBeNull();
    expect(changeOf(editCue(cue, '每个几万块')).kind).toBe('manual');
    expect(changeOf(revertCue(cue)).kind).toBeNull();
  });

  it('marks translations that are too long for their time', () => {
    expect(changeOf(translated('Hi there')).kind).toBeNull();
    expect(changeOf(translated('A sentence that nobody can read in a second'))).toMatchObject({
      kind: 'fast',
      speed: 43,
      maxSpeed: 25,
    });
    expect(changeOf(translated('这一行中文字幕实在是太长'))).toMatchObject({ kind: 'fast', speed: 12, maxSpeed: 9 });
    expect(changeOf(translated('九个汉字刚好读得完')).kind).toBeNull();
    // Kana may go by faster than Chinese.
    expect(changeOf(translated('これは読めるはずです')).kind).toBeNull();
  });

  it('does not count what was undone', () => {
    const cue = proofread('嗯他去', '她去');
    expect(countChanges([undoKind(cue, 'cleanup'), revertCue(cue)])).toEqual({ grammar: 1 });
  });

  it('counts a line for each of its marks', () => {
    const cues = [
      proofread('他', '她'),
      proofread('嗯好', '好'),
      proofread('嗯他', '她'),
      setDeleted(proofread('一', '一'), true),
    ];
    expect(countChanges(cues)).toEqual({ grammar: 2, cleanup: 2, deleted: 1 });
  });
});

describe('hasNoResult', () => {
  const fresh = createCue(1, { start: '00:00:01,000', end: '00:00:02,000', text: '你好' });

  it('is true until the AI or the user has worked on the line', () => {
    expect(hasNoResult(fresh)).toBe(true);
    expect(hasNoResult(proofread('你好', '你好'))).toBe(false);
    expect(hasNoResult(editCue(fresh, '你好'))).toBe(false);
    expect(hasNoResult(setDeleted(fresh, true))).toBe(false);
  });

  it('keeps showing an earlier result while the line waits for another one', () => {
    const { revision } = translated('Hello');
    expect(hasNoResult({ ...fresh, history: [revision] })).toBe(false);
  });
});

describe('isUnprocessed', () => {
  const at = { start: '00:00:01,000', end: '00:00:02,000', text: '你好' };

  it('names the lines that would be saved as they were', () => {
    expect(isUnprocessed(createCue(1, at))).toBe(true);
    expect(isUnprocessed(createCue(1, at, 'translate'))).toBe(true);
    expect(isUnprocessed(proofread('你好', '你好'))).toBe(false);
    expect(isUnprocessed(translated('Hello'))).toBe(false);
  });

  it('counts a proofread line that still has no translation', () => {
    const { revision } = proofread('你好', '您好');
    expect(isUnprocessed({ ...createCue(1, at, 'translate'), history: [revision] })).toBe(true);
  });
});
