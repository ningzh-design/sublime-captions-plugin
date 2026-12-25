import React, { useEffect, useRef, useState } from 'react';
import { CheckIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import type { MediaChoice } from '../src/messages';
import { FolderIcon, VideoIcon } from './icons';
import { chooseVideo, closePlayer, openPlayer, usePlayer } from './player';
import { fetchVideos, linkFile, linkVideo } from './sync';
import { useText } from './text';
import { usePresence } from './usePresence';

const itemClasses =
  'w-full px-3 py-2 flex items-center gap-2.5 rounded-lg text-left text-l5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors';

/** Cut in the middle: versions of a video usually differ at the end of the name. */
export const FileName: React.FC<{ name: string }> = ({ name }) => {
  const split = Math.max(0, name.length - 10);
  return (
    <span className="min-w-0 flex whitespace-pre" title={name}>
      <span className="truncate">{name.slice(0, split)}</span>
      <span className="flex-shrink-0">{name.slice(split)}</span>
    </span>
  );
};

const clock = (duration: number) => {
  const total = Math.round(duration);
  const parts = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const [hours, minutes, seconds] = parts;
  const tail = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${tail}` : `${minutes}:${tail}`;
};

/** Shows or hides the video, so it is with the other buttons for what is on screen. To link one, or another one when asked for in the video window, the menu lists those in the folder of the subtitles. Without any, the file picker of the system opens at once. */
export const VideoMenu: React.FC = () => {
  const text = useText();
  const media = usePlayer((state) => state.media);
  const isOpen = usePlayer((state) => state.isOpen);
  const isChoosing = usePlayer((state) => state.isChoosing);
  const [choices, setChoices] = useState<MediaChoice[] | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Read each time, since the finished video may have been exported in the meantime.
  useEffect(() => {
    if (!isChoosing) return;
    let isCurrent = true;
    void fetchVideos()
      .catch((): MediaChoice[] => [])
      .then((found) => {
        if (!isCurrent) return;
        const isPicked = usePlayer.getState().media?.src.startsWith('blob:') ?? false;
        const hasOthers = found.some(({ isLinked }) => !isLinked || isPicked);
        // Browsers open the picker only shortly after a click. Later than that, the menu has a button for it.
        if (hasOthers || navigator.userActivation?.isActive === false) return setChoices(found);
        chooseVideo(false);
        inputRef.current?.click();
      });
    return () => {
      isCurrent = false;
      setChoices(null);
    };
  }, [isChoosing]);

  const isMenuOpen = isChoosing && choices !== null;
  const isShown = usePresence(isMenuOpen);
  /** The closed menu still has them while it fades out. */
  const lastChoices = useRef<MediaChoice[]>([]);
  if (choices) lastChoices.current = choices;
  const listed = choices ?? lastChoices.current;
  const label = !media ? text.linkVideo : isOpen ? text.hideVideo : text.showVideo;
  const isOnlyHere = media?.src.startsWith('blob:') ?? false;
  const notes = { fits: text.lengthFits, long: text.lengthLong, short: text.lengthShort, unknown: '' };

  return (
    // In a narrow window the menu starts at the left edge of the row, as it would not fit from here.
    <div className="lg:relative flex-shrink-0">
      {/* Linked, it shows or hides the video; another file is chosen in the video window, where the video is. */}
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={`${label} · ${media ? media.name : text.dropHint}`}
        aria-haspopup={media ? undefined : 'menu'}
        aria-expanded={media ? undefined : isMenuOpen}
        onClick={media ? (isOpen ? closePlayer : openPlayer) : () => chooseVideo(!isMenuOpen)}
        className={`w-9 h-9 max-[399px]:w-8 max-[399px]:h-8 flex items-center justify-center rounded-full shadow-sm transition-colors ${
          isOpen || (!media && isMenuOpen)
            ? 'bg-slate-300 dark:bg-slate-500 text-slate-900 dark:text-white'
            : 'bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-600'
        }`}
      >
        <VideoIcon isLinked={media !== null} isOpen={isOpen} />
      </button>

      {isShown && (
        <Menu
          isOpen={isMenuOpen}
          onClose={() => chooseVideo(false)}
          triggerRef={triggerRef}
          aria-label={text.linkVideo}
          className="appear origin-top-left absolute top-full left-0 mt-2 w-[min(24rem,calc(100vw-2rem))] max-h-[60dvh] overflow-y-auto p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none"
        >
          {isOnlyHere && (
            <button type="button" role="menuitemradio" aria-checked onClick={openPlayer} className={itemClasses}>
              <CheckIcon className="w-4 h-4 flex-shrink-0" />
              <span className="min-w-0 flex-1">
                <FileName name={media!.name} />
                <span className="block text-l4 text-slate-500 dark:text-slate-400">{text.onlyThisTab}</span>
              </span>
            </button>
          )}
          {listed.length > 0 && (
            <p aria-hidden="true" className="px-3 pt-1.5 pb-1 text-l4 text-slate-500 dark:text-slate-400">
              {text.videosHere}
            </p>
          )}
          {listed.map(({ name, duration, length, isLinked }) => {
            const isCurrent = isLinked && !isOnlyHere;
            const isWrong = length === 'long' || length === 'short';
            return (
              <button
                key={name}
                type="button"
                role="menuitemradio"
                aria-checked={isCurrent}
                onClick={() => (isCurrent ? openPlayer() : void linkVideo(name).catch(() => {}))}
                className={itemClasses}
              >
                <span className="w-4 h-4 flex-shrink-0">{isCurrent && <CheckIcon className="w-4 h-4" />}</span>
                <span className="min-w-0 flex-1">
                  <FileName name={name} />
                  <span
                    className={`block text-l4 ${isWrong ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}
                  >
                    {[duration !== undefined && clock(duration), notes[length]].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
            );
          })}
          <button
            type="button"
            role="menuitem"
            onClick={() => inputRef.current?.click()}
            className={`${itemClasses} ${listed.length > 0 || isOnlyHere ? 'mt-1' : ''}`}
          >
            <FolderIcon />
            <span className="min-w-0 flex-1">
              {text.pickVideo}
              <span className="block text-l4 text-slate-500 dark:text-slate-400">{text.dropHint}</span>
            </span>
          </button>
        </Menu>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="video/*,audio/*,.mkv"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void linkFile(file);
        }}
      />
    </div>
  );
};
