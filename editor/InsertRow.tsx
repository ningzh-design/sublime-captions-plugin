import React from 'react';
import { PlayIcon, TrashIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { seconds } from '../src/changes';
import { ClockIcon } from './icons';
import { estimateEnd, formatTime, isTime, overlaps } from './lineTime';
import { MARKS } from './marks';
import { playStretch, showTime, usePlayer, videoTime, watchSeeking } from './player';
import { goTo } from './review';
import { useEditorStore, type Inserting } from './store';
import { removeLine, saveLine, useConnection } from './sync';
import { useText } from './text';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const REPLAY_KEYS = IS_MAC ? '⌥↵' : 'Alt+Enter';
const SAVE_KEYS = IS_MAC ? '⌘↵' : 'Ctrl+Enter';
const NOW_KEYS = IS_MAC ? { start: '⌥[', end: '⌥]' } : { start: 'Alt+[', end: 'Alt+]' };

type TimeField = 'start' | 'end';

/** A shortcut on its button. Where buttons are cramped there is rarely a keyboard. */
const Keys: React.FC<{ children: string }> = ({ children }) => (
  <kbd aria-hidden="true" className="hidden md:inline ml-1.5 font-sans text-l4 font-normal opacity-80">
    {children}
  </kbd>
);

/** Changes the form, if it is still open. Setting the end by hand stops it from following the text. */
function change(patch: Partial<Inserting>) {
  const { inserting } = useEditorStore.getState();
  if (!inserting) return;
  useEditorStore.setState({
    inserting: { ...inserting, ...patch, ...(patch.end !== undefined && { isEndSet: true }) },
  });
}

const close = () => useEditorStore.setState({ inserting: null });

const timeClasses =
  'box-content w-[12ch] px-1.5 py-0.5 rounded-md border bg-white dark:bg-slate-950 text-l7 tabular-nums text-slate-900 dark:text-slate-100 transition-shadow motion-reduce:transition-none';

/** The form for a line that is added, or for an added line that is changed. It reads `inserting` from the store. */
export const InsertRow: React.FC = () => {
  const text = useText();
  const inserting = useEditorStore((state) => state.inserting);
  const cues = useEditorStore((state) => state.cues);
  const hasMedia = usePlayer((state) => state.media !== null);
  const online = useConnection((state) => state.online);
  /** The time that follows the progress bar of the video. */
  const [armed, setArmed] = React.useState<TimeField | null>(null);
  const [isBusy, setIsBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const rowRef = React.useRef<HTMLDivElement>(null);
  /** Where this form has just sent the video to play; that move is no time the user chose. */
  const ownSeek = React.useRef<string | null>(null);
  const messageId = React.useId();

  // The row has just appeared, and its buttons should show too.
  // In braces: newer browsers return a promise from scrollIntoView, which React would take for a cleanup.
  React.useEffect(() => {
    rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  React.useEffect(() => {
    if (!armed || !hasMedia) return;
    return watchSeeking((time) => {
      const value = formatTime(time);
      if (ownSeek.current !== null) {
        const isOwn = ownSeek.current === value;
        ownSeek.current = null;
        if (isOwn) return;
      }
      // Showing the time of the field moves the video too, and comes back here with the same time.
      if (useEditorStore.getState().inserting?.[armed] !== value) change({ [armed]: value });
    });
  }, [armed, hasMedia]);

  const start = inserting?.start;
  const content = inserting?.text;
  const isEndSet = inserting?.isEndSet;
  React.useEffect(() => {
    if (start === undefined || content === undefined || isEndSet || !isTime(start)) return;
    const end = formatTime(estimateEnd(seconds(start), content, cues));
    const current = useEditorStore.getState().inserting;
    // Not through `change`: this end is a guess, and stays one.
    if (current && current.end !== end) useEditorStore.setState({ inserting: { ...current, end } });
  }, [start, content, isEndSet, cues]);

  if (!inserting) return null;

  const { id, end } = inserting;
  const isNew = id === undefined;
  const hasText = inserting.text.trim() !== '';
  const isStartValid = isTime(inserting.start);
  const isEndValid = isTime(end);
  const isOrdered = !isStartValid || !isEndValid || seconds(end) > seconds(inserting.start);
  const error = !isStartValid || !isEndValid ? text.timeInvalid : !isOrdered ? text.timeOrder : null;
  const warning = !error && overlaps(seconds(inserting.start), seconds(end), cues, id) ? text.timeOverlap : null;
  // Nothing is said about the times before there is a line to save.
  const message = hasText ? (error ?? warning) : null;
  const canSave = !isBusy && online && !(hasText && error);

  /** Leaves the form and gives the keyboard to a line of the list. */
  const leave = (to: number) => {
    close();
    if (to > 0) goTo(to);
  };

  const cancel = () => leave(id ?? inserting.after);

  /** Waits for the server; what fails stays in the form, with the reason. */
  const send = async (request: () => Promise<number>, failed = text.lineFailed) => {
    setIsBusy(true);
    setFailure(null);
    try {
      leave(await request());
    } catch (reason) {
      setFailure(failed.replace('{error}', reason instanceof Error ? reason.message : String(reason)));
    } finally {
      setIsBusy(false);
    }
  };

  const remove = (lineId: number) =>
    send(async () => {
      await removeLine(lineId);
      return inserting.after;
    }, text.removeFailed);

  const save = () => {
    const current = useEditorStore.getState().inserting;
    if (!current || !canSave) return;
    // A line without text is no line: a new one is dropped, an added one is taken out again.
    if (!current.text.trim()) return current.id === undefined ? cancel() : void remove(current.id);
    void send(() => saveLine({ start: current.start, end: current.end, text: current.text.trim() }, current.id));
  };

  const replay = () => {
    if (!hasMedia || !isStartValid || !isEndValid || !isOrdered) return;
    ownSeek.current = formatTime(seconds(inserting.start));
    playStretch(seconds(inserting.start), seconds(end));
  };

  const takeVideoTime = (field: TimeField) => {
    const time = videoTime();
    if (time !== null) change({ [field]: formatTime(time) });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const field = event.currentTarget.dataset.time as TimeField | undefined;
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'Enter' && event.altKey) {
      event.preventDefault();
      replay();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    } else if (event.altKey && (event.code === 'BracketLeft' || event.code === 'BracketRight')) {
      // By the place of the key: with Alt, a Mac types another character.
      event.preventDefault();
      takeVideoTime(event.code === 'BracketLeft' ? 'start' : 'end');
    } else if (field && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      if (!isTime(inserting[field])) return;
      const step = (event.shiftKey ? 1 : 0.1) * (event.key === 'ArrowUp' ? 1 : -1);
      const time = Math.max(0, seconds(inserting[field]) + step);
      change({ [field]: formatTime(time) });
      // The picture follows, so the time can be set by eye.
      showTime(time);
    }
  };

  const timeInput = (field: TimeField) => {
    const value = inserting[field];
    const isWrong = hasText && (!isTime(value) || (field === 'end' && !isOrdered));
    const show = () => isTime(value) && showTime(seconds(value));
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
        aria-describedby={message ? messageId : undefined}
        title={text.timeHint}
        onChange={(event) => change({ [field]: event.target.value })}
        onKeyDown={onKeyDown}
        onFocus={show}
        onClick={show}
        className={`${timeClasses} ${
          armed === field
            ? 'border-primary-500 ring-2 ring-primary-500'
            : isWrong
              ? 'border-red-500 dark:border-red-400'
              : 'border-slate-300 dark:border-slate-600'
        }`}
      />
    );
  };

  /** Sets a time to where the video is, also while it plays. */
  const nowButton = (field: TimeField) =>
    hasMedia && (
      <IconButton
        label={`${field === 'start' ? text.startTime : text.endTime}, ${text.useNow}`}
        title={`${text.useNow} (${NOW_KEYS[field]})`}
        // Keeps the cursor where it is.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => takeVideoTime(field)}
        className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
      >
        <ClockIcon className="w-3.5 h-3.5" />
      </IconButton>
    );

  const { Icon, tint } = MARKS.added;

  return (
    <div
      ref={rowRef}
      data-insert-row
      role="group"
      aria-label={isNew ? text.insertBelow : text.actionEdit}
      // A time stays linked to the video while the user is at the video's progress bar, which takes the focus away.
      // Any other control of the form, or of the page, ends it.
      onFocus={({ target }) => setArmed(((target as HTMLElement).dataset.time as TimeField | undefined) ?? null)}
      onBlur={({ relatedTarget }) => {
        if (relatedTarget instanceof Element && !relatedTarget.closest('video, [data-insert-row]')) setArmed(null);
      }}
      className="flex gap-[--edge] px-[--edge] py-1.5 bg-slate-50 dark:bg-slate-900"
    >
      {/* Where the other rows have their checkbox: a line that does not exist yet cannot be selected. */}
      <span aria-hidden="true" className="w-4 flex-shrink-0" />

      <div className="flex-1 min-w-0 max-w-[72rem]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-h-[26px] pb-1 text-l7">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-1.5 py-px text-l7 font-medium whitespace-nowrap ${tint}`}
          >
            <Icon className="w-2.5 h-2.5 flex-shrink-0" />
            {text.kinds.added.label}
          </span>
          <span className="flex items-center gap-1 text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {timeInput('start')}
            {nowButton('start')}
            <span aria-hidden="true">→</span>
            {timeInput('end')}
            {nowButton('end')}
          </span>
          {message && (
            <span
              id={messageId}
              className={error ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}
            >
              {message}
            </span>
          )}
        </div>

        <textarea
          className="w-full bg-white dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-600 rounded-lg p-2 text-slate-900 dark:text-slate-100 text-sm sm:text-base leading-relaxed"
          value={inserting.text}
          aria-label={text.newLinePlaceholder}
          placeholder={text.newLinePlaceholder}
          onChange={(event) => change({ text: event.target.value })}
          onKeyDown={onKeyDown}
          // Focus follows the user's explicit "add a line" action.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          rows={2}
        />

        {failure && (
          <p role="alert" className="pb-1 text-l5 text-red-700 dark:text-red-400">
            {failure}
          </p>
        )}

        <div className="flex items-center gap-2 pb-1">
          <button
            type="button"
            onClick={save}
            disabled={!canSave}
            className="text-l5 px-3 py-1.5 rounded-lg font-medium bg-slate-700 hover:bg-slate-800 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isNew ? text.addBtn : text.saveBtn}
            <Keys>{SAVE_KEYS}</Keys>
          </button>
          <button
            type="button"
            onClick={cancel}
            disabled={isBusy}
            className="text-l5 px-3 py-1.5 rounded-lg font-medium bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {text.cancelBtn}
            <Keys>Esc</Keys>
          </button>
          {hasMedia && (
            <button
              type="button"
              // Keeps the cursor in the text.
              onPointerDown={(event) => event.preventDefault()}
              onClick={replay}
              title={`${text.replay} (${REPLAY_KEYS})`}
              className="inline-flex items-center gap-1 text-l5 px-2 py-1.5 rounded-lg font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              <PlayIcon className="w-4 h-4" />
              {text.replay}
              <Keys>{REPLAY_KEYS}</Keys>
            </button>
          )}
          {!isNew && (
            <IconButton
              label={text.removeAdded}
              onClick={() => void remove(id)}
              disabled={isBusy || !online}
              className="ml-auto p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <TrashIcon className="w-4 h-4" />
            </IconButton>
          )}
        </div>
      </div>
    </div>
  );
};
