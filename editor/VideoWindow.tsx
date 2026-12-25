import React, { useEffect, useRef, useState } from 'react';
import { CollapseIcon, ExpandIcon, PlusIcon, XMarkIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { Video } from '@videojs/react/video';
import { useEditorStore } from './store';
import { compareLength, lastEnd } from '../src/length';
import { versionText } from '../src/versions';
import { PlayerControls, PlayerFrame } from './PlayerControls';
import { PlayerSettings, useCaptionStyle, useCaptionVersion } from './PlayerSettings';
import { savedVideoWidth, saveVideoWidth } from './preferences';
import { estimateEnd, formatTime } from './lineTime';
import {
  attachVideo,
  chooseVideo,
  closePlayer,
  pauseVideo,
  timesOf,
  useMakesRoom,
  usePlayer,
  videoTime,
} from './player';
import { useConnection } from './sync';
import { useText } from './text';
import { FileName } from './VideoMenu';

const MARGIN = 12;
const HOME = { right: 24, bottom: 24 };
/** Up to here the window counts as standing at the right edge. */
const AT_EDGE = 64;
const KEY_STEP = 24;
/** Header and caption, for keeping the window on screen. */
const FRAME_HEIGHT = 96;
/** Widths the enlarge button switches between, and the least that keeps the buttons usable. */
const WIDTHS = { wide: { min: 220, small: 340, large: 600 }, upright: { min: 160, small: 180, large: 320 } };
/** Files that should have a picture; without one, the browser does not know the video codec. */
const VIDEO_NAME = /\.(mp4|m4v|mov|webm|mkv)$/i;

const buttonClasses =
  'flex-shrink-0 p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-white/15 transition-colors';

/** Without a picture, or beside a small one: quiet words in the place of the caption, since adding a line is a side task. */
const addBelowClasses =
  'inline-flex items-center gap-1 pl-2 pr-3 py-1 rounded-full text-l4 text-slate-400 hover:text-white focus-visible:text-white hover:bg-white/10 focus-visible:bg-white/10 transition-colors';

/** The bar at the top, laid over the picture. Its shade lets a press through to the picture. An open menu keeps it. */
const floatingBar =
  'sm:absolute sm:z-10 sm:inset-x-0 sm:top-0 sm:pb-6 sm:rounded-t-[16px] sm:bg-gradient-to-b sm:from-black/70 sm:to-transparent sm:pointer-events-none sm:[&>*]:pointer-events-auto sm:[&_button]:text-white sm:opacity-0 sm:group-hover/window:opacity-100 sm:group-has-[:focus-visible]/window:opacity-100 sm:has-[[aria-expanded=true]]:opacity-100 sm:transition-opacity';

/** Opens the form for a new line at the picture the video stands at. The list shows the form. */
function addLineHere() {
  pauseVideo();
  if (document.fullscreenElement) void document.exitFullscreen();
  const time = videoTime();
  if (time === null) return;
  const store = useEditorStore.getState();
  if (store.inserting) return;
  // The marked line can be behind the picture, for example after a stretch was played, so the time itself decides.
  const isTaken = store.cues.some((cue) => {
    const [start, end] = timesOf(cue);
    return !cue.deleted && start <= time && time < end;
  });
  if (isTaken) return;
  // Text that is being typed in another line is kept.
  store.saveEdit();
  const { cues } = useEditorStore.getState();
  // The file's order, which is the order of time, decides where the form stands.
  let after = 0;
  for (const cue of cues) if (timesOf(cue)[0] <= time) after = cue.id;
  useEditorStore.setState({
    inserting: {
      after,
      start: formatTime(time),
      end: formatTime(estimateEnd(time, '', cues)),
      text: '',
      isEndSet: false,
    },
  });
}

const moves: Record<string, [number, number]> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
};

/** Which way an edge or corner moves outwards. They reach a little out of the window, clear of its buttons. The top left corner is a button, for the keyboard. */
const grips: { x: -1 | 0 | 1; y: -1 | 0 | 1; className: string }[] = [
  { x: 0, y: -1, className: '-top-1 inset-x-3 h-2 cursor-ns-resize' },
  { x: 0, y: 1, className: '-bottom-1 inset-x-3 h-2 cursor-ns-resize' },
  { x: -1, y: 0, className: '-left-1 inset-y-3 w-2 cursor-ew-resize' },
  { x: 1, y: 0, className: '-right-1 inset-y-3 w-2 cursor-ew-resize' },
  { x: 1, y: -1, className: '-top-1 -right-1 w-4 h-4 cursor-nesw-resize' },
  { x: -1, y: 1, className: '-bottom-1 -left-1 w-4 h-4 cursor-nesw-resize' },
  { x: 1, y: 1, className: '-bottom-1 -right-1 w-4 h-4 cursor-nwse-resize' },
];

/**
 * The video in a small window above the list. It can be moved, resized or sent out of the browser.
 * In a narrow window it would cover what the user decides on, so there it has a place of its own over the list.
 */
export const VideoWindow: React.FC<{ onFind: () => void }> = ({ onFind }) => {
  const media = usePlayer((state) => state.media);
  // A new file starts with a new element, so nothing of the old one is left.
  return media && <Window key={media.src} src={media.src} name={media.name} onFind={onFind} />;
};

const Window: React.FC<{ src: string; name: string; onFind: () => void }> = ({ src, name, onFind }) => {
  const text = useText();
  const isOpen = usePlayer((state) => state.isOpen);
  const isPlaying = usePlayer((state) => state.isPlaying);
  const activeId = usePlayer((state) => state.activeId);
  const heardId = usePlayer((state) => state.besideId ?? state.activeId);
  const version = useCaptionVersion();
  const caption = useEditorStore((state) => {
    const cue = heardId === null ? undefined : state.cues.find((item) => item.id === heardId);
    return cue && !cue.deleted ? versionText(cue, version) : '';
  });
  const isAss = useEditorStore((state) => state.document?.format === 'ass');
  const isInserting = useEditorStore((state) => state.inserting !== null);
  const online = useConnection((state) => state.online);
  const videoRef = useRef<HTMLVideoElement>(null);
  const windowRef = useRef<HTMLElement>(null);
  const grabbed = useRef<{ x: number; y: number } | null>(null);
  const resizing = useRef<{
    x: number;
    y: number;
    startX: number;
    startY: number;
    start: { box: DOMRect; frame: number };
    /** Null until the pointer moves: a click changes nothing. */
    width: number | null;
  } | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  // Measured from the bottom right corner, so the window stays put when the browser is resized.
  const [corner, setCorner] = useState(HOME);
  /** Width by height; null for sound without a picture. */
  const [aspect, setAspect] = useState<number | null>(16 / 9);
  const [problem, setProblem] = useState<'unplayable' | 'noPicture' | 'short' | 'long' | null>(null);
  /** Before the video is read, it has no time to add a line at. */
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => attachVideo(videoRef.current!), []);

  const captionStyle = useCaptionStyle();
  /** Two languages take two lines. Their room is kept while there is no line, so the window does not jump. */
  const captionRoom = version === 'translation-first' ? 'min-h-[calc(2lh+1rem)]' : 'min-h-[44px]';
  const hasPicture = aspect !== null && problem !== 'unplayable';
  const isOnPicture = hasPicture && captionStyle.position !== 'below';

  const isUpright = aspect !== null && aspect < 1;
  const widths = isUpright ? WIDTHS.upright : WIDTHS.wide;
  const [chosen, setChosen] = useState(() => ({ wide: savedVideoWidth(false), upright: savedVideoWidth(true) }));
  const width = (aspect !== null && chosen[isUpright ? 'upright' : 'wide']) || widths.small;
  const isLarge = width > (widths.small + widths.large) / 2;
  const isBeside = aspect !== null && !isLarge;
  const height = (aspect === null ? 52 : width / aspect) + FRAME_HEIGHT;

  // Enlarged, the video is what the user looks at, and it would leave too little of the list.
  const makesRoom = useMakesRoom();
  const reserved = isOpen && makesRoom && !isLarge && corner.right <= AT_EDGE ? width + corner.right : 0;
  // The lines would wrap anew with every step of a drag, so they wait for its end.
  useEffect(() => {
    if (!isResizing) usePlayer.setState({ reserved });
  }, [reserved, isResizing]);
  useEffect(() => () => usePlayer.setState({ reserved: 0 }), []);

  const setWidth = (next: number) => setChosen({ ...chosen, [isUpright ? 'upright' : 'wide']: next });
  const keepWidth = (next: number) => {
    setWidth(next);
    saveVideoWidth(isUpright, next);
  };

  const measure = () => {
    const box = windowRef.current!.getBoundingClientRect();
    return { box, frame: box.height - videoRef.current!.getBoundingClientRect().height };
  };

  /** The nearest width that fits when the window grows this way while the opposite side stays where it is. */
  const fit = (wanted: number, x: number, y: number, { box, frame }: ReturnType<typeof measure>) => {
    const across = x < 0 ? box.right : x > 0 ? window.innerWidth - box.left : window.innerWidth - MARGIN;
    const down = y < 0 ? box.bottom : y > 0 ? window.innerHeight - box.top : window.innerHeight - MARGIN;
    const highest = (down - MARGIN - Math.max(frame, FRAME_HEIGHT)) * aspect!;
    return Math.round(Math.max(widths.min, Math.min(wanted, across - MARGIN, highest)));
  };

  const resize = (event: React.PointerEvent) => {
    if (!resizing.current) return;
    const { x, y, startX, startY, start } = resizing.current;
    // The picture keeps its shape, so only the way along the diagonal counts.
    const [ax, ay] = [Math.abs(x), Math.abs(y) / aspect!];
    const along = x * (event.clientX - startX) * ax + y * (event.clientY - startY) * ay;
    const next = fit(start.box.width + along / (ax * ax + ay * ay), x, y, start);
    resizing.current.width = next;
    setWidth(next);
    setCorner((current) => ({
      right: x > 0 ? window.innerWidth - start.box.left - next : current.right,
      bottom: y > 0 ? window.innerHeight - start.box.top - start.frame - next / aspect! : current.bottom,
    }));
  };

  const gripHandlers = (x: -1 | 0 | 1, y: -1 | 0 | 1) => ({
    onPointerDown: (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      resizing.current = { x, y, startX: event.clientX, startY: event.clientY, start: measure(), width: null };
      setIsResizing(true);
    },
    onPointerMove: resize,
    onLostPointerCapture: () => {
      if (resizing.current?.width) keepWidth(resizing.current.width);
      resizing.current = null;
      setIsResizing(false);
    },
  });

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
    setIsLoaded(true);
    setAspect(video.videoWidth > 0 ? video.videoWidth / video.videoHeight : null);
    usePlayer.setState({ isUpright: video.videoWidth < video.videoHeight });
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

  // Only while the video stands still: while it runs, the button would come and go between the lines.
  const canAdd = isLoaded && problem === null && !isPlaying && activeId === null && !isAss && online && !isInserting;

  // Refused before the first picture is loaded; pressing again works.
  const floatAboveApps = () => void videoRef.current!.requestPictureInPicture().catch(() => {});

  return (
    <section
      ref={windowRef}
      aria-label={text.video}
      hidden={!isOpen}
      style={
        {
          // Also in a browser window that has become smaller, the whole picture shows.
          '--width': `max(${widths.min}px, min(${width}px, 100vw - ${2 * MARGIN}px, (100dvh - ${FRAME_HEIGHT + 2 * MARGIN}px) * ${aspect ?? 100}))`,
          '--right': `max(${MARGIN}px, min(${corner.right}px, 100vw - ${width + MARGIN}px))`,
          '--bottom': `max(${MARGIN}px, min(${corner.bottom}px, 100dvh - ${Math.round(height) + MARGIN}px))`,
        } as React.CSSProperties
      }
      className={`max-sm:mx-4 max-sm:mb-2 max-sm:flex-shrink-0 sm:fixed sm:z-40 sm:w-[var(--width)] sm:right-[var(--right)] sm:bottom-[var(--bottom)] group/window rounded-[16px] max-sm:overflow-hidden bg-slate-900 text-white sm:shadow-2xl ring-1 ring-white/10 ${
        // The picture on the left, the rest beside it.
        isOpen && isBeside ? 'max-sm:grid max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:grid-rows-[auto_auto_1fr]' : ''
      }`}
    >
      {/* Over a picture, the name and the buttons show only while the window is pointed at or used, so nothing else covers it. */}
      <div className={`flex items-center gap-0.5 p-1 ${hasPicture ? floatingBar : ''}`}>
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
          className={`max-sm:hidden flex-1 min-w-0 px-2 py-1.5 rounded-full text-left text-l4 text-slate-300 ${hasPicture ? 'sm:text-white' : ''} truncate cursor-move touch-none select-none`}
        >
          <FileName name={name} />
        </button>
        {/* Beside the picture there is no room for a name; the button in the toolbar has it. */}
        <p className="sm:hidden flex-1 min-w-0 px-2 py-1.5 text-l4 text-slate-300 truncate">
          {!isBeside && <FileName name={name} />}
        </p>
        <PlayerSettings
          windowRef={windowRef}
          hasPicture={aspect !== null}
          isBeside={isBeside}
          onFloat={aspect !== null && document.pictureInPictureEnabled ? floatAboveApps : undefined}
          className={buttonClasses}
        />
        {aspect !== null && (
          <IconButton
            label={isLarge ? text.smallerVideo : text.largerVideo}
            onClick={() => keepWidth(isLarge ? widths.small : widths.large)}
            className={buttonClasses}
          >
            {isLarge ? <CollapseIcon className="w-4 h-4" /> : <ExpandIcon className="w-4 h-4" />}
          </IconButton>
        )}
        <IconButton label={text.closeVideo} onClick={closePlayer} className={buttonClasses}>
          <XMarkIcon className="w-4 h-4" />
        </IconButton>
      </div>

      <PlayerFrame
        // The picture begins the window and takes its upper corners. With nothing below it, also the lower ones.
        className={`group/picture relative [&:fullscreen]:flex [&:fullscreen]:items-center ${hasPicture ? `sm:overflow-hidden [&:fullscreen]:rounded-none ${isOnPicture && !problem ? 'sm:rounded-[16px]' : 'sm:rounded-t-[16px]'}` : ''} ${isBeside ? 'max-sm:col-start-1 max-sm:row-start-1 max-sm:row-span-3' : ''}`}
      >
        <Video
          ref={videoRef}
          src={src}
          playsInline
          preload="metadata"
          onLoadedMetadata={(event) => readMetadata(event.currentTarget)}
          onError={() => setProblem('unplayable')}
          style={{ aspectRatio: aspect ?? undefined }}
          className={`block w-full bg-black max-sm:max-h-[34dvh] group-[:fullscreen]/picture:!w-full group-[:fullscreen]/picture:!h-full group-[:fullscreen]/picture:!max-w-none group-[:fullscreen]/picture:!max-h-none ${isBeside ? 'max-sm:w-auto max-sm:h-28 max-sm:max-w-[55vw]' : ''} ${hasPicture ? '' : 'hidden'}`}
        />
        {hasPicture && caption && (
          <p
            style={captionStyle.css}
            // The controls take up the lower edge while they show. The full screen has no room below the picture.
            className={`player-caption ${isOnPicture ? (isBeside ? 'max-sm:hidden group-[:fullscreen]/picture:!block' : '') : 'hidden group-[:fullscreen]/picture:block'} absolute inset-x-2 pointer-events-none text-center font-medium whitespace-pre-line break-words [text-shadow:0_0_2px_#000,0_0_4px_#000,0_1px_6px_#000] transition-[bottom] motion-reduce:transition-none ${
              captionStyle.position === 'top'
                ? 'top-2'
                : 'bottom-3 group-has-[.player-controls[data-visible]]/picture:bottom-16'
            }`}
          >
            {caption}
          </p>
        )}
        {problem !== 'unplayable' && (
          <PlayerControls
            hasPicture={hasPicture}
            onFind={onFind}
            onAdd={hasPicture && canAdd ? addLineHere : undefined}
            // A small picture in a narrow window has words beside it instead.
            addClassName={isBeside ? 'max-sm:hidden' : ''}
          />
        )}
      </PlayerFrame>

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
      {/* Below the picture, the controls never cover it. A small one in a narrow window has no room for it. */}
      {(!isOnPicture || isBeside) &&
        (canAdd ? (
          // As high as an empty caption, so the window keeps its size.
          <div
            style={{ fontSize: captionStyle.css.fontSize, lineHeight: captionStyle.css.lineHeight }}
            className={`${isOnPicture ? 'sm:hidden' : ''} ${captionRoom} flex items-center justify-center px-3 py-2`}
          >
            <button
              type="button"
              onClick={addLineHere}
              className={`${hasPicture ? 'sm:hidden' : ''} ${addBelowClasses}`}
            >
              <PlusIcon className="w-3.5 h-3.5" />
              {text.addHere}
            </button>
          </div>
        ) : (
          <p
            style={captionStyle.css}
            className={`${isOnPicture ? 'sm:hidden' : ''} ${captionRoom} max-h-24 overflow-y-auto px-3 py-2 text-center font-medium whitespace-pre-line break-words`}
          >
            {caption}
          </p>
        ))}

      {aspect !== null && (
        <>
          {grips.map(({ x, y, className }) => (
            <div
              key={`${x} ${y}`}
              aria-hidden="true"
              {...gripHandlers(x, y)}
              className={`max-sm:hidden absolute z-20 touch-none ${className}`}
            />
          ))}
          <button
            type="button"
            aria-label={text.resizeVideo}
            title={text.resizeVideo}
            {...gripHandlers(-1, -1)}
            onKeyDown={(event) => {
              const step = moves[event.key];
              if (!step) return;
              event.preventDefault();
              // As if the key moved this corner.
              keepWidth(fit(width - step[0] - step[1], -1, -1, measure()));
            }}
            className="max-sm:hidden absolute z-20 -top-1 -left-1 w-5 h-5 rounded-tl-[16px] cursor-nwse-resize touch-none"
          />
        </>
      )}
    </section>
  );
};
