import { create } from 'zustand';
import { isTyped, useEditorStore } from './store';
import { currentText } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import type { Carried } from '../src/carry';
import type { ErrorCode } from '../src/errors';
import type { Look } from '../src/look';
import { BUILT_IN_QUERY, placeOf } from '../src/messages';
import type {
  Activity,
  EarlierChoice,
  MediaChoice,
  MediaInfo,
  Move,
  NotesForm,
  OpenCheck,
  PickedFile,
  Place,
  RunControl,
  RunOptions,
  SaveRequest,
  SaveState,
  SaveTarget,
  SaveWarning,
  ServerMessage,
  StartResult,
} from '../src/messages';
import { sampleRanges } from '../src/sample';
import { isResult, withTimesOf } from '../src/changes';
import type { SessionPatch } from '../src/session';
import { closePlayer, pickMedia, setMedia, usePlayer } from './player';
import { glide } from './glide';
import { errorText } from './text';
import { finishTyping, typeResults } from './typing';
import { currentView, setArriving } from './view';

const SYNC_DELAY_MS = 300;
const RETRY_MS = 2000;
/** A batch takes the AI a minute or two. After this long without a result it has probably stopped. */
const QUIET_MS = 4 * 60_000;
const REPORT_DELAY_MS = 400;
/** How long another browser may take to open. */
const MOVE_MS = 20_000;

interface ConnectionState {
  /** False until the local server has sent its state. */
  ready: boolean;
  online: boolean;
  saved: SaveState;
  /** The open file; changes with it. */
  session: string;
  openError: string | null;
  /** Work that the file got from an earlier export of it, until a message has said so. */
  carried: Carried | null;
  /** The lines the AI is working on now. */
  working: ReadonlySet<number>;
  /** Lines still wait, but no result has come for a while. */
  isPaused: boolean;
  /** Lines left over after Stop. */
  stopped: ReadonlySet<number>;
  resuming: Activity['resuming'];
  canAsk: boolean;
  /** The name of the file that was open before, if its work is not in a file yet, until a message has said that it is kept. */
  left: string | null;
  /** The user has started over and can still take that back. */
  canUndoRestart: boolean;
  /** False once the editor has moved to another browser. */
  isActive: boolean;
  /** A move that has not arrived yet. */
  moving: Exclude<Move, 'moved'> | 'failed' | null;
}

export const useConnection = create<ConnectionState>()(() => ({
  ready: false,
  online: false,
  saved: 'none',
  session: '',
  openError: null,
  carried: null,
  working: new Set(),
  isPaused: false,
  stopped: new Set(),
  resuming: null,
  canAsk: false,
  left: null,
  canUndoRestart: false,
  isActive: true,
  moving: null,
}));

const HERE = placeOf(navigator.userAgent, location.search);
const clientId = crypto.randomUUID();
let sessionId = '';
/** What the server already has, by reference. */
let syncedCues = new Map<number, Cue>();
let syncedSelection: ReadonlySet<number> = new Set();
/** The linked video as the server last named it. A video picked in this tab stays until that changes. */
let syncedMedia: string | undefined;
/** The user has just linked a video here, so it should show itself. */
let isLinking = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let sending: Promise<void> = Promise.resolve();

const unsentCues = () => useEditorStore.getState().cues.filter((cue) => syncedCues.get(cue.id) !== cue);

async function post<T>(path: string, body: unknown = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${path}?client=${clientId}&session=${sessionId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  }).catch(() => {
    throw new Error(errorText({ error: 'Disconnected', code: 'offline' }));
  });
  const result = await response.json();
  if (!response.ok) throw new Error(errorText(result));
  return result;
}

/** Sends what changed since the last sync. Unsent changes stay pending and go with the next one. */
function flush(): Promise<void> {
  clearTimeout(timer);
  sending = sending
    .catch(() => {})
    .then(async () => {
      const state = useEditorStore.getState();
      if (!state.document) return;
      const cues = unsentCues();
      const { selectedIds } = state;
      const selectionChanged = selectedIds !== syncedSelection;
      if (cues.length === 0 && !selectionChanged) return;

      const patch: SessionPatch = {
        ...(cues.length > 0 && { cues }),
        ...(selectionChanged && { selectedIds: [...selectedIds] }),
      };
      const known = new Map(cues.map((cue) => [cue.id, syncedCues.get(cue.id)]));
      await post('/api/patch', patch);
      cues.forEach((cue) => syncedCues.set(cue.id, cue));
      syncedSelection = selectedIds;
      // The patch leaves times alone. The server answers these with the line, which may get another place in the list.
      for (const { id, start, end } of cues) {
        const before = known.get(id);
        if (!before || (before.start === start && before.end === end)) continue;
        await post('/api/times', { id, start, end }).catch(() => {
          // Refused: the line shows the times it still has.
          const restore = (cue: Cue) => (cue.id === id ? withTimesOf(before, cue) : cue);
          useEditorStore.setState((state) => ({ cues: state.cues.map(restore) }));
          const now = useEditorStore.getState().cues.find((cue) => cue.id === id);
          if (now) syncedCues.set(id, now);
        });
      }
    });
  return sending;
}

function receiveMedia(media: MediaInfo | null) {
  if (media?.id === syncedMedia) return;
  syncedMedia = media?.id;
  setMedia(media && { src: `/api/media?id=${media.id}`, name: media.name }, isLinking);
}

let quietTimer: ReturnType<typeof setTimeout> | undefined;

function receiveActivity({ lineIds, quietMs, stoppedIds, resuming, canAsk }: Activity) {
  clearTimeout(quietTimer);
  const left = QUIET_MS - quietMs;
  useConnection.setState({
    working: new Set(lineIds),
    isPaused: left <= 0,
    stopped: new Set(stoppedIds),
    resuming,
    canAsk,
  });
  if (left > 0) quietTimer = setTimeout(() => useConnection.setState({ isPaused: true }), left);
}

let moveTimer: ReturnType<typeof setTimeout> | undefined;

function setMoving(moving: ConnectionState['moving']) {
  clearTimeout(moveTimer);
  useConnection.setState({ moving });
  if (moving === 'opening') moveTimer = setTimeout(() => setMoving('failed'), MOVE_MS);
}

/** The editor has come to this tab or has left it. */
function receivePlace({ isActive, view }: Extract<ServerMessage, { type: 'place' }>) {
  setMoving(null);
  // A new tab is active from the start, but still has to show what the other one did.
  const isNew = !useConnection.getState().ready;
  if (isActive === useConnection.getState().isActive && !isNew) return;
  if (isActive) {
    setArriving(view);
    useConnection.setState({ isActive });
    return;
  }
  const isVideoHere = usePlayer.getState().media?.src.startsWith('blob:');
  closePlayer();
  void flush()
    .catch(() => {})
    .then(() => {
      // Browsers close a tab they opened for a link, others leave it. The built-in one stays, to come back to, and so
      // does a tab with a video that only it can play.
      if (HERE === 'external' && !isVideoHere && unsentCues().length === 0) window.close();
    });
  // The other tab has the text that was being typed.
  useEditorStore.setState({ editing: null });
  useConnection.setState({ isActive });
}

let reportTimer: ReturnType<typeof setTimeout> | undefined;

async function report() {
  clearTimeout(reportTimer);
  const view = currentView();
  if (view && useConnection.getState().isActive) await post('/api/view', view);
}

/** Keeps what this tab shows at the server, so that another browser can go on from there at any time. */
export function reportView() {
  clearTimeout(reportTimer);
  reportTimer = setTimeout(() => void report().catch(() => {}), REPORT_DELAY_MS);
}

/** Moves the editor to another browser, or back to this one. */
export async function moveEditor(to: Place) {
  finishTyping();
  try {
    await flush();
    await report();
    const { move } = await post<{ move: Move }>('/api/move', { to });
    // The message that it has arrived can be faster than this answer.
    if (move !== 'moved' && useConnection.getState().isActive) setMoving(move);
  } catch {
    setMoving('failed');
  }
}

const isSameLine = (cue: Cue, other?: Cue) =>
  cue.source === other?.source && cue.start === other.start && cue.end === other.end;

/** How the page takes over the look, and what it has itself. */
interface LookSync {
  apply: (look: Look) => void;
  report: () => { chosen: Look; lang: NonNullable<Look['lang']> };
}
let look: LookSync | undefined;

/** Keeps a choice for the other browsers. This one has it already. */
export function saveLook(change: Look) {
  void post('/api/look', { change }).catch(() => {});
}

function receive(message: ServerMessage) {
  const store = useEditorStore;
  if (message.type === 'look') {
    look?.apply(message.look);
    return;
  }
  if (message.type === 'media') {
    receiveMedia(message.media);
    return;
  }
  if (message.type === 'saved') {
    useConnection.setState({ saved: message.saved });
    return;
  }
  if (message.type === 'activity') {
    receiveActivity(message.activity);
    return;
  }
  if (message.type === 'place') {
    receivePlace(message);
    return;
  }
  if (message.type === 'session') {
    if (!message.data && useEditorStore.getState().document) {
      // Restarted without a file: changes would go nowhere until the AI opens it again.
      useConnection.setState({ online: false });
      return;
    }
    // The server forgets the selection whenever a tab connects.
    syncedSelection = new Set();
    if (message.data && message.session === sessionId) {
      // Reconnected: take what was missed, but keep edits this tab has not sent yet.
      const unsent = new Set(unsentCues().map((cue) => cue.id));
      receive({ type: 'update', cues: message.data.cues.filter((cue) => !unsent.has(cue.id)) });
      void flush().catch(() => {});
    } else if (message.data) {
      // The server was restarted and has the same file again: text it never received is kept and sent now.
      const previous = store.getState();
      const isSameFile = previous.document?.fileName === message.data.document.fileName;
      if (isSameFile) previous.saveEdit();
      // The file may have been exported again, with other lines or times under the same numbers.
      const sent = new Map(message.data.cues.map((cue) => [cue.id, cue]));
      const unsent = isSameFile
        ? unsentCues().filter(({ id }) => {
            const known = syncedCues.get(id);
            return known !== undefined && isSameLine(known, sent.get(id));
          })
        : [];
      sessionId = message.session;
      setMedia(null);
      syncedMedia = undefined;
      const { cues } = message.data;
      const kept = new Map(unsent.map((cue) => [cue.id, cue]));
      syncedCues = new Map(cues.map((cue) => [cue.id, cue]));
      previous.open({ ...message.data, cues: cues.map((cue) => kept.get(cue.id) ?? cue) });
    }
    finishTyping();
    receiveActivity(message.activity);
    receiveMedia(message.media);
    const { saved, session, carried, canUndoRestart = false } = message;
    const isNew = session !== useConnection.getState().session;
    useConnection.setState({
      ready: true,
      online: true,
      saved,
      session,
      canUndoRestart,
      // What was to be told about the previous file is no news for this one.
      ...((isNew || carried) && { carried }),
      ...(isNew && { left: leaving }),
    });
    if (isNew) leaving = null;
    return;
  }

  const incoming = new Map(message.cues.map((cue) => [cue.id, cue]));
  incoming.forEach((cue, id) => syncedCues.set(id, cue));
  const waiting = new Set(
    store.getState().cues.flatMap(({ id, revision }) => (revision.status === 'queued' ? id : [])),
  );
  const { stopped } = useConnection.getState();
  typeResults(
    [...incoming.values()].filter(
      (cue) => waiting.has(cue.id) && !stopped.has(cue.id) && cue.revision.status === 'done',
    ),
  );
  const { order } = message;
  if (order) {
    // Lines were added or taken out: the server says which there are, and in which order.
    const ids = new Set(order);
    [...syncedCues.keys()].forEach((id) => ids.has(id) || syncedCues.delete(id));
  }
  store.setState((state) => {
    if (!order) return {};
    const known = new Map(state.cues.map((cue) => [cue.id, cue]));
    const cues = order.flatMap((id) => incoming.get(id) ?? known.get(id) ?? []);
    const selectedIds = new Set([...state.selectedIds].filter((id) => known.has(id) && order.includes(id)));
    return {
      cues,
      ...(selectedIds.size !== state.selectedIds.size && { selectedIds }),
      ...(state.editing && !order.includes(state.editing.id) && { editing: null }),
    };
  });
  store.setState((state) => ({
    cues: incoming.size > 0 && !order ? state.cues.map((cue) => incoming.get(cue.id) ?? cue) : state.cues,
    ...(message.context && { context: message.context }),
  }));
}

/**
 * Adds a line the file misses, or changes one that was added. The list changes when the server answers, for every tab.
 * Returns the id of the line.
 */
export async function saveLine(line: { start: string; end: string; text: string }, id?: number): Promise<number> {
  // Edits of other lines go first, so that the server has them when it sends the list.
  await flush();
  return (await post<{ id: number }>('/api/line', { id, line })).id;
}

/** Takes an added line out again. Lines of the file cannot be removed, only marked as deleted. */
export async function removeLine(id: number): Promise<void> {
  await flush();
  await post('/api/line', { id });
}

/** Keeps this tab and the local server in step. */
export function connect(lookSync: LookSync) {
  look = lookSync;
  const listen = () => {
    const events = new EventSource(`/api/events?client=${clientId}${HERE === 'built-in' ? `&${BUILT_IN_QUERY}` : ''}`);
    events.onopen = () => {
      useConnection.setState({ online: true });
      void post('/api/look', { known: lookSync.report() }).catch(() => {});
    };
    events.onerror = () => {
      useConnection.setState({ online: false });
      // Browsers try again by themselves, except after some kinds of errors.
      if (events.readyState === EventSource.CLOSED) setTimeout(listen, RETRY_MS);
    };
    events.onmessage = (event) => receive(JSON.parse(event.data) as ServerMessage);
  };
  listen();

  useEditorStore.subscribe(() => {
    if (!hasUnsentChanges()) return;
    clearTimeout(timer);
    timer = setTimeout(() => void flush().catch(() => {}), SYNC_DELAY_MS);
  });

  window.addEventListener('beforeunload', (event) => {
    if (unsentCues().length === 0) return;
    void flush().catch(() => {});
    event.preventDefault();
  });
}

function hasUnsentChanges() {
  const state = useEditorStore.getState();
  if (!state.document) return false;
  return state.selectedIds !== syncedSelection || unsentCues().length > 0;
}

/** Goes over to the other task. The server answers with a message to every open editor. Says what went wrong, if anything did. */
export async function switchTask(mode: RunOptions['processingMode']): Promise<string | undefined> {
  finishTyping();
  try {
    await checkServer();
    // What was typed is part of the text the other task begins with.
    useEditorStore.getState().saveEdit();
    await flush();
    await post('/api/task', { mode });
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Stops the run, goes on with it, or leaves it stopped. The server answers with a message to every open editor. */
export async function controlRun(action: RunControl) {
  finishTyping();
  await flush()
    .then(() => post('/api/run', { action }))
    .catch(() => {});
}

/**
 * The page comes from the disk with every load, but the server runs since the session began. When the plugin was updated in
 * between, the server drops what it does not know, such as which lines are to be done, and would do all of them.
 */
async function checkServer(): Promise<void> {
  const response = await fetch('/api/current').catch(() => {
    throw new Error(errorText({ error: 'Disconnected', code: 'offline' }));
  });
  if (!response.ok || !(await response.json()).isCurrent)
    throw new Error(errorText({ error: 'The plugin was updated.', code: 'outdated' }));
}

/** Hands the lines to the AI client with the user's choices; `lineIds` are the only ones to do. The server answers with a message to every open editor. */
export async function startRun(
  request: RunOptions & { redo: boolean; lineIds?: number[] },
): Promise<{ queued: number } | { error: string }> {
  finishTyping();
  try {
    await checkServer();
    // What was typed counts as edited, so the run leaves it alone.
    useEditorStore.getState().saveEdit();
    await flush();
    return await post<{ queued: number }>('/api/start', request);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Opens a form for names and wishes in the chat. The run starts when the user submits it, which can take a while. */
export async function askThenStart(
  options: RunOptions & { redo: boolean; lineIds?: number[] },
  form: NotesForm,
): Promise<StartResult | { error: string }> {
  finishTyping();
  try {
    await checkServer();
    useEditorStore.getState().saveEdit();
    await flush();
    const result = await post<StartResult | { error: string; code?: ErrorCode }>('/api/ask', { options, form });
    return 'error' in result ? { error: errorText(result) } : result;
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The user no longer wants names or wishes from the chat to be used. */
export const dropNotes = (drop: 'terms' | 'wishes') => post('/api/drop-notes', { drop });

/** Writes the subtitle file, or another version of it, including a line that is still being edited. */
export async function saveFile(request: SaveRequest = {}): Promise<{ path: string; warnings: SaveWarning[] }> {
  useEditorStore.getState().saveEdit();
  await flush();
  return post('/api/save', request);
}

/** Where that would write, or why it cannot. */
export const fetchSaveTarget = (request: SaveRequest) => post<SaveTarget>('/api/save/target', request);

/** Opens the system's window for a folder. Null when the user closes it. */
export async function pickSaveFolder(
  prompt: string,
  folder: string | undefined,
  signal: AbortSignal,
): Promise<string | null> {
  const result = await post<{ folder: string | null } | { error: string; code?: ErrorCode }>(
    '/api/save/folder',
    { prompt, folder },
    signal,
  );
  if ('error' in result) throw new Error(errorText(result));
  return result.folder;
}

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** Looks at subtitles the user picked before anything is opened. Null when they cannot be, which the page then says. */
export async function checkSubtitles(file: File): Promise<OpenCheck | null> {
  useConnection.setState({ openError: null });
  try {
    // What was typed belongs to the file that may be about to close.
    useEditorStore.getState().saveEdit();
    await flush();
    return await post<OpenCheck>('/api/subtitles/check', { name: file.name, content: await toBase64(file) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A server from before this question, which opens files and goes on with their work.
    if (message === 'Not found') return { isOpen: false, earlier: null };
    useConnection.setState({ openError: message });
    return null;
  }
}

/** The file that is about to close, for the message about it. */
let leaving: string | null = null;

/** Opens other subtitles. The server sends them to every tab. */
export async function openSubtitles(file: File, choice: EarlierChoice, left: string | null): Promise<boolean> {
  useConnection.setState({ openError: null });
  leaving = left;
  try {
    useEditorStore.getState().saveEdit();
    await flush();
    await post('/api/subtitles', { name: file.name, content: await toBase64(file), choice });
    return true;
  } catch (error) {
    leaving = null;
    useConnection.setState({ openError: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Brings back what starting over has thrown away. */
export const undoRestart = () => post('/api/undo-restart');

export async function fetchVideos(): Promise<MediaChoice[]> {
  const response = await fetch('/api/media/choices');
  return response.ok ? response.json() : [];
}

/** Links a recording beside the subtitles, or a picked one. The server answers with a message to every open editor. */
export async function linkVideo(name: string, picked?: PickedFile): Promise<boolean> {
  isLinking = true;
  try {
    return (await post<{ linked: boolean }>('/api/media', picked ?? { name })).linked;
  } finally {
    // The message may arrive after the answer.
    setTimeout(() => (isLinking = false), 1000);
  }
}

async function describeFile(file: File): Promise<PickedFile> {
  const parts = new Blob(sampleRanges(file.size).map(([start, end]) => file.slice(start, end)));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await parts.arrayBuffer()));
  const sample = [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return { name: file.name, size: file.size, sample };
}

/** A file the user picked or dropped. The server looks for it on the disk; one it cannot find plays in this tab only. */
export async function linkFile(file: File) {
  const session = sessionId;
  const isLinked = await describeFile(file)
    .then((picked) => linkVideo(file.name, picked))
    .catch(() => false);
  if (!isLinked && session === sessionId) pickMedia(file);
}

/** Text that only this tab has, with a line that is still being edited. Without a connection it would be lost. */
export function unsentLines(): { id: number; text: string }[] {
  const { cues, editing } = useEditorStore.getState();
  const unsent = new Set(unsentCues());
  return cues.flatMap((cue) => {
    const isTypedInto = editing?.id === cue.id && isTyped(editing, cue);
    const text = isTypedInto ? editing.text : currentText(cue);
    const isUnsent = unsent.has(cue) || isTypedInto;
    return isUnsent ? [{ id: cue.id, text: cue.deleted ? '' : text }] : [];
  });
}

/**
 * The open file has work in it that is not in a file yet. Lines the AI has gone through count as well when their text
 * stayed the same: they may have a question. So do edits the server has not heard of.
 */
export function hasUnsavedWork(): boolean {
  const { saved } = useConnection.getState();
  if (saved === 'unsaved' || unsentLines().length > 0) return true;
  return saved !== 'saved' && useEditorStore.getState().cues.some(isResult);
}

/** Changes lines in this tab; the subscription above sends them to the server. Without it, nothing changes. */
export function updateCues(ids: Iterable<number>, update: (cue: Cue) => Cue) {
  if (!useConnection.getState().online) return;
  finishTyping();
  glide();
  const wanted = new Set(ids);
  useEditorStore.setState((state) => ({ cues: state.cues.map((cue) => (wanted.has(cue.id) ? update(cue) : cue)) }));
}
