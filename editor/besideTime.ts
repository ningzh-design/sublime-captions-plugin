import { useEffect, useState } from 'react';

// Chrome draws the controls of a video and does not say where they are. These are its measures, in pixels: the play
// button, the time, then from the right edge the menu, full screen and sound, all in one row over the progress bar.
const PLAY_WIDTH = 48;
const RIGHT_BUTTONS_WIDTH = 3 * 48;
/** The volume slides out of the sound button to the left while that is pointed at. */
const VOLUME_WIDTH = 52;
const ROW = { top: 72, bottom: 24 };
const GAP = 2;
/** Of the button that stands beside the time: its icon and padding. */
const BUTTON_SIZE = 28;

/** Where the row's middle is, from the lower edge, for a button of this size. */
export const BESIDE_TIME_BOTTOM = (ROW.top + ROW.bottom - BUTTON_SIZE) / 2;

/** The widest text the player shows as the time: at the end of the video. */
export function longestTime(duration: number): string {
  const total = Math.floor(duration);
  const pad = (part: number) => String(part).padStart(2, '0');
  const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, pad(total % 60)];
  const time = hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
  return `${time} / ${time}`;
}

/** The left edge of a button beside the time, or null where there is no room before the sound button. */
export function leftBesideTime(videoWidth: number, timeWidth: number): number | null {
  const left = Math.ceil(PLAY_WIDTH + timeWidth + GAP);
  return left + BUTTON_SIZE + GAP <= videoWidth - RIGHT_BUTTONS_WIDTH ? left : null;
}

/** Safari, Firefox, Edge and phones arrange the controls in other ways. */
export const hasChromeControls = (userAgent: string): boolean =>
  /\bChrome\//.test(userAgent) && !/\bEdgA?\/|Android/.test(userAgent);

function widthOf(time: string): number {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return Infinity;
  // The player takes the first of these that is there.
  const widths = ['Roboto', 'system-ui'].map((font) => {
    context.font = `14px ${font}`;
    return context.measureText(time).width;
  });
  return Math.max(...widths);
}

/**
 * The place for a button right beside the time in the player's own controls. `left` is null where it cannot stand there.
 * It goes by the length of the video, so it stays put while the time changes.
 */
export function usePlaceBesideTime(videoRef: React.RefObject<HTMLVideoElement | null>, isLoaded: boolean) {
  const [left, setLeft] = useState<number | null>(null);
  /** The volume needs the place at the moment. */
  const [isCovered, setIsCovered] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isLoaded || !Number.isFinite(video.duration) || !hasChromeControls(navigator.userAgent)) return;
    const timeWidth = widthOf(longestTime(video.duration));
    const observer = new ResizeObserver(() => setLeft(leftBesideTime(video.clientWidth, timeWidth)));
    observer.observe(video);

    const onMove = (event: PointerEvent) => {
      const box = video.getBoundingClientRect();
      const [x, up] = [event.clientX - box.left, box.bottom - event.clientY];
      const sound = box.width - RIGHT_BUTTONS_WIDTH;
      const end = PLAY_WIDTH + timeWidth + 2 * GAP + BUTTON_SIZE;
      setIsCovered(
        (wasCovered) =>
          end > sound - VOLUME_WIDTH &&
          up >= ROW.bottom &&
          up <= ROW.top &&
          x >= (wasCovered ? sound - VOLUME_WIDTH : sound) &&
          x < sound + PLAY_WIDTH,
      );
    };
    const onLeave = () => setIsCovered(false);
    video.addEventListener('pointermove', onMove);
    video.addEventListener('pointerleave', onLeave);
    return () => {
      observer.disconnect();
      video.removeEventListener('pointermove', onMove);
      video.removeEventListener('pointerleave', onLeave);
    };
  }, [videoRef, isLoaded]);

  return { left, isCovered };
}
