export type SubtitleFormat = 'srt' | 'vtt' | 'ass';

export type ProcessingMode = 'optimize' | 'translate';

/**
 * - idle: not processed in this stage yet
 * - queued: part of the running job, waiting for a result
 * - done: the model returned a result (or the line needed no processing)
 * - failed: the job gave up on this line; the next run retries it
 */
export type RevisionStatus = 'idle' | 'queued' | 'done' | 'failed';

/** One processing stage of a cue, e.g. a proofread pass or a translation. */
export interface Revision {
  mode: ProcessingMode;
  /** Text this stage started from: the file text or the previous stage's output. */
  input: string;
  /** Latest model output for this stage. */
  generated?: string;
  /** Manual override. Equal to `input` when the user discarded the model's change. */
  edited?: string;
  status: RevisionStatus;
  /** Target language of a translation stage. */
  targetLanguage?: string;
}

/** Data a format needs to write a cue back without losing information. */
export interface CueFormatData {
  /** ASS: index of the Dialogue line in the original file. */
  assLineIndex?: number;
  /** VTT: cue identifier line. */
  vttIdentifier?: string;
  /** VTT: cue settings after the timestamps, e.g. `align:start`. */
  vttSettings?: string;
}

export interface Cue {
  /** Stable id, unique within a document. Also the 1-based position at parse time. */
  id: number;
  readonly start: string;
  readonly end: string;
  /** Text as read from the file. Never changes. */
  source: string;
  /** The text when the task was last switched. From then on it is the original, like the text of a new file. */
  base?: string;
  deleted: boolean;
  revision: Revision;
  /** Completed earlier stages, oldest first. */
  history: Revision[];
  format?: CueFormatData;
}

export interface SubtitleDocument {
  format: SubtitleFormat;
  fileName: string;
  /** Original file text, needed to write ASS back. */
  originalContent: string;
  /** VTT: everything before the first cue (header, STYLE, REGION and NOTE blocks). */
  vttHeader?: string;
  cues: Cue[];
}

export interface ParsedCue {
  start: string;
  end: string;
  text: string;
  format?: CueFormatData;
}

export function createCue(id: number, parsed: ParsedCue, mode: ProcessingMode = 'optimize'): Cue {
  return {
    id,
    start: parsed.start,
    end: parsed.end,
    source: parsed.text,
    deleted: false,
    revision: { mode, input: parsed.text, status: 'idle' },
    history: [],
    format: parsed.format,
  };
}
