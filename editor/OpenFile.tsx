import React, { useEffect, useId, useRef, useState } from 'react';
import { Dialog } from '../components/ui/Dialog';
import { isLineDone, isResult } from '../src/changes';
import { FolderIcon } from './icons';
import { useEditorStore } from './store';
import { smallButton } from './StartForm';
import { linkFile, openSubtitles, useConnection } from './sync';
import { useText } from './text';

const isSubtitle = (file: File) => /\.(srt|vtt|ass|ssa)$/i.test(file.name);
const isRecording = (file: File) => /^(video|audio)\//.test(file.type) || /\.mkv$/i.test(file.name);

/** What another file would interrupt or put aside, in words. None when the open file has nothing to lose sight of. */
function useAtStake(): string | null {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const saved = useConnection((state) => state.saved);
  const stopped = useConnection((state) => state.stopped);
  const left = cues.filter((cue) => cue.revision.status === 'queued').length;
  if (left > 0) return text.openWhileRunning.replace('{count}', String(left));
  if (saved === 'unsaved') return text.openUnsaved;
  // Lines the AI has gone through are work as well when their text stayed the same: they may have a question.
  if (saved === 'saved' || !cues.some(isResult)) return null;
  const kept = cues.filter((cue) => !cue.deleted);
  return text.openProcessed
    .replace('{done}', String(kept.filter((cue) => isLineDone(cue, stopped)).length))
    .replace('{total}', String(kept.length));
}

interface OpenQuestionProps {
  isOpen: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asked before another file takes the place of one with work in it. */
const OpenQuestion: React.FC<OpenQuestionProps> = ({ isOpen, onCancel, onConfirm }) => {
  const text = useText();
  const id = useId();
  const atStake = useAtStake();
  // The run may end while the question is there.
  const last = useRef(atStake);
  if (atStake) last.current = atStake;
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onCancel}
      role="alertdialog"
      labelledBy={`${id}-title`}
      describedBy={`${id}-text`}
      dismissOnBackdrop
      backdropClassName="backdrop:bg-black/60"
      className="w-[min(100vw-2rem,24rem)] p-5 flex flex-col gap-4 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl text-left text-l5"
    >
      <h2 id={`${id}-title`} className="text-l3 font-semibold text-slate-900 dark:text-slate-100">
        {text.openAsk}
      </h2>
      <p id={`${id}-text`} className="text-slate-600 dark:text-slate-300">
        {last.current}
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" data-autofocus onClick={onCancel} className={smallButton}>
          {text.cancelBtn}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="h-9 px-4 rounded-full font-medium bg-slate-700 hover:bg-slate-800 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 transition-colors"
        >
          {text.openYes}
        </button>
      </div>
    </Dialog>
  );
};

/** Opens other subtitles: one press brings up the window of the system to choose a file. */
export const OpenButton: React.FC = () => {
  const text = useText();
  const isFileOpen = useEditorStore((state) => state.document !== null);
  const atStake = useAtStake();
  const [isAsking, setIsAsking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pick = () => inputRef.current?.click();

  return (
    <>
      <button
        type="button"
        aria-label={text.openFile}
        title={`${text.openFile} · ${text.dropFileHint}`}
        aria-haspopup={atStake ? 'dialog' : undefined}
        onClick={atStake ? () => setIsAsking(true) : pick}
        // Without a file it is what to do next, so it stands out. Later it is rarely needed, and has a ground only when
        // it is pointed at.
        className={`flex-shrink-0 h-9 inline-flex items-center justify-center gap-1.5 rounded-full text-sm font-medium transition-colors ${
          isFileOpen
            ? 'w-9 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white'
            : 'px-4 bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 shadow-sm'
        }`}
      >
        <FolderIcon />
        {/* Beside the name of the open file, the icon is enough: the button is about that file. */}
        {!isFileOpen && text.openFile}
      </button>
      <OpenQuestion
        isOpen={isAsking}
        onCancel={() => setIsAsking(false)}
        onConfirm={() => {
          setIsAsking(false);
          pick();
        }}
      />
      <input
        ref={inputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void openSubtitles(file);
        }}
      />
    </>
  );
};

interface Dropped {
  subtitles?: File;
  recording?: File;
}

async function take({ subtitles, recording }: Dropped) {
  // Dropped together, the video belongs to the new subtitles.
  const isReady = !subtitles || (await openSubtitles(subtitles));
  if (recording && isReady && useEditorStore.getState().document) await linkFile(recording);
}

/** Opens subtitles or links a video dropped anywhere on the page. Otherwise the browser would leave the editor. */
export const FileDrop: React.FC = () => {
  const text = useText();
  const [isDragging, setIsDragging] = useState(false);
  /** Dropped while the open file has work in it, until the user has decided. */
  const [waiting, setWaiting] = useState<Dropped | null>(null);
  const atStake = useAtStake();
  const isAtStake = atStake !== null;

  useEffect(() => {
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setIsDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(false);
      const files = [...event.dataTransfer!.files];
      const dropped = { subtitles: files.find(isSubtitle), recording: files.find(isRecording) };
      if (dropped.subtitles && isAtStake) setWaiting(dropped);
      else void take(dropped);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [isAtStake]);

  return (
    <>
      <OpenQuestion
        isOpen={waiting !== null}
        onCancel={() => setWaiting(null)}
        onConfirm={() => {
          setWaiting(null);
          if (waiting) void take(waiting);
        }}
      />
      {isDragging && (
        <div className="fixed inset-3 z-50 flex items-center justify-center rounded-[24px] border-2 border-dashed border-primary-500 bg-white/90 dark:bg-slate-900/90 text-l3 font-medium text-slate-800 dark:text-slate-100 pointer-events-none">
          {text.dropFile}
        </div>
      )}
    </>
  );
};
