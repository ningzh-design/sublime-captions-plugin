import type { ProcessingMode, SubtitleDocument } from './model';

/** File name for a saved result, e.g. `talk_proofread.srt` or `talk_EN.srt`. */
export function downloadFileName(
  document: Pick<SubtitleDocument, 'fileName' | 'format'>,
  kind: 'current' | 'original',
  mode: ProcessingMode,
  targetLanguage?: string,
): string {
  const baseName = (document.fileName || 'subtitles').replace(/\.(srt|vtt|ass|ssa)$/i, '');
  let suffix = '';
  if (kind === 'current') {
    suffix = mode === 'translate' && targetLanguage ? `_${targetLanguage.toUpperCase()}` : '_proofread';
  }
  return `${baseName}${suffix}.${document.format}`;
}
