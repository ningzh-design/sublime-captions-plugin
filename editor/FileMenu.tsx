import React, { useEffect, useRef, useState } from 'react';
import { CheckIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import { useEditorStore } from './store';
import type { SubtitleChoice } from '../src/messages';
import { fetchSubtitles, linkFile, openSubtitles } from './sync';
import { useText } from './text';
import { FileName } from './VideoMenu';

const itemClasses =
  'w-full px-3 py-2 flex items-center gap-2.5 rounded-lg text-left text-l5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors';

const isSubtitle = (file: File) => /\.(srt|vtt|ass|ssa)$/i.test(file.name);
const isRecording = (file: File) => /^(video|audio)\//.test(file.type) || /\.mkv$/i.test(file.name);

const FolderIcon: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    className="w-4 h-4 flex-shrink-0"
  >
    <path
      strokeLinejoin="round"
      d="M3 18V6.5A1.5 1.5 0 0 1 4.5 5H9l2.5 3h8A1.5 1.5 0 0 1 21 9.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18Z"
    />
  </svg>
);

/** Opens other subtitles: from the folder of the open file or from anywhere else. */
export const FileMenu: React.FC = () => {
  const text = useText();
  const isFileOpen = useEditorStore((state) => state.document !== null);
  const isRunning = useEditorStore((state) => state.cues.some((cue) => cue.revision.status === 'queued'));
  const [isOpen, setIsOpen] = useState(false);
  const [choices, setChoices] = useState<SubtitleChoice[]>([]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    void fetchSubtitles().then((found) => isCurrent && setChoices(found));
    return () => {
      isCurrent = false;
    };
  }, [isOpen]);

  const pick = () => inputRef.current?.click();

  return (
    <div className="relative flex-shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={text.openFile}
        title={text.openFile}
        aria-haspopup={isFileOpen ? 'menu' : undefined}
        aria-expanded={isFileOpen ? isOpen : undefined}
        onClick={isFileOpen ? () => setIsOpen(!isOpen) : pick}
        className="h-9 px-3 sm:px-4 inline-flex items-center gap-1.5 rounded-full text-sm font-medium bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 shadow-sm transition-colors"
      >
        <FolderIcon />
        <span className={isFileOpen ? 'hidden min-[560px]:inline' : ''}>{text.openFile}</span>
      </button>

      {isOpen && (
        <Menu
          onClose={() => setIsOpen(false)}
          triggerRef={triggerRef}
          aria-label={text.openFile}
          className="absolute top-full right-0 max-sm:-right-24 mt-2 w-[min(26rem,calc(100vw-2rem))] max-h-[60dvh] overflow-y-auto p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none"
        >
          {isRunning && <p className="px-3 py-2 text-l4 text-amber-700 dark:text-amber-300">{text.openWhileRunning}</p>}
          <button type="button" role="menuitem" onClick={pick} className={itemClasses}>
            <span className="w-4 h-4 flex-shrink-0 text-center leading-4" aria-hidden="true">
              …
            </span>
            <span className="min-w-0 flex-1">
              {text.pickFile}
              <span className="block text-l4 text-slate-500 dark:text-slate-400">{text.dropFileHint}</span>
            </span>
          </button>
          {choices.length > 0 && (
            <p aria-hidden="true" className="px-3 pt-2 pb-1 text-l4 text-slate-500 dark:text-slate-400">
              {text.videosHere}
            </p>
          )}
          {choices.map(({ name, isOpen: isCurrent }) => (
            <button
              key={name}
              type="button"
              role="menuitemradio"
              aria-checked={isCurrent}
              onClick={isCurrent ? undefined : () => void openSubtitles(name)}
              className={itemClasses}
            >
              <span className="w-4 h-4 flex-shrink-0">{isCurrent && <CheckIcon className="w-4 h-4" />}</span>
              <FileName name={name} />
            </button>
          ))}
        </Menu>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void openSubtitles(file.name, file);
        }}
      />
    </div>
  );
};

/** Opens subtitles or links a video dropped anywhere on the page. Otherwise the browser would leave the editor. */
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
      const subtitles = files.find(isSubtitle);
      const recording = files.find(isRecording);
      void (async () => {
        // Dropped together, the video belongs to the new subtitles.
        const isReady = !subtitles || (await openSubtitles(subtitles.name, subtitles));
        if (recording && isReady && useEditorStore.getState().document) await linkFile(recording);
      })();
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

  if (!isDragging) return null;
  return (
    <div className="fixed inset-3 z-50 flex items-center justify-center rounded-[24px] border-2 border-dashed border-primary-500 bg-white/90 dark:bg-slate-900/90 text-l3 font-medium text-slate-800 dark:text-slate-100 pointer-events-none">
      {text.dropFile}
    </div>
  );
};
