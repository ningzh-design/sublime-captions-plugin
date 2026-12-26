import React, { useId, useState } from 'react';
import { ChevronDownIcon } from '../components/ui/Icons';
import { Fold } from './Fold';
import { ToChatIcon } from './icons';
import { TRANSLATION_LANGUAGES } from '../shared/languages';
import { beginTask, currentText, isUsersText, lineStates, taskProgress } from '../domain/subtitle/cueOps';
import { canRedo, type ReviewCue } from '../src/changes';
import type { RunOptions } from '../src/messages';
import { useEditorStore } from './store';
import { dropNotes } from './sync';
import { LANGUAGE_NAMES, useText, type EditorText } from './text';
import { Thumb, useSlidingThumb } from './Thumb';

/** Traditional Chinese is not a language of its own in the run settings, but it is a choice here. */
const TRADITIONAL = 'zh-Hant';

export const labelClasses = 'text-slate-600 dark:text-slate-300';
export const smallButton =
  'flex-shrink-0 h-9 px-4 rounded-full font-medium bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 transition-colors';

/**
 * The buttons of a question beside its one filled button, without a fill of their own so that they do not compete with
 * it: another way to go on in dark text, and the way back quieter still. See-through, as they stand on two grounds.
 */
const plainButton = 'flex-shrink-0 h-9 px-3 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors';
export const otherButton = `${plainButton} font-medium text-slate-700 dark:text-slate-200`;
export const cancelButton = `${plainButton} text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200`;

interface SelectProps {
  label: string;
  value: string;
  options: [value: string, label: string][];
  onChange: (value: string) => void;
}

type SelectFieldProps = Omit<SelectProps, 'label'>;

/**
 * The browser's own select, but with the arrow right after the text and both in the middle. A copy of the text that is
 * not visible puts the arrow in its place. The room for the arrow (gap and width, 18 px) is part of the right padding.
 */
export const SelectField: React.FC<SelectFieldProps> = ({ value, options, onChange }) => (
  <span className="relative block">
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="w-full h-9 pl-3 pr-[30px] [text-align-last:center] appearance-none cursor-pointer truncate rounded-full bg-slate-100 dark:bg-slate-900 dark:[color-scheme:dark] text-slate-900 dark:text-slate-100"
    >
      {options.map(([key, name]) => (
        <option key={key} value={key}>
          {name}
        </option>
      ))}
    </select>
    <span
      aria-hidden="true"
      className="absolute inset-0 px-3 flex items-center justify-center gap-1.5 pointer-events-none text-slate-600 dark:text-slate-300"
    >
      <span className="invisible min-w-0 truncate">{options.find(([key]) => key === value)?.[1]}</span>
      <ChevronDownIcon className="w-3 h-3 flex-shrink-0" />
    </span>
  </span>
);

export const Select: React.FC<SelectProps> = ({ label, ...field }) => (
  <label className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
    <span className={labelClasses}>{label}</span>
    <span className="flex-1 min-w-32 max-w-40">
      <SelectField {...field} />
    </span>
  </label>
);

export const Switch: React.FC<{ label: string; checked: boolean; onChange: (checked: boolean) => void }> = ({
  label,
  checked,
  onChange,
}) => (
  <label className="min-h-9 flex items-center justify-between gap-4 cursor-pointer">
    <span className={labelClasses}>{label}</span>
    <input
      type="checkbox"
      role="switch"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      className="peer sr-only"
    />
    <span
      aria-hidden="true"
      className="flex-shrink-0 w-9 h-5 p-0.5 rounded-full bg-slate-300 dark:bg-slate-600 peer-checked:bg-primary-500 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 dark:peer-focus-visible:ring-offset-slate-800 transition-colors [.peer:checked~&>span]:translate-x-4"
    >
      <span className="block w-4 h-4 rounded-full bg-white shadow-sm transition-transform" />
    </span>
  </label>
);

interface SegmentsProps {
  label: string;
  value: string;
  options: [value: string, label: string][];
  onChange: (value: string) => void;
  /** Each option is as wide as its text needs, for words of very different length. */
  isFitted?: boolean;
}

export const Segments: React.FC<SegmentsProps> = ({ label, value, options, onChange, isFitted }) => {
  const name = useId();
  const ref = useSlidingThumb<HTMLDivElement>(value);
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      className="isolate flex p-0.5 rounded-full bg-slate-100 dark:bg-slate-900"
    >
      {options.map(([key, text]) => (
        <label key={key} className={`${isFitted ? 'flex-auto' : 'flex-1'} relative grid min-w-0 cursor-pointer`}>
          <input
            type="radio"
            name={name}
            value={key}
            checked={value === key}
            onChange={() => onChange(key)}
            className="peer sr-only"
          />
          {value === key && <Thumb />}
          <span className="relative z-10 min-h-8 px-1 py-1 flex items-center justify-center rounded-full text-center font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white peer-checked:text-slate-900 dark:peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 transition-colors">
            {text}
          </span>
        </label>
      ))}
    </div>
  );
};

/** Names, terms and wishes from the chat. The AI adds the names it finds. There is no field here: a button opens a form in the chat, where the AI answers too. */
const RunNotes: React.FC<{ isRunning: boolean; onAsk?: () => void }> = ({ isRunning, onAsk }) => {
  const text = useText();
  const { userContext, wishes, lineWishes } = useEditorStore((state) => state.context);
  const items: [name: 'terms' | 'wishes', value: string | undefined][] = [
    ['terms', userContext],
    ['wishes', isRunning && lineWishes ? lineWishes : wishes],
  ];
  const known = items.filter(([, value]) => value);
  if (!isRunning && onAsk) {
    // A field like those of the rows above it, but the icon at its end leads to the chat, where it is filled in.
    const summary = known.flatMap(([, value]) => value!.split('\n')).join(' · ');
    return (
      <button
        type="button"
        title={summary ? `${summary}\n${text.askTitle}` : `${text.askTitle} ${text.notesTitle}`}
        onClick={onAsk}
        className="group w-full flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-left focus-visible:outline-none"
      >
        <span className={labelClasses}>{text.notesLabel}</span>
        <span className="flex-1 min-w-32 max-w-40 h-9 px-3 flex items-center justify-center gap-1.5 rounded-full bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-slate-100 group-hover:bg-slate-200 dark:group-hover:bg-slate-700 group-focus-visible:ring-2 group-focus-visible:ring-primary-500 transition-colors">
          <span className="min-w-0 truncate">{summary || text.notesNone}</span>
          <ToChatIcon className="w-4 h-4 flex-shrink-0 text-slate-600 dark:text-slate-300" />
        </span>
      </button>
    );
  }
  return (
    <>
      {known.map(([name, value]) => (
        <div key={name} className="flex items-start justify-between gap-4">
          <p className={`min-w-0 py-2 break-words line-clamp-3 ${labelClasses}`} title={value}>
            {text[name]}
            <span className="ml-3 text-slate-900 dark:text-slate-100">{value!.split('\n').join(' · ')}</span>
          </p>
          {!isRunning && (
            <button
              type="button"
              aria-label={`${text.dropWishes}: ${text[name]}`}
              onClick={() => void dropNotes(name).catch(() => {})}
              className={smallButton}
            >
              {text.dropWishes}
            </button>
          )}
        </div>
      ))}
      {known.length === 0 && (
        <p className={labelClasses} title={text.notesTitle}>
          {text.notesHint}
        </p>
      )}
    </>
  );
};

/** What a start with these options would do. Lines the user edited are kept in any case. */
export function planRun(cues: ReviewCue[], options: RunOptions) {
  const { processingMode: mode, targetLanguage } = options;
  const task = { mode, targetLanguage };
  const states = lineStates(cues, task);
  const { left } = taskProgress(cues, task);
  const done = cues.filter((cue, index) => states[index] === 'done' && !isUsersText(cue)).length;
  return {
    left,
    isChoice: done > 0 && left > 0,
    // With nothing left, the arrow does everything again.
    redo: done > 0 && left === 0,
    isNextStage: cues.some((cue, index) => {
      const { input } = beginTask(cue, mode).revision;
      return states[index] === 'left' && input !== cue.source && input === currentText(cue);
    }),
    /** A translation into another language takes the place of the one there is, also where the user edited it. */
    isOtherLanguage: cues.some(
      ({ revision }, index) =>
        states[index] === 'left' && revision.mode === mode && revision.targetLanguage && revision.status === 'done',
    ),
    /** Only for selected lines. */
    selected: null,
  };
}

/** The same for the selected lines: these are done in any case, also when they have a result or the user edited them. */
export function planSelection(
  cues: ReviewCue[],
  options: RunOptions,
  selectedIds: ReadonlySet<number>,
): Omit<ReturnType<typeof planRun>, 'selected'> & {
  selected: { ids: Set<number>; leftOut: number; isAgain: boolean; mayLose: boolean };
} {
  const { processingMode: mode, targetLanguage } = options;
  const chosen = cues.filter((cue) => selectedIds.has(cue.id) && canRedo(cue, mode));
  const states = lineStates(cues, { mode, targetLanguage });
  const done = cues.filter((cue, index) => states[index] === 'done' && selectedIds.has(cue.id) && canRedo(cue, mode));
  const isEverything = chosen.length === cues.filter((cue) => canRedo(cue, mode)).length;
  const { isNextStage, isOtherLanguage } = planRun(chosen, options);
  return {
    left: chosen.length - done.length,
    isChoice: false,
    redo: false,
    isNextStage,
    isOtherLanguage,
    selected: {
      ids: new Set(chosen.map((cue) => cue.id)),
      leftOut: selectedIds.size - chosen.length,
      isAgain: done.length > 0,
      // What the user wrote, or the results of the whole file.
      mayLose: chosen.some(isUsersText) || (isEverything && done.length > 0),
    },
  };
}

export type RunPlan = ReturnType<typeof planRun> | ReturnType<typeof planSelection>;

/** A remark that not both tasks have. While it folds away, it still says what it said. */
const Note: React.FC<{ children: string | false }> = ({ children }) => {
  const [shown, setShown] = useState(children);
  if (children && children !== shown) setShown(children);
  return (
    <Fold isRow isOpen={Boolean(children)}>
      <p className={labelClasses}>{children || shown}</p>
    </Fold>
  );
};

/** What becomes of the text that is there. */
export const noteOf = (
  { redo, isNextStage, isOtherLanguage, selected }: RunPlan,
  isTranslation: boolean,
  text: EditorText,
) => {
  if (selected && (selected.isAgain || isOtherLanguage))
    return isTranslation ? text.selectedTranslateNote : text.selectedProofreadNote;
  if (isOtherLanguage) return text.otherLanguageNote;
  return redo ? text.redoNote : isNextStage && text.nextStageNote;
};

interface StartFormProps {
  options: RunOptions;
  onChange: (options: RunOptions) => void;
  plan: RunPlan;
  /** How many of the selected lines are not in the list, because of a filter or a search. */
  hiddenCount: number;
  /** Shows the settings of the run, which cannot be changed until it ends or is stopped. */
  isRunning: boolean;
  /** Opens a form in the chat, if the AI client has one. */
  onAsk?: () => void;
}

/** The choices for a run, in the menu of the progress. The arrow beside the progress starts it. */
export const StartForm: React.FC<StartFormProps> = ({ options, onChange, plan, hiddenCount, isRunning, onAsk }) => {
  const text = useText();
  const { targetLanguage, uiLanguage } = options;
  const isTranslation = options.processingMode === 'translate';
  const set = (change: Partial<RunOptions>) => onChange({ ...options, ...change });

  return (
    <div className="text-left text-l5">
      <fieldset disabled={isRunning} className="min-w-0 flex flex-col gap-2.5 disabled:opacity-70">
        <Segments
          label={text.startTitle}
          value={options.processingMode}
          options={[
            ['optimize', text.proofreadTask],
            ['translate', text.translate],
          ]}
          onChange={(value) => set({ processingMode: value as RunOptions['processingMode'] })}
        />
        <Fold isRow isOpen={isTranslation}>
          <Select
            label={text.targetLanguageLabel}
            value={targetLanguage === 'zh' && uiLanguage === 'tw' ? TRADITIONAL : targetLanguage}
            options={TRANSLATION_LANGUAGES.flatMap(({ code }): [string, string][] =>
              code === 'zh'
                ? [
                    ['zh', LANGUAGE_NAMES.zh],
                    [TRADITIONAL, LANGUAGE_NAMES.tw],
                  ]
                : [[code, text.languages[code]]],
            )}
            onChange={(value) =>
              set(
                value === TRADITIONAL
                  ? { targetLanguage: 'zh', uiLanguage: 'tw' }
                  : { targetLanguage: value, uiLanguage: 'zh' },
              )
            }
          />
          <Select
            label={text.styleLevelLabel}
            value={String(options.translationStyleLevel)}
            options={[
              ['1', text.styleLevel1],
              ['2', text.styleLevel2],
              ['3', text.styleLevel3],
            ]}
            onChange={(value) => set({ translationStyleLevel: Number(value) })}
          />
        </Fold>
        <Select
          label={text.punctuationLabel}
          value={options.punctuationMode}
          options={[
            ['keep', text.punctuationKept],
            ['remove-trailing', text.punctuationRemoveTrailing],
            ['remove-all', text.punctuationRemoveAll],
          ]}
          onChange={(value) => set({ punctuationMode: value as RunOptions['punctuationMode'] })}
        />
        <Fold isRow isOpen={!isTranslation}>
          <Switch
            label={text.removeFillers}
            checked={!options.keepFillers}
            onChange={(isOn) => set({ keepFillers: !isOn })}
          />
          <Switch
            label={text.removeRepeats}
            checked={!options.keepStutters}
            onChange={(isOn) => set({ keepStutters: !isOn })}
          />
          <Switch
            label={text.softenProfanity}
            checked={!options.keepProfanity}
            onChange={(isOn) => set({ keepProfanity: !isOn })}
          />
        </Fold>
        <RunNotes isRunning={isRunning} onAsk={onAsk} />
        <Note>{!isRunning && noteOf(plan, isTranslation, text)}</Note>
        <Note>
          {!isRunning &&
            plan.selected !== null &&
            plan.selected.leftOut > 0 &&
            text.selectedLeftOut.replace('{count}', String(plan.selected.leftOut))}
        </Note>
        <Note>{!isRunning && hiddenCount > 0 && text.selectedHidden.replace('{count}', String(hiddenCount))}</Note>
      </fieldset>
    </div>
  );
};
