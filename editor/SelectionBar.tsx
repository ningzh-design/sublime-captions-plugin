import React, { useMemo, useRef, useState } from 'react';
import { XMarkIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { lineStates } from '../domain/subtitle/cueOps';
import type { RunOptions } from '../src/messages';
import type { StartOutcome } from './RunProgress';
import { saveRunOptions } from './preferences';
import { applySide, extentOf, nextGroup, restorable, undoOf, type Undone } from './selection';
import { SmoothButton } from './SmoothButton';
import { editorActions, useEditorStore } from './store';
import { startRun, updateCues } from './sync';
import { useText } from './text';

const button =
  'flex-shrink-0 px-3 py-1.5 rounded-full text-l5 font-medium text-white enabled:hover:bg-white/15 transition-[background-color,opacity] disabled:opacity-50';

/** The last undo, and the selection it was for: it can be taken back until something else is selected. */
export interface UndoneSelection {
  ids: ReadonlySet<number>;
  lines: Undone;
}

interface SelectionBarProps {
  /** Not from the store: while the bar fades out, it still shows what was selected. */
  selectedIds: ReadonlySet<number>;
  shownIds: number[];
  /** The settings in the menu of the progress, which also hold for these lines. */
  options: RunOptions;
  /** Lines are waiting for the AI already. */
  isRunning: boolean;
  undone: UndoneSelection | null;
  onUndone: (undone: UndoneSelection | null) => void;
  onJump: (id: number) => void;
  onStarted: (result: StartOutcome) => void;
}

/** What can be done with the selected lines, in the bar over the end of the list. */
export const SelectionBar: React.FC<SelectionBarProps> = ({
  selectedIds,
  shownIds,
  options,
  isRunning,
  undone,
  onUndone,
  onJump,
  onStarted,
}) => {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const [isSending, setIsSending] = useState(false);
  const jumpedTo = useRef<number | null>(null);

  const extent = useMemo(() => extentOf(cues, selectedIds), [cues, selectedIds]);
  const name =
    extent.kind === 'one'
      ? text.selectedLine.replace('{line}', extent.line)
      : extent.kind === 'range'
        ? text.selectedRange.replace('{from}', extent.from).replace('{to}', extent.to)
        : (extent.kind === 'all' ? text.selectedAll : text.selectedCount).replace('{count}', String(extent.count));

  const hiddenCount = useMemo(() => {
    const shown = new Set(shownIds);
    return [...selectedIds].filter((id) => !shown.has(id)).length;
  }, [selectedIds, shownIds]);

  /** Deleted lines are left out, and "again" is only said where there is a result. */
  const { lineIds, isAgain } = useMemo(() => {
    const states = lineStates(cues, { mode: options.processingMode, targetLanguage: options.targetLanguage });
    const wanted = cues.flatMap(({ id, revision }, index) =>
      selectedIds.has(id) && states[index] !== 'deleted'
        ? // While a line waits for its next result, the name of the button does not change.
          { id, isDone: states[index] === 'done' || revision.status === 'queued' }
        : [],
    );
    return { lineIds: wanted.map(({ id }) => id), isAgain: wanted.some(({ isDone }) => isDone) };
  }, [cues, selectedIds, options.processingMode, options.targetLanguage]);
  const runLabel =
    options.processingMode === 'translate'
      ? isAgain
        ? text.translateAgain
        : text.translate
      : isAgain
        ? text.proofreadAgain
        : text.proofreadTask;

  const toUndo = useMemo(() => undoOf(cues, selectedIds), [cues, selectedIds]);
  const toRestore = useMemo(
    () => (undone?.ids === selectedIds ? restorable(cues, undone.lines) : []),
    [cues, selectedIds, undone],
  );
  const isUndone = toRestore.length > 0;

  const jump = () => {
    const next = nextGroup(shownIds, selectedIds, jumpedTo.current);
    if (next === undefined) return;
    jumpedTo.current = next;
    onJump(next);
  };

  const run = async () => {
    setIsSending(true);
    const result = await startRun({ ...options, redo: false, lineIds });
    setIsSending(false);
    if ('queued' in result) saveRunOptions(options);
    onStarted(result);
  };

  const undo = () => {
    const lines = isUndone ? toRestore : toUndo;
    updateCues(
      lines.map(({ before }) => before.id),
      applySide(lines, isUndone ? 'before' : 'after'),
    );
    onUndone(isUndone ? null : { ids: selectedIds, lines });
  };

  return (
    <>
      <button
        type="button"
        disabled={hiddenCount === selectedIds.size}
        title={text.selectedTitle}
        onClick={jump}
        className={`${button} tabular-nums`}
      >
        {name}
      </button>
      {hiddenCount > 0 && (
        <p className="min-w-0 pr-2 py-1.5 text-l5">{text.selectedHidden.replace('{count}', String(hiddenCount))}</p>
      )}
      <div className="flex flex-wrap items-center">
        <SmoothButton
          disabled={isRunning || isSending || lineIds.length === 0}
          title={isRunning ? text.selectedRunning : text.selectedRunTitle}
          onClick={() => void run()}
          className={button}
        >
          {runLabel}
        </SmoothButton>
        <SmoothButton disabled={!isUndone && toUndo.length === 0} onClick={undo} className={button}>
          {isUndone ? text.actionRestore : text.undoSelected}
        </SmoothButton>
      </div>
      <IconButton
        label={text.clearSelection}
        onClick={() => editorActions().setSelectedIds(new Set())}
        className={button}
      >
        <XMarkIcon className="w-4 h-4" />
      </IconButton>
    </>
  );
};
