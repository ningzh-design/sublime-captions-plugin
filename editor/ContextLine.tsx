import React, { useLayoutEffect, useRef, useState } from 'react';
import { PauseIcon, PlayIcon } from '../components/ui/Icons';
import { labelOf, type ReviewCue } from '../src/changes';
import { toggleLine, usePlayer } from './player';
import { useSmoothHeight } from './SmoothButton';
import { useText } from './text';

interface ContextProps {
  side: 'before' | 'after';
  /** The line that waits for a decision, and the one beside it. */
  cue: ReviewCue;
  beside: ReviewCue;
}

const labelClasses =
  'flex-shrink-0 px-1 rounded bg-sky-100 dark:bg-sky-400/20 text-l4 font-medium text-sky-800 dark:text-sky-200';

/**
 * Says which side it is. With a video it also plays that line, as often only the sound around a line tells what was said.
 * The label is the button, so that the ones of a row stand below each other, apart from the button of the line itself,
 * however long the texts are.
 */
const SideLabel: React.FC<ContextProps> = ({ side, cue, beside }) => {
  const text = useText();
  const hasMedia = usePlayer((state) => state.media !== null);
  const isPlaying = usePlayer((state) => state.isPlaying && state.activeId === cue.id && state.besideId === beside.id);
  const name = side === 'before' ? text.lineBefore : text.lineAfter;
  if (!hasMedia) return <span className={labelClasses}>{name}</span>;
  const action = (isPlaying ? text.pauseLine : text.playLine).replace('{id}', labelOf(beside));
  const Icon = isPlaying ? PauseIcon : PlayIcon;
  return (
    <button
      type="button"
      aria-label={`${name}: ${action}`}
      title={action}
      onClick={() => toggleLine(cue, beside)}
      // The area that can be pressed is larger than the label.
      className={`relative after:absolute after:-inset-1 inline-flex items-center gap-1 ${labelClasses} hover:bg-sky-200 dark:hover:bg-sky-400/40 transition-colors ${
        isPlaying ? 'bg-sky-200 dark:bg-sky-400/40' : ''
      }`}
    >
      <Icon className="w-2.5 h-2.5" />
      <span className="self-baseline">{name}</span>
    </button>
  );
};

interface ContextLineProps extends ContextProps {
  children: string;
}

/**
 * What is said before or after a line that waits for a decision. It takes one row, so that it stays beside the point:
 * what is cut is the part further from the line. A press shows all of it. Its colour, which no kind of change has, keeps
 * it apart from the line itself.
 */
export const ContextLine: React.FC<ContextLineProps> = ({ side, cue, beside, children }) => {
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
    <div ref={line} className={`flex items-baseline gap-1.5 text-sm ${side === 'before' ? 'mb-1.5' : 'mt-1.5'}`}>
      <SideLabel side={side} cue={cue} beside={beside} />
      <Tag
        {...(isButton && { type: 'button', 'aria-expanded': isOpen, onClick: () => setOpen(!isOpen) })}
        className={`min-w-0 text-left text-sm font-normal text-sky-700 dark:text-sky-400 ${isButton ? 'rounded hover:text-sky-900 dark:hover:text-sky-200 transition-colors' : ''}`}
      >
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
