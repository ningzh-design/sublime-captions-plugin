import React, { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * A button is as wide as what it says. When that changes, the width moves there, so neither the button nor what is
 * beside it jumps. `content` stands for everything in it that has a width. Meanwhile the element has `data-resizing`.
 */
export function useSmoothWidth(ref: React.RefObject<HTMLElement | null>, content: string) {
  /** As last shown, also in the middle of a move or after the window was resized. */
  const width = useRef(0);
  const animation = useRef<Animation | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      width.current = element.getBoundingClientRect().width;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const from = width.current;
    animation.current?.cancel();
    const to = element.getBoundingClientRect().width;
    if (!from || !to || Math.abs(from - to) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const move = element.animate({ width: [`${from}px`, `${to}px`] }, { duration: 200, easing: 'ease-out' });
    animation.current = move;
    // No "…" for the moment in which the text does not fit yet.
    element.dataset.resizing = '';
    move.onfinish = move.oncancel = () => {
      if (animation.current !== move) return;
      animation.current = null;
      delete element.dataset.resizing;
    };
  }, [ref, content]);
}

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
