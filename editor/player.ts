import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { Cue } from '../domain/subtitle/model';
import { useEditorStore } from './store';
import { savedMakesRoom, saveMakesRoom } from './preferences';
import { changeOf, seconds } from '../src/changes';
import type { View } from '../src/messages';

/** Subtitle times are often a little tight, so a line is played with some sound around it, up to its neighbours. */
const PADDING = 0.3;
const MIN_PADDING = 0.05;
/** Browsers cut the time they are given to millionths of a second, which can put the video just before a line. This much
    later it stands in the line, and still in the same millisecond. */
const INSIDE = 0.0001;

interface PlayerState {
  media: { src: string; name: string } | null;
  /** Whether the window is on screen. The sound of a line also plays without it. */
  isOpen: boolean;
  isPlaying: boolean;
  /** The line being heard. */
  activeId: number | null;
  /** The line before or after it that is heard in its place, to understand it. The active line stays the one in turn. */
  besideId: number | null;
  /** True while only one line is played, false while the video simply runs. */
  isSingleLine: boolean;
  /** Going through the lines that wait for a decision: each decision plays the next one. */
  isReviewing: boolean;
  /** The menu for linking a video is open. */
  isChoosing: boolean;
  /** Room the list leaves for the video on its right, in pixels. */
  reserved: number;
  isUpright: boolean;
}

const nothing = {
  media: null,
  isOpen: false,
  isPlaying: false,
  activeId: null,
  besideId: null,
  isSingleLine: false,
  isReviewing: false,
  isChoosing: false,
  reserved: 0,
  isUpright: false,
};
export const usePlayer = create<PlayerState>()(() => nothing);

/** The user's choice whether the list makes room for the video, for every video; null until they have decided. */
const useRoom = create<{ makesRoom: boolean | null }>()(() => ({ makesRoom: savedMakesRoom() }));

/** From here on the lines have more room than they need (see `.line-list` in styles.css), so the video gets the right side. */
const wideWindow = matchMedia('(min-width: 1432px)');
const onWideChange = (listener: () => void) => {
  wideWindow.addEventListener('change', listener);
  return () => wideWindow.removeEventListener('change', listener);
};

/** An upright video is as high as several lines and would cover what the user decides on, so there it is the default,
    as it is in a wide window. */
export function useMakesRoom(): boolean {
  const isUpright = usePlayer((state) => state.isUpright);
  const isWide = useSyncExternalStore(onWideChange, () => wideWindow.matches);
  return useRoom((state) => state.makesRoom) ?? (isUpright || isWide);
}

export function setMakesRoom(makesRoom: boolean) {
  saveMakesRoom(makesRoom);
  useRoom.setState({ makesRoom });
}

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
  const now = usePlayer.getState();
  if (activeId !== now.activeId || now.besideId !== null) usePlayer.setState({ activeId, besideId: null });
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
    seekListeners.forEach((listener) => listener(element.currentTime));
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
    usePlayer.setState({ isPlaying: false, activeId: null, besideId: null, isSingleLine: false, isReviewing: false });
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

/** Plays one line from its beginning and stops. With `beside`, that line is heard, but `cue` stays the active one. */
export function playLine(cue: Cue, beside?: Cue) {
  if (!video) return;
  setLine(rangeOf(beside ?? cue));
  usePlayer.setState({
    activeId: cue.id,
    besideId: beside?.id ?? null,
    ...(!wasClosed && !document.pictureInPictureElement && { isOpen: true }),
  });
  video.currentTime = line!.start;
  // Files the browser cannot play report an error event, which the window shows.
  void video.play().catch(() => {});
}

/** Plays one line; a second press stops it early. */
export function toggleLine(cue: Cue, beside?: Cue) {
  const { isPlaying, activeId, besideId } = usePlayer.getState();
  if (isPlaying && activeId === cue.id && besideId === (beside?.id ?? null)) video?.pause();
  else playLine(cue, beside);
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

/** The line that is heard, or the last one before the place where the video stands. */
export function lineAtVideo(): Cue | undefined {
  if (!video) return undefined;
  const { currentTime } = video;
  const { activeId, besideId } = usePlayer.getState();
  const kept = useEditorStore.getState().cues.filter((cue) => !cue.deleted);
  return (
    kept.find((cue) => cue.id === (besideId ?? activeId)) ??
    kept.filter((cue) => timesOf(cue)[0] <= currentTime).at(-1) ??
    kept[0]
  );
}

/** Moves the video to the start of the line before or after the one it stands in. It goes on playing, or stays paused. */
export function stepLine(direction: -1 | 1) {
  if (!video) return;
  const { currentTime } = video;
  const kept = useEditorStore.getState().cues.filter((cue) => !cue.deleted);
  // Between two lines, the one that was just heard is the one before.
  const from = cueAt(currentTime);
  const before = from ? timesOf(from)[0] : currentTime + 0.001;
  const to =
    direction > 0
      ? kept.find((cue) => timesOf(cue)[0] > currentTime)
      : kept.filter((cue) => timesOf(cue)[0] < before).at(-1);
  if (!to) return;
  setLine(null);
  usePlayer.setState({ activeId: to.id, besideId: null });
  video.currentTime = timesOf(to)[0] + INSIDE;
}

/** Where the video stands, in seconds; null without a video. */
export const videoTime = (): number | null => video?.currentTime ?? null;

/** Shows the picture at a time, without playing. Used to set the time of an added line by eye. */
export function showTime(time: number) {
  if (!video) return;
  video.pause();
  setLine(null);
  video.currentTime = Math.max(0, time);
  usePlayer.setState(!wasClosed && !document.pictureInPictureElement ? { isOpen: true } : {});
}

/** Plays a stretch that is no line yet, and stops at its end. */
export function playStretch(start: number, end: number) {
  if (!video) return;
  setLine({ start: Math.max(0, start), end });
  usePlayer.setState({
    activeId: null,
    besideId: null,
    ...(!wasClosed && !document.pictureInPictureElement && { isOpen: true }),
  });
  video.currentTime = line!.start;
  void video.play().catch(() => {});
}

export const pauseVideo = () => video?.pause();

const seekListeners = new Set<(time: number) => void>();

/** Tells where the video was moved to, by its own progress bar or otherwise. Returns how to stop listening. */
export function watchSeeking(listener: (time: number) => void): () => void {
  seekListeners.add(listener);
  return () => void seekListeners.delete(listener);
}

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

/** For another browser: whether the video shows and where it stands. */
export function playerView(): View['video'] {
  const { media, isOpen } = usePlayer.getState();
  if (!media) return null;
  return {
    isOpen,
    time: video?.currentTime ?? 0,
    makesRoom: useRoom.getState().makesRoom,
    ...(media.src.startsWith('blob:') && { local: media.name }),
  };
}

/** Shows the video as it was elsewhere, but paused: browsers do not let a page start with sound. */
export function restorePlayer({ isOpen, time, makesRoom }: NonNullable<View['video']>) {
  if (typeof makesRoom === 'boolean') setMakesRoom(makesRoom);
  if (!usePlayer.getState().media) return;
  usePlayer.setState({ isOpen });
  const element = video;
  if (!element || time === 0) return;
  const seek = () => void (element.currentTime = time);
  if (element.readyState > 0) seek();
  else element.addEventListener('loadedmetadata', seek, { once: true });
}

export const chooseVideo = (isChoosing: boolean) => usePlayer.setState({ isChoosing });

export function setMedia(media: PlayerState['media'], isOpen = false) {
  const { media: previous } = usePlayer.getState();
  if (previous?.src.startsWith('blob:')) URL.revokeObjectURL(previous.src);
  wasClosed = false;
  usePlayer.setState({ ...nothing, media, isOpen });
}

/** For a video the server cannot find on the disk. It stays in this tab: the file is not copied or sent anywhere. */
export const pickMedia = (file: File) => setMedia({ src: URL.createObjectURL(file), name: file.name }, true);
