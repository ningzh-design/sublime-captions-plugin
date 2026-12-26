import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightIcon, ChevronDownIcon, RestartIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { getInputModality } from '../components/ui/inputModality';
import { currentText, hasTranslation } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { countChanges, isFresh, isUnprocessed } from '../src/changes';
import type { RunOptions, SaveRequest } from '../src/messages';
import { versionName, versionsOf } from '../src/versions';
import { saveRunOptions } from './preferences';
import { Fold } from './Fold';
import { SaveQuestion } from './SaveQuestion';
import { useSmoothWidth } from './SmoothButton';
import { cancelButton, labelClasses, noteOf, planRun, planSelection, StartForm } from './StartForm';
import { nextGroup } from './selection';
import { useEditorStore } from './store';
import { setSwitching, useSwitching } from './switching';
import { askThenStart, controlRun, hasUnsavedWork, startRun, switchTask, useConnection } from './sync';
import { LANGUAGE_NAMES, useLanguage, useText } from './text';
import { usePresence } from './usePresence';
import { useSelectionName } from './useSelectionName';

const RADIUS = 7;
const LENGTH = 2 * Math.PI * RADIUS;

export type StartOutcome =
  { queued: number } | { asked: true } | { saved: true } | { error: string } | { failed: string };

/** What the lines say, to tell whether anything has changed. */
const textOf = (cues: Cue[]) => JSON.stringify(cues.map((cue) => [cue.id, cue.deleted, currentText(cue)]));

interface RunProgressProps {
  done: number;
  total: number;
  /** Lines are waiting for the AI, or it was stopped before them. */
  isUnfinished: boolean;
  isTranslation: boolean;
  /** Set when the run is only for some lines, selected here or named in the chat. */
  lineCount?: number;
  /** Nothing was done with this file yet, so the menu is open from the start. */
  isNew: boolean;
  /** The settings of the run while it is on, otherwise those for the next one. */
  options: RunOptions;
  onOptions: (options: RunOptions) => void;
  /**
   * Tells how a start went: how many lines wait for the AI now, that it asks in the chat first, that instructions were
   * kept without a start, or what went wrong. `failed` is a whole sentence.
   */
  onStarted: (result: StartOutcome, isSelection: boolean) => void;
  /** Writes a file, and says what went wrong, if anything did. */
  onSave: (request: SaveRequest) => Promise<string | undefined>;
  /** The lines in the list, to go to those that are selected. */
  shownIds: number[];
  onJump: (id: number) => void;
}

/**
 * How far the AI has come, with one button that starts, stops and continues it. In the toolbar, so it takes no height of
 * its own. Its menu has the settings, so it is there before and after a run too. While lines are selected, the button is
 * for these and says so.
 */
export const RunProgress: React.FC<RunProgressProps> = ({
  done,
  total,
  isUnfinished,
  isTranslation,
  lineCount,
  isNew,
  options,
  onOptions,
  onStarted,
  onSave,
  shownIds,
  onJump,
}) => {
  const text = useText();
  const { online, isPaused, resuming, canAsk } = useConnection();
  const isStopped = useConnection((state) => state.stopped.size > 0);
  const isWorking = isUnfinished && online && !isStopped && !isPaused && !resuming;
  const isRunning = isUnfinished && !isStopped;
  const cues = useEditorStore((state) => state.cues);
  const fileName = useEditorStore((state) => state.document!.fileName);
  const [isOpen, setIsOpen] = useState(isNew);
  const isShown = usePresence(isOpen);
  /** Other choices were made after a stop, so the arrow starts with those instead of going on. */
  const [isChanged, setIsChanged] = useState(false);
  const [isSending, setIsSending] = useState(false);
  /** Doing everything again replaces results, so its button asks before it starts. */
  const [isAsking, setIsAsking] = useState(false);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const isSelection = selectedIds.size > 0;
  /** What was selected when a run for some lines began. After a stop it goes on, unless it is something else now. */
  const [runIds, setRunIds] = useState(lineCount === undefined ? null : selectedIds);
  const plan = useMemo(
    () => (isSelection ? planSelection(cues, options, selectedIds) : planRun(cues, options)),
    [cues, options, isSelection, selectedIds],
  );
  /** Of the lines that are done, so that it fits the number in the button: deleted ones are left out. */
  const selectionName = useSelectionName(plan.selected?.ids ?? selectedIds);
  /** Some lines are done and some are left: the arrow goes on with those, and the small button does all again. */
  const canRedo = !isRunning && plan.isChoice;
  const canContinue = isStopped && !isChanged && (!isSelection || selectedIds === runIds);
  /** Otherwise the button would only do everything again, so it steps back behind the save button. */
  const hasWork = canContinue || plan.left > 0;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const redoRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onOutside = (event: Event) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // The question closes first, then the menu.
      if (isAsking && redoRef.current) {
        setIsAsking(false);
        redoRef.current.focus();
        return;
      }
      setIsOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('focusin', onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('focusin', onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, isAsking]);

  useEffect(() => {
    if (!isRunning) return;
    setIsChanged(false);
    setRunIds(lineCount === undefined ? null : useEditorStore.getState().selectedIds);
  }, [isRunning, lineCount]);

  useEffect(() => {
    // Not before the menu has gone, so it does not change while it fades out.
    if (!isShown || !canRedo) setIsAsking(false);
  }, [isShown, canRedo]);

  /** Goes to the selected lines, and with each press on to the next group of them. */
  const jumpedTo = useRef<number | null>(null);
  const canJump = useMemo(() => shownIds.some((id) => selectedIds.has(id)), [shownIds, selectedIds]);
  /** Of the lines the arrow is for, so that it fits the number beside the title. */
  const hiddenCount = useMemo(() => {
    const shown = new Set(shownIds);
    return [...(plan.selected?.ids ?? [])].filter((id) => !shown.has(id)).length;
  }, [plan, shownIds]);
  const jump = () => {
    const next = nextGroup(shownIds, selectedIds, jumpedTo.current);
    if (next === undefined) return;
    jumpedTo.current = next;
    // In a narrow window the menu covers the lines.
    if (matchMedia('(max-width: 639px)').matches) {
      setIsOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
    onJump(next);
  };

  /** The other task, which the user has picked and is asked about. It stays while the question fades out. */
  const [switchTo, setSwitchTo] = useState<RunOptions>(options);
  const [isSwitching, setIsSwitching] = useState(false);
  /** What the user chose to go on with without a file. Going back and forth does not ask again. */
  const settled = useRef<{ task: string; text: string }>(null);
  const isSettled = () =>
    settled.current?.text === textOf(cues) &&
    (settled.current.task === options.processingMode || cues.every((cue) => cue.deleted || isUnprocessed(cue)));
  const backupName = ({ processingMode }: RunOptions) => {
    // The proofread translation is saved under the plain name later, so this file gets another one and stays.
    const isBeforeProofread =
      processingMode === 'optimize' &&
      cues.some((cue) => !cue.deleted && hasTranslation(cue)) &&
      !versionsOf(cues).includes('unproofread');
    return versionName(fileName, cues, isBeforeProofread ? 'unproofread' : 'current');
  };
  const isBusy = useRef(false);
  const change = async (next: RunOptions) => {
    if (isBusy.current) return;
    // With nothing done yet, the task is only a choice for the first run.
    if (next.processingMode !== options.processingMode && !useEditorStore.getState().cues.every(isFresh)) {
      isBusy.current = true;
      const error = await switchTask(next.processingMode);
      isBusy.current = false;
      if (error) return onStarted({ failed: text.switchFailed.replace('{error}', error) }, false);
      // A run that was stopped before the switch may be back, and can go on.
      setIsChanged(false);
    } else setIsChanged(true);
    onOptions(next);
  };
  const { choice } = useSwitching();
  const [problem, setProblem] = useState<string>();
  const openCount = countChanges(cues).check ?? 0;
  const changeOrAsk = async (next: RunOptions) => {
    if (isBusy.current) return;
    if (next.processingMode === options.processingMode || !hasUnsavedWork() || isSettled()) return change(next);
    // Questions that are still open would be gone without a word.
    if (choice === 'skip' && openCount === 0) return change(next);
    let failed: string | undefined;
    if (choice === 'save' && openCount === 0) {
      isBusy.current = true;
      failed = await onSave({ name: backupName(next), isBackup: true });
      isBusy.current = false;
      if (!failed) return change(next);
    }
    setProblem(failed);
    setSwitchTo(next);
    setIsSwitching(true);
  };
  const endSwitching = async (isConfirmed: boolean) => {
    setIsSwitching(false);
    if (isConfirmed) {
      settled.current = { task: options.processingMode, text: textOf(useEditorStore.getState().cues) };
      await change(switchTo);
    }
    // The dialog gives the focus back to the task that was pressed, which is not the chosen one after a cancel.
    requestAnimationFrame(() =>
      panelRef.current?.querySelector<HTMLElement>('input:checked')?.focus({ preventScroll: true }),
    );
  };
  const isToTranslation = switchTo.processingMode === 'translate';
  const question = {
    title: isToTranslation ? text.switchToTranslate : text.switchToProofread,
    notes: [text.switchNote, ...(openCount > 0 ? [text.switchOpen.replace('{count}', String(openCount))] : [])],
    request: { name: backupName(switchTo) },
  };

  const start = async (redo = plan.redo) => {
    const { selected } = plan;
    if (selected?.ids.size === 0) return onStarted({ queued: 0 }, true);
    setIsSending(true);
    const result = await startRun({ ...options, redo, lineIds: selected ? [...selected.ids] : undefined });
    setIsSending(false);
    if ('queued' in result) {
      saveRunOptions(options);
      setIsOpen(false);
    }
    onStarted(result, isSelection);
  };

  const ask = async () => {
    const { selected } = plan;
    if (selected?.ids.size === 0) return onStarted({ queued: 0 }, true);
    const note =
      (plan.redo || plan.isOtherLanguage || selected) && noteOf(plan, options.processingMode === 'translate', text);
    // It goes on in the chat, so the menu is no longer needed.
    setIsOpen(false);
    triggerRef.current?.focus();
    const result = await askThenStart(
      { ...options, redo: plan.redo, lineIds: selected ? [...selected.ids] : undefined },
      {
        language: LANGUAGE_NAMES[useLanguage.getState().lang],
        message: note ? `${text.askMessage} ${note}` : text.askMessage,
        instructions: { title: text.instructions, description: text.instructionsExample },
        then: { title: text.thenTitle, start: text.saveAndStart, save: text.saveOnly },
      },
    );
    if ('cancelled' in result) return;
    if ('queued' in result) saveRunOptions(options);
    onStarted('unavailable' in result ? { failed: text.askFailed } : result, isSelection);
  };

  const act = (event: React.MouseEvent) => {
    // The second click of a double click would stop what the first one started.
    if (isSending || event.detail > 1) return;
    if (isRunning) void controlRun('stop');
    else if (canContinue) void controlRun('continue');
    // Everything has a result, or the user wrote some of it: say in the menu that it would be replaced. The arrow there
    // does it.
    else if ((plan.redo || plan.isOtherLanguage || plan.selected?.mayLose) && !isOpen) toggle();
    else void start();
  };

  const toggle = () => {
    setIsOpen(!isOpen);
    if (!isOpen) {
      requestAnimationFrame(() => {
        const panel = panelRef.current;
        // While a run is on, the choices are off, so there is none to go to. After a click none is marked either: the next
        // key, such as Shift for a screenshot, would draw a ring around it.
        const isByKeyboard = getInputModality() === 'keyboard';
        const first = isRunning || !isByKeyboard ? null : panel?.querySelector<HTMLElement>('input:checked');
        (first ?? panel)?.focus({ preventScroll: true });
      });
    }
  };

  const label = isStopped
    ? text.stopped
    : isPaused || resuming
      ? text.waitingForAi
      : isTranslation
        ? text.translatingNow
        : text.proofreadingNow;
  const processed = text.processed.replace('{done}', String(done)).replace('{total}', String(total));

  /** The task, also after a stop: the ring and the arrow say that it can go on. The numbers are under the file name. */
  const startsTranslation = isRunning || canContinue ? isTranslation : options.processingMode === 'translate';
  const task = text[startsTranslation ? 'translate' : 'proofreadTask'];
  const count = plan.selected?.ids.size;
  const isCounted = !isRunning && count !== undefined && !canContinue;
  /** All of it, for a screen reader and the tooltip. */
  const name = isRunning
    ? label
    : isCounted
      ? text[count === 1 ? 'runLine' : 'runLines'].replace('{task}', task).replace('{count}', String(count))
      : task;
  /** What shows is only the task, and a number: whole phrases would make the button too wide in some languages. That a
      run is on is said by the ring and the red button. */
  const shortName = isRunning && (isPaused || resuming) ? text.waitingShort : task;

  // The ring comes and goes too.
  useSmoothWidth(pillRef, `${shortName} ${isCounted ? count : ''} ${isUnfinished}`);

  const startLabel = options.processingMode === 'translate' ? text.startTranslating : text.startProofreading;
  const actionLabel = isRunning
    ? text.stopRun
    : canContinue
      ? text.continueRun
      : isSelection
        ? `${startLabel} · ${selectionName}`
        : startLabel;

  return (
    <div ref={rootRef} className="relative max-[579px]:order-last max-[579px]:ml-auto flex-shrink-0 lg:flex-grow">
      {/* The save button above takes this width in a wide window. With less room, the arrow down stands under the button
          above it, 48px from the end (38px on a phone), and the text under the one before: 162px hold the name of a
          task in every language. What is longer makes the button wider to the left only. */}
      <div
        ref={pillRef}
        className="h-9 min-w-[8.5rem] min-[480px]:min-w-[162px] lg:min-w-[9.5rem] flex items-center rounded-full bg-white dark:bg-slate-700 shadow-sm text-l5 sm:text-l3 text-slate-700 dark:text-slate-200 whitespace-nowrap"
      >
        {isUnfinished && (
          <span
            role="progressbar"
            aria-label={text.progress}
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-valuetext={`${label}, ${processed}`}
            className="sr-only"
          />
        )}
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          title={isUnfinished ? `${label} · ${processed}` : isCounted ? `${task} · ${selectionName}` : text.startTitle}
          onClick={toggle}
          // In a wide window the text and its arrow stay together in the middle.
          className={`h-9 ${isUnfinished ? 'px-2' : 'px-3'} max-lg:pr-6 max-[479px]:pr-3.5 min-w-0 overflow-hidden flex-grow flex items-center justify-center gap-1.5 rounded-full font-medium hover:bg-slate-100 dark:hover:bg-slate-600 transition-colors ${isOpen ? 'bg-slate-100 dark:bg-slate-600' : ''}`}
        >
          {/* Only for a run that is on or was stopped: a full ring from the last one would say that the file is done. */}
          {isUnfinished && (
            <svg
              aria-hidden="true"
              viewBox="0 0 18 18"
              fill="none"
              strokeWidth="2.5"
              className="flex-shrink-0 w-[18px] h-[18px] -rotate-90"
            >
              <circle cx="9" cy="9" r={RADIUS} className="stroke-slate-300 dark:stroke-slate-500" />
              <circle
                cx="9"
                cy="9"
                r={RADIUS}
                strokeDasharray={`${total > 0 ? (done / total) * LENGTH : 0} ${LENGTH}`}
                className={`transition-[stroke-dasharray] duration-300 ease-out ${isWorking ? 'stroke-primary-600 dark:stroke-primary-500' : 'stroke-slate-500 dark:stroke-slate-300'}`}
              />
              {isWorking && (
                <circle
                  cx="9"
                  cy="9"
                  r={RADIUS}
                  strokeLinecap="round"
                  strokeDasharray={`4 ${LENGTH}`}
                  className="origin-center animate-spin [animation-duration:2.5s] motion-reduce:hidden stroke-primary-400 dark:stroke-primary-300"
                />
              )}
            </svg>
          )}
          {/* Cut while the width moves, so the buttons at the end stay in the shape. */}
          <span className="sr-only">{name}</span>
          <span aria-hidden="true" data-name className="min-w-0 max-lg:flex-auto max-lg:text-center overflow-hidden">
            {shortName}
            {isCounted && <span className="tabular-nums text-slate-500 dark:text-slate-400"> {count}</span>}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={`w-3 h-3 flex-shrink-0 opacity-80 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
          />
        </button>
        {/* One button for all, so the keyboard focus stays on it. It fills the round end of the shape. */}
        <button
          type="button"
          disabled={!online}
          onClick={act}
          title={actionLabel}
          className={`relative flex-shrink-0 w-9 h-9 rounded-full transition-colors duration-200 disabled:opacity-50 ${
            isRunning
              ? 'bg-red-50 dark:bg-red-900/30 hover:bg-red-100 dark:hover:bg-red-900/50'
              : hasWork
                ? 'bg-primary-500 hover:bg-primary-600 text-white'
                : 'bg-primary-100 dark:bg-primary-500/20 hover:bg-primary-200 dark:hover:bg-primary-500/30 text-primary-700 dark:text-primary-400'
          }`}
        >
          {/* An arrow, not a triangle: that one plays the video. */}
          {[
            { isOn: isRunning, icon: <span className="w-3 h-3 rounded-sm bg-red-500 dark:bg-red-400" /> },
            { isOn: !isRunning, icon: <ArrowRightIcon className="w-4 h-4" /> },
          ].map(({ isOn, icon }, index) => (
            <span
              key={index}
              aria-hidden="true"
              className={`absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-200 ease-out ${isOn ? '' : 'opacity-0 scale-50'}`}
            >
              {icon}
            </span>
          ))}
          <span className="sr-only">{actionLabel}</span>
        </button>
        <span role="status" className="sr-only">
          {isStopped && text.stopped}
        </span>
      </div>
      {isShown && (
        <div
          ref={panelRef}
          inert={!isOpen}
          role="dialog"
          aria-labelledby="start-title"
          aria-describedby="start-scope"
          tabIndex={-1}
          className="appear origin-top-right absolute top-full right-0 mt-2 z-50 w-[min(22rem,calc(100vw-2rem))] max-h-[calc(100dvh-9rem)] overflow-y-auto custom-scrollbar p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-xl outline-none"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 id="start-title" className="min-w-0 mr-auto text-l3 font-semibold text-slate-900 dark:text-slate-100">
              {text.startTitle}
            </h2>
            {/* Which lines the arrow is for. The line below says it when only some are left. */}
            {!isRunning && isSelection && (
              <button
                id="start-scope"
                type="button"
                disabled={!canJump}
                title={text.selectedTitle}
                onClick={jump}
                className="flex-shrink-0 -my-1 -mr-2.5 px-2.5 py-1 rounded-full text-l5 font-medium tabular-nums text-primary-700 dark:text-primary-400 enabled:hover:bg-primary-50 dark:enabled:hover:bg-primary-500/20 transition-colors"
              >
                {selectionName}
              </button>
            )}
            {!isRunning && !isSelection && !isUnfinished && !canRedo && (
              <p id="start-scope" className="flex-shrink-0 text-l5 font-medium text-slate-500 dark:text-slate-400">
                {text.selectedAll}
              </p>
            )}
            {canRedo && (
              <IconButton
                ref={redoRef}
                label={text.scopeAll}
                aria-expanded={isAsking}
                onClick={() => setIsAsking(!isAsking)}
                className={`flex-shrink-0 -my-1.5 -mr-1.5 w-9 h-9 flex items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100 transition-colors ${
                  isAsking
                    ? 'bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-100'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <RestartIcon className="w-4 h-4" />
              </IconButton>
            )}
          </div>
          {(isUnfinished || canRedo) && (
            <p className="mt-1 text-l5 text-slate-600 dark:text-slate-300 tabular-nums">
              {[
                ...(isUnfinished ? [label, processed] : []),
                ...(canRedo ? [text.linesLeft.replace('{count}', String(plan.left))] : []),
              ].join(' · ')}
              {isUnfinished && lineCount !== undefined && ` ${text.runPartial}`}
            </p>
          )}
          <Fold isOpen={canRedo && isAsking}>
            <div
              role="alertdialog"
              aria-label={text.scopeAll}
              className="mt-3 p-3 flex flex-col gap-2 rounded-xl bg-slate-50 dark:bg-slate-900 text-left text-l5"
            >
              <p className={labelClasses}>
                <span className="font-medium text-slate-900 dark:text-slate-100">{text.redoAsk}</span> {text.redoNote}
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  // Focus follows the user's press on the button that opened this.
                  // eslint-disable-next-line jsx-a11y/no-autofocus
                  autoFocus
                  onClick={() => {
                    setIsAsking(false);
                    redoRef.current?.focus();
                  }}
                  className={cancelButton}
                >
                  {text.cancelBtn}
                </button>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => void start(true)}
                  className="flex-shrink-0 h-9 px-4 rounded-full font-medium bg-slate-700 hover:bg-slate-800 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 transition-colors disabled:opacity-50"
                >
                  {text.redoYes}
                </button>
              </div>
            </div>
          </Fold>
          <div className="mt-3">
            <StartForm
              options={options}
              onChange={(next) => void changeOrAsk(next)}
              plan={plan}
              hiddenCount={hiddenCount}
              isRunning={isRunning}
              onAsk={canAsk && online ? () => void ask() : undefined}
            />
          </div>
        </div>
      )}
      {/* Outside the menu, which cuts what is larger, but within the root: a press in the question leaves the menu open. */}
      <SaveQuestion
        isOpen={isSwitching}
        {...question}
        problem={problem}
        onRemember={choice === 'ask' ? setSwitching : undefined}
        skipLabel={text.switchOnly}
        saveLabel={text.switchSave}
        onSave={onSave}
        onCancel={() => void endSwitching(false)}
        onContinue={() => void endSwitching(true)}
      />
    </div>
  );
};
