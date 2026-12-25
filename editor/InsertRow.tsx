import React from 'react';
import { PlayIcon, TrashIcon } from '../components/ui/Icons';
import { EditButton } from './EditButton';
import { IconButton } from '../components/ui/IconButton';
import { seconds } from '../src/changes';
import { estimateEnd, formatTime, isTime, overlaps } from './lineTime';
import { goTo } from './review';
import { useEditorStore, type Inserting } from './store';
import { removeLine, saveLine, useConnection } from './sync';
import { useText } from './text';
import { textFieldClasses } from './LineEditor';
import { useTimeFields } from './useTimeFields';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const REPLAY_KEYS = IS_MAC ? '⌥↵' : 'Alt+Enter';
const SAVE_KEYS = IS_MAC ? '⌘↵' : 'Ctrl+Enter';

/** Changes the form, if it is still open. Setting the end by hand stops it from following the text. */
function change(patch: Partial<Inserting>) {
  const { inserting } = useEditorStore.getState();
  if (!inserting) return;
  useEditorStore.setState({
    inserting: { ...inserting, ...patch, ...(patch.end !== undefined && { isEndSet: true }) },
  });
}

const close = () => useEditorStore.setState({ inserting: null });

/** The form for a line that is added, or for an added line that is changed. It reads `inserting` from the store. */
export const InsertRow: React.FC = () => {
  const text = useText();
  const inserting = useEditorStore((state) => state.inserting);
  const cues = useEditorStore((state) => state.cues);
  const online = useConnection((state) => state.online);
  const [isBusy, setIsBusy] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);
  const rowRef = React.useRef<HTMLDivElement>(null);
  const messageId = React.useId();

  // The row has just appeared, and its buttons should show too.
  // In braces: newer browsers return a promise from scrollIntoView, which React would take for a cleanup.
  React.useEffect(() => {
    rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, []);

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

  const hasText = !!inserting?.text.trim();
  const { fields, region, handleKey, replay, hasMedia, error } = useTimeFields({
    start: start ?? '',
    end: inserting?.end ?? '',
    change,
    isChecked: hasText,
    describedBy: messageId,
  });

  if (!inserting) return null;

  const { id, end } = inserting;
  const isNew = id === undefined;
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

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    } else handleKey(event);
  };

  return (
    <div
      ref={rowRef}
      data-insert-row={id ?? 'new'}
      role="group"
      aria-label={isNew ? text.insertBelow : text.actionEdit}
      {...region}
      className="flex gap-[--edge] px-[--side] py-1.5 bg-slate-50 dark:bg-slate-900"
    >
      {/* Where the other rows have their checkbox: a line that does not exist yet cannot be selected. */}
      <span aria-hidden="true" className="w-4 flex-shrink-0" />

      <div className="flex-1 min-w-0 max-w-[--line]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-h-[26px] pb-1 text-l7">
          {/* Plain words: a coloured label with a plus looks like a button here. */}
          <span className="mr-1 font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
            {isNew ? text.newLine : text.editLine}
          </span>
          {fields(onKeyDown)}
          {message && (
            <span
              id={messageId}
              className={error ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}
            >
              {message}
            </span>
          )}
        </div>

        <div className="line-text text-sm sm:text-base font-medium leading-normal">
          <textarea
            className={`${textFieldClasses} placeholder:font-normal`}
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
        </div>

        {failure && (
          <p role="alert" className="pb-1 text-l5 text-red-700 dark:text-red-400">
            {failure}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1 pb-1">
          <EditButton variant="filled" keys={SAVE_KEYS} onClick={save} disabled={!canSave}>
            {isNew ? text.addBtn : text.saveBtn}
          </EditButton>
          <EditButton variant="tonal" keys="Esc" onClick={cancel} disabled={isBusy}>
            {text.cancelBtn}
          </EditButton>
          {hasMedia && (
            <EditButton
              variant="text"
              keys={REPLAY_KEYS}
              // Keeps the cursor in the text.
              onPointerDown={(event) => event.preventDefault()}
              onClick={replay}
              title={`${text.replay} (${REPLAY_KEYS})`}
            >
              <PlayIcon className="w-4 h-4 mr-1" />
              {text.replay}
            </EditButton>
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
