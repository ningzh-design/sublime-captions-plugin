import type { Theme } from '../hooks/useTheme';
import type { Lang } from './text';

// The local server gets a new port each time, which gives the page new, empty storage.
// Cookies are shared between ports, so the choices made here survive.
const read = (name: string) => new RegExp(`(?:^|; )captions_${name}=([^;]*)`).exec(document.cookie)?.[1];
const write = (name: string, value: string) => {
  document.cookie = `captions_${name}=${value}; Max-Age=31536000; Path=/; SameSite=Strict`;
};

export const saveTheme = (theme: Theme) => write('theme', theme);
export const saveLanguage = (lang: Lang) => write('lang', lang);

/** Puts the saved theme where `useTheme` looks for it. */
export function restoreTheme() {
  const theme = read('theme');
  if (theme === 'light' || theme === 'dark') localStorage.setItem('sublime-theme', theme);
}

export function initialLanguage(): Lang {
  const saved = read('lang');
  if (saved === 'en' || saved === 'zh' || saved === 'tw' || saved === 'fr') return saved;
  for (const language of navigator.languages) {
    if (/^zh\b.*\b(tw|hk|mo|hant)\b/i.test(language)) return 'tw';
    const match = /^(en|zh|fr)\b/i.exec(language);
    if (match) return match[1].toLowerCase() as Lang;
  }
  return 'en';
}
