import React, { useEffect, useRef, useState } from 'react';
import { CollapseIcon, ExpandIcon, XMarkIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { currentText } from '../domain/subtitle/cueOps';
import { useEditorStore } from './store';
import { compareLength, lastEnd } from '../src/length';
import { attachVideo, chooseVideo, closePlayer, usePlayer } from './player';
import { useText } from './text';
import { FileName } from './VideoMenu';

const MARGIN = 12;
const HOME = { right: 24, bottom: 24 };
/** Up to here the window counts as standing at the right edge. */
const AT_EDGE = 64;
const KEY_STEP = 24;
/** Header and caption, for keeping the window on screen. */
const FRAME_HEIGHT = 96;
/** Files that should have a picture; without one, the browser does not know the video codec. */
const VIDEO_NAME = /\.(mp4|m4v|mov|webm|mkv)$/i;

const buttonClasses =
  'flex-shrink-0 p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-white/15 transition-colors';

const moves: Record<string, [number, number]> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
};

/**
 * The video in a small window above the list. It can be moved, enlarged or sent out of the browser.
 * In a narrow window it would cover what the user decides on, so there it has a place of its own over the list.
 */
export const VideoWindow: React.FC = () => {
  const media = usePlayer((state) => state.media);
  // A new file starts with a new element, so nothing of the old one is left.
  return media && <Window key={media.src} src={media.src} name={media.name} />;
};

const Window: React.FC<{ src: string; name: string }> = ({ src, name }) => {
  const text = useText();
  const isOpen = usePlayer((state) => state.isOpen);
  const activeId = usePlayer((state) => state.activeId);
  const caption = useEditorStore((state) => {
    const cue = activeId === null ? undefined : state.cues.find((item) => item.id === activeId);
    return cue && !cue.deleted ? currentText(cue) : '';
  });
  const videoRef = useRef<HTMLVideoElement>(null);
  const windowRef = useRef<HTMLElement>(null);
  const grabbed = useRef<{ x: number; y: number } | null>(null);
  // Measured from the bottom right corner, so the window stays put when the browser is resized.
  const [corner, setCorner] = useState(HOME);
  const [isLarge, setIsLarge] = useState(false);
  /** Width by height; null for sound without a picture. */
  const [aspect, setAspect] = useState<number | null>(16 / 9);
  const [problem, setProblem] = useState<'unplayable' | 'noPicture' | 'short' | 'long' | null>(null);

  useEffect(() => attachVideo(videoRef.current!), []);

  const isUpright = aspect !== null && aspect < 1;
  const width = isUpright ? (isLarge ? 320 : 180) : isLarge ? 600 : 340;
  const isBeside = aspect !== null && !isLarge;
  const height = (aspect === null ? 40 : width / aspect) + FRAME_HEIGHT;

  // An upright video is as high as several lines and would cover what the user decides on, so the list makes room.
  const reserved = isOpen && isUpright && !isLarge && corner.right <= AT_EDGE ? width + corner.right : 0;
  useEffect(() => {
    usePlayer.setState({ reserved });
    return () => usePlayer.setState({ reserved: 0 });
  }, [reserved]);

  const move = (dx: number, dy: number) => {
    const box = windowRef.current!.getBoundingClientRect();
    const within = (value: number, size: number, room: number) =>
      Math.max(MARGIN, Math.min(value, room - size - MARGIN));
    setCorner({
      right: within(window.innerWidth - box.right - dx, box.width, window.innerWidth),
      bottom: within(window.innerHeight - box.bottom - dy, box.height, window.innerHeight),
    });
  };

  const readMetadata = (video: HTMLVideoElement) => {
    setAspect(video.videoWidth > 0 ? video.videoWidth / video.videoHeight : null);
    if (video.videoWidth === 0 && VIDEO_NAME.test(name)) return setProblem('noPicture');
    const { cues } = useEditorStore.getState();
    const length = compareLength(lastEnd(cues), video.duration);
    setProblem(length === 'fits' ? null : length);
  };

  const problems = {
    unplayable: text.videoUnplayable,
    noPicture: text.videoNoPicture,
    short: text.videoShort,
    long: text.videoLong,
  };

  // Refused before the first picture is loaded; pressing again works.
  const floatAboveApps = () => void videoRef.current!.requestPictureInPicture().catch(() => {});

  return (
    <section
      ref={windowRef}
      aria-label={text.video}
      hidden={!isOpen}
      style={
        {
          '--width': `${width}px`,
          '--right': `max(${MARGIN}px, min(${corner.right}px, 100vw - ${width + MARGIN}px))`,
          '--bottom': `max(${MARGIN}px, min(${corner.bottom}px, 100dvh - ${Math.round(height) + MARGIN}px))`,
        } as React.CSSProperties
      }
      className={`max-sm:mx-4 max-sm:mb-2 max-sm:flex-shrink-0 sm:fixed sm:z-40 sm:w-[var(--width)] sm:right-[var(--right)] sm:bottom-[var(--bottom)] sm:max-w-[calc(100vw-24px)] rounded-[16px] overflow-hidden bg-slate-900 text-white sm:shadow-2xl ring-1 ring-white/10 ${
        // The picture on the left, the rest beside it.
        isOpen && isBeside ? 'max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:grid-rows-[auto_auto_1fr]' : ''
      }`}
    >
      <div className="flex items-center gap-0.5 p-1">
        <button
          type="button"
          aria-label={`${name}. ${text.moveVideo}`}
          title={text.moveVideo}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            grabbed.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            if (!grabbed.current) return;
            move(event.clientX - grabbed.current.x, event.clientY - grabbed.current.y);
            grabbed.current = { x: event.clientX, y: event.clientY };
          }}
          onLostPointerCapture={() => (grabbed.current = null)}
          onKeyDown={(event) => {
            const step = moves[event.key];
            if (!step) return;
            event.preventDefault();
            move(...step);
          }}
          className="max-sm:hidden flex-1 min-w-0 px-2 py-1.5 rounded-full text-left text-l4 text-slate-300 truncate cursor-move touch-none select-none"
        >
          <FileName name={name} />
        </button>
        {/* Beside the picture there is no room for a name; the video menu has it. */}
        <p className="sm:hidden flex-1 min-w-0 px-2 py-1.5 text-l4 text-slate-300 truncate">
          {!isBeside && <FileName name={name} />}
        </p>
        {aspect !== null && document.pictureInPictureEnabled && (
          <IconButton label={text.floatVideo} onClick={floatAboveApps} className={buttonClasses}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" className="w-4 h-4">
              <path
                strokeWidth={2}
                strokeLinejoin="round"
                d="M21 10V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h5"
              />
              <rect x="13" y="13" width="9" height="7" rx="1.5" fill="currentColor" stroke="none" />
            </svg>
          </IconButton>
        )}
        {aspect !== null && (
          <IconButton
            label={isLarge ? text.smallerVideo : text.largerVideo}
            onClick={() => setIsLarge(!isLarge)}
            className={buttonClasses}
          >
            {isLarge ? <CollapseIcon className="w-4 h-4" /> : <ExpandIcon className="w-4 h-4" />}
          </IconButton>
        )}
        <IconButton label={text.closeVideo} onClick={closePlayer} className={buttonClasses}>
          <XMarkIcon className="w-4 h-4" />
        </IconButton>
      </div>

      {/* The current line is shown below the picture, where the controls do not cover it. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        ref={videoRef}
        src={src}
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={(event) => readMetadata(event.currentTarget)}
        onError={() => setProblem('unplayable')}
        style={{ aspectRatio: aspect ?? undefined }}
        className={`block w-full bg-black ${aspect === null ? 'h-10' : 'max-h-[60dvh] max-sm:max-h-[34dvh]'} ${isBeside ? 'max-sm:w-auto max-sm:h-28 max-sm:max-w-[55vw] max-sm:col-start-1 max-sm:row-start-1 max-sm:row-span-3' : ''} ${problem === 'unplayable' ? 'hidden' : ''}`}
      />

      {problem && (
        <div role="status" className="px-3 pt-2 text-l4 text-amber-200">
          <p>{problems[problem]}</p>
          <button
            type="button"
            onClick={() => chooseVideo(true)}
            className="mt-1 underline underline-offset-2 hover:text-white transition-colors"
          >
            {text.otherVideo}
          </button>
        </div>
      )}
      <p className="min-h-[44px] max-h-24 overflow-y-auto px-3 py-2 text-center text-sm font-medium whitespace-pre-line break-words">
        {caption}
      </p>
    </section>
  );
};
