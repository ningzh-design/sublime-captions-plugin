// Translation languages offered in the UI and accepted by the server.

export const TRANSLATION_LANGUAGES = [
  { code: 'zh', promptName: 'Simplified Chinese', labelKey: 'languageZh' },
  { code: 'en', promptName: 'English', labelKey: 'languageEn' },
  { code: 'ja', promptName: 'Japanese', labelKey: 'languageJa' },
  { code: 'ko', promptName: 'Korean', labelKey: 'languageKo' },
  { code: 'fr', promptName: 'French', labelKey: 'languageFr' },
  { code: 'de', promptName: 'German', labelKey: 'languageDe' },
  { code: 'es', promptName: 'Spanish', labelKey: 'languageEs' },
  { code: 'pt', promptName: 'Portuguese', labelKey: 'languagePt' },
  { code: 'ru', promptName: 'Russian', labelKey: 'languageRu' },
  { code: 'it', promptName: 'Italian', labelKey: 'languageIt' },
  { code: 'ar', promptName: 'Arabic', labelKey: 'languageAr' },
  { code: 'hi', promptName: 'Hindi', labelKey: 'languageHi' },
  { code: 'th', promptName: 'Thai', labelKey: 'languageTh' },
  { code: 'vi', promptName: 'Vietnamese', labelKey: 'languageVi' },
  { code: 'id', promptName: 'Indonesian', labelKey: 'languageId' },
] as const;

export type TranslationLanguageCode = (typeof TRANSLATION_LANGUAGES)[number]['code'];

const PROMPT_NAMES = new Map<string, string>(
  TRANSLATION_LANGUAGES.map((language) => [language.code, language.promptName]),
);

export function isTranslationLanguage(code: unknown): code is TranslationLanguageCode {
  return typeof code === 'string' && PROMPT_NAMES.has(code);
}

/** Name used in prompts. Chinese resolves to Traditional when the UI is in Traditional Chinese. */
export function languagePromptName(code: TranslationLanguageCode, uiLanguage: string | undefined): string {
  if (code === 'zh' && uiLanguage === 'tw') {
    return 'Traditional Chinese';
  }
  return PROMPT_NAMES.get(code)!;
}
