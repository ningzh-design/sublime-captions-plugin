import type { Cue } from '../domain/subtitle/model';
import type { ContextInfo } from '../types';
import type { Carried } from './carry';
import type { Look } from './look';
import type { ProblemKind } from './problems';
import type { RunContext, SessionData } from './session';
import type { SaveFormat, Version } from './versions';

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

/** What a page knows about a file the user picked in it. */
export interface PickedFile {
  name: string;
  size: number;
  /** Hash of the parts in `sampleRanges`. */
  sample: string;
}

/**
 * Whether the file on disk has what the editor shows. `none`: nothing was changed or saved yet. Only the current text in
 * the format of the file counts: other versions and formats are extra files, which lack a part of the work.
 */
export type SaveState = 'none' | 'unsaved' | 'saved';

/** What to write. Without anything: the current text in the format of the file. */
export interface SaveRequest {
  version?: Version;
  format?: SaveFormat;
  /** Without the extension. */
  name?: string;
  folder?: string;
  /** Saved on the way to something else in the editor. It is not the sign that the subtitles are finished. */
  isBackup?: boolean;
}

/** Where a file would be written. */
export interface SaveTarget {
  folder: string;
  /** With a number when the name is taken. */
  fileName: string;
  /** Another file has the name that was asked for. */
  isTaken: boolean;
  /** The same version was saved there before, and is written anew. */
  replaces: boolean;
  canPickFolder: boolean;
}

/** Something the user should know about a saved file. The editor and the AI client word it themselves. */
export interface SaveWarning {
  /** `sourceChanged`: the original was written again after it was opened, so it can have other lines and times. */
  code: 'styleTagsLost' | 'sourceChanged' | ProblemKind;
  /** None for `sourceChanged`. */
  lineIds: number[];
}

/** The lines the AI is working on now, and how long ago it last took or returned some. */
export interface Activity {
  lineIds: number[];
  quietMs: number;
  /** Lines without a result when the user pressed Stop. Continue goes on with them. */
  stoppedIds: number[];
  /** The user pressed Start or Continue and the AI has not taken lines yet. `unheard`: nothing tells it. */
  resuming: 'told' | 'unheard' | null;
  /** The user can be asked in the chat: in a form of the AI client, or by the AI itself. */
  canAsk: boolean;
}

/** A form for the chat, in the language of the editor. */
export interface NotesForm {
  /** The language of the editor in its own words, for a client that words the questions itself. */
  language: string;
  /** Says what can be asked for, and that nothing has to be. */
  message: string;
  /** The one field: any instruction for the run. */
  instructions: { title: string; description: string };
  /** What follows the answer: the run starts, or the instructions are only kept. */
  then: { title: string; start: string; save: string };
}

/**
 * How a start went. `cancelled`: the user closed the form in the chat, or started in another way. `saved`: they chose
 * to keep the instructions without starting. `asked`: the chat showed no form, so the AI asks there itself.
 */
export type StartResult =
  { queued: number } | { saved: true } | { cancelled: true } | { asked: true } | { unavailable: true };

/** Where the editor is shown: in the AI client's own browser pane, or in the default browser of the computer. */
export type Place = 'built-in' | 'external';

/** Marks the link for the built-in browser of an AI client. */
export const BUILT_IN_QUERY = 'in=built-in';

/** The link says where the page is, for any AI client. The Claude app also names itself; the rest is the user's own browser. */
export const placeOf = (userAgent = '', query = ''): Place =>
  new URLSearchParams(query).get('in') === 'built-in' || /\bClaude\//.test(userAgent) ? 'built-in' : 'external';

/** What only a tab knows. It goes along when the editor moves to another browser. */
export interface View {
  filter: string;
  query: string;
  isFollowing: boolean;
  selectedIds: number[];
  /** Text that is still being typed. */
  editing: { id: number; text: string; times?: { start: string; end: string } } | null;
  /** The first line in view, and how far it is scrolled past the top. */
  top: { id: number; offset: number } | null;
  /** Decisions that can still be undone. */
  decisions: { before: Cue; after: Cue }[];
  currentId: number | null;
  /** The choices in the start menu. A run asked for in the chat uses them for what the user did not say there. */
  runOptions: RunOptions;
  /**
   * `makesRoom`: whether the list makes room for the video, if the user has decided. `local`: a file picked in the tab
   * and not found on the disk, which another browser cannot reach.
   */
  video: { isOpen: boolean; time: number; makesRoom?: boolean | null; local?: string } | null;
}

/** How a move to another browser goes on. `told` and `unheard`: only the AI client can open its own browser. */
export type Move = 'moved' | 'opening' | 'told' | 'unheard';

/** What the user can choose before a run in the editor. Names and wishes are only said in the chat. `uiLanguage` tells Traditional from Simplified Chinese. */
export type RunOptions = Pick<
  ContextInfo,
  | 'processingMode'
  | 'punctuationMode'
  | 'keepFillers'
  | 'keepStutters'
  | 'keepProfanity'
  | 'targetLanguage'
  | 'uiLanguage'
  | 'translationStyleLevel'
>;

/** What becomes of earlier work on a file the user opens: go on with it, or start over from the file. */
export type EarlierChoice = 'keep' | 'restart';

/** What a file the user picked would bring, before it is opened. */
export interface OpenCheck {
  /** It is the open file, with the same contents. */
  isOpen: boolean;
  /** Work on it from before. Without a run, there are only edits. */
  earlier: { isProcessed: boolean; done: number; total: number } | null;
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
      /** Work that came from an earlier export of the file. Only told once. */
      carried: Carried | null;
      /** The user has started over and can still take that back. */
      canUndoRestart?: boolean;
      activity: Activity;
    }
  | { type: 'activity'; activity: Activity }
  /** The editor has moved: to this tab, with what the other one showed, or away from it. */
  | { type: 'place'; isActive: boolean; view: View | null }
  /** What the user has chosen in any browser. */
  | { type: 'look'; look: Look }
  | { type: 'saved'; saved: SaveState }
  | { type: 'media'; media: MediaInfo }
  /** `order` comes when lines were added or taken out: the ids of all lines, in their order. */
  | { type: 'update'; cues: Cue[]; context?: RunContext; order?: number[] };
