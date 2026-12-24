import type { Theme } from '../hooks/useTheme';
import type { RunOptions } from '../src/messages';
import type { CaptionStyle } from './PlayerSettings';
import type { Lang } from './text';

// The local server gets a new port each time, which gives the page new, empty storage.
// Cookies are shared between ports, so the choices made here survive.
const read = (name: string) => new RegExp(`(?:^|; )captions_${name}=([^;]*)`).exec(document.cookie)?.[1];
const write = (name: string, value: string) => {
  document.cookie = `captions_${name}=${value}; Max-Age=31536000; Path=/; SameSite=Strict`;
};

function readObject<T>(name: string): Partial<T> {
  try {
    return JSON.parse(decodeURIComponent(read(name) ?? '%7B%7D'));
  } catch {
    return {};
  }
}

export const saveTheme = (theme: Theme) => write('theme', theme);
export const saveLanguage = (lang: Lang) => write('lang', lang);
export const saveMakesRoom = (makesRoom: boolean) => write('room', makesRoom ? 'on' : 'off');

/** Null until the user has decided. */
export function savedMakesRoom(): boolean | null {
  const saved = read('room');
  return saved === 'on' ? true : saved === 'off' ? false : null;
}

// Each browser keeps its own width, as the pane beside the chat and a second display have different room.
const widthName = (isUpright: boolean) => (isUpright ? 'width_upright' : 'width');
export const saveVideoWidth = (isUpright: boolean, width: number) => write(widthName(isUpright), String(width));
/** Null until the user has chosen one. */
export const savedVideoWidth = (isUpright: boolean): number | null => Number(read(widthName(isUpright))) || null;

/** The user's last choices for a run. */
export const saveRunOptions = (options: RunOptions) => write('run', encodeURIComponent(JSON.stringify(options)));

export const savedRunOptions = () => readObject<RunOptions>('run');

export const saveCaptionStyle = (style: CaptionStyle) => write('caption', encodeURIComponent(JSON.stringify(style)));
/** `latin` is from when Latin letters had a font of their own. */
export const savedCaptionStyle = () => readObject<CaptionStyle & { latin: string }>('caption');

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
