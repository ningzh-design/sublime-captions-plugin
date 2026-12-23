import type { ProcessingMode } from './model';

/**
 * Lines that never need the model: empty, punctuation or numbers only, and short
 * interjections when proofreading.
 */
export function needsNoProcessing(text: string, mode: ProcessingMode): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (/^[\d\s.,?!;:，。？！；：、…""「」『』【】《》〈〉()-]+$/.test(trimmed)) return true;
  if (mode !== 'translate' && trimmed.length <= 4 && /^[a-zA-Z\s]+$/.test(trimmed)) {
    return ['ok', 'yes', 'no', 'oh', 'ah', 'um', 'uh', 'yeah', 'wow'].includes(trimmed.toLowerCase());
  }
  return false;
}
