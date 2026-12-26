import React, { useEffect, useId, useRef, useState } from 'react';
import { Dialog } from '../components/ui/Dialog';
import { isLineDone, isResult } from '../src/changes';
import type { EarlierChoice } from '../src/messages';
import { otherButton } from './StartForm';
import { useEditorStore } from './store';
import { settleEarlier, useConnection } from './sync';
import { useText } from './text';

/** Asked when the user opens subtitles that were worked on before: go on with that work, or start over from the file. */
export const EarlierQuestion: React.FC = () => {
  const text = useText();
  const id = useId();
  const isOpen = useConnection((state) => state.asksEarlier);
  const online = useConnection((state) => state.online);
  const stopped = useConnection((state) => state.stopped);
  const cues = useEditorStore((state) => state.cues);
  const [isSettling, setIsSettling] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (isOpen) setError(undefined);
  }, [isOpen]);

  const describe = () => {
    if (!cues.some(isResult)) return text.earlierEdited;
    const kept = cues.filter((cue) => !cue.deleted);
    return text.earlierProcessed
      .replace('{done}', String(kept.filter((cue) => isLineDone(cue, stopped)).length))
      .replace('{total}', String(kept.length));
  };
  // While it fades out, it says what it said: after starting over there are no results.
  const last = useRef('');
  if (isOpen) last.current = describe();

  const settle = async (choice: EarlierChoice) => {
    if (isSettling) return;
    setIsSettling(true);
    setError(undefined);
    try {
      await settleEarlier(choice);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
    setIsSettling(false);
  };

  return (
    <Dialog
      isOpen={isOpen}
      // Going on loses nothing.
      onClose={() => void settle('keep')}
      role="alertdialog"
      labelledBy={`${id}-title`}
      describedBy={`${id}-text`}
      backdropClassName="backdrop:bg-black/60"
      className="w-[min(100vw-2rem,30rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 flex flex-col gap-4 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl text-left text-l5"
    >
      <h2 id={`${id}-title`} className="text-l3 font-semibold text-slate-900 dark:text-slate-100">
        {text.earlierAsk}
      </h2>
      <div id={`${id}-text`} className="flex flex-col gap-3 text-slate-600 dark:text-slate-300">
        <p>{last.current}</p>
        <p>{text.earlierNote}</p>
      </div>
      <p role="alert" className="text-red-600 dark:text-red-400 break-words empty:hidden">
        {error}
      </p>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={!online}
          aria-disabled={isSettling}
          onClick={() => void settle('restart')}
          className={otherButton}
        >
          {text.earlierRestart}
        </button>
        <button
          type="button"
          data-autofocus
          disabled={!online}
          aria-disabled={isSettling}
          onClick={() => void settle('keep')}
          className="flex-shrink-0 h-9 px-4 rounded-full font-medium bg-primary-500 hover:bg-primary-600 text-white transition-colors disabled:opacity-50 disabled:pointer-events-none"
        >
          {text.earlierContinue}
        </button>
      </div>
    </Dialog>
  );
};
