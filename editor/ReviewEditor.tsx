import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon } from '../components/ui/Icons';
import { baseText, currentText } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { defaultTargetLanguage } from '../features/session/initialContext';
import type { RunOptions, SaveRequest } from '../src/messages';
import type { RunContext } from '../src/session';
import { editorActions, useEditorStore } from './store';
import { SmartFileName } from '../features/workspace/components/SmartFileName';
import { useCueSelection } from '../features/workspace/hooks/useCueSelection';
import { toggleSelection } from '../features/workspace/selection';
import {
  changeOf,
  countChanges,
  hasNoResult,
  isAsInFile,
  isEditKind,
  isLineDone,
  isResult,
  isUnprocessed,
  isWithoutOriginal,
  labelOf,
  reapplyCue,
  redoKind,
  undoKind,
  type ReviewCue,
} from '../src/changes';
import { AppPanel } from './AppPanel';
import { BrowserSwitch, useMoveMessage } from './BrowserSwitch';
import { InsertRow } from './InsertRow';
import { ReviewFilters, isView, type Filter } from './ReviewFilters';
import { PreviewRow } from './PreviewRow';
import { ReviewRow, type RowSelectionHandlers } from './ReviewRow';
import { RunProgress, type StartOutcome } from './RunProgress';
import { SaveButton } from './SaveButton';
import { SearchField } from './SearchField';
import { SelectMenu } from './SelectMenu';
import { goTo, handleReviewKey, leaveEdit, pointOut, startInsert, undoDecision, useReview } from './review';
import { savedRunOptions } from './preferences';
import {
  chooseVideo,
  lineAtVideo,
  pauseVideo,
  playerView,
  restorePlayer,
  startReview,
  stopReview,
  usePlayer,
} from './player';
import { reportView, saveFile, undoRestart, unsentLines, updateCues, useConnection } from './sync';
import { useLanguage, useText } from './text';
import { SmoothButton } from './SmoothButton';
import { finishTyping, useTyping } from './typing';
import { OpenButton } from './OpenFile';
import { MARKS } from './marks';
import { Strip, StripRow, useSteadyList, type Tone } from './Strip';
import { FollowIcon } from './icons';
import { VideoMenu } from './VideoMenu';
import { VideoWindow } from './VideoWindow';
import { arrivingView, scrollToLine, setArriving, setDescribe, topLine } from './view';
import { usePresence } from './usePresence';
import { useReturnToProgress } from './useReturnToProgress';
import { useSelectionName } from './useSelectionName';

const barButton =
  'flex-shrink-0 px-4 py-1.5 rounded-full border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors';
const UNDO_KEYS = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';

const NOTICE_MS = 6000;

/** One function for every row, as rows are memoized. */
const insertBelow = (cue: ReviewCue) => startInsert(cue);

/** Decisions that can still be undone after a move to another browser. */
const MAX_DECISIONS = 20;

/** Lines a message names before it leaves the rest out. */
const MAX_NAMED_LINES = 8;

interface Notice {
  tone: Tone;
  /** Goes away by itself, as there is nothing to act on. */
  isBrief?: boolean;
  message: string;
  /** The user has started over, and the message offers to take that back. */
  isRestart?: boolean;
}

/** The browser may refuse the clipboard inside another app; the older way still works there. */
async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const area = window.document.createElement('textarea');
    area.value = value;
    window.document.body.append(area);
    area.select();
    window.document.execCommand('copy');
    area.remove();
  }
}

interface FollowButtonProps {
  isOpen: boolean;
  onClick: () => void;
}

/**
 * Takes the list back to the line the AI is at. There only after the user has looked at something else, until they are
 * back at that line, by this button or by scrolling. So it is where they look: over the end of the list and in its middle, which is not that of the window while the list makes room for
 * the video.
 */
const FollowButton: React.FC<FollowButtonProps> = ({ isOpen, onClick }) => {
  const text = useText();
  const isShown = usePresence(isOpen);
  return (
    isShown && (
      <div className="absolute left-0 right-[max(0px,min(var(--reserved),100vw-26rem))] bottom-4 z-30 px-4 flex justify-center pointer-events-none">
        <button
          type="button"
          inert={!isOpen}
          onClick={onClick}
          className="appear [--appear-from:0.5rem] pointer-events-auto h-9 px-4 inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 shadow-xl text-l3 font-medium whitespace-nowrap text-slate-700 dark:text-slate-200"
        >
          <FollowIcon className="w-4 h-4" />
          {text.follow}
        </button>
      </div>
    )
  );
};

/** Says that the AI works, wherever the list is scrolled to. The progress button has it in words. */
const WorkingEdge: React.FC<{ isOn: boolean }> = ({ isOn }) =>
  usePresence(isOn) && (
    <div aria-hidden="true" inert={!isOn} className="working-edge">
      <span />
    </div>
  );

export const ReviewEditor: React.FC = () => {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const context = useEditorStore((state) => state.context);
  const isTranslation = context.processingMode === 'translate';
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const online = useConnection((state) => state.online);
  const saved = useConnection((state) => state.saved);
  const session = useConnection((state) => state.session);
  const openError = useConnection((state) => state.openError);
  const carried = useConnection((state) => state.carried);
  const left = useConnection((state) => state.left);
  const canUndoRestart = useConnection((state) => state.canUndoRestart);
  /** What another browser showed, when the editor has just moved here. */
  const [restored] = useState(arrivingView);
  const [filter, setFilter] = useState<Filter>((restored?.filter as Filter) ?? 'all');
  /** Only the original. Nothing can be changed there. */
  const isSource = filter === 'source';
  /** One text per line, without marks: what is saved, or what the file has. */
  const isPreview = filter === 'preview' || isSource;
  const [query, setQuery] = useState(restored?.query ?? '');
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  // Kept here, as the menu that shows them closes.
  const [runOptions, setRunOptions] = useState(() => restored?.runOptions ?? initialOptions(context, cues));
  const scrollRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  useSteadyList(messagesRef, scrollRef);

  const hasMedia = usePlayer((state) => state.media !== null);
  const fileName = useEditorStore((state) => state.document?.fileName ?? '');
  const isVideoOpen = usePlayer((state) => state.isOpen);
  const isReviewing = usePlayer((state) => state.isReviewing);
  const reserved = usePlayer((state) => state.reserved);

  // While the video runs, the list keeps up with it, unless a line is being edited.
  useEffect(
    () =>
      usePlayer.subscribe(({ activeId, isPlaying, isSingleLine }, previous) => {
        if (activeId === null || activeId === previous.activeId || !isPlaying || isSingleLine) return;
        if (useEditorStore.getState().editing) return;
        const row = scrollRef.current?.querySelector(`[data-cue-id="${activeId}"]`);
        row?.scrollIntoView({ block: 'nearest' });
      }),
    [],
  );

  // Decisions on the previous file cannot be undone in this one.
  useEffect(
    () => useReview.setState({ currentId: restored?.currentId ?? null, history: restored?.decisions ?? [] }),
    [restored],
  );
  useEffect(() => {
    if (openError) setNotice({ tone: 'problem', message: text.openFailed.replace('{error}', openError) });
  }, [openError, text]);
  // What became of this file and the previous one when it was opened, in one message.
  useEffect(() => {
    if (!carried && !left && !canUndoRestart) return;
    const { lines, left: waiting, lost } = carried ?? { lines: 0, left: 0, lost: [] };
    const named = lost.slice(0, MAX_NAMED_LINES).map(({ label, text: line }) => `#${label} ${line}`);
    const message = [
      ...(canUndoRestart ? [text.restarted] : []),
      ...(carried ? [text.carried.replace('{count}', String(lines))] : []),
      ...(waiting > 0 ? [text.carriedLeft.replace('{count}', String(waiting))] : []),
      ...(lost.length > 0
        ? [
            text.carriedLost
              .replace('{count}', String(lost.length))
              .replace('{lines}', named.join(' / ') + (lost.length > MAX_NAMED_LINES ? '…' : '')),
          ]
        : []),
      ...(left ? [text.openKept.replace('{name}', left)] : []),
    ].join(' ');
    setNotice({ tone: 'about', isBrief: !carried && !canUndoRestart, message, isRestart: canUndoRestart });
    useConnection.setState({ carried: null, left: null, canUndoRestart: false });
  }, [carried, left, canUndoRestart, text]);
  // Once something is done with the file, starting over cannot be taken back.
  const isUntouchedFile = cues.every(isAsInFile);
  useEffect(() => {
    if (!isUntouchedFile) setNotice((current) => (current?.isRestart ? null : current));
  }, [isUntouchedFile]);
  const takeBack = () => undoRestart().catch((error: Error) => setNotice({ tone: 'problem', message: error.message }));

  const counts = useMemo(() => countChanges(cues), [cues]);
  const { changedCount, undoneCount } = useMemo(() => {
    const changes = cues.map(changeOf);
    return {
      changedCount: cues.filter((cue, index) => {
        const { kind, reverted } = changes[index];
        return kind && !reverted && (kind !== 'check' || isTranslation || isAltered(cue));
      }).length,
      undoneCount: changes.filter(({ undone }) => undone.length > 0).length,
    };
  }, [cues, isTranslation]);
  const stopped = useConnection((state) => state.stopped);
  const pendingCount = cues.filter((cue) => cue.revision.status === 'queued').length;
  /** Lines without a result: the AI still has them to do, or was stopped before them. */
  const leftCount = pendingCount || stopped.size;
  // Of this run: the lines it was given, or every line with or without a result.
  // A run on the whole file counts lines the user did by hand as done, so it agrees with the line under the file name.
  const runCount = context.lineCount ?? cues.filter((cue) => !cue.deleted).length;
  const processedCount = Math.max(0, runCount - leftCount);
  const hasStarted = pendingCount > 0 || cues.some(isResult);

  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    // What is saved: no deleted lines, and nothing is found by a text that is not there.
    if (filter === 'source')
      return cues.filter(
        (cue: ReviewCue) =>
          !isWithoutOriginal(cue) && `#${labelOf(cue)} ${cue.start}\n${baseText(cue)}`.toLowerCase().includes(wanted),
      );
    if (filter === 'preview')
      return cues.filter(
        (cue) => !cue.deleted && `#${labelOf(cue)} ${cue.start}\n${currentText(cue)}`.toLowerCase().includes(wanted),
      );
    return cues.filter((cue) => {
      const { kinds, undone } = changeOf(cue);
      // Undone lines stay in these lists, though they do not count: what was just undone must not vanish.
      if (filter === 'changed' && kinds.length === 0) return false;
      // A question about a line that was not changed is under "Needs review".
      if (filter === 'changed' && !isTranslation && kinds[0] === 'check' && !isAltered(cue)) return false;
      if (filter === 'undone' && undone.length === 0) return false;
      if (filter === 'unprocessed') {
        if (cue.deleted || !isUnprocessed(cue)) return false;
      } else if (filter !== 'all' && filter !== 'changed' && filter !== 'undone' && !kinds.includes(filter))
        return false;
      return (
        !wanted || `#${labelOf(cue)} ${cue.start} ${baseText(cue)}\n${currentText(cue)}`.toLowerCase().includes(wanted)
      );
    });
  }, [cues, filter, query, isTranslation]);
  const shownIds = useMemo(() => shown.map((cue) => cue.id), [shown]);
  const isUntouched = !hasStarted && stopped.size === 0;

  // The list keeps up with the AI until the user looks at something else.
  const [isFollowing, setIsFollowing] = useState(restored?.isFollowing ?? true);
  const isRunning = pendingCount > 0;
  const isPaused = useConnection((state) => state.isPaused);
  const moveMessage = useMoveMessage();
  const moving = useConnection((state) => state.moving);
  const hasMoveFailed = moving === 'failed';
  const resuming = useConnection((state) => state.resuming);
  const pauseMessage = resuming === 'unheard' ? text.resumeUnheard : isPaused ? text.paused : text.resumeTold;
  const isWorking = isRunning && online && !isPaused && !resuming;
  const isTyping = useTyping((state) => state.ids.length > 0);
  const canFollow = isRunning && (filter === 'all' || isPreview) && !query;
  useEffect(() => {
    if (!isRunning) setIsFollowing(true);
  }, [isRunning]);
  // Back at the line by hand, the list goes on from there with the next result. It must not jump right after a scroll.
  const isBackByHand = useRef(false);
  useReturnToProgress(scrollRef, canFollow && !isFollowing, () => {
    isBackByHand.current = true;
    setIsFollowing(true);
  });
  useEffect(() => {
    const staysHere = isBackByHand.current;
    isBackByHand.current = false;
    // The list moves on once the lines in view are typed.
    if (staysHere || !canFollow || !isFollowing || isTyping || processedCount === 0) return;
    const { cues: current, editing } = useEditorStore.getState();
    if (editing || usePlayer.getState().isPlaying) return;
    const next = current.find((cue) => cue.revision.status === 'queued');
    scrollRef.current?.querySelector(`[data-cue-id="${next?.id}"]`)?.scrollIntoView({ block: 'center' });
  }, [canFollow, isFollowing, isTyping, processedCount]);
  // Whoever looks for something or edits wants to see the text.
  const isEditing = useEditorStore((state) => state.editing !== null);
  useEffect(finishTyping, [filter, query, isEditing]);
  // The preview does not type, so results that arrive there must not wait for it.
  useEffect(() => {
    if (isPreview && isTyping) finishTyping();
  }, [isPreview, isTyping]);
  // A run from the chat has its own settings, and the next one starts from them. Wishes for a few lines stay with those.
  useEffect(() => {
    if (!isRunning || context.lineCount !== undefined) return;
    const { context: current, cues: lines } = useEditorStore.getState();
    setRunOptions(initialOptions(current, lines));
  }, [isRunning, context.lineCount]);
  // The task was switched, here or in the chat: the text is a new original, and nothing decided before is about it.
  const task = useRef(context.processingMode);
  useEffect(() => {
    if (task.current === context.processingMode) return;
    task.current = context.processingMode;
    setRunOptions((options) => ({ ...options, processingMode: context.processingMode }));
    useReview.setState({ history: [] });
  }, [context.processingMode]);
  const handleStarted = (result: StartOutcome, isSelection: boolean) => {
    if ('failed' in result) return setNotice({ tone: 'problem', message: result.failed });
    if ('error' in result)
      return setNotice({ tone: 'problem', message: text.startFailed.replace('{error}', result.error) });
    if ('asked' in result) return setNotice({ tone: 'chat', isBrief: true, message: text.askedInChat });
    if ('saved' in result) return setNotice({ tone: 'about', isBrief: true, message: text.notesSaved });
    setNotice(result.queued > 0 ? null : { tone: 'about', isBrief: true, message: text.startNothing });
    if (result.queued === 0) return;
    // The list stays where it is for selected lines, unless they are about to leave it.
    if (isSelection && (filter === 'all' || filter === 'preview') && !query) return;
    // The lines that wait are in this list.
    setFilter('all');
    setQuery('');
    setIsFollowing(true);
    const first = isSelection && cues.find((cue) => selectedIds.has(cue.id) && !cue.deleted);
    if (first) requestAnimationFrame(() => jumpTo(first.id));
  };
  const jumpTo = (id: number) =>
    scrollRef.current?.querySelector(`[data-cue-id="${id}"]`)?.scrollIntoView({ block: 'center' });
  const isNew = useMemo(() => cues.every(hasNoResult), [cues]) && isUntouched;
  useEffect(() => {
    const list = scrollRef.current;
    if (!list || !canFollow) return;
    const stop = () => setIsFollowing(false);
    const events = ['wheel', 'pointerdown', 'keydown'] as const;
    events.forEach((name) => list.addEventListener(name, stop, { passive: true }));
    return () => events.forEach((name) => list.removeEventListener(name, stop));
  }, [canFollow]);

  // Deciding: the line in turn, and how far the user has come.
  const isDeciding = filter === 'check';
  const picked = useReview((state) => state.currentId);
  const canUndo = useReview((state) => state.history.length > 0);
  const currentId = isDeciding ? (shown.find((cue) => cue.id === picked) ?? shown[0])?.id : undefined;
  const checkTotal = cues.filter((cue: ReviewCue) => cue.check).length;
  const checkDone = checkTotal - (counts.check ?? 0);
  const neighbours = useMemo(() => {
    if (!isDeciding) return null;
    const kept = cues.filter((cue) => !cue.deleted);
    return new Map(kept.map((cue, index) => [cue.id, [kept[index - 1], kept[index + 1]] as const]));
  }, [cues, isDeciding]);

  // A line the file misses can be added where the list has every line that is saved, in the order of the file.
  const isAss = useEditorStore((state) => state.document?.format === 'ass');
  const canInsert = !isAss && online && (filter === 'all' || filter === 'preview') && !query;
  // Only where the form is, not what is typed into it: that would draw the whole list again with every key.
  const insertAfter = useEditorStore(({ inserting }) =>
    inserting && inserting.id === undefined ? inserting.after : null,
  );
  const changingId = useEditorStore((state) => state.inserting?.id);
  const isAdding = insertAfter !== null;
  // The form may be opened from elsewhere, such as the video window: it must not open out of sight.
  useEffect(() => {
    if (!isAdding || canInsert) return;
    setFilter('all');
    setQuery('');
    // Only when the form opens: the user may still look at another list while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdding]);
  /** The line of the list the form stands below; 0 puts it above the first. */
  const formAfter = useMemo(() => {
    if (insertAfter === null) return null;
    const listedIds = new Set(shownIds);
    if (listedIds.has(insertAfter)) return insertAfter;
    // The line it follows is not in this list, so it goes below the nearest one before that.
    const index = cues.findIndex((cue) => cue.id === insertAfter);
    const above = cues
      .slice(0, index + 1)
      .reverse()
      .find((cue) => listedIds.has(cue.id));
    return above?.id ?? 0;
  }, [insertAfter, shownIds, cues]);

  useEffect(() => useReview.setState({ isList: isDeciding }), [isDeciding]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleReviewKey(event, shown, currentId, !isSource, canInsert);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shown, currentId, isSource, canInsert]);

  // A filter or search can hide the line that is being edited: its text is kept, not left behind unseen.
  const editingId = useEditorStore((state) => state.editing?.id);
  useEffect(() => {
    if (editingId !== undefined && !shownIds.includes(editingId)) leaveEdit();
  }, [editingId, shownIds]);

  // Goes on where the other browser was: selection, unfinished text, video and place in the list.
  useEffect(() => {
    if (!restored) return;
    setArriving(null);
    const { selectedIds: ids, editing, top, video } = restored;
    const known = new Set(useEditorStore.getState().cues.map((cue) => cue.id));
    useEditorStore.setState({
      selectedIds: new Set(ids.filter((id) => known.has(id))),
      editing: editing && known.has(editing.id) ? editing : null,
    });
    if (video?.local && usePlayer.getState().media?.name !== video.local)
      setNotice({ tone: 'about', message: text.localVideoLost.replace('{name}', video.local) });
    else if (video) restorePlayer(video);
    // After the line being edited has scrolled itself into view.
    if (top) requestAnimationFrame(() => scrollRef.current && scrollToLine(scrollRef.current, top));
    // The language does not change what is restored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored]);

  // Another browser can take over at any time, so the server always has what this one shows.
  useEffect(() => {
    setDescribe(() => {
      const { selectedIds: ids, editing } = useEditorStore.getState();
      const { currentId: picked, history } = useReview.getState();
      return {
        filter,
        query,
        isFollowing,
        selectedIds: [...ids],
        editing,
        top: scrollRef.current && topLine(scrollRef.current),
        decisions: history.slice(-MAX_DECISIONS),
        currentId: picked,
        runOptions,
        video: playerView(),
      };
    });
    reportView();
    return () => setDescribe(null);
  }, [filter, query, isFollowing, runOptions]);
  useEffect(() => {
    const list = scrollRef.current;
    list?.addEventListener('scroll', reportView, { passive: true });
    const stops = [
      useEditorStore.subscribe((state, previous) => {
        if (state.selectedIds !== previous.selectedIds || state.editing !== previous.editing) reportView();
      }),
      usePlayer.subscribe(reportView),
      useReview.subscribe(reportView),
    ];
    return () => {
      list?.removeEventListener('scroll', reportView);
      stops.forEach((stop) => stop());
    };
  }, []);

  const { setSelectedIds } = editorActions();
  const drag = useCueSelection({
    displayedIds: shownIds,
    selectedIds,
    setSelectedIds,
    scrollContainerRef: scrollRef,
  });
  // Rows are memoized, so they get handlers that never change and forward to the latest ones.
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const selection = useMemo<RowSelectionHandlers>(
    () => ({
      onDragEnter: (id) => dragRef.current.handleDragEnter(id),
      onToggle: (id) => editorActions().setSelectedIds((previous) => toggleSelection(previous, id)),
      onPointerDown: (event, id, isSelected) => dragRef.current.handleRowPointerDown(event, id, isSelected),
      onPointerMove: (event) => dragRef.current.handlePointerMove(event),
      onPointerUp: (event) => dragRef.current.handlePointerUp(event),
    }),
    [],
  );

  const allSelected = shownIds.length > 0 && shownIds.every((id) => selectedIds.has(id));
  /** Also when what is selected is not in this list: the box says that there is a selection, and clears it. */
  const isPartlySelected = selectedIds.size > 0 && !allSelected;
  const selectAllLabel = selectedIds.size > 0 ? text.actionDeselect : text.btnSelectAll;
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = isPartlySelected;
  }, [isPartlySelected]);

  const show = (next: Filter) => {
    if (next !== 'check') stopReview();
    // The preview reads on where the list was, and back.
    if ((next === 'preview' || next === 'source') !== isPreview || (isPreview && next !== filter))
      return switchTo(next);
    setFilter(next);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  };

  /** Starts at the line that was at the top, or the next one there is. */
  const switchTo = (next: Filter) => {
    const top = scrollRef.current && topLine(scrollRef.current);
    setFilter(next);
    if (!top) return;
    requestAnimationFrame(() => {
      const list = scrollRef.current;
      const rows = [...(list?.querySelectorAll<HTMLElement>('[data-cue-id]') ?? [])];
      const row = rows.find(({ dataset }) => Number(dataset.cueId) >= top.id) ?? rows.at(-1);
      if (list && row) scrollToLine(list, { id: Number(row.dataset.cueId), offset: 0 });
    });
  };
  const decide = useCallback((id: number) => {
    setFilter('check');
    setQuery('');
    goTo(id);
  }, []);

  /** From the video to its line. The video waits there, as the line is what the user wants to work on now. */
  const findLine = async () => {
    const line = lineAtVideo();
    if (!line) return;
    pauseVideo();
    if (document.fullscreenElement) await document.exitFullscreen();
    setIsFollowing(false);
    if (!shownIds.includes(line.id)) {
      stopReview();
      setFilter('all');
      setQuery('');
    }
    pointOut(line.id);
  };

  /** Says what went wrong, if anything did. */
  const save = async (request: SaveRequest): Promise<string | undefined> => {
    setIsSaving(true);
    setNotice(null);
    try {
      const { path, warnings } = await saveFile(request);
      // Saving works at any time, but a file that is not finished should not look finished.
      const { cues: written } = useEditorStore.getState();
      const waiting = written.filter((cue) => cue.revision.status === 'queued').length || stopped.size;
      const open = countChanges(written).check ?? 0;
      // The original and the earlier translation have nothing that is still to be done.
      const isOfResult = request.version !== 'original' && request.version !== 'unproofread';
      const notes = [
        ...(isOfResult && waiting > 0 ? [text.savedPending.replace('{count}', String(waiting))] : []),
        ...(isOfResult && open > 0 ? [text.savedOpen.replace('{count}', String(open))] : []),
        ...warnings.map(({ code, lineIds }) => {
          const labels = written.filter((cue) => lineIds.includes(cue.id)).map((cue) => `#${labelOf(cue)}`);
          const listed = labels.slice(0, MAX_NAMED_LINES).join(', ') + (labels.length > MAX_NAMED_LINES ? '…' : '');
          return text.saveWarnings[code].replace('{count}', String(labels.length)).replace('{lines}', listed);
        }),
      ];
      setNotice({
        tone: 'done',
        isBrief: notes.length === 0,
        message: [text.saved.replace('{path}', path), ...notes].join(' '),
      });
    } catch (error) {
      return text.saveFailed.replace('{error}', error instanceof Error ? error.message : String(error));
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    if (!notice?.isBrief) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => setIsCopied(false), [online]);
  const unsent = online ? [] : unsentLines();
  const copyUnsent = async () => {
    await copyText(unsent.map(({ id, text: line }) => `#${id} ${line || text.kinds.deleted.label}`).join('\n'));
    setIsCopied(true);
  };

  // Undoing a group only touches the AI's own changes, as lines edited by hand have their own mark, and only
  // lines in the list: a search narrows it. Other kinds of edits in the same line stay.
  const group =
    !isView(filter) && filter !== 'changed' && filter !== 'undone' && filter !== 'unprocessed' ? filter : null;
  const editKind = group && isEditKind(group) ? group : null;
  const members = editKind ? shown : [];
  const applied = members.filter((cue) => !changeOf(cue).undone.includes(editKind!));
  const [groupIds, groupAction, groupLabel] =
    applied.length > 0
      ? ([applied, undoKind, query.trim() ? text.undoShown : text.undoGroup] as const)
      : ([members, redoKind, query.trim() ? text.redoShown : text.redoGroup] as const);

  const unprocessedCount = isUntouched ? 0 : cues.filter((cue) => !cue.deleted && isUnprocessed(cue)).length;
  /** How much of the whole file is done. The progress button counts the lines of a run, which can be a few. */
  const kept = cues.filter((cue) => !cue.deleted);
  const doneCount = kept.filter((cue) => isLineDone(cue, stopped)).length;
  /** The line a stopped run goes on with. */
  const stoppedAt = isRunning ? undefined : kept.find((cue) => stopped.has(cue.id));
  const isAllDone = !isRunning && !stoppedAt && doneCount === kept.length;
  // The end of a run brings up nothing over the list: the header has it, with the state under the file name and the number
  // of lines to decide in the filters. That is not read out, so screen readers are told here.
  const wasRunning = useRef(isRunning);
  const isStopped = stopped.size > 0;
  const [ended, setEnded] = useState('');
  useEffect(() => {
    if (isRunning || isStopped) setEnded('');
    const hasEnded = wasRunning.current && !isRunning;
    wasRunning.current = isRunning;
    if (!hasEnded || isStopped) return;
    const open = countChanges(useEditorStore.getState().cues).check ?? 0;
    const done = text.runDone
      .replace('{task}', isTranslation ? text.translationDone : text.proofreadingDone)
      .replace('{count}', String(runCount));
    setEnded([done, open > 0 && text.savedOpen.replace('{count}', String(open))].filter(Boolean).join(' '));
  }, [isRunning, isStopped, isTranslation, runCount, text]);
  // Green while the AI works and when all is done, amber after a stop, gray while nothing moves.
  const taskColor = stoppedAt
    ? 'text-amber-800 dark:text-amber-400'
    : isWorking || isAllDone
      ? 'text-primary-700 dark:text-primary-400'
      : '';

  const selectionName = useSelectionName(selectedIds);
  // The original takes no new line, so its list has no form either.
  const showsForm = formAfter !== null && !isSource;

  const offlineMessage = [text.disconnected, unsent.length > 0 && text.unsent.replace('{count}', String(unsent.length))]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      style={{ '--reserved': `${reserved}px` } as React.CSSProperties}
      className="editor-frame isolate flex-1 min-h-0 flex flex-col"
    >
      {/* In a wide window the save button and the progress below it are one column, so their edges line up. */}
      <header className="flex-shrink-0 px-[--side] pt-2.5 pb-2 flex flex-col gap-2 lg:grid lg:grid-cols-[minmax(0,1fr)_auto]">
        {/* As high as the largest name with its state, so that the buttons stay where they are with a longer name. */}
        <div className="relative h-11 flex items-center gap-2 max-[479px]:gap-1 lg:contents">
          <div className="contents lg:h-11 lg:flex lg:items-center lg:gap-2">
            {/* It changes the file, so it stands before its name. It is as large as the save button and as far from
                the edge, the boxes of the lines have their middle under its middle, and the name starts where the
                filters do. */}
            <div className="flex-shrink-0 pr-2 mr-[calc(max(var(--gap),1.375rem)-1.625rem)] max-[479px]:mr-[calc(max(var(--gap),1.375rem)-1.375rem)]">
              <OpenButton />
            </div>
            <div className="min-w-0 flex-1">
              <div role="heading" aria-level={1} aria-label={fileName} className="flex">
                <SmartFileName fileName={fileName} className="font-semibold text-slate-900 dark:text-slate-100" />
              </div>
              <div className="flex text-l4 text-slate-600 dark:text-slate-300">
                <p className="truncate">
                  {hasStarted ? (
                    <>
                      <span className={`font-medium transition-colors ${taskColor}`}>
                        {isAllDone
                          ? isTranslation
                            ? text.translationDone
                            : text.proofreadingDone
                          : isTranslation
                            ? text.translation
                            : text.proofreading}
                      </span>
                      {' · '}
                      {stoppedAt && `${text.stoppedAt.replace('{line}', String(stoppedAt.id))} · `}
                      <span className="tabular-nums">
                        {doneCount} / {kept.length}
                      </span>
                    </>
                  ) : (
                    text.lines.replace('{count}', String(kept.length))
                  )}
                </p>
                <p role="status" className="sr-only">
                  {ended}
                </p>
                {saved === 'saved' ? (
                  <p className="flex-shrink-0 flex items-center">
                    <span aria-hidden="true" className="whitespace-pre">
                      {' · '}
                    </span>
                    <CheckIcon className="w-3.5 h-3.5 mr-1" />
                    {text.isSaved}
                  </p>
                ) : (
                  // The usual state while reviewing, so nothing marks it; the save button says it on hover.
                  saved !== 'none' && <p className="sr-only">{text.isUnsaved}</p>
                )}
              </div>
            </div>
            {/* Away from the name, where they would look like a menu of the file and move with its length. The middles of
                these and of the save button are 48px apart, and the button of the progress goes by them. */}
            <div className="flex-shrink-0 flex min-[480px]:max-lg:gap-4 min-[480px]:max-lg:mr-1.5">
              <BrowserSwitch />
              <AppPanel />
            </div>
          </div>
          <div className="contents lg:flex lg:items-center lg:gap-2">
            <SaveButton key={session} isSaving={isSaving} onSave={save} />
          </div>
        </div>

        {/* Longer languages and a run in progress may need a second line. */}
        <div className="flex flex-wrap items-center gap-2 max-[479px]:gap-1 lg:contents">
          {/* These stay on one line; with little room the names of the filters are cut. */}
          <div className="relative min-w-0 max-w-full max-[579px]:mr-auto flex items-center gap-2 max-[479px]:gap-1">
            {/* Nothing is selected in the preview, but the buttons must not move. */}
            {/* The box has the same room on both sides as in the rows, so the buttons start where the text does,
                unless the arrow needs more than that. */}
            <div className="relative flex items-center flex-shrink-0 mr-[calc(max(var(--gap),1.375rem)-1.625rem)] max-[479px]:mr-[calc(max(var(--gap),1.375rem)-1.375rem)]">
              <label className="flex h-8 w-8 ml-0.5 items-center justify-center cursor-pointer" title={selectAllLabel}>
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  className="peer sr-only"
                  checked={allSelected}
                  aria-label={selectAllLabel}
                  onChange={() => setSelectedIds(new Set(selectedIds.size > 0 ? [] : shownIds))}
                />
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded border flex items-center justify-center peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-slate-200 dark:peer-focus-visible:ring-offset-slate-800 ${
                    selectedIds.size > 0
                      ? 'bg-primary-500 border-primary-500'
                      : 'bg-white dark:bg-slate-900 border-slate-400 dark:border-slate-500'
                  }`}
                >
                  {allSelected && <CheckIcon className="w-3 h-3 text-white stroke-[3]" />}
                  {isPartlySelected && <span className="w-2 h-0.5 rounded-full bg-white" />}
                </span>
              </label>
              <SelectMenu selectedIds={selectedIds} shownIds={shownIds} onSelect={setSelectedIds} />
              {/* The button of the progress shows it, but is not read out when it changes. */}
              <p role="status" className="sr-only">
                {selectedIds.size > 0 && selectionName}
              </p>
            </div>
            {/* In a narrow window the open search field takes the place of the filters. */}
            <div className="min-w-0 flex items-center bg-white dark:bg-slate-700 rounded-full shadow-sm max-md:[&:has(input[type=search])>[role=group]]:hidden">
              <ReviewFilters
                filter={filter}
                counts={counts}
                changedCount={changedCount}
                undoneCount={undoneCount}
                unprocessedCount={unprocessedCount}
                text={text}
                isTranslation={isTranslation}
                onChange={show}
              />
              <SearchField searchQuery={query} setSearchQuery={setQuery} />
            </div>
            <VideoMenu />
          </div>
          {/* On phone widths the progress goes on a line of its own. */}
          <div className="ml-auto lg:ml-0 flex-shrink-0 flex items-center gap-2 max-[579px]:contents">
            <RunProgress
              done={processedCount}
              total={runCount}
              isUnfinished={leftCount > 0}
              isTranslation={isTranslation}
              lineCount={context.lineCount}
              // Open, the menu would cover the button that takes a restart back.
              isNew={isNew && !restored && !canUndoRestart}
              options={isRunning ? initialOptions(context, cues) : runOptions}
              onOptions={setRunOptions}
              onStarted={handleStarted}
              onSave={save}
              shownIds={shownIds}
              onJump={jumpTo}
            />
          </div>
        </div>
      </header>

      <VideoWindow onFind={() => void findLine()} />

      <div className="relative flex-1 min-h-0 flex flex-col">
        {/* Behind the header, so that it does not tint the buttons there. */}
        <WorkingEdge isOn={isWorking} />
        <main className="relative flex-1 min-h-0 flex flex-col overflow-hidden rounded-t-[--corner] bg-white dark:bg-slate-950">
          {/* Before the list, so that the Tab key does not have to go through all lines first. */}
          <FollowButton isOpen={canFollow && !isFollowing} onClick={() => setIsFollowing(true)} />
          {/* All that the editor has to say is above the list, in rows of one kind: what happened, how the AI and the move
            to another browser go on, and below that what the list shows. */}
          <div ref={messagesRef} className="flex-shrink-0">
            <div role="status">
              <Strip id={online ? (notice?.message ?? '') : offlineMessage}>
                {!online ? (
                  <StripRow
                    tone="problem"
                    actions={
                      unsent.length > 0 && (
                        <SmoothButton onClick={() => void copyUnsent()} className={barButton}>
                          {isCopied ? text.unsentCopied : text.copyUnsent}
                        </SmoothButton>
                      )
                    }
                  >
                    {offlineMessage}
                  </StripRow>
                ) : (
                  notice && (
                    <StripRow
                      tone={notice.tone}
                      onClose={() => setNotice(null)}
                      actions={
                        notice.isRestart && (
                          <button type="button" onClick={() => void takeBack()} className={barButton}>
                            {text.undoRestart}
                          </button>
                        )
                      }
                    >
                      {notice.message}
                    </StripRow>
                  )
                )}
              </Strip>
            </div>
            <div role="status">
              <Strip id={moveMessage || ''}>
                {online && moveMessage && (
                  // Nothing ends a failure but another try, so it can be closed.
                  <StripRow
                    tone={hasMoveFailed ? 'problem' : moving === 'unheard' ? 'chat' : 'busy'}
                    onClose={hasMoveFailed ? () => useConnection.setState({ moving: null }) : undefined}
                  >
                    {moveMessage}
                  </StripRow>
                )}
              </Strip>
            </div>
            <div role="status">
              <Strip id={pauseMessage}>
                {isRunning && online && (isPaused || resuming) && (
                  <StripRow tone={resuming === 'told' && !isPaused ? 'busy' : 'chat'}>{pauseMessage}</StripRow>
                )}
              </Strip>
            </div>
          </div>
          {/* Without the local server a change would go nowhere, so everything that makes one is off. */}
          <fieldset disabled={!online} className="contents">
            {/* One for all, as only one of them is there at a time. */}
            <Strip id={filter}>
              {isPreview ? (
                <StripRow>
                  {(isSource
                    ? [text.sourceLines.replace('{count}', String(shown.length))]
                    : [
                        text.previewLines.replace('{count}', String(cues.filter((cue) => !cue.deleted).length)),
                        unprocessedCount > 0 && text.previewLeft.replace('{count}', String(unprocessedCount)),
                        counts.check && text.savedOpen.replace('{count}', String(counts.check)),
                      ]
                  )
                    .filter(Boolean)
                    .join(' ')}
                </StripRow>
              ) : group && group !== 'check' ? (
                <StripRow
                  mark={{ icon: MARKS[group].Icon, color: MARKS[group].accent }}
                  actions={
                    members.length > 0 && (
                      <SmoothButton
                        onClick={() =>
                          updateCues(
                            groupIds.map((cue) => cue.id),
                            (cue) => groupAction(cue, editKind!),
                          )
                        }
                        className={barButton}
                      >
                        {groupLabel.replace('{count}', String(groupIds.length))}
                      </SmoothButton>
                    )
                  }
                >
                  {text.kinds[group].hint}
                </StripRow>
              ) : filter === 'undone' ? (
                <StripRow
                  actions={
                    shown.length > 0 && (
                      <SmoothButton onClick={() => updateCues(shownIds, reapplyCue)} className={barButton}>
                        {(query.trim() ? text.redoShown : text.redoGroup).replace('{count}', String(shown.length))}
                      </SmoothButton>
                    )
                  }
                >
                  {text.undoneHint}
                </StripRow>
              ) : filter === 'unprocessed' && shown.length > 0 ? (
                <StripRow>{isRunning ? text.unprocessedRunning : text.unprocessedHint}</StripRow>
              ) : isDeciding && checkTotal > 0 ? (
                <StripRow
                  mark={{ icon: MARKS.check.Icon, color: MARKS.check.accent }}
                  actions={
                    (canUndo || checkDone < checkTotal) && (
                      <>
                        {canUndo && (
                          <button
                            type="button"
                            onClick={undoDecision}
                            title={`${text.undoDecision} (${UNDO_KEYS})`}
                            className={barButton}
                          >
                            {text.undoDecision}
                          </button>
                        )}
                        {checkDone < checkTotal && !hasMedia && (
                          <button type="button" onClick={() => chooseVideo(true)} className={barButton}>
                            {text.linkVideo}
                          </button>
                        )}
                        {checkDone < checkTotal && hasMedia && (
                          <SmoothButton
                            onClick={isReviewing ? stopReview : () => startReview(currentId)}
                            className={barButton}
                          >
                            {isReviewing ? text.stopReview : text.startReview}
                          </SmoothButton>
                        )}
                      </>
                    )
                  }
                >
                  <span role="status" className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                    {text.decided.replace('{done}', String(checkDone)).replace('{total}', String(checkTotal))}
                  </span>
                  {checkDone < checkTotal && (
                    <span className="hidden sm:inline ml-3">
                      {!hasMedia ? text.reviewNeedsVideo : isReviewing ? text.reviewing : text.reviewHint}
                    </span>
                  )}
                </StripRow>
              ) : null}
            </Strip>
            {/* With the video window open, the last lines can be scrolled out from under it. */}
            <div
              ref={scrollRef}
              className={`flex-1 overflow-y-auto pr-[max(0px,min(var(--reserved),100vw-26rem))] scroll-py-16 transition-opacity ${online ? '' : 'opacity-60'} ${isVideoOpen ? 'pb-[60dvh]' : 'pb-20'}`}
            >
              {shown.length === 0 && showsForm ? (
                <div className="line-list">
                  <InsertRow />
                </div>
              ) : shown.length === 0 ? (
                <p className="p-12 text-center text-slate-600 dark:text-slate-300">
                  {query
                    ? text.noMatches
                    : filter === 'check'
                      ? text.allChecked
                      : filter === 'undone'
                        ? text.noneUndone
                        : filter === 'unprocessed'
                          ? text.noneUnprocessed
                          : text.noChanges}
                </p>
              ) : isPreview ? (
                <div className="line-list divide-y divide-slate-200 dark:divide-slate-800">
                  {showsForm && formAfter === 0 && <InsertRow key="insert" />}
                  {shown.map((cue) =>
                    // The form takes the place of the added line it changes.
                    !isSource && cue.id === changingId ? (
                      <InsertRow key="insert" />
                    ) : (
                      <React.Fragment key={cue.id}>
                        <PreviewRow
                          cue={cue}
                          selection={selection}
                          side={isSource ? 'source' : 'result'}
                          isUntouched={isUntouched}
                          onDecide={decide}
                          onInsert={canInsert ? insertBelow : undefined}
                        />
                        {showsForm && formAfter === cue.id && <InsertRow />}
                      </React.Fragment>
                    ),
                  )}
                </div>
              ) : (
                <div className="line-list divide-y divide-slate-200 dark:divide-slate-800">
                  {showsForm && formAfter === 0 && <InsertRow key="insert" />}
                  {shown.map((cue) =>
                    cue.id === changingId ? (
                      <InsertRow key="insert" />
                    ) : (
                      <React.Fragment key={cue.id}>
                        <ReviewRow
                          cue={cue}
                          selection={selection}
                          isCurrent={cue.id === currentId}
                          isListed={isDeciding}
                          before={neighbours?.get(cue.id)?.[0]}
                          after={neighbours?.get(cue.id)?.[1]}
                          isContextSource={isTranslation}
                          isUntouched={isUntouched}
                          only={editKind}
                          onInsert={canInsert ? insertBelow : undefined}
                        />
                        {showsForm && formAfter === cue.id && <InsertRow />}
                      </React.Fragment>
                    ),
                  )}
                </div>
              )}
            </div>
          </fieldset>
        </main>
      </div>
    </div>
  );
};

/** The file's own settings once there was a run, or else the user's last choices. */
function initialOptions(context: RunContext, cues: Cue[]): RunOptions {
  // A line the user added is done from the start, which says nothing about a run.
  const hasRun = cues.some(
    (cue: ReviewCue) => !cue.added && (cue.revision.status !== 'idle' || cue.history.length > 0),
  );
  const lang = useLanguage.getState().lang;
  const isChinese = cues.some(({ source }) => /\p{Script=Han}/u.test(source));
  const {
    processingMode,
    punctuationMode,
    keepFillers,
    keepStutters,
    keepProfanity,
    targetLanguage,
    uiLanguage,
    translationStyleLevel,
  } = { ...context, ...(hasRun ? {} : savedRunOptions()) };
  return {
    processingMode,
    punctuationMode,
    keepFillers,
    keepStutters,
    keepProfanity,
    // Rarely the language the subtitles are in.
    targetLanguage: targetLanguage || (isChinese ? 'en' : defaultTargetLanguage(lang)),
    uiLanguage: uiLanguage ?? (lang === 'tw' ? 'tw' : 'zh'),
    translationStyleLevel,
  };
}

/** The saved line would differ from the original. */
const isAltered = (cue: Cue) => cue.deleted || currentText(cue) !== baseText(cue);
