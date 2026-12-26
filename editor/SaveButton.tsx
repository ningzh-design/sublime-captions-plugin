import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Dialog } from '../components/ui/Dialog';
import { ChevronDownIcon, DownloadIcon } from '../components/ui/Icons';
import type { SaveRequest, SaveTarget } from '../src/messages';
import { formatsFor, isHandoff, isOriginalProofread, versionName, versionsOf, type Handoff } from '../src/versions';
import { cancelButton, labelClasses, smallButton } from './StartForm';
import { useEditorStore } from './store';
import { fetchSaveTarget, pickSaveFolder, useConnection } from './sync';
import { useText } from './text';

const TYPING_MS = 200;
const PROGRAMS: Record<Handoff, string> = { fcpxml: 'Final Cut Pro', jsx: 'After Effects' };

const fieldClasses =
  'h-9 flex-1 min-w-0 px-3 rounded-full bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none focus-visible:ring-2 focus-visible:ring-primary-500';

interface SaveButtonProps {
  isSaving: boolean;
  /** Says what went wrong, if anything did. */
  onSave: (request: SaveRequest) => Promise<string | undefined>;
}

/** Opens a dialog with what to save, how and where. It keeps the choices for the next time, until another file is open. */
export const SaveButton: React.FC<SaveButtonProps> = ({ isSaving, onSave }) => {
  const text = useText();
  const online = useConnection((state) => state.online);
  const saved = useConnection((state) => state.saved);
  const [isOpen, setIsOpen] = useState(false);
  const titleId = useId();
  const isUnsaved = saved === 'unsaved';

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        disabled={!online}
        aria-label={text.save}
        aria-haspopup="dialog"
        title={isUnsaved ? `${text.save} · ${text.isUnsaved}` : text.save}
        // Filled only while something is left to save. Otherwise white, but not off: another format can still be saved.
        className={`group/save flex-shrink-0 lg:flex-grow max-[479px]:ml-1 h-9 w-9 lg:w-auto lg:px-4 inline-flex items-center justify-center gap-1.5 text-sm rounded-full font-medium shadow-sm transition-colors disabled:opacity-50 disabled:pointer-events-none ${
          isUnsaved
            ? 'bg-primary-500 hover:bg-primary-600 text-white'
            : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-primary-500 dark:hover:bg-primary-500 hover:text-white dark:hover:text-white'
        }`}
      >
        <DownloadIcon
          className={`w-4 h-4 flex-shrink-0 transition-colors ${isUnsaved ? '' : 'text-primary-500 group-hover/save:text-white'}`}
        />
        {/* Narrow windows, such as the browser pane beside the chat, only have room for the icons. */}
        <span className="max-lg:hidden">{text.saveShort}</span>
      </button>
      <Dialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        labelledBy={titleId}
        dismissOnBackdrop
        backdropClassName="backdrop:bg-black/60"
        className="w-[min(100vw-2rem,26rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto p-5 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl text-left text-l5"
      >
        <SaveForm
          titleId={titleId}
          isOpen={isOpen}
          isSaving={isSaving}
          onSave={onSave}
          onClose={() => setIsOpen(false)}
        />
      </Dialog>
    </>
  );
};

interface SaveFormProps extends SaveButtonProps {
  titleId: string;
  isOpen: boolean;
  onClose: () => void;
}

const SaveForm: React.FC<SaveFormProps> = ({ titleId, isOpen, isSaving, onSave, onClose }) => {
  const text = useText();
  const online = useConnection((state) => state.online);
  const cues = useEditorStore((state) => state.cues);
  const { fileName, format: own } = useEditorStore((state) => state.document!);
  const [choice, setChoice] = useState<SaveRequest>({});
  const [target, setTarget] = useState<SaveTarget>();
  const [error, setError] = useState<string>();
  const [isPicking, setIsPicking] = useState(false);
  const picking = useRef<AbortController>(undefined);
  const radioName = useId();

  const versions = useMemo(() => versionsOf(cues), [cues]);
  const isProofread = useMemo(() => isOriginalProofread(cues), [cues]);
  const formats = formatsFor(own);
  // The translation it was chosen for may be gone.
  const version = choice.version && versions.includes(choice.version) ? choice.version : 'current';
  const format = choice.format ?? own;
  // Keeps .ssa, which the document knows as "ass".
  const ownExtension = /\.[^.]+$/.exec(fileName)?.[0] ?? `.${own}`;
  const name = choice.name ?? versionName(fileName, cues, version);
  const { folder } = choice;

  const set = (change: SaveRequest) => {
    setError(undefined);
    setChoice({ ...choice, ...change });
  };

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      fetchSaveTarget({ version, format, name, folder }).then(
        (next) => {
          if (!isCurrent) return;
          setTarget(next);
          setError(undefined);
        },
        (reason: Error) => isCurrent && setError(reason.message),
      );
    }, TYPING_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [isOpen, version, format, name, folder]);

  // The window of the system goes with the dialog.
  useEffect(() => {
    if (!isOpen) picking.current?.abort();
  }, [isOpen]);
  useEffect(() => () => picking.current?.abort(), []);

  const pick = async () => {
    const controller = new AbortController();
    picking.current = controller;
    setIsPicking(true);
    try {
      const picked = await pickSaveFolder(text.savePick, folder, controller.signal);
      if (picked) setChoice((before) => ({ ...before, folder: picked }));
    } catch (reason) {
      if (!controller.signal.aborted) setError((reason as Error).message);
    } finally {
      setIsPicking(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSaving || !online) return;
    const problem = await onSave({ version, format, name, folder });
    setError(problem);
    if (!problem) onClose();
  };

  const note =
    error ??
    (target?.isTaken
      ? text.saveTaken.replace('{name}', target.fileName)
      : target?.replaces
        ? text.saveReplaces
        : undefined);

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      <h2 id={titleId} className="text-l3 font-semibold text-slate-900 dark:text-slate-100">
        {text.save}
      </h2>

      {versions.length > 1 && (
        <fieldset className="min-w-0">
          <legend className={`mb-1 ${labelClasses}`}>{text.saveContent}</legend>
          {versions.map((item) => (
            <label
              key={item}
              className="flex items-center gap-2.5 min-h-9 cursor-pointer text-slate-900 dark:text-slate-100"
            >
              <input
                type="radio"
                name={radioName}
                value={item}
                checked={version === item}
                // A name that was typed was for the other version.
                onChange={() => set({ version: item, name: undefined })}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className="flex-shrink-0 w-4 h-4 rounded-full border-2 border-slate-300 dark:border-slate-500 peer-checked:border-[5px] peer-checked:border-primary-500 dark:peer-checked:border-primary-500 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 dark:peer-focus-visible:ring-offset-slate-800"
              />
              {item === 'original' && isProofread ? text.proofreadOriginal : text.versions[item]}
            </label>
          ))}
        </fieldset>
      )}

      <div>
        <label htmlFor={`${titleId}-name`} className={`block mb-1.5 ${labelClasses}`}>
          {text.saveName}
        </label>
        <div className="flex items-center gap-1">
          <input
            id={`${titleId}-name`}
            value={name}
            onChange={(event) => set({ name: event.target.value })}
            maxLength={200}
            spellCheck={false}
            autoComplete="off"
            className={fieldClasses}
          />
          {/* Seldom changed, so it looks like the end of the name. */}
          <span className="relative flex-shrink-0">
            <select
              value={format}
              onChange={(event) => set({ format: event.target.value as SaveRequest['format'] })}
              aria-label={text.saveFormat}
              title={text.saveFormat}
              className={`h-9 pl-2 pr-6 appearance-none cursor-pointer rounded-full bg-transparent hover:bg-slate-100 dark:hover:bg-slate-700 dark:[color-scheme:dark] outline-none focus-visible:ring-2 focus-visible:ring-primary-500 transition-colors ${labelClasses}`}
            >
              {formats.map((item) =>
                isHandoff(item) ? (
                  <optgroup key={item} label={PROGRAMS[item]}>
                    <option value={item}>.{item}</option>
                  </optgroup>
                ) : (
                  <option key={item} value={item}>
                    {item === own ? ownExtension : `.${item}`}
                  </option>
                ),
              )}
            </select>
            <ChevronDownIcon className="absolute right-2 top-1/2 -translate-y-1/2 w-2.5 h-2.5 pointer-events-none text-slate-500 dark:text-slate-400" />
          </span>
        </div>
        {isHandoff(format) && <p className="mt-2 text-slate-500 dark:text-slate-400">{text.handoffs[format]}</p>}
      </div>

      <div>
        <label htmlFor={`${titleId}-folder`} className={`block mb-1.5 ${labelClasses}`}>
          {text.saveFolder}
        </label>
        <div className="flex items-center gap-2">
          <input
            id={`${titleId}-folder`}
            value={folder ?? target?.folder ?? ''}
            title={folder ?? target?.folder}
            onChange={(event) => set({ folder: event.target.value })}
            spellCheck={false}
            autoComplete="off"
            className={fieldClasses}
          />
          {target?.canPickFolder && (
            <button
              type="button"
              onClick={() => void pick()}
              disabled={isPicking}
              className={`${smallButton} disabled:opacity-50`}
            >
              {text.saveChange}
            </button>
          )}
        </div>
      </div>

      {/* Always there, so that the buttons below do not move. */}
      <p
        role="status"
        className={`min-h-10 break-words ${error ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}
      >
        {note}
      </p>

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={cancelButton}>
          {text.cancelBtn}
        </button>
        <button
          type="submit"
          data-autofocus
          disabled={isSaving || !online}
          className="h-9 px-5 rounded-full font-medium bg-primary-500 hover:bg-primary-600 text-white transition-colors disabled:opacity-50 disabled:pointer-events-none"
        >
          {isSaving ? text.saving : text.saveShort}
        </button>
      </div>
    </form>
  );
};
