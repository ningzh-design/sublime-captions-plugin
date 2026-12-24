import React from 'react';

const VARIANTS = {
  filled:
    'bg-slate-700 enabled:hover:bg-slate-800 enabled:active:bg-slate-950 dark:bg-slate-200 dark:enabled:hover:bg-white dark:enabled:active:bg-slate-300 text-white dark:text-slate-900',
  tonal:
    'bg-slate-200 enabled:hover:bg-slate-300 enabled:active:bg-slate-400/70 dark:bg-slate-700 dark:enabled:hover:bg-slate-600 dark:enabled:active:bg-slate-500/70 text-slate-700 dark:text-slate-200',
  text: 'enabled:hover:bg-slate-200 enabled:active:bg-slate-300 dark:enabled:hover:bg-slate-700 dark:enabled:active:bg-slate-600 text-slate-600 dark:text-slate-300',
};

interface EditButtonProps extends React.ComponentPropsWithoutRef<'button'> {
  variant: keyof typeof VARIANTS;
  /** The shortcut, shown where there is likely a keyboard. */
  keys: string;
}

/** A button under a field in the list: Material 3's extra small button, whose corners tighten while it is pressed. */
export const EditButton: React.FC<EditButtonProps> = ({ variant, keys, children, ...props }) => (
  <button
    type="button"
    {...props}
    // The radius is half the height, not rounded-full: from 9999px the corners would jump instead of moving.
    className={`h-8 px-3 inline-flex items-center flex-shrink-0 rounded-[16px] enabled:active:rounded-lg text-l3 font-medium whitespace-nowrap transition-[background-color,border-radius] disabled:opacity-50 disabled:cursor-not-allowed ${VARIANTS[variant]}`}
  >
    {children}
    <kbd aria-hidden="true" className="hidden md:inline ml-1.5 font-sans text-l4 font-normal opacity-80">
      {keys}
    </kbd>
  </button>
);
