import React from 'react';
import { IconButton } from '../components/ui/IconButton';
import { seconds, type Times } from '../src/changes';
import { EndMarkIcon, StartMarkIcon } from './icons';
import { formatTime, isTime } from './lineTime';
import { playStretch, showTime, usePlayer, videoTime, watchSeeking } from './player';
import { useText } from './text';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const NOW_KEYS = IS_MAC ? { start: '⌥[', end: '⌥]' } : { start: 'Alt+[', end: 'Alt+]' };

type TimeField = keyof Times;

/** What a pixel of a drag on a time is worth, in seconds. It is for the last bit: a time that is far off is taken from the video. */
const DRAG_STEP = 0.01;
/** A press that moves less than this is a click. */
const DRAG_START = 3;

const timeClasses =
  'box-content w-[12ch] px-1.5 py-0.5 rounded-md border text-l7 tabular-nums transition motion-reduce:transition-none';

interface TimeFieldsOptions extends Times {
  /** The same function every time. */
  change: (patch: Partial<Times>) => void;
  /** Whether a wrong time is marked. */
  isChecked?: boolean;
  /** Beside a text that is changed far more often, they stay in the background until they are pointed at or used. */
  isQuiet?: boolean;
  /** The element that says what is wrong, while it does. */
  describedBy?: string;
}

/**
 * The start and the end of a line, to be typed, dragged, moved with the arrow keys or taken from the video. The region
 * around them gets `region`, so that a time stays linked to the progress bar of the video.
 */
export function useTimeFields({
  start,
  end,
  change,
  isChecked = true,
  isQuiet = false,
  describedBy,
}: TimeFieldsOptions) {
  const text = useText();
  const hasMedia = usePlayer((state) => state.media !== null);
  const values = { start, end };
  /** The time that follows the progress bar of the video. */
  const [armed, setArmed] = React.useState<TimeField | null>(null);
  /** Where this form has just sent the video to play; that move is no time the user chose. */
  const ownSeek = React.useRef<string | null>(null);
  /** The time this form last showed. The news of it can come after the user has typed another one. */
  const shown = React.useRef<string | null>(null);
  /** A time that is dragged with the mouse. `time` keeps what rounding and the start of the file cut off. */
  const drag = React.useRef<{ x: number; time: number; isMoving: boolean } | null>(null);
  const [dragged, setDragged] = React.useState<TimeField | null>(null);

  React.useEffect(() => {
    if (!armed || !hasMedia) return;
    return watchSeeking((time) => {
      const value = formatTime(time);
      if (ownSeek.current !== null) {
        const isOwn = ownSeek.current === value;
        ownSeek.current = null;
        if (isOwn) return;
      }
      // Showing the time of the field moves the video too, and comes back here.
      if (value !== shown.current) change({ [armed]: value });
    });
  }, [armed, hasMedia, change]);

  const areTimes = isTime(start) && isTime(end);
  const isOrdered = !areTimes || seconds(end) > seconds(start);

  const replay = () => {
    if (!hasMedia || !areTimes || !isOrdered) return;
    ownSeek.current = formatTime(seconds(start));
    playStretch(seconds(start), seconds(end));
  };

  const show = (time: number) => {
    shown.current = formatTime(time);
    showTime(time);
  };

  const takeVideoTime = (field: TimeField) => {
    const time = videoTime();
    if (time !== null) change({ [field]: formatTime(time) });
  };

  /** Keys that work in the times, and in a text beside them. Returns whether it was one. */
  const handleKey = (event: React.KeyboardEvent<HTMLElement>): boolean => {
    const field = event.currentTarget.dataset.time as TimeField | undefined;
    if (event.key === 'Enter' && event.altKey) replay();
    else if (event.altKey && (event.code === 'BracketLeft' || event.code === 'BracketRight'))
      // By the place of the key: with Alt, a Mac types another character.
      takeVideoTime(event.code === 'BracketLeft' ? 'start' : 'end');
    else if (field && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      if (isTime(values[field])) {
        const step = (event.shiftKey ? 1 : 0.1) * (event.key === 'ArrowUp' ? 1 : -1);
        const time = Math.max(0, seconds(values[field]) + step);
        change({ [field]: formatTime(time) });
        // The picture follows, so the time can be set by eye.
        show(time);
      }
    } else return false;
    event.preventDefault();
    return true;
  };

  /** To the right is later. A click without a move still puts the cursor in the text. */
  const dragHandlers = (field: TimeField): React.InputHTMLAttributes<HTMLInputElement> => ({
    onPointerDown: ({ button, pointerType, clientX }) => {
      // A finger scrolls the list.
      if (button !== 0 || pointerType === 'touch' || !isTime(values[field])) return;
      drag.current = { x: clientX, time: seconds(values[field]), isMoving: false };
    },
    onPointerMove: (event) => {
      const { current } = drag;
      if (!current) return;
      const distance = event.clientX - current.x;
      if (!current.isMoving) {
        if (Math.abs(distance) < DRAG_START) return;
        current.isMoving = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragged(field);
      }
      current.x = event.clientX;
      // From move to move, so that pressing Shift on the way makes no jump.
      current.time = Math.max(0, current.time + distance * DRAG_STEP * (event.shiftKey ? 10 : 1));
      change({ [field]: formatTime(current.time) });
      // The picture follows, so the time can be set by eye.
      show(current.time);
    },
    onPointerUp: () => (drag.current = null),
    onPointerCancel: () => (drag.current = null),
    onLostPointerCapture: ({ currentTarget }) => {
      drag.current = null;
      setDragged(null);
      // The browser has marked text on the way.
      currentTarget.setSelectionRange(currentTarget.value.length, currentTarget.value.length);
    },
    // Marked text would be carried away instead.
    onDragStart: (event) => event.preventDefault(),
  });

  const input = (field: TimeField, onKeyDown: React.KeyboardEventHandler<HTMLInputElement>) => {
    const value = values[field];
    const isWrong = isChecked && (!isTime(value) || (field === 'end' && !isOrdered));
    const showValue = () => isTime(value) && show(seconds(value));
    return (
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        data-time={field}
        value={value}
        aria-label={field === 'start' ? text.startTime : text.endTime}
        aria-invalid={isWrong || undefined}
        aria-describedby={describedBy}
        title={text.timeHint}
        onChange={(event) => change({ [field]: event.target.value })}
        onKeyDown={onKeyDown}
        onFocus={showValue}
        onClick={showValue}
        {...dragHandlers(field)}
        className={`${timeClasses} cursor-ew-resize ${dragged === field ? 'selection:bg-transparent' : 'focus:cursor-text'} ${
          armed === field
            ? 'border-primary-500 ring-2 ring-primary-500'
            : isWrong
              ? 'border-red-500 dark:border-red-400'
              : isQuiet
                ? 'border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                : 'border-slate-300 dark:border-slate-600'
        } ${
          isQuiet
            ? 'max-[479px]:w-[11ch] max-[479px]:px-1 focus-visible:-outline-offset-1 bg-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 focus:bg-white dark:focus:bg-slate-950 focus:text-slate-900 dark:focus:text-slate-100'
            : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100'
        }`}
      />
    );
  };

  /** Sets a time to where the video is, also while it plays. */
  const nowButton = (field: TimeField) => {
    if (!hasMedia) return null;
    const label = `${field === 'start' ? text.startTime : text.endTime}, ${text.useNow}`;
    const MarkIcon = field === 'start' ? StartMarkIcon : EndMarkIcon;
    return (
      <IconButton
        label={label}
        title={`${label} (${NOW_KEYS[field]})`}
        // Keeps the cursor where it is.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => takeVideoTime(field)}
        className={`rounded-full ${isQuiet ? 'p-1 focus-visible:-outline-offset-2 text-slate-400 dark:text-slate-500' : 'p-1.5 text-slate-500 dark:text-slate-400'} hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors`}
      >
        <MarkIcon className="w-3.5 h-3.5" />
      </IconButton>
    );
  };

  const fields = (onKeyDown: React.KeyboardEventHandler<HTMLInputElement>) => (
    <span
      className={`flex items-center text-slate-500 dark:text-slate-400 whitespace-nowrap ${isQuiet ? 'gap-0.5 max-[479px]:gap-0' : 'flex-wrap gap-1'}`}
    >
      <span className={`flex items-center ${isQuiet ? 'gap-0.5 max-[479px]:gap-0' : 'gap-1'}`}>
        {input('start', onKeyDown)}
        {nowButton('start')}
        {/* On a phone, both times and their buttons just fit into the line. */}
        <span aria-hidden="true" className={isQuiet ? 'max-[479px]:hidden' : undefined}>
          →
        </span>
      </span>
      <span className={`flex items-center ${isQuiet ? 'gap-0.5 max-[479px]:gap-0' : 'gap-1'}`}>
        {input('end', onKeyDown)}
        {nowButton('end')}
      </span>
    </span>
  );

  // A time stays linked to the video while the user is at the video's progress bar, which takes the focus away.
  // Any other control of the form, or of the page, ends it.
  const region: React.HTMLAttributes<HTMLElement> = {
    onFocus: ({ target }) => setArmed(((target as HTMLElement).dataset.time as TimeField | undefined) ?? null),
    onBlur: ({ currentTarget, relatedTarget }) => {
      if (
        relatedTarget instanceof Element &&
        !currentTarget.contains(relatedTarget) &&
        !relatedTarget.closest('[data-player]')
      )
        setArmed(null);
    },
  };

  return { fields, region, handleKey, replay, hasMedia, error: timeError(text, areTimes, isOrdered) };
}

const timeError = (text: ReturnType<typeof useText>, areTimes: boolean, isOrdered: boolean) =>
  !areTimes ? text.timeInvalid : !isOrdered ? text.timeOrder : null;
