import React, { useLayoutEffect, useRef } from 'react';

interface Place {
  left: number;
  width: number;
}

/** The ground of the choice that is on. It belongs into the `label` of that choice, under a text with `z-10`. */
export const Thumb: React.FC = () => (
  <span
    data-thumb
    aria-hidden="true"
    className="absolute inset-y-0 left-0 w-full rounded-full bg-white dark:bg-slate-600 shadow-sm"
  />
);

/**
 * Lets the `Thumb` slide from the last choice to the new one. As it is part of its choice, it is always in the right
 * place, also when the text or the window changes; only the way there is drawn. Returns the ref for the element around
 * the choices, which needs `isolate`, so that the thumb passes under the texts.
 */
export function useSlidingThumb<T extends HTMLElement>(value: string) {
  const ref = useRef<T>(null);
  const choice = useRef<HTMLElement | null>(null);
  const slide = useRef<{ animation: Animation; from: Place; to: Place } | null>(null);

  useLayoutEffect(() => {
    const thumb = ref.current?.querySelector<HTMLElement>('[data-thumb]');
    const [before, now] = [choice.current, thumb?.parentElement ?? null];
    choice.current = now;
    if (!thumb || !before || !now || before === now) return;

    const start = ref.current!.getBoundingClientRect().left;
    const placeOf = (element: HTMLElement): Place => {
      const { left, width } = element.getBoundingClientRect();
      return { left: left - start, width };
    };
    const to = placeOf(now);
    let from = placeOf(before);
    // Pressed again on the way: go on from where it is.
    const progress = slide.current?.animation.effect?.getComputedTiming().progress;
    if (slide.current && typeof progress === 'number') {
      const last = slide.current;
      const between = (key: keyof Place) => last.from[key] + (last.to[key] - last.from[key]) * progress;
      from = { left: between('left'), width: between('width') };
    }
    slide.current = null;
    if (!to.width || !from.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = thumb.animate(
      {
        transform: [`translateX(${from.left - to.left}px)`, 'translateX(0)'],
        width: [`${from.width}px`, `${to.width}px`],
      },
      { duration: 200, easing: 'ease-out' },
    );
    slide.current = { animation, from, to };
  }, [value]);

  return ref;
}
