import React from 'react';

interface SliderProps {
  id: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** The value in words, for screen readers. */
  valueText: string;
  onChange: (value: number) => void;
}

const track = 'absolute inset-y-[15px] pointer-events-none';

/**
 * The slider of Material 3, drawn smaller to go with the other controls of a panel: a track of 6px instead of 16, a
 * handle of 4 by 20px instead of 44 that gets thinner while it is used, 4px between the two, and a dot at the end of the
 * track. The browser's own slider lies on top, unseen, as high as the row, and does the work. Its thumb is as wide as the handle, so both stand at the same place.
 * The value that Material shows over the handle is left to the caller, who has it in view all the time.
 */
export const Slider: React.FC<SliderProps> = ({ id, min, max, step, value, valueText, onChange }) => (
  <div
    className="relative h-9"
    // Where the handle starts: it stays inside the track at both ends.
    style={{ '--at': `calc((100% - 4px) * ${(value - min) / (max - min)})` } as React.CSSProperties}
  >
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-valuetext={valueText}
      onChange={(event) => onChange(Number(event.target.value))}
      className="slider-input peer absolute inset-0 z-10 w-full h-full m-0 opacity-0 cursor-pointer"
    />
    <span
      aria-hidden="true"
      className={`${track} left-0 w-[max(0px,calc(var(--at)-4px))] rounded-l-full rounded-r-[2px] bg-primary-600 dark:bg-primary-500 forced-colors:bg-[Highlight]`}
    />
    <span
      aria-hidden="true"
      className={`${track} right-0 w-[max(0px,calc(100%-var(--at)-8px))] overflow-hidden rounded-l-[2px] rounded-r-full bg-primary-100 dark:bg-slate-600 forced-colors:bg-[GrayText]`}
    >
      <span className="absolute right-0.5 top-0.5 w-0.5 h-0.5 rounded-full bg-primary-600 dark:bg-primary-500" />
    </span>
    <span
      aria-hidden="true"
      className="absolute inset-y-2 left-[var(--at)] w-1 rounded-full pointer-events-none bg-primary-600 dark:bg-primary-500 forced-colors:bg-[Highlight] transition-transform peer-active:scale-x-50 peer-focus-visible:scale-x-50"
    />
    {/* The ring for the keyboard, apart from the handle, which would squeeze it. */}
    <span
      aria-hidden="true"
      className="absolute inset-y-1.5 left-[calc(var(--at)-3px)] w-2.5 rounded-full pointer-events-none peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 dark:peer-focus-visible:ring-primary-400"
    />
  </div>
);
