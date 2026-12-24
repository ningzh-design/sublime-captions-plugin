import React, { useMemo, useRef, useState } from 'react';
import { ChevronDownIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import type { SubtitleFormat } from '../domain/subtitle/model';
import type { SaveRequest } from '../src/messages';
import { formatsFor, isOriginalProofread, versionsOf } from '../src/versions';
import { SaveIcon } from './icons';
import { useEditorStore } from './store';
import { useConnection } from './sync';
import { useText } from './text';

const partClasses =
  'h-9 inline-flex items-center justify-center text-sm bg-primary-500 hover:bg-primary-600 text-white font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none';

const itemClasses =
  'flex-shrink-0 px-3 py-2.5 rounded-lg text-left text-l5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/50 transition-colors';

interface SaveButtonProps {
  isSaving: boolean;
  onSave: (request?: SaveRequest) => void;
}

/**
 * Two buttons in one shape. The first always saves the current text in the format of the file, whatever was chosen in
 * the menu of the second. That one is there from the start, so that the first never moves.
 */
export const SaveButton: React.FC<SaveButtonProps> = ({ isSaving, onSave }) => {
  const text = useText();
  const online = useConnection((state) => state.online);
  const saved = useConnection((state) => state.saved);
  const [isOpen, setIsOpen] = useState(false);
  /** Stays for the next version, as the menu closes after each. */
  const [format, setFormat] = useState<SubtitleFormat>();
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="relative flex-shrink-0 lg:flex-grow ml-1 sm:ml-0 flex">
      <button
        type="button"
        onClick={() => onSave()}
        disabled={isSaving || !online}
        aria-label={isSaving ? text.saving : text.save}
        title={saved === 'none' || saved === 'saved' ? text.save : `${text.save} · ${text.isUnsaved}`}
        className={`${partClasses} w-9 lg:w-auto lg:flex-grow lg:pl-4 lg:pr-3 gap-1.5 rounded-l-full`}
      >
        <SaveIcon />
        {/* Narrow windows, such as the browser pane beside the chat, only have room for the icons. */}
        <span className="max-lg:hidden">{text.saveShort}</span>
      </button>
      {/* Stays on while a file is written: the focus comes back to it from the menu. */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        disabled={!online}
        aria-label={text.saveMore}
        title={text.saveMore}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={`${partClasses} relative w-9 pr-0.5 rounded-r-full before:absolute before:left-0 before:inset-y-2 before:w-px before:bg-white/50`}
      >
        <ChevronDownIcon
          className={`w-3 h-3 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {isOpen && (
        <Menu
          onClose={() => setIsOpen(false)}
          triggerRef={triggerRef}
          aria-label={text.saveMore}
          className="absolute top-full right-0 mt-2 flex flex-col w-max min-w-[13rem] max-w-[calc(100vw-2rem)] max-h-[60dvh] overflow-y-auto p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none"
        >
          <Choices format={format} onFormat={setFormat} onSave={onSave} />
        </Menu>
      )}
    </div>
  );
};

interface ChoicesProps {
  format?: SubtitleFormat;
  onFormat: (format: SubtitleFormat) => void;
  onSave: (request: SaveRequest) => void;
}

/** Before there is a translation, only another format. After that, the versions, in the format chosen above them. */
const Choices: React.FC<ChoicesProps> = ({ format: chosen, onFormat, onSave }) => {
  const text = useText();
  const cues = useEditorStore((state) => state.cues);
  const own = useEditorStore((state) => state.document!.format);
  const versions = useMemo(() => versionsOf(cues), [cues]);
  const isProofread = useMemo(() => isOriginalProofread(cues), [cues]);
  const formats = formatsFor(own);
  const format = chosen ?? own;

  if (versions.length === 1)
    return formats.slice(1).map((item) => (
      <button key={item} type="button" role="menuitem" onClick={() => onSave({ format: item })} className={itemClasses}>
        {text.saveAs.replace('{format}', item.toUpperCase())}
      </button>
    ));

  /** The formats stand in a row, so the keys for left and right move there too. */
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const { previousElementSibling: left, nextElementSibling: right } = event.currentTarget;
    const next = event.key === 'ArrowLeft' ? left : event.key === 'ArrowRight' ? right : null;
    if (!next) return;
    event.preventDefault();
    (next as HTMLElement).focus();
  };

  return (
    <>
      <div
        role="group"
        aria-label={text.saveFormat}
        className="flex-shrink-0 m-1 mb-1.5 flex p-0.5 rounded-full bg-slate-100 dark:bg-slate-900"
      >
        {formats.map((item) => (
          <button
            key={item}
            type="button"
            role="menuitemradio"
            aria-checked={format === item}
            onKeyDown={onKeyDown}
            onClick={(event) => {
              // The menu stays open for the version.
              event.preventDefault();
              onFormat(item);
            }}
            className={`flex-1 h-8 px-3 rounded-full text-l5 font-medium transition-colors ${
              format === item
                ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {item.toUpperCase()}
          </button>
        ))}
      </div>
      {versions.map((version) => (
        <button
          key={version}
          type="button"
          role="menuitem"
          onClick={() => onSave({ version, format })}
          className={itemClasses}
        >
          {version === 'original' && isProofread ? text.proofreadOriginal : text.versions[version]}
        </button>
      ))}
    </>
  );
};
