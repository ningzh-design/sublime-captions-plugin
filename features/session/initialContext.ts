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
