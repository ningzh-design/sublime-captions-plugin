import React, { useRef, useState } from 'react';
import { CheckIcon, ChevronDownIcon, UndoIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import { CHANGE_KINDS, type ChangeKind } from '../src/changes';
import { MARKS } from './marks';
import type { EditorText } from './text';

export type Filter = 'all' | 'changed' | 'undone' | ChangeKind;

interface ReviewFiltersProps {
  filter: Filter;
  counts: Partial<Record<ChangeKind, number>>;
  /** Lines with any mark. A line can count for several kinds. */
  changedCount: number;
  /** Lines where the user undid something. */
  undoneCount: number;
  text: EditorText;
  isTranslation: boolean;
  onChange: (filter: Filter) => void;
}

// The segments of the website's toolbar, sized to their labels.
const segment =
  'h-9 px-3 sm:px-4 flex-shrink-0 inline-flex items-center justify-center gap-1.5 rounded-full text-l5 sm:text-l3 font-medium whitespace-nowrap transition-colors';
const active = 'bg-slate-300 dark:bg-slate-500 text-slate-900 dark:text-white';
const inactive = 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-600';

/** All lines, changed lines (a menu narrows them to one kind) and the lines that wait for a decision. */
export const ReviewFilters: React.FC<ReviewFiltersProps> = ({
  filter,
  counts,
  changedCount,
  undoneCount,
  text,
  isTranslation,
  onChange,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const checkCount = counts.check ?? 0;
  const isChanged = filter !== 'all' && filter !== 'check';
  const allLabel = isTranslation ? text.marked : text.changed;
  // "Needs you" has its own segment.
  const kinds = CHANGE_KINDS.filter((kind) => kind !== 'check' && ((counts[kind] ?? 0) > 0 || kind === filter));
  const items: { value: Filter; label: string; count: number }[] = [
    { value: 'changed', label: isTranslation ? text.allMarked : text.allChanged, count: changedCount },
    ...kinds.map((kind) => ({ value: kind, label: text.kinds[kind].label, count: counts[kind] ?? 0 })),
    ...(undoneCount > 0 || filter === 'undone'
      ? [{ value: 'undone' as const, label: text.undone, count: undoneCount }]
      : []),
  ];
  const current = items.find(({ value }) => value === filter);

  return (
    <div role="group" aria-label={text.filterLabel} className="min-w-0 flex items-center">
      <button
        type="button"
        aria-pressed={filter === 'all'}
        onClick={() => onChange('all')}
        className={`${segment} ${filter === 'all' ? active : inactive}`}
      >
        {text.all}
      </button>

      {/* Also there while lines wait: a decision can make a change, and the buttons must not move then. */}
      {(kinds.length > 0 || undoneCount > 0 || isChanged || checkCount > 0 || filter === 'check') && (
        <div className="relative min-w-0">
          {/* The first click shows every changed line; from then on the segment opens the menu. */}
          <button
            ref={triggerRef}
            type="button"
            aria-pressed={isChanged}
            aria-haspopup={isChanged ? 'menu' : undefined}
            aria-expanded={isChanged ? isOpen : undefined}
            onClick={() => (isChanged ? setIsOpen(!isOpen) : onChange('changed'))}
            className={`${segment} max-w-full ${isChanged ? active : inactive}`}
          >
            <span className="truncate">{isChanged && filter !== 'changed' && current ? current.label : allLabel}</span>
            {isChanged && <ChevronDownIcon aria-hidden="true" className="w-3 h-3 flex-shrink-0 opacity-80" />}
          </button>
          {isOpen && (
            <Menu
              onClose={() => setIsOpen(false)}
              triggerRef={triggerRef}
              aria-label={text.filterLabel}
              className="absolute top-full left-0 mt-2 w-56 p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none"
            >
              {items.map(({ value, label, count }) => {
                const mark = value === 'all' || value === 'changed' || value === 'undone' ? null : MARKS[value];
                return (
                  <button
                    key={value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={filter === value}
                    onClick={() => {
                      onChange(value);
                      setIsOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className={`w-full px-3 py-2 flex items-center gap-2.5 rounded-lg text-left text-l5 text-slate-700 dark:text-slate-300 transition-colors ${
                      filter === value
                        ? 'bg-slate-200 dark:bg-slate-600'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-700/50'
                    }`}
                  >
                    <span className="w-4 h-4 flex-shrink-0">
                      {mark ? (
                        <mark.Icon className={`w-4 h-4 ${mark.accent}`} />
                      ) : value === 'undone' ? (
                        <UndoIcon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                      ) : (
                        filter === value && <CheckIcon className="w-4 h-4" />
                      )}
                    </span>
                    <span className="flex-1">{label}</span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">{count}</span>
                  </button>
                );
              })}
            </Menu>
          )}
        </div>
      )}

      {(checkCount > 0 || filter === 'check') && (
        <button
          type="button"
          aria-pressed={filter === 'check'}
          onClick={() => onChange('check')}
          className={`${segment} ${filter === 'check' ? active : inactive}`}
        >
          {text.kinds.check.label}
          {checkCount > 0 && (
            <span className="min-w-[1.25rem] px-1.5 rounded-full bg-amber-200 text-amber-900 dark:bg-amber-400/30 dark:text-amber-200 text-l4 leading-5 text-center tabular-nums">
              {checkCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
};
