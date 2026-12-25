import { describe, expect, it } from 'vitest';
import { createCue } from '../domain/subtitle/model';
import { currentText, editCue, setDeleted } from '../domain/subtitle/cueOps';
import { withTimes, type ReviewCue } from '../src/changes';
import { applySide, extentOf, invert, nextGroup, restorable, undoOf } from './selection';

const line = (id: number, generated?: string): ReviewCue => {
  const cue = createCue(id, { start: '00:00:01,000', end: '00:00:02,000', text: `line ${id}` }, 'optimize');
  return generated === undefined ? cue : { ...cue, revision: { ...cue.revision, generated, status: 'done' } };
};
const ids = (...values: number[]) => new Set(values);

describe('what is selected', () => {
  it('turns round for the lines in the list only', () => {
    expect(invert(ids(1, 2, 9), [1, 2, 3, 4])).toEqual(ids(9, 3, 4));
    expect(invert(ids(), [1, 2])).toEqual(ids(1, 2));
  });

  const cues = [line(1), line(2), { ...line(9), added: { after: 2, label: '2a' } }, line(3), line(4)];

  it('is named by its place in the file, also with added lines', () => {
    expect(extentOf(cues, ids(9))).toEqual({ kind: 'one', line: '2a' });
    expect(extentOf(cues, ids(3, 2, 9))).toEqual({ kind: 'range', from: '2', to: '3' });
    expect(extentOf(cues, ids(2, 3))).toEqual({ kind: 'some', count: 2 });
    expect(extentOf(cues, ids(4, 1))).toEqual({ kind: 'some', count: 2 });
    expect(extentOf(cues, ids(1, 2, 3, 4, 9))).toEqual({ kind: 'all', count: 5 });
  });

  it('is gone through group by group, and then from the start', () => {
    const next = (last: number | null) => nextGroup([1, 2, 9, 3, 4], ids(1, 2, 3), last);
    expect([next(null), next(1), next(3)]).toEqual([1, 3, 1]);
    // The last one is no longer the start of a group.
    expect(next(4)).toBe(1);
    expect(nextGroup([4], ids(1), null)).toBeUndefined();
  });
});

describe('going back to the original in the selected lines', () => {
  it('can be taken back, with what the user had typed or deleted', () => {
    const cues = [
      line(1, 'better 1'),
      editCue(line(2, 'better 2'), 'mine'),
      setDeleted(line(3), true),
      line(4),
      line(5, 'x'),
    ];
    const undone = undoOf(cues, ids(1, 2, 3, 4));
    expect(undone.map(({ before }) => before.id)).toEqual([1, 2, 3]);
    const after = cues.map(applySide(undone, 'after'));
    expect(after.map(currentText)).toEqual(['line 1', 'line 2', 'line 3', 'line 4', 'x']);
    expect(after[2].deleted).toBe(false);
    expect(undoOf(after, ids(1, 2, 3, 4))).toEqual([]);

    const back = after.map(applySide(restorable(after, undone), 'before'));
    expect(back).toEqual(cues);
  });

  it('leaves alone what was changed since, but keeps new times', () => {
    const cues = [line(1, 'better 1'), line(2, 'better 2'), line(3, 'better 3')];
    const undone = undoOf(cues, ids(1, 2, 3));
    const [first, second, third] = cues.map(applySide(undone, 'after'));
    const now = [
      editCue(first, 'typed since'),
      withTimes(second, { start: '00:00:01,500', end: '00:00:02,000' }),
      { ...third, revision: { ...third.revision, status: 'queued' as const } },
    ];
    const left = restorable(now, undone);
    expect(left.map(({ before }) => before.id)).toEqual([2]);
    const back = now.map(applySide(left, 'before'));
    expect(back.map(currentText)).toEqual(['typed since', 'better 2', 'line 3']);
    expect(back[1].start).toBe('00:00:01,500');
  });
});
