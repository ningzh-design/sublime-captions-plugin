import React, { useRef } from 'react';
import { useSmoothHeight } from './SmoothButton';
import { usePresence } from './usePresence';

interface FoldProps {
  isOpen: boolean;
  /**
   * One of the rows of a list with gap-2.5: folded, it takes back that gap. The padding inside has room for the focus
   * ring, which would be cut otherwise.
   */
  isRow?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Something in the flow of the page that comes and goes: what is below it moves along instead of jumping. What it was
 * opened with from the start is there at once. `clip` and not `hidden`, as a focused button would scroll the latter.
 */
export const Fold: React.FC<FoldProps> = ({ isOpen, isRow, className = '', children }) => {
  const isShown = usePresence(isOpen);
  const room = !isRow ? '' : isOpen ? '-mx-1 -my-1' : '-mx-1 -mt-2.5';
  return (
    <div
      inert={!isOpen}
      data-fold={isOpen ? 'open' : 'closed'}
      className={`grid duration-200 ease-out ${room} ${
        // Opened, it is visible at once: what is not cannot take the focus.
        isOpen
          ? 'transition-[grid-template-rows,margin,opacity] grid-rows-[1fr]'
          : 'transition-[grid-template-rows,margin,opacity,visibility] grid-rows-[0fr] opacity-0 invisible'
      } ${className}`}
    >
      <div className="min-w-0 min-h-0 overflow-clip">
        {isShown && (isRow ? <div className="p-1 flex flex-col gap-2.5">{children}</div> : children)}
      </div>
    </div>
  );
};

const SmoothHeight: React.FC<{ content: string; children: React.ReactNode }> = ({ content, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useSmoothHeight(ref, content);
  return <div ref={ref}>{children}</div>;
};

/**
 * A strip above the list. Without children it folds away, and still says what it said. `id` stands for what it is about:
 * from one to the next it only changes its height.
 */
export const Strip: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => {
  const isOpen = Boolean(children);
  const last = useRef({ id, children });
  if (isOpen) last.current = { id, children };
  return (
    <Fold isOpen={isOpen} className="flex-shrink-0">
      <SmoothHeight content={last.current.id}>{last.current.children}</SmoothHeight>
    </Fold>
  );
};
