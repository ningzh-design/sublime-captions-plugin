import React from 'react';
import { placeOf } from '../src/messages';
import { MoveIcon } from './icons';
import { useEditorStore } from './store';
import { moveEditor, useConnection } from './sync';
import { useText } from './text';

/** The browser this page is in. */
const HERE = placeOf(navigator.userAgent, location.search);
const THERE = HERE === 'external' ? 'built-in' : 'external';

/** Moves the editor to the other browser, for example to a second display. Rarely needed, so it stays quiet. */
export const BrowserSwitch: React.FC = () => {
  const text = useText();
  const online = useConnection((state) => state.online);
  const isOpening = useConnection((state) => state.moving === 'opening');
  const label = THERE === 'external' ? text.moveOut : text.moveIn;
  return (
    <button
      type="button"
      disabled={!online || isOpening}
      aria-label={label}
      title={label}
      onClick={() => void moveEditor(THERE)}
      className="flex-shrink-0 w-8 h-8 max-[479px]:w-6 -outline-offset-2 inline-flex items-center justify-center rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors disabled:opacity-50"
    >
      <MoveIcon to={THERE} />
    </button>
  );
};

/** How the move goes on, until the other browser has the editor. */
export function useMoveMessage() {
  const text = useText();
  const moving = useConnection((state) => state.moving);
  return (
    moving &&
    { opening: text.movingOut, told: text.movingIn, unheard: text.movingUnheard, failed: text.moveFailed }[moving]
  );
}

export const MoveStatus: React.FC<{ className?: string }> = ({ className }) => {
  const message = useMoveMessage();
  return (
    message && (
      <p role="status" className={className}>
        {message}
      </p>
    )
  );
};

/** Stands in for the editor after it has moved away. One place at a time, so nothing is changed in two at once. */
export const MovedAway: React.FC = () => {
  const text = useText();
  const online = useConnection((state) => state.online);
  const fileName = useEditorStore((state) => state.document?.fileName);
  return (
    <main className="m-auto p-8 max-w-md flex flex-col items-center gap-3 text-center">
      <h1 className="text-lg font-semibold text-slate-800 dark:text-slate-100">
        {THERE === 'external' ? text.movedOut : text.movedIn}
      </h1>
      {fileName && <p className="max-w-full truncate text-l3 text-slate-600 dark:text-slate-300">{fileName}</p>}
      <p className="text-l3 text-slate-600 dark:text-slate-300">{text.movedHint}</p>
      <button
        type="button"
        disabled={!online}
        onClick={() => void moveEditor(HERE)}
        className="mt-2 px-5 py-2 rounded-full text-sm font-medium bg-primary-500 hover:bg-primary-600 text-white transition-colors disabled:opacity-50"
      >
        {text.moveBack}
      </button>
      <MoveStatus className="text-l5 text-slate-700 dark:text-slate-200" />
    </main>
  );
};
