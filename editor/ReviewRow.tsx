import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import {
  CheckIcon,
  ExclamationCircleIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RestoreIcon,
  TrashIcon,
  UndoIcon,
} from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { TypewriterText } from '../features/workspace/components/TypewriterText';
import { currentText } from '../domain/subtitle/cueOps';
import { editorActions, useEditorStore } from './store';
import { ContextLine } from './ContextLine';
import { ChoicesIcon } from './icons';
import { LineEditor } from './LineEditor';
import {
  changeOf,
  compare,
  fitsOneLine,
  isEditKind,
  isUnprocessed,
  isWithoutOriginal,
  labelOf,
  markWords,
  reapplyCue,
  revertCue,
  type ChangeKind,
  type EditKind,
  type ReviewCue,
  type Segment,
} from '../src/changes';
import { LineTimes } from './LineTimes';
import { MARKS } from './marks';
import { toggleLine, usePlayer } from './player';
import { choicesOf, choose, leaveEdit, setCurrent, settle, type Choice } from './review';
import { removeLine, updateCues, useConnection } from './sync';
import { useText } from './text';
import { typed, useTyping } from './typing';
import { useStillCheckbox } from './useStillCheckbox';

export interface RowSelectionHandlers {
  onDragEnter: (id: number) => void;
  onToggle: (id: number) => void;
  onPointerDown: (event: React.PointerEvent, id: number, isSelected: boolean) => void;
  onPointerMove: (event: React.PointerEvent) => void;
  onPointerUp: (event: React.PointerEvent) => void;
}

// The icons at the right are 12px with a margin of 2px, so the button they are in stays 28px.
const actionClasses =
  'p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors';

const undoneClasses = 'border border-dashed border-slate-400 dark:border-slate-500 text-slate-600 dark:text-slate-300';

interface BadgeProps {
  kind: ChangeKind;
  detail?: string;
  isUndone?: boolean;
  /** Only the icon up to this width, where the labels beside it leave no room. */
  shortUntil?: 'sm' | 'lg';
}

const shortClasses = {
  sm: 'sr-only sm:not-sr-only sm:whitespace-nowrap',
  lg: 'sr-only lg:not-sr-only lg:whitespace-nowrap',
};

export const Badge: React.FC<BadgeProps> = ({ kind, detail, isUndone = false, shortUntil }) => {
  const text = useText();
  const { Icon, tint } = MARKS[kind];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-px text-l7 font-medium whitespace-nowrap ${isUndone ? undoneClasses : tint}`}
    >
      <Icon className="w-2.5 h-2.5 flex-shrink-0" />
      <span className={shortUntil && shortClasses[shortUntil]}>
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

/** One look for all kinds of changes, so that the result stays easy to read. The label on the row names the kind. */
const removedClasses = 'text-slate-500 dark:text-slate-400';
const addedClasses = 'underline decoration-2 underline-offset-4 decoration-blue-500 dark:decoration-blue-400';

interface MarksProps {
  segments: Segment[];
  /** The list shows one kind of change: the others are there, but not marked. */
  only?: EditKind | null;
}

/** Text with the changed characters marked: struck through on the left, underlined on the right. */
const MarkedText: React.FC<MarksProps & { side: 'before' | 'after' }> = ({ segments, side, only }) =>
  segments.map((segment, index) => {
    // Where a change was undone, both sides have the original again.
    if (segment.undone) return <React.Fragment key={index}>{segment.before}</React.Fragment>;
    if (!segment.kind || !segment[side] || (only && segment.kind !== only))
      return <React.Fragment key={index}>{segment[side]}</React.Fragment>;
    return side === 'before' ? (
      <Removed key={index} className={removedClasses}>
        {segment.before}
      </Removed>
    ) : (
      <ins key={index} className={addedClasses}>
        {segment.after}
      </ins>
    );
  });

/** Both versions in one line: removed characters fade, new ones follow them underlined. */
const MergedText: React.FC<MarksProps> = ({ segments, only }) =>
  segments.map(({ before, after, kind, undone }, index) =>
    kind && !undone && (!only || kind === only) ? (
      <React.Fragment key={index}>
        {before && <Removed className={`mx-px font-normal select-none ${removedClasses}`}>{before}</Removed>}
        {after && <ins className={addedClasses}>{after}</ins>}
      </React.Fragment>
    ) : (
      <React.Fragment key={index}>{undone ? before : after}</React.Fragment>
    ),
  );

/** A wording to choose, with what it changes. Removed characters show too, or a deletion would look like no change. */
const ChoiceText: React.FC<{ segments: Segment[] }> = ({ segments }) =>
  fitsOneLine(segments) ? <MergedText segments={segments} /> : <MarkedText segments={segments} side="after" />;

interface ChoiceBoxProps {
  choice: Choice;
  /** Its place among the choices. In the list of lines to review, it is also the key that takes it. */
  number: number;
  /** Whether the number is also a key now. */
  hasKey: boolean;
  /** The row is grey itself while its line plays. */
  isOnGrey: boolean;
  disabled: boolean;
  onChoose: () => void;
  onEdit: () => void;
  /** Its wording. */
  children: React.ReactNode;
}

// The number hangs left of the line that the wordings and the results of other rows start on.
const numberClasses =
  'w-[19px] flex-shrink-0 font-sans text-l4 font-medium tabular-nums text-slate-600 dark:text-slate-400';

/**
 * One choice. A press takes it; its pencil opens it for changes, as a wording is often only nearly right. The original
 * has one too, to start from. Grey ground means that it can be pressed, white with a border that it can be typed in. The edges are those of the text field that
 * takes its place, so nothing moves.
 */
const ChoiceBox: React.FC<ChoiceBoxProps> = ({
  choice,
  number,
  hasKey,
  isOnGrey,
  disabled,
  onChoose,
  onEdit,
  children,
}) => {
  const text = useText();
  // The original stands beside the choices, so its text is not repeated: that would look like a change.
  const isOriginal = choice.source === 'original';
  const editLabel = isOriginal ? text.editOriginal : text.editChoice;
  const ground = isOnGrey
    ? 'bg-slate-200 enabled:hover:bg-slate-300 dark:bg-slate-700 dark:enabled:hover:bg-slate-600'
    : 'bg-slate-200/60 enabled:hover:bg-slate-300/75 dark:bg-slate-700/60 dark:enabled:hover:bg-slate-600/80';
  return (
    <div className="relative -ml-6 -mr-[9px]">
      <button
        type="button"
        data-choice
        disabled={disabled}
        onClick={onChoose}
        className={`flex items-baseline w-full py-[3px] pl-[5px] pr-8 rounded-md text-left text-slate-900 dark:text-slate-100 disabled:opacity-60 transition-colors ${ground}`}
      >
        <kbd aria-hidden="true" className={numberClasses}>
          {number}
        </kbd>
        <span className={`min-w-0 line-text text-sm sm:text-base ${isOriginal ? '' : 'font-medium'}`}>
          {choice.source === 'original' ? (
            text.keepOriginal
          ) : (
            <>
              <span className="sr-only">{text.choices[choice.source]}: </span>
              {children}
              {choice.source === 'ai' && (
                <span
                  aria-hidden="true"
                  className="ml-2 text-l7 font-normal text-slate-600 dark:text-slate-400 whitespace-nowrap"
                >
                  {text.choices.ai}
                </span>
              )}
            </>
          )}
        </span>
      </button>
      {!disabled && (
        <IconButton
          label={editLabel}
          title={hasKey ? `${editLabel} (Shift+${number})` : undefined}
          onClick={onEdit}
          className={`absolute top-1/2 right-0.5 -translate-y-1/2 ${actionClasses}`}
        >
          <PencilIcon className="w-3 h-3 m-0.5" />
        </IconButton>
      )}
    </div>
  );
};

/** One line: what it was, what it is now, and the mark that says why it differs. */
interface ReviewRowProps {
  cue: ReviewCue;
  selection: RowSelectionHandlers;
  /** The line whose turn it is, and whether the list has only lines that wait for a decision. */
  isCurrent: boolean;
  isListed: boolean;
  /** What is said before and after it, when the lines beside it are not in the list. */
  before?: ReviewCue;
  after?: ReviewCue;
  /** Those two show the text of the file, as the line itself does while its translation is decided on. */
  isContextSource: boolean;
  /** Nothing has run yet, so the task is unknown: a bar stands in for the result. */
  isUntouched: boolean;
  /** The kind of change the list is narrowed to. */
  only: EditKind | null;
  /** Opens the form for a line below this one, where lines can be added. The same function for every row. */
  onInsert?: (cue: ReviewCue) => void;
}

export const ReviewRow = React.memo<ReviewRowProps>((props) => {
  const { cue, selection, isCurrent, isListed, before, after, isContextSource, isUntouched, only, onInsert } = props;
  const label = labelOf(cue);
  // The file has no such line: there is no original, and nothing to go back to.
  const isAdded = isWithoutOriginal(cue);
  const text = useText();
  const { isSelected, editText, editedChoice } = useEditorStore(
    useShallow((state) => ({
      isSelected: state.selectedIds.has(cue.id),
      editText: state.editing?.id === cue.id ? state.editing.text : null,
      editedChoice: state.editing?.id === cue.id ? state.editing.choice : undefined,
    })),
  );
  const [timesSlot, setTimesSlot] = React.useState<HTMLElement | null>(null);
  const hasMedia = usePlayer((state) => state.media !== null);
  const isActive = usePlayer((state) => state.activeId === cue.id);
  const isPlaying = usePlayer((state) => state.isPlaying && state.activeId === cue.id && state.besideId === null);
  const isWorkedOn = useConnection((state) => state.working.has(cue.id) && !state.isPaused && state.online);
  /** Its new text is here: being typed, or behind the lines above it. */
  const typing = useTyping(({ ids }) => (ids[0] === cue.id ? 'now' : ids.includes(cue.id) ? 'next' : null));
  const speed = useTyping((state) => (state.ids[0] === cue.id ? state.speed : 0));
  const { kind, kinds, undone, base, segments: parts, reverted, speed: readingSpeed, maxSpeed } = changeOf(cue);
  const segments = React.useMemo(() => markWords(parts), [parts]);
  const now = currentText(cue);
  const isWaiting = cue.revision.status === 'queued';
  const isTranslation = cue.revision.mode === 'translate';
  // The original on both sides would look like a finished line without changes.
  const isEmpty = isUnprocessed(cue);
  // The row's own label says that it is being worked on.
  const isBar = typing === 'next' || (isEmpty && (isUntouched || (isWaiting && isWorkedOn)));
  const needsCheck = kind === 'check' && !!cue.check;
  const choices = needsCheck ? choicesOf(cue) : [];
  // The text is edited where it stands: a line without changes at the left, a result at the right, a wording to choose
  // among the others, which are still there to compare.
  const isEditing = editText !== null;
  const isEditedLeft = isEditing && editedChoice === undefined && now === base && !isTranslation && !isAdded;
  const editedWording = isEditing && !isEditedLeft ? (editedChoice ?? now) : undefined;
  const isChoiceEdited = choices.some((choice) => choice.text === editedWording);
  const checkbox = useStillCheckbox(isEditing);
  const hasMarks = segments.length > 0 && !reverted;
  // Where two columns do not fit, a small change is shown inside the line instead of repeating the whole line.
  const isMerged = hasMarks && now !== base && fitsOneLine(segments);
  // The same text twice says nothing.
  const isRepeated = now === base && !cue.deleted && !isEmpty && !isBar && !needsCheck && !typing;
  // A line that waits has the original among its choices.
  const canRevert = !isAdded && (cue.deleted || (now !== base && !(isTranslation && isEmpty) && !needsCheck));
  // The text stays under its time, and the right column is for results that differ. A translation that equals its source
  // is still worth seeing beside it.
  const isKept = isRepeated && !isTranslation;
  const isUndone = (item: ChangeKind) => (undone as ChangeKind[]).includes(item);
  const speedText = text.speed.replace('{speed}', String(readingSpeed)).replace('{max}', String(maxSpeed));
  const quietKinds = kinds.filter((item) => (isEditKind(item) || item === 'manual') && !isUndone(item));
  /** What the text does not say itself. A question has its reason and its choices. */
  const status = !typing && (
    <>
      {reverted && (
        <span className={`rounded-full px-1.5 py-px text-l7 font-medium whitespace-nowrap ${undoneClasses}`}>
          {text.undone}
        </span>
      )}
      {!reverted &&
        kinds
          // A line that was added has no marks in its text, so its label always shows.
          .filter((item) => isUndone(item) || item === 'deleted' || item === 'fast' || item === 'added')
          .map((item) => (
            <Badge
              key={item}
              kind={item}
              detail={isUndone(item) ? text.undone : item === 'fast' ? speedText : undefined}
              isUndone={isUndone(item)}
            />
          ))}
      {isWaiting && isWorkedOn && (
        <span className="inline-flex items-center gap-1.5 text-l4 font-medium text-primary-700 dark:text-primary-400 whitespace-nowrap">
          <span aria-hidden="true" className="w-2 h-2 rounded-full bg-primary-500 animate-glow-pulse" />
          {isTranslation ? text.translatingNow : text.proofreadingNow}
        </span>
      )}
    </>
  );
  const startEdit = () => editText === null && useConnection.getState().online && leaveEdit(cue.id);
  const baseClasses = `line-text text-sm sm:text-base ${isKept || needsCheck ? 'font-medium text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'}`;
  const resultClasses = 'self-stretch line-text text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100';
  const contextLine = (side: 'before' | 'after', beside: ReviewCue | undefined) => {
    const words = beside && (isContextSource ? changeOf(beside).base : currentText(beside));
    if (!words || !needsCheck) return null;
    return (
      <ContextLine side={side} cue={cue} beside={beside}>
        {words}
      </ContextLine>
    );
  };
  const lineBefore = contextLine('before', before);
  const lineAfter = contextLine('after', after);
  // In the list of lines to review nearly every line is listened to, so there its button is larger and stands before the
  // text. Its room opens smoothly when a video is linked, and stays while the line is edited, so the text does not move.
  const isPlayedFromText = isListed && needsCheck;
  const playButton = (isLarge: boolean) => (
    <IconButton
      label={(isPlaying ? text.pauseLine : text.playLine).replace('{id}', label)}
      data-play
      onClick={() => toggleLine(cue)}
      className={`flex-shrink-0 ${
        isLarge
          ? `p-[7px] rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600 hover:text-slate-900 dark:hover:text-white transition-colors ${
              isPlaying ? 'bg-slate-300 dark:bg-slate-600' : 'bg-slate-200 dark:bg-slate-700'
            }`
          : `-ml-2 ${actionClasses} ${isPlaying ? 'bg-slate-200 dark:bg-slate-700' : ''}`
      }`}
    >
      {isPlaying ? (
        <PauseIcon className={isLarge ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
      ) : (
        <PlayIcon className={isLarge ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
      )}
    </IconButton>
  );
  /** As high as one line of the text, so the row stays as high as without it. */
  const playSlot = isPlayedFromText && (
    <div
      className={`flex-shrink-0 h-[1lh] flex items-center transition-[width,opacity] duration-200 ease-out ${
        hasMedia ? 'w-10' : 'w-0 opacity-0'
      }`}
    >
      {hasMedia && playButton(true)}
    </div>
  );
  // The first choice stands beside the original, as that is what it is compared with, and the label over it beside the
  // line before. That one can take several lines, so the two columns share their rows.
  // The ground of the choices takes the gap between the columns, so the left one leaves some room.
  const originalPlace = `${lineBefore ? 'min-[480px]:row-start-2' : ''} ${needsCheck ? 'md:pr-3' : ''}`;
  const choicesPlace = lineBefore
    ? 'min-[480px]:row-span-2 min-[480px]:col-start-2 min-[480px]:row-start-1 min-[480px]:grid min-[480px]:grid-rows-subgrid'
    : 'choices';
  const reason = needsCheck && (
    <p className="mt-1.5 flex gap-1.5 text-sm font-normal text-slate-600 dark:text-slate-300">
      <ExclamationCircleIcon className="w-4 h-4 mt-0.5 flex-shrink-0 text-amber-600 dark:text-amber-400" />
      <span>
        <span className="sr-only">{text.kinds.check.label}: </span>
        {cue.check!.reason}
      </span>
    </p>
  );

  return (
    <div
      data-cue-id={cue.id}
      onPointerEnter={() => selection.onDragEnter(cue.id)}
      onPointerDown={() => isListed && setCurrent(cue.id)}
      onFocus={() => isListed && setCurrent(cue.id)}
      // Rows out of view are not laid out, which keeps thousands of lines quick. The browser can still find their text.
      className={`group relative [content-visibility:auto] [contain-intrinsic-size:auto_50px] focus-within:[content-visibility:visible] flex gap-[--gap] px-[--side] py-1.5 transition-colors ${
        isActive ? 'bg-slate-100 dark:bg-slate-800' : 'hover:bg-slate-50 dark:hover:bg-slate-900'
      } ${needsCheck && (isCurrent || !isListed) ? 'shadow-[inset_4px_0_0_#f59e0b]' : ''}`}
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

      {/* On a wide screen the two versions stay close enough to compare. */}
      <div
        // The placeholder says to double-click a line, so all of it reacts. With a result, only the result does.
        onDoubleClick={({ target }) =>
          isEmpty && !(target as Element).closest('button, input, textarea') && startEdit()
        }
        className="flex-1 min-w-0 max-w-[--line]"
      >
        {/* As on the website: the number and the exact time above the text. Kinds of changes show when pointed at,
            above the result: the columns are those of the text. The time may take half of the gap; one that needs still
            more room moves the kinds along instead of touching them. */}
        <div
          className={`flex items-center gap-x-2 min-h-[26px] text-l7 whitespace-nowrap ${
            editText === null
              ? 'min-[480px]:grid min-[480px]:grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)] min-[480px]:gap-x-4 md:gap-x-6'
              : ''
          }`}
        >
          <div
            className={`flex items-center gap-2 ${editText === null ? 'flex-shrink-0 min-[480px]:-mr-2' : 'flex-1 min-w-0'}`}
          >
            <span className="text-slate-600 dark:text-slate-300">#{label}</span>
            {/* While the line is edited, its times can be changed in the same place. */}
            {editText === null ? (
              <LineTimes cue={cue} />
            ) : (
              <span ref={setTimesSlot} className="min-w-0 flex items-center gap-1 sm:gap-2" />
            )}
            {hasMedia && editText === null && !isPlayedFromText && playButton(false)}
          </div>
          {editText === null && !typing && !reverted && !needsCheck && quietKinds.length > 0 && (
            <span className="min-w-0 flex items-center gap-1.5 overflow-hidden opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 transition-opacity">
              {quietKinds.map((item) => (
                <Badge
                  key={item}
                  kind={item}
                  shortUntil={quietKinds.length > 2 ? 'lg' : quietKinds.length > 1 ? 'sm' : undefined}
                />
              ))}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-x-4 md:gap-x-6 gap-y-0.5 leading-normal whitespace-pre-line break-words">
          {/* Side by side, except on phone widths: there the original shows only when it cannot be merged. */}
          {lineBefore && <div className={`${baseClasses} min-w-0 md:pr-3`}>{lineBefore}</div>}
          {isEditedLeft ? (
            <div className={`min-w-0 ${originalPlace}`}>
              <div className="flex">
                {playSlot && <div className={baseClasses}>{playSlot}</div>}
                <div className="min-w-0 flex-1">
                  <LineEditor cue={cue} value={editText} timesSlot={timesSlot} textClassName={baseClasses} />
                </div>
              </div>
              {needsCheck && (
                <div className={baseClasses}>
                  {lineAfter}
                  {reason}
                </div>
              )}
            </div>
          ) : (
            <div
              onDoubleClick={() => isKept && startEdit()}
              className={`${baseClasses} ${originalPlace} ${isKept && isWaiting ? 'opacity-50' : ''} ${(isRepeated && !isKept) || (isMerged && !needsCheck) || isAdded ? 'hidden min-[480px]:block' : ''} ${cue.deleted ? 'line-through' : ''}`}
            >
              {!isKept && !isAdded && <span className="sr-only">{text.original}: </span>}
              {playSlot ? (
                <div className="flex">
                  {playSlot}
                  <div className="min-w-0">{base}</div>
                </div>
              ) : hasMarks && !needsCheck && !typing ? (
                <MarkedText segments={segments} side="before" only={only} />
              ) : (
                base
              )}
              {lineAfter}
              {reason}
            </div>
          )}

          {editText !== null && !isEditedLeft && !isChoiceEdited ? (
            <LineEditor cue={cue} value={editText} timesSlot={timesSlot} textClassName={resultClasses} />
          ) : needsCheck ? (
            <div
              role="group"
              aria-label={text.kinds.check.label}
              className={`flex flex-col max-md:pl-6 ${choicesPlace}`}
            >
              {/* As the label over a result, but always there: nothing has been decided yet. The first wording follows
                  as close as the text of a row follows its time. It starts where their ground does. */}
              <span
                className={`flex items-center h-[26px] -ml-6 ${lineBefore ? 'min-[480px]:self-end min-[480px]:pb-1.5' : ''}`}
              >
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-px text-l7 font-medium whitespace-nowrap ${MARKS.check.tint}`}
                >
                  <ChoicesIcon className="w-2.5 h-2.5 flex-shrink-0" />
                  {text.choices.other}
                </span>
              </span>
              <div className="-mt-[3px] flex flex-col gap-1.5">
                {choices.map((choice, index) =>
                  editText !== null && choice.text === editedWording ? (
                    <div key={choice.text} className="relative pt-[3px]">
                      {/* The invisible letter gives the number the same baseline as beside a wording. */}
                      <span aria-hidden="true" className="absolute -left-[19px] flex items-baseline">
                        <kbd className={numberClasses}>{index + 1}</kbd>
                        <span className="invisible w-0 line-text text-sm sm:text-base">0</span>
                      </span>
                      <LineEditor cue={cue} value={editText} timesSlot={timesSlot} textClassName={resultClasses} />
                    </div>
                  ) : (
                    <ChoiceBox
                      key={choice.text}
                      choice={choice}
                      number={index + 1}
                      hasKey={isListed}
                      isOnGrey={isActive}
                      // Another choice would throw away what is being typed.
                      disabled={isEditing}
                      onChoose={() => choose(cue, choice)}
                      onEdit={() => leaveEdit(cue.id, choice.text)}
                    >
                      {hasMarks ? <ChoiceText segments={markWords(compare(base, choice.text))} /> : choice.text}
                    </ChoiceBox>
                  ),
                )}
              </div>
            </div>
          ) : (
            <div className="min-w-0 flex flex-col items-start gap-1">
              {/* Double-click is a shortcut; the pencil button does the same for keyboard and touch. */}
              <div
                onDoubleClick={() => !cue.deleted && !isEmpty && startEdit()}
                className={`${resultClasses} ${isWaiting && !isEmpty ? 'opacity-50' : ''}`}
              >
                {cue.deleted || isKept ? null : typing === 'now' ? (
                  // The whole text keeps the place, so the lines below do not jump.
                  <span className="relative block">
                    <span className="opacity-0">{now}</span>
                    <span aria-hidden="true" className="absolute inset-0">
                      <TypewriterText text={now} speed={speed} onComplete={() => typed(cue.id)} />
                    </span>
                  </span>
                ) : isBar && isWaiting && isWorkedOn ? null : isBar ? (
                  <>
                    <span className="sr-only">{text.unprocessed}</span>
                    <span
                      aria-hidden="true"
                      className="hidden min-[480px]:block my-2 h-2 w-24 rounded-full bg-slate-200 dark:bg-slate-800"
                    />
                  </>
                ) : isEmpty ? (
                  <span className="font-normal text-slate-600 dark:text-slate-400">
                    {isWaiting
                      ? isTranslation
                        ? text.waiting
                        : text.waitingProofread
                      : isTranslation
                        ? text.untranslated
                        : text.unproofread}
                  </span>
                ) : hasMarks ? (
                  <>
                    <span className={isMerged ? 'hidden min-[480px]:inline' : undefined}>
                      <MarkedText segments={segments} side="after" only={only} />
                    </span>
                    {isMerged && (
                      <span className="min-[480px]:hidden">
                        <MergedText segments={segments} only={only} />
                      </span>
                    )}
                  </>
                ) : (
                  now
                )}
                <span className="[&>*]:mr-2 [&>*]:align-middle">
                  {now && !cue.deleted && !isKept && !isBar && ' '}
                  {status}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Leaving a form gives the focus back to a line. After a click that is no reason to keep the buttons on screen. */}
      <div
        className={`flex-shrink-0 self-start -my-0.5 min-w-[--actions] flex items-center justify-end gap-1 transition-opacity ${
          isEditing
            ? ''
            : 'sm:[@media(hover:hover)]:opacity-0 group-hover:opacity-100 [[data-input-modality=keyboard]_.group:focus-within_&]:opacity-100'
        }`}
      >
        {canRevert && (
          <IconButton
            label={cue.deleted ? text.actionRestore : text.undo}
            onClick={() => updateCues([cue.id], revertCue)}
            className={actionClasses}
          >
            <UndoIcon className="w-3 h-3 m-0.5" />
          </IconButton>
        )}
        {isAdded && (
          <IconButton
            label={text.removeAdded}
            // If the server refuses, the line stays in the list, which says so.
            onClick={() => void removeLine(cue.id).catch(() => {})}
            className={actionClasses}
          >
            <TrashIcon className="w-3 h-3 m-0.5" />
          </IconButton>
        )}
        {undone.length > 0 && (
          <IconButton
            label={text.actionRestore}
            onClick={() => updateCues([cue.id], reapplyCue)}
            className={actionClasses}
          >
            <RestoreIcon className="w-3 h-3 m-0.5" />
          </IconButton>
        )}
        {/* Each choice has a pencil of its own, which says what the change starts from. */}
        {!cue.deleted && !needsCheck && (
          <IconButton
            label={text.actionEdit}
            title={isEditing ? `${text.cancelBtn} (Esc)` : `${text.actionEdit} (E)`}
            aria-pressed={isEditing}
            onClick={() => (isEditing ? settle(cue.id, editorActions().cancelEdit) : startEdit())}
            className={`${actionClasses} ${isEditing ? 'bg-slate-200 dark:bg-slate-700' : ''}`}
          >
            <PencilIcon className="w-3 h-3 m-0.5" />
          </IconButton>
        )}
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
    </div>
  );
});

ReviewRow.displayName = 'ReviewRow';
