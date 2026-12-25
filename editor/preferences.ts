import type { Theme } from '../hooks/useTheme';
import type { Look } from '../src/look';
import type { RunOptions } from '../src/messages';
import type { CaptionStyle } from './PlayerSettings';
import type { Lang } from './text';

// The local server gets a new port each time, which gives the page new, empty storage.
// Cookies are shared between ports, so the choices made here survive. Other browsers do not see them: what should be the
// same everywhere also goes to the local server (`saveLook` in sync.ts).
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

// Also of its own in each browser, as the displays can stand at different distances.
export const saveTextSize = (size: number) => write('text_size', String(size));
/** Null until the user has chosen one. */
export const savedTextSize = (): number | null => Number(read('text_size')) || null;

/** The user's last choices for a run. */
export const saveRunOptions = (options: RunOptions) => write('run', encodeURIComponent(JSON.stringify(options)));

export const savedRunOptions = () => readObject<RunOptions>('run');

export const saveCaptionStyle = (style: CaptionStyle) => write('caption', encodeURIComponent(JSON.stringify(style)));
/** Null until the user has chosen one here. `latin` is from when Latin letters had a font of their own. */
export const savedCaptionStyle = () =>
  read('caption') === undefined ? null : readObject<CaptionStyle & { latin: string }>('caption');

/** What was chosen in this browser. The local server has the choices of all of them; these are there before it answers. */
export function savedLook(): Look {
  const [lang, theme] = [read('lang'), read('theme')];
  return {
    ...(isLang(lang) && { lang }),
    ...((theme === 'light' || theme === 'dark' || theme === 'system') && { theme }),
  };
}

const isLang = (value?: string): value is Lang => value === 'en' || value === 'zh' || value === 'tw' || value === 'fr';

export function initialLanguage(): Lang {
  const saved = read('lang');
  if (isLang(saved)) return saved;
  for (const language of navigator.languages) {
    if (/^zh\b.*\b(tw|hk|mo|hant)\b/i.test(language)) return 'tw';
    const match = /^(en|zh|fr)\b/i.exec(language);
    if (match) return match[1].toLowerCase() as Lang;
  }
  return 'en';
}
