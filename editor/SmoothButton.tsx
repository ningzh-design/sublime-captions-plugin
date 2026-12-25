import React, { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * When its content changes, the element moves to its new width or height, so neither it nor what is beside it jumps.
 * `content` stands for everything in it that has a size. Meanwhile the element has `data-resizing`.
 */
function useSmoothSize(side: 'width' | 'height', ref: React.RefObject<HTMLElement | null>, content: string) {
  /** As last shown, also in the middle of a move or after the window was resized. */
  const size = useRef(0);
  const animation = useRef<Animation | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      size.current = element.getBoundingClientRect()[side];
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, side]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const from = size.current;
    animation.current?.cancel();
    const to = element.getBoundingClientRect()[side];
    if (!from || !to || Math.abs(from - to) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const move = element.animate(
      // A width cuts its text in its own way, see the call sites.
      { [side]: [`${from}px`, `${to}px`], ...(side === 'height' && { overflow: ['clip', 'clip'] }) },
      { duration: 200, easing: 'ease-out' },
    );
    animation.current = move;
    // No "…" for the moment in which the text does not fit yet.
    element.dataset.resizing = '';
    move.onfinish = move.oncancel = () => {
      if (animation.current !== move) return;
      animation.current = null;
      delete element.dataset.resizing;
    };
  }, [ref, side, content]);
}

/** A button is as wide as what it says. */
export const useSmoothWidth = (ref: React.RefObject<HTMLElement | null>, content: string) =>
  useSmoothSize('width', ref, content);

export const useSmoothHeight = (ref: React.RefObject<HTMLElement | null>, content: string) =>
  useSmoothSize('height', ref, content);

interface SmoothButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** All that it says. */
  children: string;
}

/** For a button whose text changes while it is there. Like the others, it gets its look from the call site. */
export const SmoothButton: React.FC<SmoothButtonProps> = ({ children, className = '', ...props }) => {
  const ref = useRef<HTMLButtonElement>(null);
  useSmoothWidth(ref, children);
  return (
    <button {...props} ref={ref} type="button" className={`${className} overflow-hidden whitespace-nowrap`}>
      {children}
    </button>
  );
};
