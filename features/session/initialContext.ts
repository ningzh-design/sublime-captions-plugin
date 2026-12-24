import type { ContextInfo } from '../../types';

export function createInitialContext(): ContextInfo {
  return {
    userContext: '',
    keepFillers: false,
    keepStutters: false,
    keepProfanity: false,
    punctuationMode: 'keep',
    processingMode: 'optimize',
    sourceLanguage: 'auto',
    targetLanguage: '',
    translationStyleLevel: 2,
  };
}

const UI_LANGUAGE_TO_TARGET: Record<string, string> = {
  zh: 'zh',
  tw: 'zh',
  en: 'en',
  fr: 'fr',
};

/** Default translation target for a UI language. */
export function defaultTargetLanguage(uiLanguage: string): string {
  return UI_LANGUAGE_TO_TARGET[uiLanguage] || 'en';
}
