import React from 'react';
import { CheckIcon, PlayIcon, UndoIcon, XMarkIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { labelOf, seconds, type ReviewCue, type Times } from '../src/changes';
import { overlaps } from './lineTime';
import { editAdded, goTo, leaveEdit } from './review';
import { useEditorStore } from './store';
import { saveTimes, useConnection } from './sync';
import { useText } from './text';
import { useTimeFields } from './useTimeFields';

const buttonClasses =
  'p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

const close = (id: number) => useEditorStore.setState(({ timingId }) => (timingId === id ? { timingId: null } : {}));

/** When a line starts and ends. A click opens the two times to be changed; a changed line can go back to the file's. */
export const LineTimes: React.FC<{ cue: ReviewCue }> = ({ cue }) => {
  const text = useText();
  const label = labelOf(cue);
  if (cue.deleted)
    return (
      <span className="text-slate-500 dark:text-slate-400">
        {cue.start} → {cue.end}
      </span>
    );

  const open = () => {
    if (!useConnection.getState().online) return;
    // An added line has a form of its own, with its text.
    if (cue.added) return editAdded(cue);
    leaveEdit();
    useEditorStore.setState({ timingId: cue.id });
  };
  const { fileTimes } = cue;
  return (
    <>
      <button
        type="button"
        data-times
        onClick={open}
        title={text.changeTimes}
        aria-label={`${text.changeTimes} #${label}, ${cue.start} → ${cue.end}`}
        className={`-mx-1 px-1 rounded underline-offset-4 decoration-dotted hover:underline hover:text-slate-900 dark:hover:text-slate-100 transition-colors ${
          fileTimes ? 'font-medium text-teal-700 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        {cue.start} → {cue.end}
      </button>
      {fileTimes && (
        <IconButton
          label={`${text.restoreTimes} #${label}`}
          title={`${text.restoreTimes}: ${fileTimes.start} → ${fileTimes.end}`}
          // If the server refuses, the line keeps its times, which says so.
          onClick={() => void saveTimes(cue.id, fileTimes).catch(() => {})}
          className={`-mx-1 ${buttonClasses}`}
        >
          <UndoIcon className="w-3 h-3" />
        </IconButton>
      )}
    </>
  );
};

/** The times of a line while they are changed, in the place of `LineTimes`. */
export const TimesEditor: React.FC<{ cue: ReviewCue }> = ({ cue }) => {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const isAss = useEditorStore((state) => state.document?.format === 'ass');
  const online = useConnection((state) => state.online);
  const [times, setTimes] = React.useState<Times>({ start: cue.start, end: cue.end });
  const [isBusy, setIsBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const ref = React.useRef<HTMLSpanElement>(null);
  const messageId = React.useId();
  const change = React.useCallback((patch: Partial<Times>) => setTimes((current) => ({ ...current, ...patch })), []);

  // Lines that shared time before, such as two languages, are nothing new. Signs in ASS files are meant to.
  const others = React.useMemo(
    () =>
      isAss ? [] : cues.filter((item) => item.id !== cue.id && !overlaps(seconds(cue.start), seconds(cue.end), [item])),
    [cues, cue, isAss],
  );
  const isSame = times.start === cue.start && times.end === cue.end;
  const { fields, region, handleKey, replay, hasMedia, error } = useTimeFields({
    ...times,
    change,
    describedBy: messageId,
  });
  const warning = !error && overlaps(seconds(times.start), seconds(times.end), others) ? text.timeOverlap : null;
  const message = failure ?? error ?? warning;

  /** The keyboard goes back to the line, unless the user is somewhere else already. */
  const save = async (isLeaving = false) => {
    if (isBusy || !online || error) return;
    if (!isSame) {
      setIsBusy(true);
      setFailure(null);
      try {
        await saveTimes(cue.id, times);
      } catch (reason) {
        setFailure(text.timesFailed.replace('{error}', reason instanceof Error ? reason.message : String(reason)));
        return;
      } finally {
        setIsBusy(false);
      }
    }
    close(cue.id);
    if (!isLeaving) goTo(cue.id);
  };
  const cancel = () => {
    close(cue.id);
    goTo(cue.id);
  };

  // A press elsewhere keeps the times, except on the video, which helps to find them.
  const leave = React.useEffectEvent(() => void save(true));
  React.useEffect(() => {
    const isElsewhere = (target: EventTarget | null) =>
      target instanceof Element && !ref.current?.contains(target) && !target.closest('[data-video-window]');
    const onLeave = ({ target }: Event) => isElsewhere(target) && leave();
    document.addEventListener('pointerdown', onLeave, true);
    document.addEventListener('focusin', onLeave);
    return () => {
      document.removeEventListener('pointerdown', onLeave, true);
      document.removeEventListener('focusin', onLeave);
    };
  }, []);

  return (
    <span
      ref={ref}
      role="group"
      aria-label={`${text.changeTimes} #${labelOf(cue)}`}
      {...region}
      className="flex flex-wrap items-center gap-x-1 gap-y-1 py-0.5"
    >
      {fields((event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          cancel();
        } else if (!handleKey(event) && event.key === 'Enter') {
          event.preventDefault();
          void save();
        }
      }, 'start')}
      <span className="flex items-center">
        {hasMedia && (
          <IconButton
            label={text.replay}
            // Keeps the cursor where it is.
            onPointerDown={(event) => event.preventDefault()}
            onClick={replay}
            className={buttonClasses}
          >
            <PlayIcon className="w-3.5 h-3.5" />
          </IconButton>
        )}
        <IconButton
          label={text.saveBtn}
          title={`${text.saveBtn} (↵)`}
          onClick={() => void save()}
          disabled={isBusy || !online || error !== null}
          className={buttonClasses}
        >
          <CheckIcon className="w-3.5 h-3.5" />
        </IconButton>
        <IconButton label={text.cancelBtn} title={`${text.cancelBtn} (Esc)`} onClick={cancel} className={buttonClasses}>
          <XMarkIcon className="w-3.5 h-3.5" />
        </IconButton>
      </span>
      <span
        id={messageId}
        role="status"
        className={failure || error ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}
      >
        {message}
      </span>
    </span>
  );
};
