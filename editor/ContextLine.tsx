import React, { useLayoutEffect, useRef, useState } from 'react';
import { useSmoothHeight } from './SmoothButton';
import { useText } from './text';

interface ContextLineProps {
  side: 'before' | 'after';
  children: string;
}

/**
 * What is said before or after a line that waits for a decision. It takes one row, so that it stays beside the point:
 * what is cut is the part further from the line. A press shows all of it. Its colour, which no kind of change has, keeps
 * it apart from the line itself.
 */
export const ContextLine: React.FC<ContextLineProps> = ({ side, children }) => {
  const text = useText();
  const frame = useRef<HTMLSpanElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [isCut, setCut] = useState(false);
  const [isOpen, setOpen] = useState(false);
  const line = useRef<HTMLDivElement>(null);
  useSmoothHeight(line, `${isOpen}`);

  useLayoutEffect(() => {
    if (isOpen || !frame.current || !words.current) return;
    const [box, content] = [frame.current, words.current];
    // Not scrollWidth: that leaves out what sticks out at the start.
    const measure = () => setCut(content.getBoundingClientRect().width > box.getBoundingClientRect().width + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
    // isCut turns the div into a button, so there are new elements to watch.
  }, [isOpen, isCut, children]);

  const isButton = isCut || isOpen;
  const Tag = isButton ? 'button' : 'div';
  return (
    <div ref={line}>
      <Tag
        {...(isButton && { type: 'button', 'aria-expanded': isOpen, onClick: () => setOpen(!isOpen) })}
        className={`w-full flex items-baseline gap-1.5 text-left text-sm font-normal text-sky-700 dark:text-sky-400 ${
          side === 'before' ? 'mb-1.5' : 'mt-1.5'
        } ${isButton ? 'rounded hover:text-sky-900 dark:hover:text-sky-200 transition-colors' : ''}`}
      >
        <span className="flex-shrink-0 px-1 rounded bg-sky-100 dark:bg-sky-400/20 text-l4 font-medium text-sky-800 dark:text-sky-200">
          {side === 'before' ? text.lineBefore : text.lineAfter}
        </span>
        {isOpen ? (
          <span className="min-w-0">{children}</span>
        ) : (
          <span className="min-w-0 flex whitespace-nowrap">
            {isCut && side === 'before' && <span aria-hidden="true">…</span>}
            {/* The end that is cut fades, so that no half character stands beside the dots. */}
            <span
              ref={frame}
              className={`min-w-0 flex overflow-hidden ${side === 'before' ? 'justify-end' : ''} ${
                !isCut
                  ? ''
                  : side === 'before'
                    ? '[mask-image:linear-gradient(to_right,transparent,black_1.5em)]'
                    : '[mask-image:linear-gradient(to_left,transparent,black_1.5em)]'
              }`}
            >
              <span ref={words} className="flex-shrink-0">
                {children}
              </span>
            </span>
            {isCut && side === 'after' && <span aria-hidden="true">…</span>}
          </span>
        )}
      </Tag>
    </div>
  );
};
