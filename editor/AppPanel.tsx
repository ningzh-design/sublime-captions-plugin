import React, { useRef, useState } from 'react';
import { ChevronDownIcon, ComputerIcon, LogoIcon, MoonIcon, SunIcon, XMarkIcon } from '../components/ui/Icons';
import { Dialog } from '../components/ui/Dialog';
import { IconButton } from '../components/ui/IconButton';
import { useTheme } from '../hooks/useTheme';
import { saveLanguage, saveTheme } from './preferences';
import { LANGUAGE_NAMES, useLanguage, useText, type Lang } from './text';

const rowClasses = 'flex items-center justify-between gap-4';
const labelClasses = 'text-slate-600 dark:text-slate-300';

/**
 * The menu button opens what belongs to the app and not to the file: theme, language, privacy and links.
 * A panel, not a menu: it stays open while the theme and language are tried out.
 */
export const AppPanel: React.FC = () => {
  const text = useText();
  const lang = useLanguage((state) => state.lang);
  const { theme, setTheme } = useTheme();
  const id = React.useId();
  const [isOpen, setIsOpen] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const themes = [
    { value: 'light' as const, label: text.themeLight, Icon: SunIcon },
    { value: 'dark' as const, label: text.themeDark, Icon: MoonIcon },
    { value: 'system' as const, label: text.themeSystem, Icon: ComputerIcon },
  ];
  const links = [
    { href: 'https://ningzh.design', label: text.madeBy, title: undefined },
    { href: 'https://github.com/ChrisZhang0806/CoCap', label: 'CoCap', title: `CoCap${text.footerCocapNote}` },
  ];

  const closePrivacy = () => {
    setIsPrivacyOpen(false);
    // The button that opened the dialog is in the closed panel, so focus goes to the menu button.
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  return (
    <>
      <IconButton
        ref={triggerRef}
        label={text.options}
        popoverTarget={id}
        aria-expanded={isOpen}
        className="flex-shrink-0 w-10 h-10 -ml-2.5 inline-flex items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 aria-expanded:bg-slate-100 dark:aria-expanded:bg-slate-700 transition-colors"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          className="w-5 h-5"
        >
          <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </IconButton>

      <div
        ref={panelRef}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={text.options}
        onToggle={(event) => setIsOpen(event.newState === 'open')}
        className="fixed inset-auto m-0 left-4 sm:left-6 top-14 w-[min(100vw-2rem,18rem)] max-h-[calc(100dvh-4.5rem)] overflow-y-auto custom-scrollbar p-4 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xl rounded-[16px] border border-slate-200 dark:border-slate-700 text-l5"
      >
        <LogoIcon className="h-7 w-auto" />

        <fieldset className={`mt-4 ${rowClasses}`}>
          <legend className={`float-left ${labelClasses}`}>{text.theme}</legend>
          <div className="flex p-0.5 rounded-full bg-slate-100 dark:bg-slate-900">
            {themes.map(({ value, label, Icon }) => (
              <label key={value} title={label} className="cursor-pointer">
                <input
                  type="radio"
                  name="theme"
                  value={value}
                  checked={theme === value}
                  onChange={() => {
                    setTheme(value);
                    saveTheme(value);
                  }}
                  className="peer sr-only"
                />
                <span className="flex h-8 w-11 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white peer-checked:bg-white dark:peer-checked:bg-slate-600 peer-checked:text-slate-900 dark:peer-checked:text-white peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 transition-colors">
                  <Icon className="w-4 h-4" />
                  <span className="sr-only">{label}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className={`mt-3 ${rowClasses}`}>
          <span className={labelClasses}>{text.language}</span>
          <span className="relative">
            <select
              value={lang}
              onChange={(event) => {
                const next = event.target.value as Lang;
                useLanguage.setState({ lang: next });
                saveLanguage(next);
              }}
              className="h-9 w-[8.5rem] pl-3 pr-8 appearance-none cursor-pointer rounded-full bg-slate-100 dark:bg-slate-900 dark:[color-scheme:dark] text-slate-900 dark:text-slate-100"
            >
              {Object.entries(LANGUAGE_NAMES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <ChevronDownIcon className="absolute right-3 top-1/2 -translate-y-1/2 w-3 h-3 pointer-events-none text-slate-600 dark:text-slate-300" />
          </span>
        </label>

        <button
          type="button"
          onClick={() => {
            panelRef.current?.hidePopover();
            setIsPrivacyOpen(true);
          }}
          className="mt-3 -mx-2 px-2 py-2 w-[calc(100%+1rem)] rounded-[10px] text-left text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
        >
          {text.privacy}
        </button>

        <p className="mt-2 pt-2 flex flex-wrap gap-x-4 border-t border-slate-200 dark:border-slate-700 text-l6 text-slate-500 dark:text-slate-400">
          {links.map(({ href, label, title }) => (
            <a
              key={href}
              href={href}
              title={title}
              target="_blank"
              rel="noopener noreferrer"
              className="py-1.5 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              {label} <span aria-hidden="true">↗</span>
              <span className="sr-only">{text.opensInNewTab}</span>
            </a>
          ))}
        </p>
      </div>

      {isPrivacyOpen && (
        <Dialog
          isOpen
          onClose={closePrivacy}
          labelledBy="privacy-title"
          dismissOnBackdrop
          backdropClassName="backdrop:bg-black/60"
          className="bg-white dark:bg-slate-900 rounded-[32px] shadow-2xl w-[min(100vw-2rem,32rem)] max-h-[80vh] overflow-y-auto p-8"
        >
          <div className="flex items-center justify-between gap-4 pb-4">
            <h2 id="privacy-title" className="text-lg font-medium text-slate-800 dark:text-slate-100">
              {text.privacy}
            </h2>
            <IconButton
              onClick={closePrivacy}
              label={text.titleClose}
              className="p-2 -mr-2 rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <XMarkIcon className="w-6 h-6" />
            </IconButton>
          </div>
          <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {text.privacyBody.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </Dialog>
      )}
    </>
  );
};
