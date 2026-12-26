import React, { useEffect, useId, useState } from 'react';
import { Dialog } from '../components/ui/Dialog';
import type { SaveRequest, SaveTarget } from '../src/messages';
import { smallButton } from './StartForm';
import { fetchSaveTarget, useConnection } from './sync';
import { useText } from './text';

interface SaveQuestionProps {
  isOpen: boolean;
  title: string;
  /** What becomes of the work, a paragraph each. */
  notes: string[];
  /** What is saved with one press, and under which name. Without it there is nothing to save, only the step to confirm. */
  request?: SaveRequest & { name: string };
  /** The buttons that go on: without a file, and with one. */
  skipLabel: string;
  saveLabel: string;
  /** Says what went wrong, if anything did. */
  onSave: (request: SaveRequest) => Promise<string | undefined>;
  onCancel: () => void;
  onContinue: () => void;
}

/**
 * Asked before a step that puts the work so far aside or builds on it. One press saves the work as a file and goes on.
 */
export const SaveQuestion: React.FC<SaveQuestionProps> = ({
  isOpen,
  title,
  notes,
  request,
  skipLabel,
  saveLabel,
  onSave,
  onCancel,
  onContinue,
}) => {
  const text = useText();
  const online = useConnection((state) => state.online);
  const id = useId();
  const name = request?.name;
  const [target, setTarget] = useState<SaveTarget>();
  /** The place of the file is known, or cannot be: the dialog does not change its height once it is there. */
  const [isReady, setIsReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    setError(undefined);
    setTarget(undefined);
    const place = name === undefined ? Promise.resolve(undefined) : fetchSaveTarget({ name });
    place
      .then((found) => isCurrent && setTarget(found))
      .catch((reason: Error) => isCurrent && setError(reason.message))
      .finally(() => isCurrent && setIsReady(true));
    return () => {
      isCurrent = false;
      setIsReady(false);
    };
  }, [isOpen, name]);

  const save = async (wanted: SaveRequest) => {
    if (isSaving) return;
    setIsSaving(true);
    const problem = await onSave({ ...wanted, isBackup: true });
    setIsSaving(false);
    setError(problem);
    if (!problem) onContinue();
  };
  // The file is being written, so it is too late to take that back.
  const unlessSaving = (action: () => void) => () => {
    if (!isSaving) action();
  };

  return (
    <Dialog
      isOpen={isOpen && isReady}
      onClose={unlessSaving(onCancel)}
      role="alertdialog"
      labelledBy={`${id}-title`}
      describedBy={`${id}-text`}
      dismissOnBackdrop
      backdropClassName="backdrop:bg-black/60"
      className="w-[min(100vw-2rem,30rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 flex flex-col gap-4 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl text-left text-l5"
    >
      <h2 id={`${id}-title`} className="text-l3 font-semibold text-slate-900 dark:text-slate-100">
        {title}
      </h2>
      <div id={`${id}-text`} className="flex flex-col gap-3 text-slate-600 dark:text-slate-300">
        {request && <p>{text.saveFirst}</p>}
        {request && target && (
          <p className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 break-words">
            <span className="block font-medium text-slate-900 dark:text-slate-100">{target.fileName}</span>
            {target.folder}
          </p>
        )}
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
      <p role="alert" className="text-red-600 dark:text-red-400 break-words empty:hidden">
        {error}
      </p>
      {/* Side by side, the longest language needs about this much. */}
      <div className="flex flex-col min-[540px]:flex-row min-[540px]:justify-end gap-2">
        <button
          type="button"
          data-autofocus={request ? undefined : true}
          onClick={unlessSaving(onCancel)}
          className={smallButton}
        >
          {text.cancelBtn}
        </button>
        <button
          type="button"
          onClick={unlessSaving(onContinue)}
          className={
            request
              ? smallButton
              : 'h-9 px-4 rounded-full font-medium bg-slate-700 hover:bg-slate-800 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 transition-colors'
          }
        >
          {skipLabel}
        </button>
        {request && (
          <button
            type="button"
            data-autofocus
            disabled={!online}
            // Not off while it saves, so that the keyboard focus stays on it.
            aria-disabled={isSaving}
            onClick={() => void save(request)}
            className="flex-shrink-0 h-9 px-4 rounded-full font-medium bg-primary-500 hover:bg-primary-600 text-white transition-colors disabled:opacity-50 disabled:pointer-events-none aria-disabled:opacity-50"
          >
            {isSaving ? text.saving : saveLabel}
          </button>
        )}
      </div>
    </Dialog>
  );
};
