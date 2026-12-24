import { useEffect } from 'react';
import { create } from 'zustand';

export type Theme = 'light' | 'dark' | 'system';

const useThemeStore = create<{ theme: Theme }>()(() => ({ theme: 'system' }));

export const setTheme = (theme: Theme) => useThemeStore.setState({ theme });
export const useTheme = (): Theme => useThemeStore((state) => state.theme);

/** Puts the theme on the page. `system` follows the OS setting live. */
export function useThemeOnPage() {
  const theme = useTheme();
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const isDark = theme === 'dark' || (theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', isDark);
    };
    apply();
    if (theme !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
}
