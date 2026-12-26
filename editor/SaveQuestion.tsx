import React, { useEffect, useId, useState } from 'react';
import { Dialog } from '../components/ui/Dialog';
import { CheckIcon } from '../components/ui/Icons';
import type { SaveRequest, SaveTarget } from '../src/messages';
import { cancelButton, otherButton } from './StartForm';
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
  /** What went wrong before the question came. */
  problem?: string;
  /** Offers to go on in the same way from now on, without the question. */
  onRemember?: (choice: 'save' | 'skip') => void;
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
  problem,
  onRemember,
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
  const [isRemembered, setIsRemembered] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    setError(problem);
    setIsRemembered(false);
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
  }, [isOpen, name, problem]);

  const goOn = (choice: 'save' | 'skip') => {
    if (isRemembered) onRemember?.(choice);
    onContinue();
  };

  const save = async (wanted: SaveRequest) => {
    if (isSaving) return;
    setIsSaving(true);
    const found = await onSave({ ...wanted, isBackup: true });
    setIsSaving(false);
    setError(found);
    if (!found) goOn('save');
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
      {onRemember && (
        <label
          title={text.rememberHint}
          className="self-start -my-1 py-1 flex items-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300"
        >
          <input
            type="checkbox"
            checked={isRemembered}
            onChange={(event) => setIsRemembered(event.target.checked)}
            className="peer sr-only"
          />
          <span
            aria-hidden="true"
            className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 peer-checked:bg-primary-500 peer-checked:border-primary-500 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 dark:peer-focus-visible:ring-offset-slate-800 transition-colors"
          >
            <CheckIcon
              className={`w-3 h-3 text-white stroke-[3] transition-opacity ${isRemembered ? '' : 'opacity-0'}`}
            />
          </span>
          {text.remember}
        </label>
      )}
      {/* Side by side, the longest language needs about this much. In a column, the main button is on top. */}
      <div className="flex flex-col-reverse min-[540px]:flex-row min-[540px]:justify-end gap-2">
        <button
          type="button"
          data-autofocus={request ? undefined : true}
          onClick={unlessSaving(onCancel)}
          className={cancelButton}
        >
          {text.cancelBtn}
        </button>
        <button
          type="button"
          onClick={unlessSaving(() => goOn('skip'))}
          className={
            request
              ? otherButton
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
