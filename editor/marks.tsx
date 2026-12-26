import React from 'react';
import { PencilIcon, PlusIcon, TrashIcon } from '../components/ui/Icons';
import { CharacterIcon, ClockIcon, DotsIcon, EraseIcon, QuestionIcon, ScissorsIcon, SwapIcon } from './icons';
import type { ChangeKind } from '../src/changes';

interface Mark {
  Icon: React.FC<{ className?: string }>;
  /** Icon on a filter button. */
  accent: string;
  /** Label on a row. */
  tint: string;
}

/**
 * One colour and one icon per kind. Green stays reserved for the brand and the selection, red and the exclamation mark for
 * what failed.
 */
export const MARKS: Record<ChangeKind, Mark> = {
  check: {
    Icon: QuestionIcon,
    accent: 'text-amber-600 dark:text-amber-400',
    tint: 'bg-amber-200/70 text-amber-900 dark:bg-amber-400/30 dark:text-amber-200',
  },
  deleted: {
    Icon: TrashIcon,
    accent: 'text-slate-500 dark:text-slate-400',
    tint: 'bg-slate-200/80 text-slate-600 dark:bg-slate-600/70 dark:text-slate-200',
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
  added: {
    Icon: PlusIcon,
    accent: 'text-indigo-600 dark:text-indigo-400',
    tint: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-400/30 dark:text-indigo-200',
  },
  wording: {
    Icon: SwapIcon,
    accent: 'text-blue-600 dark:text-blue-400',
    tint: 'bg-blue-100 text-blue-800 dark:bg-blue-400/30 dark:text-blue-200',
  },
  cut: {
    Icon: ScissorsIcon,
    accent: 'text-cyan-600 dark:text-cyan-400',
    tint: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-400/30 dark:text-cyan-200',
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
