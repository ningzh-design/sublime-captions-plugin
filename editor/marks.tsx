import React from 'react';
import { ExclamationCircleIcon, PencilIcon, TrashIcon } from '../components/ui/Icons';
import type { ChangeKind } from '../src/changes';

const icon = (path: string, strokeWidth = 1.75) => {
  const Icon: React.FC<{ className?: string }> = ({ className }) => (
    <svg
      aria-hidden="true"
      focusable="false"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={strokeWidth}
      stroke="currentColor"
      className={className}
    >
      <path strokeLinecap="round" strokeLinejoin="round" d={path} />
    </svg>
  );
  return Icon;
};

const ClockIcon = icon('M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z');
const SwapIcon = icon('M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5');
const CharacterIcon = icon(
  'm10.5 21 5.25-11.25L21 21m-9-3h7.5M3 5.621a48.474 48.474 0 0 1 6-.371m0 0c1.12 0 2.233.038 3.334.114M9 5.25V3m3.334 2.364C11.176 10.658 7.69 15.08 3 17.502m9.334-12.138c.896.061 1.785.147 2.666.257m-4.589 8.495a18.023 18.023 0 0 1-3.827-5.802',
);
const DotsIcon = icon('M5 17h.01M12 17h.01M19 17v.5L17.5 20', 3);
const EraseIcon = icon(
  'M12 9.75 14.25 12m0 0 2.25 2.25M14.25 12l2.25-2.25M14.25 12 12 14.25m-2.58 4.92-6.374-6.375a1.125 1.125 0 0 1 0-1.59L9.42 4.83c.21-.211.497-.33.795-.33H19.5a2.25 2.25 0 0 1 2.25 2.25v10.5a2.25 2.25 0 0 1-2.25 2.25h-9.284c-.298 0-.585-.119-.795-.33Z',
);

interface Mark {
  Icon: React.FC<{ className?: string }>;
  /** Icon on a filter button. */
  accent: string;
  /** Label on a row, and the changed characters inside the text. */
  tint: string;
}

/** One colour and one icon per kind. Green stays reserved for the brand and the selection. */
export const MARKS: Record<ChangeKind, Mark> = {
  check: {
    Icon: ExclamationCircleIcon,
    accent: 'text-amber-600 dark:text-amber-400',
    tint: 'bg-amber-200/70 text-amber-900 dark:bg-amber-400/30 dark:text-amber-200',
  },
  deleted: {
    Icon: TrashIcon,
    accent: 'text-red-600 dark:text-red-400',
    tint: 'bg-red-100 text-red-800 dark:bg-red-400/30 dark:text-red-200',
  },
  fast: {
    Icon: ClockIcon,
    accent: 'text-pink-600 dark:text-pink-400',
    tint: 'bg-pink-100 text-pink-800 dark:bg-pink-400/30 dark:text-pink-200',
  },
  manual: {
    Icon: PencilIcon,
    accent: 'text-teal-600 dark:text-teal-400',
    tint: 'bg-teal-100 text-teal-800 dark:bg-teal-400/30 dark:text-teal-200',
  },
  wording: {
    Icon: SwapIcon,
    accent: 'text-blue-600 dark:text-blue-400',
    tint: 'bg-blue-100 text-blue-800 dark:bg-blue-400/30 dark:text-blue-200',
  },
  grammar: {
    Icon: CharacterIcon,
    accent: 'text-violet-600 dark:text-violet-400',
    tint: 'bg-violet-100 text-violet-800 dark:bg-violet-400/30 dark:text-violet-200',
  },
  punctuation: {
    Icon: DotsIcon,
    accent: 'text-orange-600 dark:text-orange-400',
    tint: 'bg-orange-100 text-orange-800 dark:bg-orange-400/30 dark:text-orange-200',
  },
  cleanup: {
    Icon: EraseIcon,
    accent: 'text-slate-500 dark:text-slate-400',
    tint: 'bg-slate-200/80 text-slate-600 dark:bg-slate-600/70 dark:text-slate-200',
  },
};
