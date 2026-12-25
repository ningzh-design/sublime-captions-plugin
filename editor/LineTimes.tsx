import React from 'react';
import type { ReviewCue } from '../src/changes';
import { useText } from './text';

/** When a line starts and ends. It is changed where the text is: with the pencil button. */
export const LineTimes: React.FC<{ cue: ReviewCue }> = ({ cue }) => {
  const text = useText();
  const { fileTimes } = cue;
  return (
    <span
      title={fileTimes && `${text.fileTimes}: ${fileTimes.start} → ${fileTimes.end}`}
      className={fileTimes ? 'font-medium text-teal-700 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'}
    >
      {cue.start} → {cue.end}
    </span>
  );
};
