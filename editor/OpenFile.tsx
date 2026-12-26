import React, { useEffect, useRef, useState } from 'react';
import { isLineDone, isResult, type ReviewCue } from '../src/changes';
import { versionName } from '../src/versions';
import { FolderIcon } from './icons';
import { SaveQuestion } from './SaveQuestion';
import { useEditorStore } from './store';
import { hasUnsavedWork, linkFile, openSubtitles, saveFile, useConnection } from './sync';
import { useText } from './text';

const isSubtitle = (file: File) => /\.(srt|vtt|ass|ssa)$/i.test(file.name);
const isRecording = (file: File) => /^(video|audio)\//.test(file.type) || /\.mkv$/i.test(file.name);

const isQueued = (cue: ReviewCue) => cue.revision.status === 'queued';

/** Why the user is asked before another file is opened. */
interface Stake {
  /** The name of the file to save, if the work is not in one yet. Otherwise only a run would be interrupted. */
  name?: string;
}

/** Looked up when it is needed, as the server hears of the last edits a moment later. None if there is nothing to ask. */
function findStake(): Stake | null {
  const { cues, document } = useEditorStore.getState();
  if (document && hasUnsavedWork()) return { name: versionName(document.fileName, cues, 'current') };
  return cues.some(isQueued) ? {} : null;
}

interface OpenQuestionProps {
  stake: Stake | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Asked before another file takes the place of one with work in it. */
const OpenQuestion: React.FC<OpenQuestionProps> = ({ stake, onCancel, onConfirm }) => {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const stopped = useConnection((state) => state.stopped);

  const describe = ({ name }: Stake) => {
    const left = cues.filter(isQueued).length;
    const kept = cues.filter((cue) => !cue.deleted);
    const note =
      left > 0
        ? text.openWhileRunning.replace('{count}', String(left))
        : cues.some(isResult)
          ? text.openProcessed
              .replace('{done}', String(kept.filter((cue) => isLineDone(cue, stopped)).length))
              .replace('{total}', String(kept.length))
          : text.openKept;
    return {
      notes: [note],
      request: name === undefined ? undefined : { name },
    };
  };
  // While it fades out, it says what it said: the next file may be open by then.
  const last = useRef<ReturnType<typeof describe>>({ notes: [], request: undefined });
  if (stake) last.current = describe(stake);

  return (
    <SaveQuestion
      isOpen={stake !== null}
      title={text.openAsk}
      {...last.current}
      skipLabel={last.current.request ? text.openOnly : text.openYes}
      saveLabel={text.openSave}
      onSave={async (request) => {
        try {
          await saveFile(request);
        } catch (error) {
          return text.saveFailed.replace('{error}', error instanceof Error ? error.message : String(error));
        }
      }}
      onCancel={onCancel}
      onContinue={onConfirm}
    />
  );
};

/** Opens other subtitles: one press brings up the window of the system to choose a file. */
export const OpenButton: React.FC = () => {
  const text = useText();
  const isFileOpen = useEditorStore((state) => state.document !== null);
  // Only to say that a question comes first. The press looks again.
  const saved = useConnection((state) => state.saved);
  const isAsked = useEditorStore(
    ({ cues }) => saved === 'unsaved' || cues.some(isQueued) || (saved !== 'saved' && cues.some(isResult)),
  );
  const [stake, setStake] = useState<Stake | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pick = () => inputRef.current?.click();

  return (
    <>
      <button
        type="button"
        aria-label={text.openFile}
        title={`${text.openFile} · ${text.dropFileHint}`}
        aria-haspopup={isAsked ? 'dialog' : undefined}
        onClick={() => {
          const found = findStake();
          if (found) setStake(found);
          else pick();
        }}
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
        stake={stake}
        onCancel={() => setStake(null)}
        onConfirm={() => {
          setStake(null);
          // Browsers open the window only shortly after a press. Saving is much faster than that.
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
  const [waiting, setWaiting] = useState<(Dropped & { stake: Stake }) | null>(null);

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
      const stake = dropped.subtitles ? findStake() : null;
      if (stake) setWaiting({ ...dropped, stake });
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
  }, []);

  return (
    <>
      <OpenQuestion
        stake={waiting && waiting.stake}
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
