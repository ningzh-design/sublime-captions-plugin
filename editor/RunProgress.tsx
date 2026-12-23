import React from 'react';
import { PlayIcon } from '../components/ui/Icons';
import { controlRun, useConnection } from './sync';
import { useText } from './text';

const RADIUS = 7;
const LENGTH = 2 * Math.PI * RADIUS;

interface RunProgressProps {
  done: number;
  total: number;
  isTranslation: boolean;
  /** The list has stopped keeping up, because the user looked at something else. */
  onFollow?: () => void;
}

/** How far the AI has come, with the button that stops it. In the toolbar, so it takes no height of its own. */
export const RunProgress: React.FC<RunProgressProps> = ({ done, total, isTranslation, onFollow }) => {
  const text = useText();
  const { online, isPaused, resuming } = useConnection();
  const isStopped = useConnection((state) => state.stopped.size > 0);
  const isWorking = online && !isStopped && !isPaused && !resuming;

  const label = isStopped
    ? text.stopped
    : isPaused || resuming
      ? text.waitingForAi
      : isTranslation
        ? text.translatingNow
        : text.proofreadingNow;
  const count = (
    <>
      <span className="min-[580px]:max-[859px]:hidden">{label} </span>
      <span className="min-[580px]:max-[659px]:hidden tabular-nums">
        {done} / {total}
      </span>
    </>
  );

  return (
    <div className="max-[579px]:order-last max-[579px]:ml-auto flex-shrink-0 h-9 pl-2 pr-1.5 flex items-center gap-1 sm:gap-1.5 rounded-full bg-white dark:bg-slate-700 shadow-sm text-l5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
      <span
        role="progressbar"
        aria-label={text.progress}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={`${label}, ${text.processed.replace('{done}', String(done)).replace('{total}', String(total))}`}
        title={`${label} · ${text.processed.replace('{done}', String(done)).replace('{total}', String(total))}`}
        className="flex-shrink-0"
      >
        <svg viewBox="0 0 18 18" fill="none" strokeWidth="2.5" className="w-[18px] h-[18px] -rotate-90">
          <circle cx="9" cy="9" r={RADIUS} className="stroke-slate-300 dark:stroke-slate-500" />
          <circle
            cx="9"
            cy="9"
            r={RADIUS}
            strokeDasharray={`${(done / total) * LENGTH} ${LENGTH}`}
            className={`transition-[stroke-dasharray] duration-300 ease-out ${isWorking ? 'stroke-green-600 dark:stroke-green-500' : 'stroke-slate-500 dark:stroke-slate-300'}`}
          />
          {isWorking && (
            <circle
              cx="9"
              cy="9"
              r={RADIUS}
              strokeLinecap="round"
              strokeDasharray={`4 ${LENGTH}`}
              className="origin-center animate-spin [animation-duration:2.5s] motion-reduce:hidden stroke-green-400 dark:stroke-green-300"
            />
          )}
        </svg>
      </span>
      {onFollow ? (
        <button
          type="button"
          onClick={onFollow}
          title={text.follow}
          className="-mx-1 px-1 h-7 rounded-full hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          {count}
          <span className="sr-only">{text.follow}</span>
          <span aria-hidden="true" className="ml-1 min-[580px]:max-[659px]:ml-0">
            ↓
          </span>
        </button>
      ) : (
        <span>{count}</span>
      )}
      {/* One button for both, so the keyboard focus stays on it. */}
      <button
        type="button"
        disabled={!online}
        onClick={() => void controlRun(isStopped ? 'continue' : 'stop')}
        title={isStopped ? text.continueRun : text.stopRun}
        className={`w-6 h-6 flex items-center justify-center rounded-full transition-colors disabled:opacity-50 ${
          isStopped
            ? 'bg-primary-700 hover:bg-primary-800 text-white'
            : 'bg-red-50 dark:bg-red-900/30 hover:bg-red-100 dark:hover:bg-red-900/50'
        }`}
      >
        {isStopped ? (
          <PlayIcon className="w-3.5 h-3.5" />
        ) : (
          <span aria-hidden="true" className="w-2.5 h-2.5 rounded-sm bg-red-500 dark:bg-red-400" />
        )}
        <span className="sr-only">{isStopped ? text.continueRun : text.stopRun}</span>
      </button>
      <span role="status" className="sr-only">
        {isStopped && text.stopped}
      </span>
    </div>
  );
};
