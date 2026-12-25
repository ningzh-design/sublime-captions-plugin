import React, { useMemo, useRef } from 'react';
import { XMarkIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { applySide, nextGroup, restorable, undoOf, type Undone } from './selection';
import { SmoothButton } from './SmoothButton';
import { editorActions, useEditorStore } from './store';
import { updateCues } from './sync';
import { useText } from './text';
import { useSelectionName } from './useSelectionName';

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
  undone: UndoneSelection | null;
  onUndone: (undone: UndoneSelection | null) => void;
  onJump: (id: number) => void;
}

/** What is selected, in the bar over the end of the list, and what needs no AI. The menu of the progress has the rest. */
export const SelectionBar: React.FC<SelectionBarProps> = ({ selectedIds, shownIds, undone, onUndone, onJump }) => {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const jumpedTo = useRef<number | null>(null);

  const name = useSelectionName(selectedIds);
  const hiddenCount = useMemo(() => {
    const shown = new Set(shownIds);
    return [...selectedIds].filter((id) => !shown.has(id)).length;
  }, [selectedIds, shownIds]);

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
      <SmoothButton disabled={!isUndone && toUndo.length === 0} onClick={undo} className={button}>
        {isUndone ? text.actionRestore : text.undoSelected}
      </SmoothButton>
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
