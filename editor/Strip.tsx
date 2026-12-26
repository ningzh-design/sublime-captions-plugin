import React, { useEffect, useRef } from 'react';
import { IconButton } from '../components/ui/IconButton';
import { CheckIcon, ExclamationCircleIcon, InfoIcon, XMarkIcon } from '../components/ui/Icons';
import { Fold } from './Fold';
import { BusyIcon, ToChatIcon } from './icons';
import { useSmoothHeight } from './SmoothButton';
import { useText } from './text';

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

const TONES = {
  /** What the list shows, and other things to know. */
  about: { icon: InfoIcon, color: 'text-slate-500 dark:text-slate-400' },
  /** What the user asked for is done. */
  done: { icon: CheckIcon, color: 'text-primary-700 dark:text-primary-400' },
  /** Something goes on by itself. */
  busy: { icon: BusyIcon, color: 'text-primary-600 dark:text-primary-400' },
  /** The user goes on in the chat. */
  chat: { icon: ToChatIcon, color: 'text-slate-600 dark:text-slate-300' },
  /** Something failed. Only this has the exclamation mark and red. */
  problem: { icon: ExclamationCircleIcon, color: 'text-red-600 dark:text-red-400' },
};

export type Tone = keyof typeof TONES;

interface StripRowProps {
  tone?: Tone;
  /** Instead of that of the tone, such as the mark that the lines of the list have. */
  mark?: { icon: React.FC<{ className?: string }>; color: string };
  /** The buttons after the text. */
  actions?: React.ReactNode;
  /** Only for what does not go away by itself with what it is about. */
  onClose?: () => void;
  children: React.ReactNode;
}

/**
 * What a strip has in it. It is a row like those of the lines, with an icon under their boxes and its text under theirs,
 * but on a ground of its own, in smaller letters and without a number, so it is not taken for a line. The icon alone has
 * the colour of what it is about.
 */
export const StripRow: React.FC<StripRowProps> = ({ tone = 'about', mark, actions, onClose, children }) => {
  const text = useText();
  const { icon: Icon, color } = mark ?? TONES[tone];
  return (
    <div
      data-tone={tone}
      className="min-h-[53px] px-[--side] pl-[--boxes] py-2 flex items-center gap-[--gap] border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm text-slate-700 dark:text-slate-200"
    >
      <Icon className={`w-4 h-4 flex-shrink-0 ${color}`} />
      <div className="flex-1 min-w-0 break-words">{children}</div>
      {(actions || onClose) && (
        <div className="flex-shrink-0 flex items-center gap-2">
          {actions}
          {onClose && (
            // Its middle is under that of the button in the corner of the header.
            <IconButton
              label={text.dismiss}
              onClick={onClose}
              className="w-9 h-9 flex items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors"
            >
              <XMarkIcon className="w-4 h-4" />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Messages come and go by themselves, also while the user reads or is about to press something. So the lines stay where
 * they are on the screen when the strips above them change their height, unless the list is at its start: there it moves
 * down, as the first line would be covered.
 */
export function useSteadyList(strips: React.RefObject<HTMLElement | null>, list: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!strips.current) return;
    let height = strips.current.offsetHeight;
    const observer = new ResizeObserver(() => {
      const next = strips.current?.offsetHeight ?? height;
      if (list.current && list.current.scrollTop > 0) list.current.scrollTop += next - height;
      height = next;
    });
    observer.observe(strips.current);
    return () => observer.disconnect();
  }, [strips, list]);
}
