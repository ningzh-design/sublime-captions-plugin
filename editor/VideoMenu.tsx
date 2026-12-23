import React, { useEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronDownIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import type { MediaChoice } from '../src/messages';
import { chooseVideo, closePlayer, openPlayer, usePlayer } from './player';
import { fetchVideos, linkFile, linkVideo } from './sync';
import { useText } from './text';

const pill = 'h-9 inline-flex items-center rounded-full text-l5 font-medium transition-colors';
const segment = 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600';
const itemClasses =
  'w-full px-3 py-2 flex items-center gap-2.5 rounded-lg text-left text-l5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors';

const VideoIcon: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    className="w-4 h-4 flex-shrink-0"
  >
    <rect x="2.5" y="6" width="12.5" height="12" rx="2.5" />
    <path strokeLinejoin="round" d="m15 11 6-3.5v9L15 13" />
  </svg>
);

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

/** Shows or hides the video, and links another one: from the folder of the subtitles or from anywhere else. */
export const VideoMenu: React.FC = () => {
  const text = useText();
  const media = usePlayer((state) => state.media);
  const isOpen = usePlayer((state) => state.isOpen);
  const isChoosing = usePlayer((state) => state.isChoosing);
  const [choices, setChoices] = useState<MediaChoice[]>([]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Read each time, since the finished video may have been exported in the meantime.
  useEffect(() => {
    if (!isChoosing) return;
    let isCurrent = true;
    fetchVideos().then(
      (found) => isCurrent && setChoices(found),
      () => isCurrent && setChoices([]),
    );
    return () => {
      isCurrent = false;
    };
  }, [isChoosing]);

  const isOnlyHere = media?.src.startsWith('blob:') ?? false;
  const notes = { fits: text.lengthFits, long: text.lengthLong, short: text.lengthShort, unknown: '' };

  const trigger = {
    ref: triggerRef,
    type: 'button' as const,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': isChoosing,
    onClick: () => chooseVideo(!isChoosing),
  };

  return (
    <div className="relative flex-shrink-0">
      {media ? (
        <div className="flex items-center bg-white dark:bg-slate-700 rounded-full shadow-sm">
          <button
            type="button"
            aria-label={isOpen ? text.hideVideo : text.showVideo}
            title={media.name}
            onClick={isOpen ? closePlayer : openPlayer}
            className={`${pill} ${segment} gap-1.5 pl-3 sm:pl-4 pr-2`}
          >
            <VideoIcon />
            <span className="hidden min-[560px]:inline">{isOpen ? text.hideVideo : text.showVideo}</span>
          </button>
          <button
            {...trigger}
            aria-label={text.otherVideo}
            title={text.otherVideo}
            className={`${pill} ${segment} px-2.5`}
          >
            <ChevronDownIcon aria-hidden="true" className="w-3 h-3 opacity-80" />
          </button>
        </div>
      ) : (
        <button {...trigger} className={`${pill} ${segment} gap-1.5 px-3 sm:px-4 bg-white dark:bg-slate-700 shadow-sm`}>
          <VideoIcon />
          {text.linkVideo}
        </button>
      )}

      {isChoosing && (
        <Menu
          onClose={() => chooseVideo(false)}
          triggerRef={triggerRef}
          aria-label={text.linkVideo}
          className="absolute top-full right-0 mt-2 w-[min(24rem,calc(100vw-2rem))] max-h-[60dvh] overflow-y-auto p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none"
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
          {choices.length > 0 && (
            <p aria-hidden="true" className="px-3 pt-1.5 pb-1 text-l4 text-slate-500 dark:text-slate-400">
              {text.videosHere}
            </p>
          )}
          {choices.map(({ name, duration, length, isLinked }) => {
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
            className={`${itemClasses} ${choices.length > 0 || isOnlyHere ? 'mt-1' : ''}`}
          >
            <span className="w-4 h-4 flex-shrink-0 text-center leading-4" aria-hidden="true">
              …
            </span>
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
