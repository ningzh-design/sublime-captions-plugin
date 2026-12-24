import { describe, expect, it } from 'vitest';
import { createCue } from '../domain/subtitle/model';
import { findProblems } from './problems';

const cue = (id: number, start: number, end: number, text = '好的') => {
  const time = (value: number) => `00:00:${value.toFixed(3).padStart(6, '0').replace('.', ',')}`;
  return createCue(id, { start: time(start), end: time(end), text });
};

describe('findProblems', () => {
  it('finds lines that are too fast, overlap, flash or are empty, also when only proofreading', () => {
    const cues = [
      cue(1, 1, 2, '一二三四五六七八九十一二'),
      cue(2, 2, 4),
      cue(3, 3.5, 6),
      cue(4, 6, 6.2),
      cue(5, 7, 9, ' '),
    ];
    expect(findProblems(cues, 'srt')).toEqual({ fast: [1, 4], overlap: [3], short: [4], empty: [5] });
  });

  it('accepts two languages with the same time, rounding, deleted lines and any order', () => {
    const cues = [
      cue(1, 4, 6),
      cue(2, 1, 3),
      cue(3, 1, 3, 'Okay'),
      cue(4, 2.98, 4),
      { ...cue(5, 1.5, 5), deleted: true },
    ];
    expect(findProblems(cues, 'srt')).toEqual({});
  });

  it('sees a line under a long one that began earlier, but not in ASS files, which have signs', () => {
    const cues = [cue(1, 1, 9), cue(2, 2, 3), cue(3, 4, 5)];
    expect(findProblems(cues, 'srt')).toEqual({ overlap: [2, 3] });
    expect(findProblems(cues, 'ass')).toEqual({});
  });
});
