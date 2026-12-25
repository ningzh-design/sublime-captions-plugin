import React from 'react';
import { createPortal } from 'react-dom';
import { PlayIcon, TrashIcon, UndoIcon } from '../components/ui/Icons';
import { EditButton } from './EditButton';
import { IconButton } from '../components/ui/IconButton';
import { seconds, type ReviewCue } from '../src/changes';
import { overlaps } from './lineTime';
import { playLine } from './player';
import { settle } from './review';
import { editorActions, useEditorStore } from './store';
import { useText } from './text';
import { useTimeFields } from './useTimeFields';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const REPLAY_KEYS = IS_MAC ? '⌥↵' : 'Alt+Enter';
const SAVE_KEYS = IS_MAC ? '⌘↵' : 'Ctrl+Enter';

/** A field for the text of a line. It takes the font from around it, and its edges lie outside of the text. */
export const textFieldClasses =
  'block w-[calc(100%+18px)] max-w-none -mx-[9px] -mt-[3px] px-2 py-0.5 border border-slate-300 dark:border-slate-600 rounded-md [field-sizing:content] resize-none bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus-visible:-outline-offset-1';

interface LineEditorProps {
  cue: ReviewCue;
  value: string;
  /** Where the row shows the times: they are changed there, and the text keeps its place. */
  timesSlot: HTMLElement | null;
  /** The classes the text has in the row, so that each letter stays where it is. */
  textClassName: string;
  /** It stands in for one of several choices, where a bin would seem to remove only that one. */
  isChoice?: boolean;
}

/** The times and the text of one line, the same in the review and in the preview. */
export const LineEditor: React.FC<LineEditorProps> = ({ cue, value, timesSlot, textClassName, isChoice }) => {
  const text = useText();
  const actions = editorActions();
  const times = useEditorStore((state) => (state.editing?.id === cue.id ? state.editing.times : undefined)) ?? cue;
  const cues = useEditorStore((state) => state.cues);
  const isAss = useEditorStore((state) => state.document?.format === 'ass');
  const messageId = React.useId();
  const hasOpened = React.useRef(false);
  const { start, end } = times;
  const { fields, region, handleKey, replay, hasMedia, error } = useTimeFields({
    start,
    end,
    change: actions.changeEditTimes,
    isQuiet: true,
    describedBy: messageId,
  });
  // Lines that shared time before, such as two languages, are nothing new. Signs in ASS files are meant to.
  const others = React.useMemo(
    () => (isAss ? [] : cues.filter((item) => !overlaps(seconds(cue.start), seconds(cue.end), [item]))),
    [cues, cue, isAss],
  );
  const warning = !error && overlaps(seconds(start), seconds(end), others, cue.id) ? text.timeOverlap : null;
  const isSameTime = start === cue.start && end === cue.end;
  const { fileTimes } = cue;
  const isOwnTime = fileTimes && (start !== fileTimes.start || end !== fileTimes.end);

  const play = () => (isSameTime ? playLine(cue) : replay());
  const saveEdit = () => error === null && settle(cue.id, actions.saveEdit);
  const cancelEdit = () => settle(cue.id, actions.cancelEdit);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const isInTime = event.currentTarget.dataset.time !== undefined;
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
    } else if (event.key === 'Enter' && event.altKey && hasMedia) {
      event.preventDefault();
      play();
    } else if (event.key === 'Enter' && !event.altKey && (isInTime || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      saveEdit();
    } else handleKey(event);
  };

  return (
    <div {...region}>
      {timesSlot &&
        createPortal(
          <>
            {fields(onKeyDown)}
            {isOwnTime && (
              <IconButton
                label={text.restoreTimes}
                title={`${text.restoreTimes}: ${fileTimes.start} → ${fileTimes.end}`}
                onClick={() => actions.changeEditTimes(fileTimes)}
                className="p-1 -ml-1.5 rounded-full focus-visible:-outline-offset-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                <UndoIcon className="w-3 h-3 m-px" />
              </IconButton>
            )}
          </>,
          timesSlot,
        )}
      <div className={textClassName}>
        <textarea
          // It has the font of the text it replaces, and its edges lie outside of that text: nothing moves as it opens.
          // As tall as its text, where the browser can do that.
          className={textFieldClasses}
          value={value}
          aria-label={`${text.actionEdit} #${cue.id}`}
          onChange={(event) => actions.changeEditText(event.target.value)}
          onKeyDown={onKeyDown}
          // Focus follows the user's explicit "edit" action.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          onFocus={({ target }) => {
            // Only as it opens: coming back from the times, the cursor stays where it was.
            if (hasOpened.current) return;
            hasOpened.current = true;
            target.setSelectionRange(value.length, value.length);
            // The row has just grown, and its buttons should show too.
            target.closest('[data-cue-id]')?.scrollIntoView({ block: 'nearest' });
          }}
          rows={2}
        />
      </div>
      <p
        id={messageId}
        role="status"
        className={`text-l5 ${error ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}`}
      >
        {error ?? warning}
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-1 pb-1">
        <EditButton variant="filled" keys={SAVE_KEYS} onClick={saveEdit} disabled={error !== null}>
          {text.saveBtn}
        </EditButton>
        <EditButton variant="tonal" keys="Esc" onClick={cancelEdit}>
          {text.cancelBtn}
        </EditButton>
        {hasMedia && (
          <EditButton
            variant="text"
            keys={REPLAY_KEYS}
            // Keeps the cursor in the text.
            onPointerDown={(event) => event.preventDefault()}
            onClick={play}
            title={`${text.replay} (${REPLAY_KEYS})`}
          >
            <PlayIcon className="w-4 h-4 mr-1" />
            {text.replay}
          </EditButton>
        )}
        {!isChoice && (
          <IconButton
            label={text.deleteLine}
            onClick={() => settle(cue.id, () => actions.remove(cue.id))}
            className="ml-auto p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
          >
            <TrashIcon className="w-4 h-4" />
          </IconButton>
        )}
      </div>
    </div>
  );
};
