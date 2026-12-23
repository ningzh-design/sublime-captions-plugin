import { create } from 'zustand';
import type { Cue } from '../domain/subtitle/model';
import { useEditorStore } from './store';
import { changeOf, seconds } from '../src/changes';

/** Subtitle times are often a little tight, so a line is played with some sound around it, up to its neighbours. */
const PADDING = 0.3;
const MIN_PADDING = 0.05;

interface PlayerState {
  media: { src: string; name: string } | null;
  /** Whether the window is on screen. The sound of a line also plays without it. */
  isOpen: boolean;
  isPlaying: boolean;
  /** The line being heard. */
  activeId: number | null;
  /** True while only one line is played, false while the video simply runs. */
  isSingleLine: boolean;
  /** Going through the lines that wait for a decision: each decision plays the next one. */
  isReviewing: boolean;
  /** The menu for linking a video is open. */
  isChoosing: boolean;
  /** Room the list leaves for an upright video on its right, in pixels. */
  reserved: number;
}

const nothing = {
  media: null,
  isOpen: false,
  isPlaying: false,
  activeId: null,
  isSingleLine: false,
  isReviewing: false,
  isChoosing: false,
  reserved: 0,
};
export const usePlayer = create<PlayerState>()(() => nothing);

let video: HTMLVideoElement | null = null;
let line: { start: number; end: number } | null = null;
let frame = 0;
/** Until the user closes the window, the first line they play brings it up. */
let wasClosed = false;
/** The running video was paused because the user started to edit a line. */
let isPausedForEdit = false;

const times = new WeakMap<Cue, [number, number]>();
export const timesOf = (cue: Cue) => {
  let found = times.get(cue);
  if (!found) times.set(cue, (found = [seconds(cue.start), seconds(cue.end)]));
  return found;
};

const cueAt = (time: number) =>
  useEditorStore.getState().cues.find((cue) => {
    const [start, end] = timesOf(cue);
    return !cue.deleted && start <= time && time < end;
  });

const setLine = (next: typeof line) => {
  line = next;
  usePlayer.setState({ isSingleLine: next !== null });
};

/** Marks the line that belongs to the current picture. */
function findLine() {
  const activeId = cueAt(video!.currentTime)?.id ?? null;
  if (activeId !== usePlayer.getState().activeId) usePlayer.setState({ activeId });
}

/** Stops at the end of a single line, which stays marked; otherwise keeps up with the video. */
function follow() {
  if (!video) return;
  if (line) {
    if (video.currentTime < line.end) return;
    video.pause();
    setLine(null);
    return;
  }
  if (!video.paused) findLine();
}

// Frames are exact but stop in a hidden tab, for example when the picture floats above another app.
const tick = () => {
  follow();
  frame = requestAnimationFrame(tick);
};

/** Follows the video element for as long as it exists. */
export function attachVideo(element: HTMLVideoElement) {
  video = element;
  const onPlay = () => {
    usePlayer.setState({ isPlaying: true });
    cancelAnimationFrame(frame);
    tick();
  };
  const onPause = () => {
    usePlayer.setState({ isPlaying: false });
    cancelAnimationFrame(frame);
  };
  const onSeeking = () => {
    // Jumping with the video's own controls leaves the line.
    if (line && (element.currentTime < line.start - 0.05 || element.currentTime > line.end)) setLine(null);
    if (!line) findLine();
  };
  // While the picture floats above other apps, the window would only be in the way.
  const onFloat = () => usePlayer.setState({ isOpen: false });
  const onReturn = () => usePlayer.setState({ isOpen: true });
  element.addEventListener('enterpictureinpicture', onFloat);
  element.addEventListener('leavepictureinpicture', onReturn);
  element.addEventListener('play', onPlay);
  element.addEventListener('pause', onPause);
  element.addEventListener('seeking', onSeeking);
  element.addEventListener('timeupdate', follow);
  return () => {
    cancelAnimationFrame(frame);
    element.removeEventListener('enterpictureinpicture', onFloat);
    element.removeEventListener('leavepictureinpicture', onReturn);
    element.removeEventListener('play', onPlay);
    element.removeEventListener('pause', onPause);
    element.removeEventListener('seeking', onSeeking);
    element.removeEventListener('timeupdate', follow);
    element.pause();
    if (video === element) video = null;
    line = null;
    isPausedForEdit = false;
    usePlayer.setState({ isPlaying: false, activeId: null, isSingleLine: false, isReviewing: false });
  };
}

/** When to start and stop so that a line is heard whole, without the words of the lines beside it. */
function rangeOf(cue: Cue) {
  const { cues } = useEditorStore.getState();
  const index = cues.findIndex((item) => item.id === cue.id);
  const [start, end] = timesOf(cue);
  const room = (gap: number) => Math.min(PADDING, Math.max(MIN_PADDING, gap));
  const before = index > 0 ? start - timesOf(cues[index - 1])[1] : PADDING;
  const after = index < cues.length - 1 ? timesOf(cues[index + 1])[0] - end : PADDING;
  return { start: Math.max(0, start - room(before)), end: end + room(after) };
}

/** Plays one line from its beginning and stops. */
export function playLine(cue: Cue) {
  if (!video) return;
  setLine(rangeOf(cue));
  usePlayer.setState({ activeId: cue.id, ...(!wasClosed && !document.pictureInPictureElement && { isOpen: true }) });
  video.currentTime = line!.start;
  // Files the browser cannot play report an error event, which the window shows.
  void video.play().catch(() => {});
}

/** Plays one line; a second press stops it early. */
export function toggleLine(cue: Cue) {
  const { isPlaying, activeId } = usePlayer.getState();
  if (isPlaying && activeId === cue.id) video?.pause();
  else playLine(cue);
}

export const isWaiting = (cue: Cue | undefined) => cue !== undefined && changeOf(cue).kind === 'check';

/** The next line that waits for a decision, starting over at the end. */
export const nextWaiting = (cues: Cue[], id: number) =>
  cues.slice(cues.findIndex((cue) => cue.id === id) + 1).find(isWaiting) ?? cues.find(isWaiting);

export function startReview(id?: number) {
  const { cues } = useEditorStore.getState();
  const first = cues.find((cue) => cue.id === id && isWaiting(cue)) ?? cues.find(isWaiting);
  if (!first) return;
  usePlayer.setState({ isReviewing: true });
  playLine(first);
}

export function stopReview() {
  if (!usePlayer.getState().isReviewing) return;
  video?.pause();
  usePlayer.setState({ isReviewing: false });
}

/** However the line was settled (a choice, an edit, an undo), the next open one follows. */
function continueReview(cues: Cue[], previous: Cue[]) {
  const { isReviewing, activeId } = usePlayer.getState();
  if (!isReviewing || activeId === null) return;
  if (isWaiting(cues.find((cue) => cue.id === activeId)) || !isWaiting(previous.find((cue) => cue.id === activeId)))
    return;
  const next = nextWaiting(cues, activeId);
  if (!next) stopReview();
  else if (!useEditorStore.getState().editing) playLine(next);
}

/** The running video waits while a line is edited, then goes on from that line. */
function followEditing(edited: number | undefined, previous: number | undefined) {
  if (edited !== undefined) {
    if (previous === undefined && video && !video.paused && !line) {
      isPausedForEdit = true;
      video.pause();
    }
    return;
  }
  const cue = useEditorStore.getState().cues.find((item) => item.id === previous);
  if (!isPausedForEdit || !video || !cue) return;
  isPausedForEdit = false;
  setLine(null);
  video.currentTime = rangeOf(cue).start;
  void video.play().catch(() => {});
}

useEditorStore.subscribe((state, previous) => {
  if (state.editing?.id !== previous.editing?.id) followEditing(state.editing?.id, previous.editing?.id);
  if (state.cues !== previous.cues) continueReview(state.cues, previous.cues);
});

export function openPlayer() {
  // Leaving picture-in-picture brings the window back.
  if (document.pictureInPictureElement) return void document.exitPictureInPicture();
  usePlayer.setState({ isOpen: true });
}

export function closePlayer() {
  wasClosed = true;
  isPausedForEdit = false;
  video?.pause();
  usePlayer.setState({ isOpen: false, isReviewing: false });
}

export const chooseVideo = (isChoosing: boolean) => usePlayer.setState({ isChoosing });

export function setMedia(media: PlayerState['media'], isOpen = false) {
  const { media: previous } = usePlayer.getState();
  if (previous?.src.startsWith('blob:')) URL.revokeObjectURL(previous.src);
  wasClosed = false;
  usePlayer.setState({ ...nothing, media, isOpen });
}

/** A video picked in the editor stays in this tab: the file is not copied or sent anywhere. */
export const pickMedia = (file: File) => setMedia({ src: URL.createObjectURL(file), name: file.name }, true);
