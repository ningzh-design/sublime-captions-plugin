import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import '../components/ui/inputModality';
import { useTheme } from '../hooks/useTheme';
import { initialLanguage, restoreTheme } from './preferences';
import { FileDrop, FileMenu } from './FileMenu';
import { ReviewEditor } from './ReviewEditor';
import { useEditorStore } from './store';
import { connect, useConnection } from './sync';
import { useLanguage, useText } from './text';

const APP_NAME = 'SubLime Captions';
const HTML_LANG = { en: 'en', zh: 'zh-CN', tw: 'zh-TW', fr: 'fr' };

const Editor: React.FC = () => {
  const text = useText();
  const lang = useLanguage((state) => state.lang);
  const fileName = useEditorStore((state) => state.document?.fileName);
  const isOpen = fileName !== undefined;
  const isReady = useConnection((state) => state.ready);
  const session = useConnection((state) => state.session);
  const openError = useConnection((state) => state.openError);
  useTheme();

  useEffect(() => {
    document.documentElement.lang = HTML_LANG[lang];
  }, [lang]);
  useEffect(() => {
    document.title = fileName ? `${fileName} · ${APP_NAME}` : APP_NAME;
  }, [fileName]);

  return (
    <div className="h-[100dvh] overflow-hidden flex flex-col bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-sans selection:bg-primary-1000/30">
      {isOpen ? (
        // Filters, search and messages belong to one file.
        <ReviewEditor key={session} />
      ) : (
        isReady && (
          <main className="m-auto p-8 flex flex-col items-center gap-5 text-center">
            <h1 className="text-l3 text-slate-700 dark:text-slate-200">{text.noFile}</h1>
            <FileMenu />
            <p role="status" className="text-l5 text-red-700 dark:text-red-300">
              {openError && text.openFailed.replace('{error}', openError)}
            </p>
          </main>
        )
      )}
      <FileDrop />
    </div>
  );
};

restoreTheme();
useLanguage.setState({ lang: initialLanguage() });
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Editor />
  </React.StrictMode>,
);
connect();
