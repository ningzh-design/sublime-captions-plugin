import type { ProcessingMode } from './domain/subtitle/model';

export interface ContextInfo {
  // Free-text Context
  userContext: string;
  // Preservation Options (opt-out from AI cleaning)
  keepFillers: boolean;
  keepStutters: boolean;
  keepProfanity: boolean;
  // Punctuation handling mode
  punctuationMode: PunctuationMode;

  // Processing Mode
  processingMode: ProcessingMode;

  // Translation Options
  sourceLanguage: string;
  targetLanguage: string;
  translationStyleLevel: number;
  uiLanguage?: string; // UI language code for resolving ambiguous target languages (e.g., zh → Traditional/Simplified)
}

export type PunctuationMode = 'keep' | 'remove-trailing' | 'remove-all';
