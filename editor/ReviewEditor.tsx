import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, XMarkIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { currentText } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { editorActions, useEditorStore } from './store';
import { SmartFileName } from '../features/workspace/components/SmartFileName';
import { useCueSelection } from '../features/workspace/hooks/useCueSelection';
import { toggleSelection } from '../features/workspace/selection';
import {
  changeOf,
  countChanges,
  isEditKind,
  reapplyCue,
  redoKind,
  revertCue,
  undoKind,
  type ReviewCue,
} from '../src/changes';
import { AppPanel } from './AppPanel';
import { ReviewFilters, type Filter } from './ReviewFilters';
import { ReviewRow, type RowSelectionHandlers } from './ReviewRow';
import { RunProgress } from './RunProgress';
import { RunSettings } from './RunSettings';
import { SearchField } from './SearchField';
import { handleReviewKey, leaveEdit, undoDecision, useReview } from './review';
import { chooseVideo, startReview, stopReview, usePlayer } from './player';
import { saveFile, unsentLines, updateCues, useConnection } from './sync';
import { useText } from './text';
import { finishTyping, useTyping } from './typing';
import { FileMenu } from './FileMenu';
import { VideoMenu } from './VideoMenu';
import { VideoWindow } from './VideoWindow';

const pillButton =
  'flex-shrink-0 px-3 py-1.5 rounded-full text-l5 font-medium text-white hover:bg-white/15 transition-colors';

const barButton =
  'flex-shrink-0 px-4 py-1.5 rounded-full border border-slate-300 dark:border-slate-600 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors';
const UNDO_KEYS = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';

const NOTICE_MS = 6000;

interface Notice {
  /** `done` goes away by itself; `note` has something to act on. */
  kind: 'done' | 'note' | 'error';
  message: string;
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

export const ReviewEditor: React.FC = () => {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const context = useEditorStore((state) => state.context);
  const isTranslation = context.processingMode === 'translate';
  const document = useEditorStore((state) => state.document);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const online = useConnection((state) => state.online);
  const saved = useConnection((state) => state.saved);
  const handover = useConnection((state) => state.handover);
  const openError = useConnection((state) => state.openError);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const hasMedia = usePlayer((state) => state.media !== null);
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
  useEffect(() => useReview.setState({ currentId: null, history: [] }), []);
  useEffect(() => {
    if (openError) setNotice({ kind: 'error', message: text.openFailed.replace('{error}', openError) });
  }, [openError, text]);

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
  const runCount =
    context.lineCount ?? leftCount + cues.filter((cue) => !cue.deleted && cue.revision.status === 'done').length;
  const processedCount = Math.max(0, runCount - leftCount);
  const hasStarted = pendingCount > 0 || cues.some((cue) => cue.revision.status === 'done');

  const shown = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    return cues.filter((cue) => {
      const { kinds, undone } = changeOf(cue);
      // Undone lines stay in these lists, though they do not count: what was just undone must not vanish.
      if (filter === 'changed' && kinds.length === 0) return false;
      // A question about a line that was not changed is under "Needs you".
      if (filter === 'changed' && !isTranslation && kinds[0] === 'check' && !isAltered(cue)) return false;
      if (filter === 'undone' && undone.length === 0) return false;
      if (filter !== 'all' && filter !== 'changed' && filter !== 'undone' && !kinds.includes(filter)) return false;
      return !wanted || `#${cue.id} ${cue.start} ${cue.source}\n${currentText(cue)}`.toLowerCase().includes(wanted);
    });
  }, [cues, filter, query, isTranslation]);
  const shownIds = useMemo(() => shown.map((cue) => cue.id), [shown]);

  // The list keeps up with the AI until the user looks at something else.
  const [isFollowing, setIsFollowing] = useState(true);
  const isRunning = pendingCount > 0;
  const isPaused = useConnection((state) => state.isPaused);
  const resuming = useConnection((state) => state.resuming);
  const isWorking = isRunning && online && !isPaused && !resuming;
  const isTyping = useTyping((state) => state.ids.length > 0);
  const canFollow = isRunning && filter === 'all' && !query;
  useEffect(() => {
    if (!isRunning) setIsFollowing(true);
  }, [isRunning]);
  useEffect(() => {
    // The list moves on once the lines in view are typed.
    if (!canFollow || !isFollowing || isTyping || processedCount === 0) return;
    const { cues: current, editing } = useEditorStore.getState();
    if (editing || usePlayer.getState().isPlaying) return;
    const next = current.find((cue) => cue.revision.status === 'queued');
    scrollRef.current?.querySelector(`[data-cue-id="${next?.id}"]`)?.scrollIntoView({ block: 'center' });
  }, [canFollow, isFollowing, isTyping, processedCount]);
  // Whoever looks for something or edits wants to see the text.
  const isEditing = useEditorStore((state) => state.editing !== null);
  useEffect(finishTyping, [filter, query, isEditing]);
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
    const textOf = (cue?: Cue) => cue && (isTranslation ? cue.source : currentText(cue));
    return new Map(kept.map((cue, index) => [cue.id, [textOf(kept[index - 1]), textOf(kept[index + 1])] as const]));
  }, [cues, isDeciding, isTranslation]);

  useEffect(() => useReview.setState({ isList: isDeciding }), [isDeciding]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleReviewKey(event, shown, currentId);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shown, currentId]);

  // A filter or search can hide the line that is being edited: its text is kept, not left behind unseen.
  const editingId = useEditorStore((state) => state.editing?.id);
  useEffect(() => {
    if (editingId !== undefined && !shownIds.includes(editingId)) leaveEdit();
  }, [editingId, shownIds]);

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

  const show = (next: Filter) => {
    setFilter(next);
    if (next !== 'check') stopReview();
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  };

  const save = async () => {
    setIsSaving(true);
    setNotice(null);
    try {
      const { path, warnings } = await saveFile();
      // Saving works at any time, but a file that is not finished should not look finished.
      const { cues: written } = useEditorStore.getState();
      const waiting = written.filter((cue) => cue.revision.status === 'queued').length || stopped.size;
      const open = countChanges(written).check ?? 0;
      const notes = [
        ...(waiting > 0 ? [text.savedPending.replace('{count}', String(waiting))] : []),
        ...(open > 0 ? [text.savedOpen.replace('{count}', String(open))] : []),
        ...warnings.map(({ lineIds }) => text.styleTagsLost.replace('{lines}', lineIds.join(', '))),
      ];
      setNotice({
        kind: notes.length > 0 ? 'note' : 'done',
        message: [text.saved.replace('{path}', path), ...notes].join(' '),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setNotice({ kind: 'error', message: text.saveFailed.replace('{error}', message) });
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    if (notice?.kind !== 'done') return;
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
  const group = filter !== 'all' && filter !== 'changed' && filter !== 'undone' ? filter : null;
  const editKind = group && isEditKind(group) ? group : null;
  const members = editKind ? shown : [];
  const applied = members.filter((cue) => !changeOf(cue).undone.includes(editKind!));
  const [groupIds, groupAction, groupLabel] =
    applied.length > 0
      ? ([applied, undoKind, query.trim() ? text.undoShown : text.undoGroup] as const)
      : ([members, redoKind, query.trim() ? text.redoShown : text.redoGroup] as const);

  const progress = text.lines.replace('{count}', String(cues.length));
  const listed = new Set(shownIds);
  const hiddenCount = [...selectedIds].filter((id) => !listed.has(id)).length;

  let status: React.ReactNode = null;
  if (!online)
    status = (
      <>
        <p className="min-w-0 px-3 py-1.5 text-l5">
          {[text.disconnected, unsent.length > 0 && text.unsent.replace('{count}', String(unsent.length))]
            .filter(Boolean)
            .join(' ')}
        </p>
        {unsent.length > 0 && (
          <button type="button" onClick={() => void copyUnsent()} className={pillButton}>
            {isCopied ? text.unsentCopied : text.copyUnsent}
          </button>
        )}
      </>
    );
  // What the user is doing now comes before what was saved; only a failure is more important.
  else if (notice && (notice.kind === 'error' || selectedIds.size === 0))
    status = (
      <>
        <p className="min-w-0 pl-3 py-1.5 text-l5 break-words">{notice.message}</p>
        <IconButton label={text.dismiss} onClick={() => setNotice(null)} className={pillButton}>
          <XMarkIcon className="w-4 h-4" />
        </IconButton>
      </>
    );
  else if (selectedIds.size > 0)
    status = (
      <>
        <p className="min-w-0 pl-3 py-1.5 text-l5">
          {text.selected.replace('{count}', String(selectedIds.size))}
          {hiddenCount > 0 && ` ${text.selectedHidden.replace('{count}', String(hiddenCount))}`}
        </p>
        <button type="button" onClick={() => updateCues(selectedIds, undoLine)} className={pillButton}>
          {text.undoSelected}
        </button>
        <IconButton label={text.clearSelection} onClick={() => setSelectedIds(new Set())} className={pillButton}>
          <XMarkIcon className="w-4 h-4" />
        </IconButton>
      </>
    );

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <header className="flex-shrink-0 px-4 sm:px-6 pt-3 pb-2 flex flex-col gap-2">
        <div className="flex items-center gap-1 sm:gap-2">
          <AppPanel />
          <div className="min-w-0 flex-1">
            <div role="heading" aria-level={1} className="flex">
              <SmartFileName
                fileName={document?.fileName ?? ''}
                className="font-semibold text-slate-900 dark:text-slate-100"
              />
            </div>
            {hasStarted ? (
              <RunSettings context={context} progress={progress} />
            ) : (
              <p className="text-l4 text-slate-600 dark:text-slate-300 truncate">{progress}</p>
            )}
          </div>
          {saved !== 'none' && (
            <p
              title={saved === 'saved' ? text.isSaved : text.isUnsaved}
              className="flex-shrink-0 ml-2 flex items-center gap-1.5 text-l4 text-slate-600 dark:text-slate-300"
            >
              {saved === 'saved' ? (
                <CheckIcon className="w-3.5 h-3.5" />
              ) : (
                <span aria-hidden="true" className="w-2 h-2 rounded-full bg-amber-500" />
              )}
              <span className="sr-only sm:not-sr-only">{saved === 'saved' ? text.isSaved : text.isUnsaved}</span>
            </p>
          )}
          <div className="ml-2">
            <FileMenu />
          </div>
          <button
            type="button"
            onClick={() => void save()}
            disabled={isSaving || !online}
            className="flex-shrink-0 ml-2 px-5 py-2 text-sm bg-primary-700 hover:bg-primary-800 text-white rounded-full font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none"
          >
            {isSaving ? text.saving : text.save}
          </button>
        </div>

        <div className={`flex items-center gap-2 ${leftCount > 0 ? 'max-[579px]:flex-wrap' : ''}`}>
          <label
            className="flex h-8 w-8 -ml-2 items-center justify-center cursor-pointer flex-shrink-0"
            title={allSelected ? text.actionDeselect : text.btnSelectAll}
          >
            <input
              type="checkbox"
              className="peer sr-only"
              checked={allSelected}
              aria-label={allSelected ? text.actionDeselect : text.btnSelectAll}
              onChange={() => setSelectedIds(allSelected ? new Set() : new Set([...selectedIds, ...shownIds]))}
            />
            <span
              aria-hidden="true"
              className={`w-4 h-4 rounded border flex items-center justify-center peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 ${
                allSelected
                  ? 'bg-primary-500 border-primary-500'
                  : 'bg-white dark:bg-slate-900 border-slate-400 dark:border-slate-500'
              }`}
            >
              {allSelected && <CheckIcon className="w-3 h-3 text-white stroke-[3]" />}
            </span>
          </label>
          {/* In a narrow window the open search field takes the place of the filters. */}
          <div className="min-w-0 max-[579px]:mr-auto flex items-center bg-white dark:bg-slate-700 rounded-full shadow-sm max-md:[&:has(input)>[role=group]]:hidden">
            <ReviewFilters
              filter={filter}
              counts={counts}
              changedCount={changedCount}
              undoneCount={undoneCount}
              text={text}
              isTranslation={isTranslation}
              onChange={show}
            />
            <SearchField searchQuery={query} setSearchQuery={setQuery} />
          </div>
          {/* On phone widths the progress goes on a line of its own. */}
          <div className="ml-auto flex-shrink-0 flex items-center gap-2 max-[579px]:contents">
            {leftCount > 0 && (
              <RunProgress
                done={processedCount}
                total={runCount}
                isTranslation={isTranslation}
                onFollow={canFollow && !isFollowing ? () => setIsFollowing(true) : undefined}
              />
            )}
            <VideoMenu />
          </div>
        </div>
      </header>

      <VideoWindow />

      <main
        className={`relative flex-1 min-h-0 flex flex-col overflow-hidden rounded-t-[24px] bg-white dark:bg-slate-950 ${isWorking ? 'workspace-shadow-breathe' : ''}`}
      >
        {/* Without the local server a change would go nowhere, so everything that makes one is off. */}
        <fieldset disabled={!online} className="contents">
          {handover !== 'none' && (
            <p
              role="status"
              className="flex-shrink-0 px-5 sm:px-6 py-3.5 text-sm font-medium border-b border-primary-200 dark:border-slate-800 bg-primary-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            >
              {{ told: text.handoverTold, unheard: text.handoverUnheard, seen: text.handoverSeen }[handover]}
            </p>
          )}
          {isRunning && online && (isPaused || resuming === 'unheard') && (
            <p
              role="status"
              className="flex-shrink-0 px-5 sm:px-6 py-3.5 text-sm font-medium border-b border-primary-200 dark:border-slate-800 bg-primary-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            >
              {isPaused ? text.paused : text.resumeUnheard}
            </p>
          )}
          {/* Lines that wait for a decision explain themselves. */}
          {group && group !== 'check' && (
            <div className="flex-shrink-0 min-h-[52px] px-5 sm:px-6 py-2 flex items-center gap-4 border-b border-slate-200 dark:border-slate-800">
              <p className="flex-1 min-w-0 text-sm text-slate-600 dark:text-slate-300">{text.kinds[group].hint}</p>
              {members.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    updateCues(
                      groupIds.map((cue) => cue.id),
                      (cue) => groupAction(cue, editKind!),
                    )
                  }
                  className={barButton}
                >
                  {groupLabel.replace('{count}', String(groupIds.length))}
                </button>
              )}
            </div>
          )}
          {filter === 'undone' && (
            <div className="flex-shrink-0 min-h-[52px] px-5 sm:px-6 py-2 flex items-center gap-4 border-b border-slate-200 dark:border-slate-800">
              <p className="flex-1 min-w-0 text-sm text-slate-600 dark:text-slate-300">{text.undoneHint}</p>
              {shown.length > 0 && (
                <button type="button" onClick={() => updateCues(shownIds, reapplyCue)} className={barButton}>
                  {(query.trim() ? text.redoShown : text.redoGroup).replace('{count}', String(shown.length))}
                </button>
              )}
            </div>
          )}
          {isDeciding && checkTotal > 0 && (
            <div className="flex-shrink-0 min-h-[52px] px-5 sm:px-6 py-2 flex items-center gap-4 border-b border-slate-200 dark:border-slate-800">
              <p className="flex-1 min-w-0 text-sm text-slate-600 dark:text-slate-300">
                <span role="status" className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                  {text.decided.replace('{done}', String(checkDone)).replace('{total}', String(checkTotal))}
                </span>
                {checkDone < checkTotal && (
                  <span className="hidden sm:inline ml-3">
                    {!hasMedia ? text.reviewNeedsVideo : isReviewing ? text.reviewing : text.reviewHint}
                  </span>
                )}
              </p>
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
              {checkDone < checkTotal && (
                <button
                  type="button"
                  onClick={
                    !hasMedia ? () => chooseVideo(true) : isReviewing ? stopReview : () => startReview(currentId)
                  }
                  className={barButton}
                >
                  {!hasMedia ? text.linkVideo : isReviewing ? text.stopReview : text.startReview}
                </button>
              )}
            </div>
          )}
          {/* With the video window open, the last lines can be scrolled out from under it. */}
          <div
            ref={scrollRef}
            style={{ '--reserved': `${reserved}px` } as React.CSSProperties}
            className={`flex-1 overflow-y-auto sm:pr-[var(--reserved)] scroll-py-16 transition-opacity ${online ? '' : 'opacity-60'} ${isVideoOpen ? 'pb-20 sm:pb-[60dvh]' : 'pb-20'}`}
          >
            {shown.length === 0 ? (
              <p className="p-12 text-center text-slate-600 dark:text-slate-300">
                {query
                  ? text.noMatches
                  : filter === 'check'
                    ? text.allChecked
                    : filter === 'undone'
                      ? text.noneUndone
                      : text.noChanges}
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {shown.map((cue) => (
                  <ReviewRow
                    key={cue.id}
                    cue={cue}
                    selection={selection}
                    isCurrent={cue.id === currentId}
                    isListed={isDeciding}
                    before={neighbours?.get(cue.id)?.[0]}
                    after={neighbours?.get(cue.id)?.[1]}
                  />
                ))}
              </div>
            )}
          </div>
        </fieldset>
        <div role="status" className="absolute z-50 inset-x-0 bottom-4 px-4 flex justify-center pointer-events-none">
          {status && (
            <div className="pointer-events-auto max-w-full flex items-center gap-1 rounded-[22px] bg-slate-800 dark:bg-slate-700 text-white shadow-xl p-1">
              {status}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

/** The saved line would differ from the original. */
const isAltered = (cue: Cue) => cue.deleted || currentText(cue) !== cue.source;

/** For a selection: lines without a change stay as they are, so they are not marked as edited. */
const undoLine: typeof revertCue = (cue) =>
  cue.deleted || currentText(cue) !== changeOf(cue).base ? revertCue(cue) : cue;
