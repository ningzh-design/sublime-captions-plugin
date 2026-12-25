import { useEditorStore } from './store';

interface Box {
  top: number;
  height: number;
}

const TIMING = { duration: 200, easing: 'ease-out' };
/** Key of the form for a new line. The one for an added line has the key of that line. */
const NEW = 'new';

/** What is on its way, and where the rows were before the change that is being drawn. */
let moves: Animation[] = [];
let before: Map<string, Box> | null = null;

/**
 * The rows in view and one screen above and below, which may come into view, from top to bottom. There can be thousands
 * of others, so it searches for the first.
 */
function rowsNear(list: Element): [string, HTMLElement, Box][] {
  const view = list.parentElement!.getBoundingClientRect();
  const rows = list.children;
  let first = 0;
  for (let last = rows.length; first < last;) {
    const middle = (first + last) >> 1;
    if (rows[middle].getBoundingClientRect().bottom < view.top - view.height) first = middle + 1;
    else last = middle;
  }
  const near: [string, HTMLElement, Box][] = [];
  for (let index = first; index < rows.length; index++) {
    const row = rows[index] as HTMLElement;
    const { top, height } = row.getBoundingClientRect();
    if (top > view.bottom + view.height) break;
    near.push([row.dataset.cueId ?? row.dataset.insertRow ?? '', row, { top, height }]);
  }
  return near;
}

/**
 * Call it right before a change that makes a line of the list taller or shorter, adds it or takes it away. The list has
 * its new layout at once, so scrolling, focus and clicks work as without it; only what is seen moves there from where it
 * was. A row that grows shows as much of itself as the rows below have made room for.
 */
export function glide() {
  if (before) return;
  const list = document.querySelector('.line-list');
  if (!list || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Also in the middle of a move: the next one goes on from there. What scrolls to a row needs its real place.
  before = new Map(rowsNear(list).map(([key, , box]) => [key, box]));
  moves.forEach((move) => move.cancel());
  moves = [];
  requestAnimationFrame(() => {
    // The first call of an observer comes after all that this frame still scrolls, and before it is drawn.
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      const from = before!;
      before = null;
      const now = document.querySelector('.line-list');
      if (now) draw(now, from);
    });
    observer.observe(document.body);
  });
}

function draw(list: Element, before: Map<string, Box>) {
  const { height: screen } = list.parentElement!.getBoundingClientRect();
  const rows = rowsNear(list);
  const known = [...before.keys()];
  /** The line the form for a new one stood below. */
  const above = known[known.indexOf(NEW) - 1];
  const isFormGone = before.has(NEW) && !rows.some(([key]) => key === NEW);
  const steps: [HTMLElement, number, number][] = [];
  let shift = 0;
  for (const [index, [key, row, box]] of rows.entries()) {
    // A line that was just added takes the place of its form.
    const from = before.get(key) ?? (isFormGone && rows[index - 1]?.[0] === above ? before.get(NEW) : undefined);
    if (from) shift = from.top - box.top;
    // Somewhere else in the list: on the way there would be nothing to recognize.
    if (Math.abs(shift) > screen) return;
    steps.push([row, shift, box.height - (from?.height ?? 0)]);
  }
  for (const [row, shift, growth] of steps) {
    if (Math.abs(shift) >= 1) moves.push(row.animate({ translate: [`0 ${shift}px`, '0 0'] }, TIMING));
    if (growth >= 1) moves.push(row.animate({ clipPath: [`inset(0 0 ${growth}px 0)`, 'inset(0)'] }, TIMING));
  }
}

// Decisions and other changes of lines call it themselves: results of the AI change lines too, many at a time.
useEditorStore.subscribe((now, last) => {
  if (now.document !== last.document && now.document?.fileName !== last.document?.fileName) return;
  if (
    now.editing?.id !== last.editing?.id ||
    now.editing?.choice !== last.editing?.choice ||
    now.inserting?.id !== last.inserting?.id ||
    now.inserting?.after !== last.inserting?.after ||
    now.cues.length !== last.cues.length
  )
    glide();
});
