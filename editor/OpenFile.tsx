import React, { useEffect, useId, useRef, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '../components/ui/Dialog';
import type { ReviewCue } from '../src/changes';
import type { EarlierChoice, OpenCheck } from '../src/messages';
import { FolderIcon } from './icons';
import { cancelButton, otherButton } from './StartForm';
import { useEditorStore } from './store';
import { checkSubtitles, hasUnsavedWork, linkFile, openSubtitles } from './sync';
import { useText, type EditorText } from './text';

const isSubtitle = (file: File) => /\.(srt|vtt|ass|ssa)$/i.test(file.name);
const isRecording = (file: File) => /^(video|audio)\//.test(file.type) || /\.mkv$/i.test(file.name);

const isQueued = (cue: ReviewCue) => cue.revision.status === 'queued';

interface Picked {
  subtitles?: File;
  recording?: File;
}

/** What is asked before picked subtitles are opened. Until the answer, the open file stays as it is. */
interface Question extends OpenCheck {
  picked: Picked;
  /** Lines of the open file the AI has not done yet. */
  waiting: number;
  /** The name of the open file, when it is another one and its work is not in a file yet. */
  left: string | null;
}

const useQuestion = create<{ question: Question | null }>()(() => ({ question: null }));

async function open({ subtitles, recording }: Picked, choice: EarlierChoice, left: string | null) {
  // Picked together, the video belongs to the new subtitles.
  const isReady = !subtitles || (await openSubtitles(subtitles, choice, left));
  if (recording && isReady && useEditorStore.getState().document) await linkFile(recording);
}

/** Opens what the user has picked or dropped, and asks at most one question before. */
async function take(picked: Picked) {
  if (!picked.subtitles) return open(picked, 'keep', null);
  const check = await checkSubtitles(picked.subtitles);
  if (!check) return;
  const { cues, document } = useEditorStore.getState();
  const waiting = cues.filter(isQueued).length;
  const left = document && !check.isOpen && hasUnsavedWork() ? document.fileName : null;
  if (check.earlier || (waiting > 0 && !check.isOpen))
    useQuestion.setState({ question: { ...check, picked, waiting, left } });
  // It is open already, and nothing was done with it.
  else if (check.isOpen) await open({ recording: picked.recording }, 'keep', null);
  else await open(picked, 'keep', left);
}

function describe({ earlier, isOpen, waiting, left }: Question, text: EditorText) {
  const count = (note: string) => note.replace('{count}', String(waiting));
  return {
    title: earlier ? text.earlierAsk : text.openAsk,
    isEarlier: earlier !== null,
    notes: [
      // A run that has only begun has nothing to show yet.
      earlier &&
        !(isOpen && waiting > 0 && !earlier.isProcessed) &&
        (earlier.isProcessed
          ? text.earlierProcessed.replace('{done}', String(earlier.done)).replace('{total}', String(earlier.total))
          : text.earlierEdited),
      earlier && text.earlierNote,
      waiting > 0
        ? count(isOpen ? text.restartWhileRunning : text.openWhileRunning)
        : left && text.openKept.replace('{name}', left),
    ].filter((note) => typeof note === 'string'),
  };
}

/** Whether to go on with earlier work on the picked file or to start over, and whether the AI may be interrupted. */
const OpenQuestion: React.FC = () => {
  const text = useText();
  const id = useId();
  const question = useQuestion((state) => state.question);
  // While it fades out, it says what it said.
  const last = useRef<ReturnType<typeof describe>>({ title: '', isEarlier: false, notes: [] });
  if (question) last.current = describe(question, text);
  const { title, isEarlier, notes } = last.current;

  const close = () => useQuestion.setState({ question: null });
  const answer = (choice: EarlierChoice) => {
    if (!question) return;
    close();
    const { picked, isOpen, left } = question;
    // Going on with the open file changes nothing, and does not stop a run.
    void open(isOpen && choice === 'keep' ? { recording: picked.recording } : picked, choice, left);
  };

  return (
    <Dialog
      isOpen={question !== null}
      onClose={close}
      role="alertdialog"
      labelledBy={`${id}-title`}
      describedBy={`${id}-text`}
      dismissOnBackdrop
      backdropClassName="backdrop:bg-black/60"
      className="w-[min(100vw-2rem,30rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 flex flex-col gap-4 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl text-left text-l5"
    >
      <h2 id={`${id}-title`} className="text-l3 font-semibold text-slate-900 dark:text-slate-100">
        {title}
      </h2>
      <div id={`${id}-text`} className="flex flex-col gap-3 text-slate-600 dark:text-slate-300 break-words">
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
      {/* As in the question before a switch: in a column, the main button is on top. */}
      <div className="flex flex-col-reverse min-[540px]:flex-row min-[540px]:justify-end gap-2">
        <button type="button" data-autofocus={isEarlier ? undefined : true} onClick={close} className={cancelButton}>
          {text.cancelBtn}
        </button>
        {isEarlier && (
          <button type="button" onClick={() => answer('restart')} className={otherButton}>
            {text.earlierRestart}
          </button>
        )}
        <button
          type="button"
          data-autofocus={isEarlier ? true : undefined}
          onClick={() => answer('keep')}
          className={`flex-shrink-0 h-9 px-4 rounded-full font-medium transition-colors ${
            isEarlier
              ? 'bg-primary-500 hover:bg-primary-600 text-white'
              : 'bg-slate-700 hover:bg-slate-800 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900'
          }`}
        >
          {isEarlier ? text.earlierContinue : text.openYes}
        </button>
      </div>
    </Dialog>
  );
};

/** Opens other subtitles: one press brings up the window of the system to choose a file. */
export const OpenButton: React.FC = () => {
  const text = useText();
  const isFileOpen = useEditorStore((state) => state.document !== null);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <button
        type="button"
        aria-label={text.openFile}
        title={`${text.openFile} · ${text.dropFileHint}`}
        onClick={() => inputRef.current?.click()}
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
      <input
        ref={inputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void take({ subtitles: file });
        }}
      />
    </>
  );
};

/** Opens subtitles or links a video dropped anywhere on the page, and has the question for the button too. Otherwise the browser would leave the editor. */
export const FileDrop: React.FC = () => {
  const text = useText();
  const [isDragging, setIsDragging] = useState(false);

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
      void take({ subtitles: files.find(isSubtitle), recording: files.find(isRecording) });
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
      <OpenQuestion />
      {isDragging && (
        <div className="fixed inset-3 z-50 flex items-center justify-center rounded-[24px] border-2 border-dashed border-primary-500 bg-white/90 dark:bg-slate-900/90 text-l3 font-medium text-slate-800 dark:text-slate-100 pointer-events-none">
          {text.dropFile}
        </div>
      )}
    </>
  );
};
