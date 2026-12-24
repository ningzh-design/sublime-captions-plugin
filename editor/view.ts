import type { View } from '../src/messages';

/** What the other browser showed, until the file is on screen here. */
let arriving: View | null = null;
/** Describes what this tab shows; null while no file is on screen. */
let describe: (() => View) | null = null;

export const setArriving = (view: View | null) => (arriving = view);
export const arrivingView = () => arriving;

export function setDescribe(next: typeof describe) {
  describe = next;
}
export const currentView = () => describe?.() ?? null;

/** The line at the top of the list. */
export function topLine(list: HTMLElement): View['top'] {
  const { top } = list.getBoundingClientRect();
  for (const row of list.querySelectorAll<HTMLElement>('[data-cue-id]')) {
    const box = row.getBoundingClientRect();
    if (box.bottom > top + 1) return { id: Number(row.dataset.cueId), offset: Math.round(top - box.top) };
  }
  return null;
}

/** Puts a line back at the top. Rows get their real height only once they are near, so it takes a few frames. */
export function scrollToLine(list: HTMLElement, { id, offset }: NonNullable<View['top']>, frames = 5) {
  const row = list.querySelector(`[data-cue-id="${id}"]`);
  if (!row) return;
  list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top + offset;
  if (frames > 0) requestAnimationFrame(() => scrollToLine(list, { id, offset }, frames - 1));
}
