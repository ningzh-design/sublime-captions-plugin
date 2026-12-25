import React, { useMemo, useRef, useState } from 'react';
import { ChevronDownIcon } from '../components/ui/Icons';
import { Menu } from '../components/ui/Menu';
import { applySide, invert, restorable, undoOf, type Undone } from './selection';
import { useEditorStore } from './store';
import { updateCues } from './sync';
import { useText } from './text';
import { usePresence } from './usePresence';

const itemClasses =
  'w-full px-3 py-2 flex items-center rounded-lg text-left text-l5 text-slate-700 dark:text-slate-300 enabled:hover:bg-slate-100 dark:enabled:hover:bg-slate-700/50 transition-colors disabled:opacity-50';

interface SelectMenuProps {
  selectedIds: ReadonlySet<number>;
  /** The lines in the list. Selected lines that are not in it stay selected, except with “None”. */
  shownIds: number[];
  onSelect: (ids: Set<number>) => void;
}

/**
 * The small arrow next to the box above the list: all lines, none, or the other ones, and going back to the original in the
 * selected lines, which needs no AI. The menu of the progress has the rest.
 */
export const SelectMenu: React.FC<SelectMenuProps> = ({ selectedIds, shownIds, onSelect }) => {
  const text = useText();
  const [isOpen, setIsOpen] = useState(false);
  const isShown = usePresence(isOpen);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cues = useEditorStore((state) => state.cues);
  /** The last undo, and the selection it was for: it can be taken back until something else is selected. */
  const [undone, setUndone] = useState<{ ids: ReadonlySet<number>; lines: Undone } | null>(null);
  const toUndo = useMemo(() => undoOf(cues, selectedIds), [cues, selectedIds]);
  const toRestore = useMemo(
    () => (undone?.ids === selectedIds ? restorable(cues, undone.lines) : []),
    [cues, selectedIds, undone],
  );
  const isUndone = toRestore.length > 0;
  const undo = () => {
    const lines = isUndone ? toRestore : toUndo;
    updateCues(
      lines.map(({ before }) => before.id),
      applySide(lines, isUndone ? 'before' : 'after'),
    );
    setUndone(isUndone ? null : { ids: selectedIds, lines });
  };

  const items: [string, () => Set<number>][] = [
    [text.btnSelectAll, () => new Set([...selectedIds, ...shownIds])],
    [text.actionDeselect, () => new Set()],
    [text.actionInvert, () => invert(selectedIds, shownIds)],
  ];
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={text.selectionActions}
        title={text.selectionActions}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        // Close to the box, in the space between it and the filters; ::before makes it easier to hit.
        className="relative -ml-1.5 w-4 h-4 flex items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 aria-expanded:bg-white dark:aria-expanded:bg-slate-700 transition-colors before:absolute before:-inset-y-2 before:-left-0.5 before:-right-1 before:content-['']"
      >
        <ChevronDownIcon
          className={`w-3 h-3 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>
      {isShown && (
        <Menu
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          triggerRef={triggerRef}
          aria-label={text.selectionActions}
          className="appear origin-top-left absolute top-full left-0 mt-2 w-max min-w-40 p-1 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 z-50 outline-none"
        >
          {items.map(([label, next]) => (
            <button key={label} type="button" role="menuitem" onClick={() => onSelect(next())} className={itemClasses}>
              {label}
            </button>
          ))}
          <div role="separator" className="my-1 border-t border-slate-200 dark:border-slate-700" />
          <button
            type="button"
            role="menuitem"
            disabled={!isUndone && toUndo.length === 0}
            onClick={undo}
            className={itemClasses}
          >
            {isUndone ? text.actionRestore : text.undoSelected}
          </button>
        </Menu>
      )}
    </>
  );
};
