import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { CheckIcon, PauseIcon, PencilIcon, PlayIcon, RestoreIcon, TrashIcon, UndoIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { TypewriterText } from '../features/workspace/components/TypewriterText';
import { currentText } from '../domain/subtitle/cueOps';
import { editorActions, useEditorStore } from './store';
import {
  changeOf,
  compare,
  fitsOneLine,
  reapplyCue,
  revertCue,
  type ChangeKind,
  type ReviewCue,
  type Segment,
} from '../src/changes';
import { MARKS } from './marks';
import { playLine, toggleLine, usePlayer } from './player';
import { choicesOf, choose, leaveEdit, setCurrent, settle } from './review';
import { updateCues, useConnection } from './sync';
import { useText } from './text';
import { typed, useTyping } from './typing';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const REPLAY_KEYS = IS_MAC ? '⌥↵' : 'Alt+Enter';
const SAVE_KEYS = IS_MAC ? '⌘↵' : 'Ctrl+Enter';

export interface RowSelectionHandlers {
  onDragEnter: (id: number) => void;
  onToggle: (id: number) => void;
  onPointerDown: (event: React.PointerEvent, id: number, isSelected: boolean) => void;
  onPointerMove: (event: React.PointerEvent) => void;
  onPointerUp: (event: React.PointerEvent) => void;
}

const actionClasses =
  'p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors';

/** A shortcut on its button. Where buttons are cramped there is rarely a keyboard. */
const Keys: React.FC<{ children: string }> = ({ children }) => (
  <kbd aria-hidden="true" className="hidden md:inline ml-1.5 font-sans text-l4 font-normal opacity-80">
    {children}
  </kbd>
);

const undoneClasses = 'border border-dashed border-slate-400 dark:border-slate-500 text-slate-600 dark:text-slate-300';

interface BadgeProps {
  kind: ChangeKind;
  detail?: string;
  isUndone?: boolean;
  /** Only the icon on phone widths, where several labels do not fit. */
  isShort?: boolean;
}

const Badge: React.FC<BadgeProps> = ({ kind, detail, isUndone = false, isShort = false }) => {
  const text = useText();
  const { Icon, tint } = MARKS[kind];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-l4 font-medium whitespace-nowrap ${isUndone ? undoneClasses : tint}`}
    >
      <Icon className="w-3 h-3 flex-shrink-0" />
      <span className={isShort ? 'sr-only sm:not-sr-only' : undefined}>
        {[text.kinds[kind].label, detail].filter(Boolean).join(' · ')}
      </span>
    </span>
  );
};

/** A struck-through space looks like a hyphen, so removed spaces get a sign of their own. */
const Removed: React.FC<{ children: string; className: string }> = ({ children, className }) =>
  children.trim() ? (
    <del className={`line-through ${className}`}>{children}</del>
  ) : (
    <del className={`no-underline ${className}`}>{children.replace(/\n/g, '↵').replace(/\s/g, '␣')}</del>
  );

/** Text with the changed characters marked: struck through on the left, highlighted on the right. */
const MarkedText: React.FC<{ segments: Segment[]; side: 'before' | 'after' }> = ({ segments, side }) =>
  segments.map((segment, index) => {
    // Where a change was undone, both sides have the original again.
    if (segment.undone) return <React.Fragment key={index}>{segment.before}</React.Fragment>;
    if (!segment.kind || !segment[side]) return <React.Fragment key={index}>{segment[side]}</React.Fragment>;
    const className = `rounded-[4px] px-0.5 -mx-px ${MARKS[segment.kind].tint}`;
    return side === 'before' ? (
      <Removed key={index} className={className}>
        {segment.before}
      </Removed>
    ) : (
      <ins key={index} className={`no-underline ${className}`}>
        {segment.after}
      </ins>
    );
  });

/** Both versions in one line: removed characters fade, new ones follow them highlighted. */
const MergedText: React.FC<{ segments: Segment[] }> = ({ segments }) =>
  segments.map(({ before, after, kind, undone }, index) =>
    kind && !undone ? (
      <React.Fragment key={index}>
        {before && (
          <Removed className="mx-px font-normal text-slate-500 dark:text-slate-400 select-none">{before}</Removed>
        )}
        {after && <ins className={`rounded-[4px] px-0.5 no-underline ${MARKS[kind].tint}`}>{after}</ins>}
      </React.Fragment>
    ) : (
      <React.Fragment key={index}>{undone ? before : after}</React.Fragment>
    ),
  );

/** A wording to choose, with what it changes. Removed characters show too, or a deletion would look like no change. */
const ChoiceText: React.FC<{ segments: Segment[] }> = ({ segments }) =>
  fitsOneLine(segments) ? <MergedText segments={segments} /> : <MarkedText segments={segments} side="after" />;

const contextClasses = 'text-sm text-slate-500 dark:text-slate-400';

/** One line: what it was, what it is now, and the mark that says why it differs. */
interface ReviewRowProps {
  cue: ReviewCue;
  selection: RowSelectionHandlers;
  /** The line whose turn it is, and whether the list has only lines that wait for a decision. */
  isCurrent: boolean;
  isListed: boolean;
  /** What is said before and after it, when the lines beside it are not in the list. */
  before?: string;
  after?: string;
}

export const ReviewRow = React.memo<ReviewRowProps>(({ cue, selection, isCurrent, isListed, before, after }) => {
  const text = useText();
  const { isSelected, editText } = useEditorStore(
    useShallow((state) => ({
      isSelected: state.selectedIds.has(cue.id),
      editText: state.editing?.id === cue.id ? state.editing.text : null,
    })),
  );
  const hasMedia = usePlayer((state) => state.media !== null);
  const isActive = usePlayer((state) => state.activeId === cue.id);
  const isPlaying = usePlayer((state) => state.isPlaying && state.activeId === cue.id);
  const isWorkedOn = useConnection((state) => state.working.has(cue.id) && !state.isPaused && state.online);
  /** Its new text is here: being typed, or behind the lines above it. */
  const typing = useTyping(({ ids }) => (ids[0] === cue.id ? 'now' : ids.includes(cue.id) ? 'next' : null));
  const speed = useTyping((state) => (state.ids[0] === cue.id ? state.speed : 0));
  const actions = editorActions();
  const { kind, kinds, undone, base, segments, reverted, speed: readingSpeed, maxSpeed } = changeOf(cue);
  const now = currentText(cue);
  const isWaiting = cue.revision.status === 'queued';
  const isTranslation = cue.revision.mode === 'translate';
  const isEmptyTranslation = isTranslation && cue.revision.generated === undefined && cue.revision.edited === undefined;
  const needsCheck = kind === 'check' && !!cue.check;
  const hasMarks = segments.length > 0 && !reverted;
  // Where two columns do not fit, a small change is shown inside the line instead of repeating the whole line.
  const isMerged = hasMarks && now !== base && editText === null && fitsOneLine(segments);
  // A line that waits has the original among its choices.
  const canRevert = cue.deleted || (now !== base && !isEmptyTranslation && !needsCheck);
  const startEdit = () => editText === null && useConnection.getState().online && leaveEdit(cue.id);
  const saveEdit = () => settle(cue.id, actions.saveEdit);
  const cancelEdit = () => settle(cue.id, actions.cancelEdit);

  return (
    <div
      data-cue-id={cue.id}
      onPointerEnter={() => selection.onDragEnter(cue.id)}
      onPointerDown={() => isListed && setCurrent(cue.id)}
      onFocus={() => isListed && setCurrent(cue.id)}
      // Rows out of view are not laid out, which keeps thousands of lines quick. The browser can still find their text.
      className={`group relative [content-visibility:auto] [contain-intrinsic-size:auto_63px] flex gap-3 pl-5 pr-4 sm:pl-6 sm:pr-6 py-2 transition-colors ${
        needsCheck && (isCurrent || !isListed)
          ? 'bg-amber-50 dark:bg-amber-400/10 shadow-[inset_4px_0_0_#f59e0b]'
          : isActive
            ? 'bg-slate-100 dark:bg-slate-800'
            : 'hover:bg-slate-50 dark:hover:bg-slate-900'
      }`}
    >
      <button
        type="button"
        aria-pressed={isSelected}
        aria-label={(isSelected ? text.deselectLine : text.selectLine).replace('{id}', String(cue.id))}
        className="self-start p-2 -m-2 mt-[-4px] cursor-pointer select-none touch-none"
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

      {/* On a wide screen the two versions stay close enough to compare. */}
      <div className="flex-1 min-w-0 max-w-[72rem]">
        <div className="flex items-center gap-x-2 min-h-[28px] -mt-1.5">
          {hasMedia && (
            <IconButton
              label={(isPlaying ? text.pauseLine : text.playLine).replace('{id}', String(cue.id))}
              data-play
              onClick={() => toggleLine(cue)}
              className={`-ml-1.5 -mr-1 ${actionClasses} ${isPlaying ? 'bg-slate-200 dark:bg-slate-700' : ''}`}
            >
              {isPlaying ? <PauseIcon className="w-4 h-4" /> : <PlayIcon className="w-4 h-4" />}
            </IconButton>
          )}
          <span className="text-l4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
            #{cue.id}
            <span className="hidden sm:inline">
              {' '}
              · {cue.start} → {cue.end}
            </span>
          </span>
          {isWaiting && isWorkedOn && (
            <span className="inline-flex items-center gap-1.5 text-l4 font-medium text-green-700 dark:text-green-400 whitespace-nowrap">
              <span aria-hidden="true" className="w-2 h-2 rounded-full bg-green-500 animate-glow-pulse" />
              {isTranslation ? text.translatingNow : text.proofreadingNow}
            </span>
          )}
          {!typing &&
            !reverted &&
            kinds.map((item) => {
              const isUndone = (undone as ChangeKind[]).includes(item);
              const speedText =
                item === 'fast'
                  ? text.speed.replace('{speed}', String(readingSpeed)).replace('{max}', String(maxSpeed))
                  : undefined;
              return (
                <Badge
                  key={item}
                  kind={item}
                  detail={isUndone ? text.undone : speedText}
                  isUndone={isUndone}
                  isShort={kinds.length > 1}
                />
              );
            })}
          {reverted && (
            <span className={`rounded-full px-2 py-0.5 text-l4 font-medium ${undoneClasses}`}>{text.undone}</span>
          )}
          <div
            className={`ml-auto flex items-center gap-1 transition-opacity sm:[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100`}
          >
            {canRevert && (
              <IconButton
                label={cue.deleted ? text.actionRestore : text.undo}
                onClick={() => updateCues([cue.id], revertCue)}
                className={actionClasses}
              >
                <UndoIcon className="w-4 h-4" />
              </IconButton>
            )}
            {undone.length > 0 && (
              <IconButton
                label={text.actionRestore}
                onClick={() => updateCues([cue.id], reapplyCue)}
                className={actionClasses}
              >
                <RestoreIcon className="w-4 h-4" />
              </IconButton>
            )}
            {!cue.deleted && (
              <IconButton
                label={text.actionEdit}
                title={`${text.actionEdit} (E)`}
                onClick={() => startEdit()}
                className={actionClasses}
              >
                <PencilIcon className="w-4 h-4" />
              </IconButton>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-x-4 md:gap-x-6 gap-y-0.5 leading-normal whitespace-pre-line break-words">
          {/* Side by side, except on phone widths: there the original shows only when it cannot be merged. */}
          <div
            className={`text-sm sm:text-base ${needsCheck ? 'text-slate-700 dark:text-slate-200' : 'text-slate-500 dark:text-slate-400'} ${!needsCheck && (isMerged || (now === base && !cue.deleted)) ? 'hidden min-[480px]:block' : ''} ${cue.deleted ? 'line-through' : ''}`}
          >
            <span className="sr-only">{text.original}: </span>
            {before && needsCheck && <p className={contextClasses}>{before}</p>}
            {hasMarks && !needsCheck && !typing ? <MarkedText segments={segments} side="before" /> : base}
            {after && needsCheck && <p className={contextClasses}>{after}</p>}
            {needsCheck && <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">{cue.check!.reason}</p>}
          </div>

          {editText !== null ? (
            <div>
              <textarea
                className="w-full bg-white dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-600 rounded-lg p-2 text-slate-900 dark:text-slate-100 text-sm sm:text-base leading-relaxed"
                value={editText}
                aria-label={`${text.actionEdit} #${cue.id}`}
                onChange={(event) => actions.changeEditText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelEdit();
                  } else if (event.key === 'Enter' && event.altKey && hasMedia) {
                    event.preventDefault();
                    playLine(cue);
                  } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    saveEdit();
                  }
                }}
                // Focus follows the user's explicit "edit" action.
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                onFocus={({ target }) => {
                  target.setSelectionRange(editText.length, editText.length);
                  // The row has just grown, and its buttons should show too.
                  target.closest('[data-cue-id]')?.scrollIntoView({ block: 'nearest' });
                }}
                rows={2}
              />
              <div className="flex items-center gap-2 pb-1">
                <button
                  type="button"
                  onClick={saveEdit}
                  className="text-l5 px-3 py-1.5 rounded-lg font-medium bg-slate-700 hover:bg-slate-800 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 transition-colors"
                >
                  {text.saveBtn}
                  <Keys>{SAVE_KEYS}</Keys>
                </button>
                <button
                  type="button"
                  onClick={cancelEdit}
                  className="text-l5 px-3 py-1.5 rounded-lg font-medium bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors"
                >
                  {text.cancelBtn}
                  <Keys>Esc</Keys>
                </button>
                {hasMedia && (
                  <button
                    type="button"
                    // Keeps the cursor in the text.
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => playLine(cue)}
                    title={`${text.replay} (${REPLAY_KEYS})`}
                    className="inline-flex items-center gap-1 text-l5 px-2 py-1.5 rounded-lg font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                  >
                    <PlayIcon className="w-4 h-4" />
                    {text.replay}
                    <Keys>{REPLAY_KEYS}</Keys>
                  </button>
                )}
                <IconButton
                  label={text.deleteLine}
                  onClick={() => settle(cue.id, () => actions.remove(cue.id))}
                  className="ml-auto p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                >
                  <TrashIcon className="w-4 h-4" />
                </IconButton>
              </div>
            </div>
          ) : needsCheck ? (
            <div role="group" aria-label={text.kinds.check.label} className="flex flex-col gap-1">
              {choicesOf(cue).map((choice, index) => (
                <button
                  key={choice.text}
                  type="button"
                  data-choice
                  onClick={() => choose(cue, choice)}
                  className="w-full flex items-baseline gap-2.5 rounded-[10px] border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-1 text-left text-slate-900 dark:text-slate-100 hover:border-amber-500 hover:bg-amber-100 dark:hover:border-amber-400 dark:hover:bg-amber-400/20 transition-colors"
                >
                  {isListed && (
                    <kbd
                      aria-hidden="true"
                      className="font-sans text-l4 text-slate-500 dark:text-slate-400 tabular-nums"
                    >
                      {index + 1}
                    </kbd>
                  )}
                  <span className="flex-1 min-w-0 text-sm sm:text-base font-medium">
                    {hasMarks ? <ChoiceText segments={compare(base, choice.text)} /> : choice.text}
                  </span>
                  <span className="flex-shrink-0 text-l4 text-slate-500 dark:text-slate-400">
                    {text.choices[choice.source]}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="min-w-0 flex flex-col items-start gap-1">
              {/* Double-click is a shortcut; the pencil button does the same for keyboard and touch. */}
              <div
                onDoubleClick={() => !cue.deleted && startEdit()}
                className={`text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100 ${isWaiting && !isEmptyTranslation ? 'opacity-50' : ''}`}
              >
                {cue.deleted ? null : typing === 'now' ? (
                  // The whole text keeps the place, so the lines below do not jump.
                  <span className="relative block">
                    <span className="opacity-0">{now}</span>
                    <span aria-hidden="true" className="absolute inset-0">
                      <TypewriterText text={now} speed={speed} onComplete={() => typed(cue.id)} />
                    </span>
                  </span>
                ) : typing === 'next' && !isTranslation ? (
                  base
                ) : isEmptyTranslation || typing === 'next' ? (
                  <span className="font-normal text-slate-600 dark:text-slate-400">
                    {isWaiting || typing ? text.waiting : text.untranslated}
                  </span>
                ) : hasMarks ? (
                  <>
                    <span className={isMerged ? 'hidden min-[480px]:inline' : undefined}>
                      <MarkedText segments={segments} side="after" />
                    </span>
                    {isMerged && (
                      <span className="min-[480px]:hidden">
                        <MergedText segments={segments} />
                      </span>
                    )}
                  </>
                ) : (
                  now
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

ReviewRow.displayName = 'ReviewRow';
