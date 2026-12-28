import { useEffect, useRef, type RefObject } from 'react';
import { useEditorStore } from './store';

/** Without a scroll for this long, the user has arrived. Wheels and trackpads send one every few milliseconds. */
const SETTLED_MS = 200;
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'];

/** Whether the list is about where following would put it: the line of the AI in the middle, or as near as it gets. */
function isAtProgress(list: HTMLElement) {
  const next = useEditorStore.getState().cues.find((cue) => cue.revision.status === 'queued');
  const row = next && list.querySelector(`[data-cue-id="${next.id}"]`);
  if (!row) return false;
  const { top, height } = row.getBoundingClientRect();
  const middle = list.scrollTop + top + height / 2 - list.getBoundingClientRect().top - list.clientHeight / 2;
  const target = Math.max(0, Math.min(middle, list.scrollHeight - list.clientHeight));
  return Math.abs(list.scrollTop - target) < list.clientHeight / 4;
}

/**
 * Calls `onReturn` when the user has scrolled away from the line the AI is at, and back to it. Only a scroll of the user
 * that has come to rest there counts: not one that goes past the line, a jump of the editor, a click or an edit.
 */
export function useReturnToProgress(listRef: RefObject<HTMLElement | null>, isAway: boolean, onReturn: () => void) {
  const returned = useRef(onReturn);
  useEffect(() => {
    returned.current = onReturn;
  });

  useEffect(() => {
    const list = listRef.current;
    if (!list || !isAway) return;
    let hasLeft = !isAtProgress(list);
    let isByUser = false;
    let hasMoved = false;
    let isHeld = false;
    let timer = 0;

    const settle = () => {
      if (isHeld) return;
      const isArrival = isByUser && hasMoved && hasLeft && !useEditorStore.getState().editing && isAtProgress(list);
      isByUser = false;
      hasMoved = false;
      if (isArrival) returned.current();
    };
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, SETTLED_MS);
    };
    const scrollByUser = () => {
      isByUser = true;
      wait();
    };
    const onScroll = () => {
      if (!isByUser) return;
      hasMoved = true;
      hasLeft ||= !isAtProgress(list);
      wait();
    };
    const onPointerDown = ({ target }: PointerEvent) => {
      // The list itself is only hit at its scrollbar or beside the lines. A press on a line ends the scroll before it.
      isByUser = isHeld = target === list;
    };
    const onTouchMove = () => {
      isHeld = true;
      scrollByUser();
    };
    const release = () => {
      if (!isHeld) return;
      isHeld = false;
      wait();
    };
    const onKeyDown = ({ key }: KeyboardEvent) => {
      if (SCROLL_KEYS.includes(key)) scrollByUser();
    };

    const events = new AbortController();
    const options = { passive: true, signal: events.signal };
    list.addEventListener('scroll', onScroll, options);
    list.addEventListener('wheel', scrollByUser, options);
    list.addEventListener('touchmove', onTouchMove, options);
    list.addEventListener('pointerdown', onPointerDown, options);
    list.addEventListener('keydown', onKeyDown, options);
    window.addEventListener('pointerup', release, options);
    window.addEventListener('touchend', release, options);
    window.addEventListener('touchcancel', release, options);
    return () => {
      events.abort();
      window.clearTimeout(timer);
    };
  }, [listRef, isAway]);
}
