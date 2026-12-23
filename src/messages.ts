import type { Cue } from '../domain/subtitle/model';
import type { RunContext, SessionData } from './session';

/** The recording that belongs to the subtitles. `id` changes with the file. */
export interface MediaInfo {
  id: string;
  name: string;
}

/** A recording beside the subtitles, as the editor offers it. */
export interface MediaChoice {
  name: string;
  /** In seconds, when it could be read. */
  duration?: number;
  length: 'fits' | 'short' | 'long' | 'unknown';
  isLinked: boolean;
}

/** Whether the file on disk has what the editor shows. `none`: nothing was changed or saved yet. */
export type SaveState = 'none' | 'unsaved' | 'saved';

/** Something the user should know about a saved file. The editor and the AI client word it themselves. */
export interface SaveWarning {
  code: 'styleTagsLost';
  lineIds: number[];
}

/** A subtitle file beside the open one. */
export interface SubtitleChoice {
  name: string;
  isOpen: boolean;
}

/**
 * A file the user opened in the editor, on its way to the AI client. `unheard`: nothing tells the client, so the user
 * has to write in the chat. `none`: opened from the chat, or work on it has begun.
 */
export type Handover = 'none' | 'unheard' | 'told' | 'seen';

/** The lines the AI is working on now, and how long ago it last took or returned some. */
export interface Activity {
  lineIds: number[];
  quietMs: number;
  /** Lines without a result when the user pressed Stop. Continue goes on with them. */
  stoppedIds: number[];
  /** The user pressed Continue and the AI has not taken lines yet. `unheard`: nothing tells it. */
  resuming: 'told' | 'unheard' | null;
}

/** What the user can do with a run in the editor. */
export type RunControl = 'stop' | 'continue';

/** Events the local server pushes to open editors. */
export type ServerMessage =
  /** `session` changes when another file is opened. */
  | {
      type: 'session';
      session: string;
      data: SessionData | null;
      media: MediaInfo | null;
      saved: SaveState;
      handover: Handover;
      activity: Activity;
    }
  | { type: 'activity'; activity: Activity }
  | { type: 'handover'; handover: Handover }
  | { type: 'saved'; saved: SaveState }
  | { type: 'media'; media: MediaInfo }
  | { type: 'update'; cues: Cue[]; context?: RunContext };
