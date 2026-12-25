import React, { useEffect, useRef, useState } from 'react';
import { CheckIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import { FolderIcon } from './icons';
import { useEditorStore } from './store';
import type { SubtitleChoice } from '../src/messages';
import { fetchSubtitles, linkFile, openSubtitles } from './sync';
import { useText } from './text';
import { FileName } from './VideoMenu';
import { usePresence } from './usePresence';

const itemClasses =
  'w-full px-3 py-2 flex items-center gap-2.5 rounded-lg text-left text-l5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors';

const isSubtitle = (file: File) => /\.(srt|vtt|ass|ssa)$/i.test(file.name);
const isRecording = (file: File) => /^(video|audio)\//.test(file.type) || /\.mkv$/i.test(file.name);

/** Opens other subtitles: from the folder of the open file or from anywhere else. */
export const FileMenu: React.FC = () => {
  const text = useText();
  const isFileOpen = useEditorStore((state) => state.document !== null);
  const isRunning = useEditorStore((state) => state.cues.some((cue) => cue.revision.status === 'queued'));
  const [isOpen, setIsOpen] = useState(false);
  const isShown = usePresence(isOpen);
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
    // In a narrow window the menu takes the width of the row it is in.
    <div className="sm:relative flex-shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={text.openFile}
        title={text.openFile}
        aria-haspopup={isFileOpen ? 'menu' : undefined}
        aria-expanded={isFileOpen ? isOpen : undefined}
        onClick={isFileOpen ? () => setIsOpen(!isOpen) : pick}
        className={`h-9 ${isFileOpen ? 'w-9' : 'px-4'} inline-flex items-center justify-center gap-1.5 rounded-full text-sm font-medium bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 shadow-sm transition-colors`}
      >
        <FolderIcon />
        {/* Beside the name of the open file, the icon is enough: the button is about that file. */}
        {!isFileOpen && text.openFile}
      </button>

      {isShown && (
        <Menu
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          triggerRef={triggerRef}
          aria-label={text.openFile}
          className="appear origin-top-left absolute top-full left-0 max-sm:right-0 mt-2 sm:w-[26rem] max-h-[60dvh] overflow-y-auto p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none"
        >
          {isRunning && <p className="px-3 py-2 text-l4 text-amber-700 dark:text-amber-300">{text.openWhileRunning}</p>}
          <button type="button" role="menuitem" onClick={pick} className={itemClasses}>
            <FolderIcon />
            <span className="min-w-0 flex-1">
              {text.openFile}…
              <span className="block text-l4 text-slate-500 dark:text-slate-400">{text.dropFileHint}</span>
            </span>
          </button>
          {choices.length > 0 && (
            <p aria-hidden="true" className="px-3 pt-2 pb-1 text-l4 text-slate-500 dark:text-slate-400">
              {text.videosHere}
            </p>
          )}
          {choices.map(({ name, isOpen: isCurrent, isChanged }) => (
            <button
              key={name}
              type="button"
              role="menuitemradio"
              aria-checked={isCurrent}
              onClick={isCurrent && !isChanged ? undefined : () => void openSubtitles(name)}
              className={itemClasses}
            >
              <span className="w-4 h-4 flex-shrink-0">{isCurrent && <CheckIcon className="w-4 h-4" />}</span>
              {isChanged ? (
                <span className="min-w-0 flex-1">
                  <FileName name={name} />
                  <span className="block text-l4 text-amber-700 dark:text-amber-300">{text.openChanged}</span>
                </span>
              ) : (
                <FileName name={name} />
              )}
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
