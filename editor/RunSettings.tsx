import React from 'react';
import { ChevronDownIcon } from '../components/ui/Icons';
import { isTranslationLanguage } from '../shared/languages';
import type { RunContext } from '../src/session';
import { LANGUAGE_NAMES, useText, type EditorText } from './text';

function languageName(code: string, context: RunContext, text: EditorText) {
  if (code === 'zh' && context.uiLanguage === 'tw') return LANGUAGE_NAMES.tw;
  return isTranslationLanguage(code) ? text.languages[code] : text.languageAuto;
}

/**
 * What the last run was asked to do. Read-only: settings are changed in the chat.
 * The line under the file name has the short form and opens the full list.
 */
export const RunSettings: React.FC<{ context: RunContext; progress: string }> = ({ context, progress }) => {
  const text = useText();
  const id = React.useId();
  const [isOpen, setIsOpen] = React.useState(false);

  const isTranslation = context.processingMode === 'translate';
  const target = languageName(context.targetLanguage, context, text);
  const style = { 1: text.styleLevel1, 2: text.styleLevel2, 3: text.styleLevel3 }[context.translationStyleLevel] ?? '';
  const punctuation = {
    keep: text.punctuationKept,
    'remove-trailing': text.punctuationRemoveTrailing,
    'remove-all': text.punctuationRemoveAll,
  }[context.punctuationMode];

  // Each entry: name, value in the list, wording in the short form.
  const settings: [string, string, string][] = isTranslation
    ? [
        [text.sourceLanguageLabel, languageName(context.sourceLanguage, context, text), ''],
        [text.targetLanguageLabel, target, ''],
        [text.styleLevelLabel, style, style],
      ]
    : [
        [text.fillers, ...(context.keepFillers ? text.fillersKept : text.fillersRemoved)],
        [text.repeats, ...(context.keepStutters ? text.repeatsKept : text.repeatsRemoved)],
        [text.profanity, ...(context.keepProfanity ? text.profanityKept : text.profanitySoftened)],
      ];
  settings.push([text.punctuationLabel, punctuation, punctuation]);

  const task = isTranslation ? text.translateTo.replace('{language}', target) : text.proofread;
  const summary = [task, progress, ...settings.map(([, , short]) => short)].filter(Boolean).join(' · ');

  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-expanded={isOpen}
        title={text.settings}
        className="max-w-full flex items-center gap-1 text-l4 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
      >
        <span className="truncate">{summary}</span>
        <ChevronDownIcon className="w-3 h-3 flex-shrink-0" />
      </button>
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={text.settings}
        onToggle={(event) => setIsOpen(event.newState === 'open')}
        className="fixed inset-auto m-0 left-4 sm:left-16 top-16 w-[min(100vw-2rem,22rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto custom-scrollbar p-5 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xl rounded-[16px] border border-slate-200 dark:border-slate-700 text-l5"
      >
        <h2 className="font-semibold">{text.settings}</h2>
        {context.lineCount !== undefined && (
          <p className="mt-1 text-slate-600 dark:text-slate-300">
            {text.settingsPartial.replace('{count}', String(context.lineCount))}
          </p>
        )}
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2">
          {settings.map(([name, value]) => (
            <React.Fragment key={name}>
              <dt className="text-slate-600 dark:text-slate-300">{name}</dt>
              <dd className="font-medium">{value}</dd>
            </React.Fragment>
          ))}
          <dt className="col-span-2 mt-1 text-slate-600 dark:text-slate-300">{text.notes}</dt>
          <dd className="col-span-2 whitespace-pre-line break-words">{context.userContext.trim() || text.noNotes}</dd>
        </dl>
        <p className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
          {isTranslation ? text.settingsHintTranslation : text.settingsHint}
        </p>
      </div>
    </>
  );
};
