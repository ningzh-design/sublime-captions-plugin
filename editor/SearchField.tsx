import React, { useEffect, useRef, useState } from 'react';
import { SearchIcon, XMarkIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import { useText } from './text';

interface SearchFieldProps {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
}

/** Search field that expands from an icon button. Escape or the close button clears it. */
export const SearchField: React.FC<SearchFieldProps> = ({ searchQuery, setSearchQuery }) => {
  const text = useText();
  const [isExpanded, setIsExpanded] = useState(searchQuery !== '');
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    setSearchQuery('');
    setIsExpanded(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  useEffect(() => {
    if (!isExpanded) return;
    // Focus after the width transition starts, without scrolling the clipped container.
    const timer = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 50);
    return () => clearTimeout(timer);
  }, [isExpanded]);

  return (
    <div
      // In a narrow window the filters give way to the open field at once, so a width that still moves would make
      // the two add up for a moment.
      className={`flex items-center transition-[width] max-md:transition-none duration-300 ease-in-out ${
        isExpanded ? 'w-48 sm:w-64' : 'w-8'
      } overflow-x-clip`}
    >
      <IconButton
        ref={triggerRef}
        label={text.titleSearch}
        // While expanded the icon is decorative: inert to clicks, out of the tab order, and not dimmed.
        aria-disabled={isExpanded || undefined}
        tabIndex={isExpanded ? -1 : undefined}
        // Keep focus in the input when the icon is clicked while expanded.
        onMouseDown={(event) => isExpanded && event.preventDefault()}
        onClick={() => !isExpanded && setIsExpanded(true)}
        // The negative offset keeps the keyboard outline inside the clipped container.
        className={`w-8 h-8 flex items-center justify-center rounded-full bg-transparent transition-all duration-200 flex-shrink-0 focus-visible:outline-offset-[-2px] ${
          !isExpanded
            ? 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-600 cursor-pointer'
            : 'text-slate-400 cursor-default'
        }`}
      >
        <SearchIcon className="w-4 h-4" />
      </IconButton>

      {isExpanded && (
        <div className="flex items-center flex-1 min-w-0">
          <input
            ref={inputRef}
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                close();
              }
            }}
            placeholder={text.searchPlaceholder}
            aria-label={text.titleSearch}
            className="bg-transparent border-none text-sm w-full text-slate-700 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-400 [&::-webkit-search-cancel-button]:hidden"
          />
          <IconButton
            className="w-8 h-8 rounded-full flex items-center justify-center bg-transparent text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 transition-all duration-200 flex-shrink-0 focus-visible:outline-offset-[-2px]"
            onMouseDown={(event) => event.preventDefault()}
            onClick={close}
            label={text.titleClose}
          >
            <XMarkIcon className="w-4 h-4" />
          </IconButton>
        </div>
      )}
    </div>
  );
};
