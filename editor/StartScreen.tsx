import React from 'react';
import { AppPanel } from './AppPanel';
import { BrowserSwitch, MoveStatus } from './BrowserSwitch';
import { OpenButton } from './OpenFile';
import { DownloadIcon } from '../components/ui/Icons';
import { FolderIcon } from './icons';
import { ReviewFilters } from './ReviewFilters';
import { SearchField } from './SearchField';
import { useConnection } from './sync';
import { useText } from './text';
import { VideoMenu } from './VideoMenu';

const bar = 'block rounded-full bg-slate-300 dark:bg-slate-700';
/** Lengths of the lines, in percent of their column, so that the bars look like speech. */
const LINES = [38, 62, 45, 78, 54, 30, 70, 48, 84, 58, 36, 66];
const ROWS = Array.from({ length: 60 }, (_, index) => LINES[index % LINES.length]);
const noop = () => {};

/**
 * The editor without a file, laid out like `ReviewEditor`: bars stand in for what a file brings. Only to look at, so
 * all of it is inert.
 */
const EmptyEditor: React.FC = () => {
  const text = useText();
  return (
    <div inert aria-hidden="true" className="editor-frame absolute inset-0 flex flex-col select-none">
      <div className="flex-shrink-0 px-[--side] pt-2.5 pb-2 flex flex-col gap-2">
        <div className="h-11 flex items-center gap-2 max-[479px]:gap-1">
          <span className="flex-shrink-0 mr-[calc(max(var(--gap),1.375rem)-1.125rem)] max-[479px]:mr-[calc(max(var(--gap),1.375rem)-0.875rem)] h-9 w-9 inline-flex items-center justify-center rounded-full bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 shadow-sm">
            <FolderIcon />
          </span>
          <div className="min-w-0 flex-1 flex flex-col gap-2.5 py-1.5">
            <span className={`${bar} h-3.5 w-56 max-w-full`} />
            <span className={`${bar} h-2 w-16`} />
          </div>
          <span className="flex-shrink-0 max-[479px]:ml-1 h-9 w-9 lg:w-auto lg:px-4 inline-flex items-center justify-center gap-1.5 text-sm bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-full font-medium shadow-sm">
            <DownloadIcon className="w-4 h-4 flex-shrink-0 text-primary-500" />
            <span className="max-lg:hidden">{text.saveShort}</span>
          </span>
        </div>
        <div className="flex items-center gap-2 max-[479px]:gap-1">
          <span className="flex h-8 w-8 ml-0.5 items-center justify-center flex-shrink-0">
            <span className="w-4 h-4 rounded border bg-white dark:bg-slate-900 border-slate-400 dark:border-slate-500" />
          </span>
          <div className="min-w-0 flex items-center bg-white dark:bg-slate-700 rounded-full shadow-sm">
            <ReviewFilters
              filter="all"
              counts={{}}
              changedCount={0}
              undoneCount={0}
              unprocessedCount={0}
              text={text}
              isTranslation={false}
              onChange={noop}
            />
            <SearchField searchQuery="" setSearchQuery={noop} />
          </div>
          <div className="ml-auto flex-shrink-0">
            <VideoMenu />
          </div>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden rounded-t-[--corner] bg-white dark:bg-slate-950 line-list divide-y divide-slate-200 dark:divide-slate-800">
        {ROWS.map((width, index) => (
          <div key={index} className="h-[63px] flex items-center gap-[--gap] px-[--side]">
            <span className="flex-shrink-0 self-start mt-[23px] w-4 h-4 rounded border border-slate-300 dark:border-slate-600" />
            <span className="flex-1 min-w-0 max-w-[--line] flex flex-col gap-3">
              <span className={`${bar} h-1.5 w-36`} />
              <span className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-x-4 md:gap-x-6">
                <span className={`${bar} h-2.5`} style={{ width: `${width}%` }} />
                <span className={`${bar} h-2.5 max-[479px]:hidden`} style={{ width: `${width}%` }} />
              </span>
            </span>
            <span className="flex-shrink-0 w-[--actions]" />
          </div>
        ))}
      </div>
    </div>
  );
};

/** Until a file is open: the editor behind a translucent layer that asks for one. */
export const StartScreen: React.FC = () => {
  const text = useText();
  const openError = useConnection((state) => state.openError);
  return (
    <div className="relative flex-1 min-h-0 overflow-hidden">
      <EmptyEditor />
      <main className="absolute inset-0 overflow-y-auto flex bg-slate-200/60 dark:bg-slate-800/60 backdrop-blur-[1px]">
        <div className="m-auto p-8 flex flex-col items-center gap-5 text-center">
          <h1 className="text-l3 font-medium text-slate-900 dark:text-slate-100">{text.noFile}</h1>
          <div className="flex items-center gap-2">
            <OpenButton />
            <BrowserSwitch />
            <AppPanel />
          </div>
          <MoveStatus className="text-l5 text-slate-700 dark:text-slate-200" />
          <p role="status" className="text-l5 text-red-700 dark:text-red-300">
            {openError && text.openFailed.replace('{error}', openError)}
          </p>
        </div>
      </main>
    </div>
  );
};
