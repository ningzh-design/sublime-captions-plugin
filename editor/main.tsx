import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import '../components/ui/inputModality';
import { setTheme, useThemeOnPage } from '../hooks/useTheme';
import type { Look } from '../src/look';
import { chosenCaptionStyle, setCaptionStyle } from './PlayerSettings';
import { initialLanguage, savedLook, saveTheme } from './preferences';
import { MovedAway } from './BrowserSwitch';
import { EarlierQuestion } from './EarlierQuestion';
import { FileDrop } from './OpenFile';
import { ReviewEditor } from './ReviewEditor';
import { StartScreen } from './StartScreen';
import { useEditorStore } from './store';
import { connect, useConnection } from './sync';
import { useSwitching } from './switching';
import { useLanguage } from './text';

const APP_NAME = 'SubLime Captions';
const HTML_LANG = { en: 'en', zh: 'zh-CN', tw: 'zh-TW', fr: 'fr' };

const Editor: React.FC = () => {
  const lang = useLanguage((state) => state.lang);
  const fileName = useEditorStore((state) => state.document?.fileName);
  const isOpen = fileName !== undefined;
  const isReady = useConnection((state) => state.ready);
  const isActive = useConnection((state) => state.isActive);
  const session = useConnection((state) => state.session);
  useThemeOnPage();

  useEffect(() => {
    document.documentElement.lang = HTML_LANG[lang];
  }, [lang]);
  useEffect(() => {
    document.title = fileName ? `${fileName} · ${APP_NAME}` : APP_NAME;
  }, [fileName]);

  return (
    <div className="h-[100dvh] overflow-hidden flex flex-col bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-sans selection:bg-primary-1000/30">
      {!isActive ? (
        <MovedAway />
      ) : isOpen ? (
        // Filters, search and messages belong to one file.
        <ReviewEditor key={session} />
      ) : (
        isReady && <StartScreen />
      )}
      {isActive && <FileDrop />}
      {isActive && <EarlierQuestion />}
    </div>
  );
};

/** Takes over what the user has chosen, here or in another browser. */
function applyLook({ lang, theme, caption, switching }: Look) {
  // Not kept in this browser: it may only be what the first tab showed, without a choice of the user.
  if (lang) useLanguage.setState({ lang });
  if (theme) {
    setTheme(theme);
    saveTheme(theme);
  }
  if (caption) setCaptionStyle(caption);
  if (switching) useSwitching.setState({ choice: switching });
}

setTheme(savedLook().theme ?? 'system');
useLanguage.setState({ lang: initialLanguage() });
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Editor />
  </React.StrictMode>,
);
connect({
  apply: applyLook,
  report: () => ({
    chosen: { ...savedLook(), caption: chosenCaptionStyle() },
    lang: useLanguage.getState().lang,
  }),
});
