import React, { useLayoutEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronDownIcon, UndoIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import { CHANGE_KINDS, type ChangeKind } from '../src/changes';
import { MARKS } from './marks';
import type { EditorText } from './text';

/**
 * `all` has the original beside the result, with the changes marked. `preview` and `source` are not about changes:
 * every line as it will be saved, and every line as the file has it. `unprocessed` has the lines without a result.
 */
export type Filter = 'all' | 'changed' | 'undone' | 'unprocessed' | 'preview' | 'source' | ChangeKind;

/** The views of the whole file. */
const VIEWS = ['all', 'preview', 'source'] as const;
export const isView = (filter: Filter): filter is (typeof VIEWS)[number] =>
  (VIEWS as readonly string[]).includes(filter);

interface ReviewFiltersProps {
  filter: Filter;
  counts: Partial<Record<ChangeKind, number>>;
  /** Lines with any mark. A line can count for several kinds. */
  changedCount: number;
  /** Lines where the user undid something. */
  undoneCount: number;
  /** Lines the AI has not come to. Zero before the first run. */
  unprocessedCount: number;
  text: EditorText;
  isTranslation: boolean;
  onChange: (filter: Filter) => void;
}

// The segments of the website's toolbar, sized to their labels.
const segment =
  'h-9 px-3 max-[399px]:px-2 sm:px-4 flex-shrink-0 inline-flex items-center justify-center gap-1.5 max-[399px]:gap-1 rounded-full text-l5 sm:text-l3 font-medium whitespace-nowrap transition-colors';
const active = 'bg-slate-300 dark:bg-slate-500 text-slate-900 dark:text-white';
const inactive = 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-600';

interface Item {
  value: Filter;
  label: string;
  count?: number;
}

interface MenuSegmentProps {
  /** One of the items is on. */
  isOn: boolean;
  label: string;
  count?: number;
  menuLabel: string;
  filter: Filter;
  /** The first one is what the segment shows when it is pressed. */
  items: Item[];
  onChange: (filter: Filter) => void;
}

const markOf = (value: Filter) =>
  isView(value) || value === 'changed' || value === 'undone' || value === 'unprocessed' ? null : MARKS[value];

/** A button is as wide as what it says. When that changes, the width moves there, so what is beside it does not jump. */
function useSmoothWidth(ref: React.RefObject<HTMLElement | null>, content: string) {
  const width = useRef(0);
  const animation = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // A change in the middle of a move goes on from where the button is.
    const from = animation.current ? element.getBoundingClientRect().width : width.current;
    animation.current?.cancel();
    const to = element.getBoundingClientRect().width;
    width.current = to;
    if (!from || Math.abs(from - to) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const move = element.animate({ width: [`${from}px`, `${to}px`] }, { duration: 200, easing: 'ease-out' });
    animation.current = move;
    // No "…" for the moment in which the text does not fit yet.
    element.dataset.resizing = '';
    move.onfinish = move.oncancel = () => {
      if (animation.current !== move) return;
      animation.current = null;
      delete element.dataset.resizing;
    };
  }, [ref, content]);
}

/** The first press turns the segment on; from then on it opens a menu with the other views of its kind. */
const MenuSegment: React.FC<MenuSegmentProps> = ({ isOn, label, count = 0, menuLabel, filter, items, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useSmoothWidth(triggerRef, `${label} ${count} ${isOn}`);
  return (
    <div className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        aria-pressed={isOn}
        aria-haspopup={isOn ? 'menu' : undefined}
        aria-expanded={isOn ? isOpen : undefined}
        onClick={() => (isOn ? setIsOpen(!isOpen) : onChange(items[0].value))}
        className={`group/segment ${segment} max-w-full overflow-hidden ${isOn ? active : inactive}`}
      >
        <span className="truncate group-data-[resizing]/segment:text-clip">{label}</span>
        {/* On phone widths there is no room for the number; the menu has it too. */}
        {count > 0 && <span className="max-sm:hidden font-normal opacity-80 tabular-nums">{count}</span>}
        {isOn && (
          <ChevronDownIcon
            aria-hidden="true"
            className={`w-3 h-3 flex-shrink-0 opacity-80 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
          />
        )}
      </button>
      {isOpen && (
        <Menu
          onClose={() => setIsOpen(false)}
          triggerRef={triggerRef}
          aria-label={menuLabel}
          className={`absolute top-full left-0 mt-2 w-max ${items.some((item) => item.count !== undefined) ? 'min-w-56' : 'min-w-[max(100%,8rem)]'} max-w-[min(24rem,calc(100vw-2rem))] p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none`}
        >
          {items.map(({ value, label: name, count: lines }) => {
            const mark = markOf(value);
            return (
              <React.Fragment key={value}>
                {/* Only some of the lines, unlike the ones above. */}
                {value === 'unprocessed' && (
                  <div role="separator" className="my-1 border-t border-slate-200 dark:border-slate-700" />
                )}
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={filter === value}
                  onClick={() => {
                    if (filter !== value) onChange(value);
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
                  <span className="flex-1">{name}</span>
                  {lines !== undefined && (
                    <span className="text-slate-600 dark:text-slate-300 tabular-nums">{lines}</span>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </Menu>
      )}
    </div>
  );
};

/**
 * All lines (also as they will be saved, or only those without a result), changed lines (also one kind of change) and
 * the lines that wait for a decision. One group, because only one of them can be on.
 */
export const ReviewFilters: React.FC<ReviewFiltersProps> = ({
  filter,
  counts,
  changedCount,
  undoneCount,
  unprocessedCount,
  text,
  isTranslation,
  onChange,
}) => {
  const checkCount = counts.check ?? 0;
  const viewName = (view: (typeof VIEWS)[number]) =>
    text.views[view === 'preview' && isTranslation ? 'translation' : view];
  const isChanged = !isView(filter) && filter !== 'unprocessed' && filter !== 'check';
  const allLabel = isTranslation ? text.marked : text.changed;
  // "Needs review" has its own segment.
  const kinds = CHANGE_KINDS.filter((kind) => kind !== 'check' && ((counts[kind] ?? 0) > 0 || kind === filter));
  const items: Item[] = [
    { value: 'changed', label: isTranslation ? text.allMarked : text.allChanged, count: changedCount },
    ...kinds.map((kind) => ({ value: kind, label: text.kinds[kind].label, count: counts[kind] ?? 0 })),
    ...(undoneCount > 0 || filter === 'undone'
      ? [{ value: 'undone' as const, label: text.undone, count: undoneCount }]
      : []),
  ];
  const isLeft = filter === 'unprocessed';
  const leftLabel = isTranslation ? text.untranslated : text.unproofread;
  // Lines without a result are a part of all lines, not a change.
  const views: Item[] = [
    ...VIEWS.map((value) => ({ value, label: viewName(value) })),
    ...(unprocessedCount > 0 || isLeft
      ? [{ value: 'unprocessed' as const, label: leftLabel, count: unprocessedCount }]
      : []),
  ];
  const current = items.find(({ value }) => value === filter);

  return (
    <div role="group" aria-label={text.viewLabel} className="min-w-0 flex items-center">
      <MenuSegment
        isOn={isView(filter) || isLeft}
        label={isLeft ? leftLabel : viewName(isView(filter) ? filter : 'all')}
        count={isLeft ? unprocessedCount : 0}
        menuLabel={text.viewLabel}
        filter={filter}
        items={views}
        onChange={onChange}
      />

      {/* Also there while lines wait: a decision can make a change, and the buttons must not move then. */}
      {(kinds.length > 0 ||
        undoneCount > 0 ||
        unprocessedCount > 0 ||
        isChanged ||
        checkCount > 0 ||
        filter === 'check') && (
        <MenuSegment
          isOn={isChanged}
          label={isChanged && filter !== 'changed' && current ? current.label : allLabel}
          count={isChanged ? current?.count : changedCount}
          menuLabel={text.filterLabel}
          filter={filter}
          items={items}
          onChange={onChange}
        />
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
