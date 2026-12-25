import React from 'react';
import { CheckIcon, PauseIcon, PencilIcon, PlayIcon, PlusIcon, TrashIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { currentText } from '../domain/subtitle/cueOps';
import { changeOf, isUnprocessed, labelOf, type ReviewCue } from '../src/changes';
import { LineEditor } from './LineEditor';
import { LineTimes } from './LineTimes';
import { Badge, type RowSelectionHandlers } from './ReviewRow';
import { toggleLine, usePlayer } from './player';
import { leaveEdit, settle } from './review';
import { editorActions, useEditorStore } from './store';
import { removeLine, useConnection } from './sync';
import { useText } from './text';
import { useStillCheckbox } from './useStillCheckbox';

// The icons at the right are 12px with a margin of 2px, so the button they are in stays 28px.
const actionClasses =
  'p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors';

interface PreviewRowProps {
  cue: ReviewCue;
  selection: RowSelectionHandlers;
  /** `source` shows the text of the file, which nothing changes. */
  side: 'result' | 'source';
  /** Nothing has been worked on, so no line stands out as left over. */
  isUntouched: boolean;
  onDecide: (id: number) => void;
  /** Opens the form for a line below this one, where lines can be added. The same function for every row. */
  onInsert?: (cue: ReviewCue) => void;
}

/**
 * One line as it will be saved, or as the file has it. Only what still needs work is pointed out. It looks like a line of the list with the
 * changes: the number and the exact time above the text, in the same sizes and spacing.
 */
export const PreviewRow = React.memo<PreviewRowProps>(({ cue, selection, side, isUntouched, onDecide, onInsert }) => {
  const text = useText();
  const editText = useEditorStore((state) => (state.editing?.id === cue.id ? state.editing.text : null));
  const isSelected = useEditorStore((state) => state.selectedIds.has(cue.id));
  const fileTimes = cue.fileTimes ?? cue;
  const [timesSlot, setTimesSlot] = React.useState<HTMLElement | null>(null);
  const hasMedia = usePlayer((state) => state.media !== null);
  const isActive = usePlayer((state) => state.activeId === cue.id);
  const isPlaying = usePlayer((state) => state.isPlaying && state.activeId === cue.id && state.besideId === null);
  const isSource = side === 'source';
  const label = labelOf(cue);
  const isLeft = !isSource && !isUntouched && isUnprocessed(cue);
  // The number of a changed line is green, as on the website. Every translated line differs from
  // the file, so there only those the user edited count.
  const change = changeOf(cue);
  const isChanged =
    !isSource &&
    (cue.added !== undefined ||
      cue.fileTimes !== undefined ||
      (currentText(cue) !== change.base &&
        (cue.revision.mode !== 'translate' || currentText(cue) !== cue.revision.generated)));
  const startEdit = () => !isSource && editText === null && useConnection.getState().online && leaveEdit(cue.id);
  const isEditing = editText !== null && !isSource;
  const checkbox = useStillCheckbox(isEditing);
  const textClasses = `min-h-6 line-text text-sm sm:text-base leading-normal whitespace-pre-line break-words ${
    isLeft ? 'text-slate-500 dark:text-slate-400' : 'font-medium text-slate-900 dark:text-slate-100'
  }`;

  return (
    <div
      data-cue-id={cue.id}
      onPointerEnter={() => selection.onDragEnter(cue.id)}
      className={`group relative [content-visibility:auto] [contain-intrinsic-size:auto_50px] focus-within:[content-visibility:visible] flex gap-[--gap] px-[--side] py-1.5 transition-colors ${
        isActive ? 'bg-slate-100 dark:bg-slate-800' : 'hover:bg-slate-50 dark:hover:bg-slate-900'
      }`}
    >
      <button
        {...checkbox}
        type="button"
        aria-pressed={isSelected}
        aria-label={(isSelected ? text.deselectLine : text.selectLine).replace('{id}', label)}
        className="self-start p-2 -m-2 mt-[9px] cursor-pointer select-none touch-none"
        onPointerDown={(event) => selection.onPointerDown(event, cue.id, isSelected)}
        onPointerMove={selection.onPointerMove}
        onPointerUp={selection.onPointerUp}
        onPointerCancel={selection.onPointerUp}
        onClick={(event) => {
          if (event.detail === 0) selection.onToggle(cue.id);
        }}
      >
        <span
          aria-hidden="true"
          className={`rounded border flex items-center justify-center pointer-events-none w-4 h-4 transition-colors ${
            isSelected
              ? 'bg-primary-500 border-primary-500'
              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 group-hover:border-slate-400 dark:group-hover:border-slate-500'
          }`}
        >
          {isSelected && <CheckIcon className="w-3 h-3 text-white stroke-[3]" />}
        </span>
      </button>
      <div className="flex-1 min-w-0 max-w-[--line]">
        <div className="flex items-center gap-2 min-h-[26px] text-l7 whitespace-nowrap">
          <span
            title={isChanged ? text.lineChanged : undefined}
            className={isChanged ? 'font-medium text-primary-500' : 'text-slate-600 dark:text-slate-300'}
          >
            #{label}
            {isChanged && <span className="sr-only"> {text.lineChanged}</span>}
          </span>
          {isEditing ? (
            <span ref={setTimesSlot} className="min-w-0 flex items-center gap-1 sm:gap-2" />
          ) : isSource ? (
            <span className="text-slate-500 dark:text-slate-400">
              {fileTimes.start} → {fileTimes.end}
            </span>
          ) : (
            // While the line is edited, its times can be changed in the same place.
            <LineTimes cue={cue} />
          )}
          {hasMedia && (isSource || editText === null) && (
            <IconButton
              label={(isPlaying ? text.pauseLine : text.playLine).replace('{id}', label)}
              data-play
              onClick={() => toggleLine(cue)}
              className={`flex-shrink-0 -ml-2 ${actionClasses} ${isPlaying ? 'bg-slate-200 dark:bg-slate-700' : ''}`}
            >
              {isPlaying ? <PauseIcon className="w-3 h-3" /> : <PlayIcon className="w-3 h-3" />}
            </IconButton>
          )}
          {/* The number alone does not say that the file has no such line. */}
          {!isSource && cue.added && <Badge kind="added" />}
          {!isSource && editText === null && change.kind === 'check' && (
            <button
              type="button"
              onClick={() => onDecide(cue.id)}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-l4 font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              {text.kinds.check.label}
            </button>
          )}
        </div>
        {isEditing ? (
          <LineEditor cue={cue} value={editText} timesSlot={timesSlot} textClassName={textClasses} />
        ) : (
          // Double-click is a shortcut; the pencil button does the same for keyboard and touch.
          <p onDoubleClick={startEdit} className={textClasses}>
            {isLeft && <span className="sr-only">{text.unprocessed}: </span>}
            {isSource ? cue.source : currentText(cue)}
          </p>
        )}
      </div>
      {!isSource && (
        <div className="flex-shrink-0 self-start -my-0.5 min-w-[--actions] flex items-center justify-end gap-1 transition-opacity sm:[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
          {cue.added && (
            <IconButton
              label={text.removeAdded}
              // If the server refuses, the line stays in the list, which says so.
              onClick={() => void removeLine(cue.id).catch(() => {})}
              className={actionClasses}
            >
              <TrashIcon className="w-3 h-3 m-0.5" />
            </IconButton>
          )}
          <IconButton
            label={text.actionEdit}
            title={isEditing ? `${text.cancelBtn} (Esc)` : `${text.actionEdit} (E)`}
            aria-pressed={isEditing}
            onClick={() => (isEditing ? settle(cue.id, editorActions().cancelEdit) : startEdit())}
            className={`${actionClasses} ${isEditing ? 'bg-slate-200 dark:bg-slate-700' : ''}`}
          >
            <PencilIcon className="w-3 h-3 m-0.5" />
          </IconButton>
          {onInsert && (
            <IconButton
              label={text.insertBelow}
              title={`${text.insertBelow} (I)`}
              onClick={() => onInsert(cue)}
              className={actionClasses}
            >
              <PlusIcon className="w-3 h-3 m-0.5" />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
});

PreviewRow.displayName = 'PreviewRow';
