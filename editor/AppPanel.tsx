import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ComputerIcon, MoonIcon, SunIcon, XMarkIcon } from '../components/ui/Icons';
import { Dialog } from '../components/ui/Dialog';
import { IconButton } from '../components/ui/IconButton';
import { setTheme, useTheme } from '../hooks/useTheme';
import { GitHubIcon, MoreIcon, PortfolioIcon } from './icons';
import { PluginLogo } from './PluginLogo';
import { saveLanguage, saveTheme } from './preferences';
import { Slider } from './Slider';
import { SelectField } from './StartForm';
import { setSwitching, useSwitching, type Switching } from './switching';
import { saveLook } from './sync';
import { LANGUAGE_NAMES, useLanguage, useText, type Lang } from './text';
import { setTextSize, TEXT_SIZES, USUAL_SIZE, useTextSize } from './textSize';
import { Thumb, useSlidingThumb } from './Thumb';

const PANEL_WIDTH = 288;
const rowClasses = 'flex items-center justify-between gap-4';
const labelClasses = 'text-slate-600 dark:text-slate-300';

/**
 * What belongs to the app and not to the file: theme, language, text size, privacy and links. Rarely needed, so the
 * button is as quiet as the one that moves the editor.
 * A panel, not a menu: it stays open while the theme, language and text size are tried out.
 */
export const AppPanel: React.FC = () => {
  const text = useText();
  const lang = useLanguage((state) => state.lang);
  const theme = useTheme();
  const themesRef = useSlidingThumb<HTMLFieldSetElement>(theme);
  const textSize = useTextSize();
  const switching = useSwitching((state) => state.choice);
  const id = React.useId();
  const [isOpen, setIsOpen] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [position, setPosition] = useState({ left: 16, top: 56 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const themes = [
    { value: 'light' as const, label: text.themeLight, Icon: SunIcon },
    { value: 'dark' as const, label: text.themeDark, Icon: MoonIcon },
    { value: 'system' as const, label: text.themeSystem, Icon: ComputerIcon },
  ];
  const links = [
    { href: 'https://github.com/ningzh-design/sublime-captions-plugin', label: 'GitHub', Icon: GitHubIcon },
    { href: 'https://ningzh.design', label: text.portfolio, Icon: PortfolioIcon },
  ];

  /** Under the button and inside the window. */
  const place = () => {
    const { left, bottom } = triggerRef.current!.getBoundingClientRect();
    setPosition({ left: Math.max(16, Math.min(left - 16, window.innerWidth - PANEL_WIDTH - 16)), top: bottom + 8 });
  };

  useEffect(() => {
    if (!isOpen) return;
    const close = () => panelRef.current?.hidePopover();
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [isOpen]);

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
        title={text.options}
        onClick={place}
        className="flex-shrink-0 w-8 h-8 max-[479px]:w-6 -outline-offset-2 inline-flex items-center justify-center rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white aria-expanded:text-slate-900 dark:aria-expanded:text-white transition-colors"
      >
        <MoreIcon />
      </IconButton>

      {/* Outside the heading, or it takes over the bold type and the tooltip of the file name. */}
      {createPortal(
        <>
          <div
            ref={panelRef}
            id={id}
            popover="auto"
            role="dialog"
            aria-label={text.options}
            style={position}
            onToggle={(event) => setIsOpen(event.newState === 'open')}
            className="appear origin-top fixed inset-auto m-0 w-[min(100vw-2rem,18rem)] max-h-[calc(100dvh-4.5rem)] overflow-y-auto custom-scrollbar p-4 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xl rounded-2xl border border-slate-200 dark:border-slate-700 text-l5"
          >
            <div className={rowClasses}>
              <PluginLogo className="h-6 w-auto" />
              <fieldset ref={themesRef} className="isolate flex p-0.5 rounded-full bg-slate-100 dark:bg-slate-900">
                <legend className="sr-only">{text.theme}</legend>
                {themes.map(({ value, label, Icon }) => (
                  <label key={value} title={label} className="relative cursor-pointer">
                    <input
                      type="radio"
                      name="theme"
                      value={value}
                      checked={theme === value}
                      onChange={() => {
                        setTheme(value);
                        saveTheme(value);
                        saveLook({ theme: value });
                      }}
                      className="peer sr-only"
                    />
                    {theme === value && <Thumb />}
                    <span className="relative z-10 flex h-8 w-9 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white peer-checked:text-slate-900 dark:peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 transition-colors">
                      <Icon className="w-4 h-4" />
                      <span className="sr-only">{label}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </div>

            <label className={`mt-3 ${rowClasses}`}>
              <span className={labelClasses}>{text.language}</span>
              <span className="w-[8.5rem] flex-shrink-0">
                <SelectField
                  value={lang}
                  options={Object.entries(LANGUAGE_NAMES)}
                  onChange={(value) => {
                    const next = value as Lang;
                    useLanguage.setState({ lang: next });
                    saveLanguage(next);
                    saveLook({ lang: next });
                  }}
                />
              </span>
            </label>

            <div title={text.textSizeHint} className={`mt-3 ${rowClasses}`}>
              <label htmlFor={`${id}-size`} className={labelClasses}>
                {text.textSize}
              </label>
              <span className="w-[8.5rem] flex-shrink-0 flex items-center gap-1">
                <span className="flex-1 min-w-0">
                  <Slider
                    id={`${id}-size`}
                    {...TEXT_SIZES}
                    value={textSize}
                    valueText={`${textSize}%`}
                    onChange={setTextSize}
                  />
                </span>
                <button
                  type="button"
                  title={text.usualText}
                  onClick={() => setTextSize(USUAL_SIZE)}
                  className="w-11 h-7 pr-1.5 -mr-1.5 rounded-full text-right tabular-nums hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  {textSize}%
                </button>
              </span>
            </div>

            <label title={text.switchingHint} className={`mt-3 ${rowClasses}`}>
              <span className={labelClasses}>{text.switching}</span>
              <span className="w-[8.5rem] flex-shrink-0">
                <SelectField
                  value={switching}
                  options={[
                    ['ask', text.switchingAsk],
                    ['save', text.switchingSave],
                    ['skip', text.switchingSkip],
                  ]}
                  onChange={(value) => setSwitching(value as Switching)}
                />
              </span>
            </label>

            <div className="mt-3 pt-1.5 -mb-2 flex items-center justify-between gap-4 border-t border-slate-200 dark:border-slate-700 text-l4 text-slate-500 dark:text-slate-400">
              <button
                type="button"
                title={text.privacy}
                aria-haspopup="dialog"
                onClick={() => {
                  panelRef.current?.hidePopover();
                  setIsPrivacyOpen(true);
                }}
                className="py-1.5 hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                {text.privacyShort}
              </button>
              <span className="flex -mr-2">
                {links.map(({ href, label, Icon }) => (
                  <a
                    key={href}
                    href={href}
                    title={label}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-8 h-8 flex items-center justify-center rounded-full hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                  >
                    <Icon />
                    <span className="sr-only">
                      {label} {text.opensInNewTab}
                    </span>
                  </a>
                ))}
              </span>
            </div>
          </div>

          <Dialog
            isOpen={isPrivacyOpen}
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
        </>,
        document.body,
      )}
    </>
  );
};
