import { create } from 'zustand';
import { useEditorStore } from './store';
import { currentText } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import type {
  Activity,
  Handover,
  MediaChoice,
  MediaInfo,
  RunControl,
  SaveState,
  SaveWarning,
  ServerMessage,
  SubtitleChoice,
} from '../src/messages';
import type { SessionPatch } from '../src/session';
import { pickMedia, setMedia } from './player';
import { finishTyping, typeResults } from './typing';

const SYNC_DELAY_MS = 300;
const RETRY_MS = 2000;
/** A batch takes the AI a minute or two. After this long without a result it has probably stopped. */
const QUIET_MS = 4 * 60_000;

interface ConnectionState {
  /** False until the local server has sent its state. */
  ready: boolean;
  online: boolean;
  saved: SaveState;
  /** The open file; changes with it. */
  session: string;
  handover: Handover;
  openError: string | null;
  /** The lines the AI is working on now. */
  working: ReadonlySet<number>;
  /** Lines still wait, but no result has come for a while. */
  isPaused: boolean;
  /** Lines left over after Stop. */
  stopped: ReadonlySet<number>;
  resuming: Activity['resuming'];
}

export const useConnection = create<ConnectionState>()(() => ({
  ready: false,
  online: false,
  saved: 'none',
  session: '',
  handover: 'none',
  openError: null,
  working: new Set(),
  isPaused: false,
  stopped: new Set(),
  resuming: null,
}));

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

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`${path}?client=${clientId}&session=${sessionId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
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
      await post('/api/patch', patch);
      cues.forEach((cue) => syncedCues.set(cue.id, cue));
      syncedSelection = selectedIds;
    });
  return sending;
}

function receiveMedia(media: MediaInfo | null) {
  if (media?.id === syncedMedia) return;
  syncedMedia = media?.id;
  setMedia(media && { src: `/api/media?id=${media.id}`, name: media.name }, isLinking);
}

let quietTimer: ReturnType<typeof setTimeout> | undefined;

function receiveActivity({ lineIds, quietMs, stoppedIds, resuming }: Activity) {
  clearTimeout(quietTimer);
  const left = QUIET_MS - quietMs;
  useConnection.setState({
    working: new Set(lineIds),
    isPaused: left <= 0,
    stopped: new Set(stoppedIds),
    resuming,
  });
  if (left > 0) quietTimer = setTimeout(() => useConnection.setState({ isPaused: true }), left);
}

function receive(message: ServerMessage) {
  const store = useEditorStore;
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
  if (message.type === 'handover') {
    useConnection.setState({ handover: message.handover });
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
      const sources = new Map(message.data.cues.map((cue) => [cue.id, cue.source]));
      const unsent = isSameFile ? unsentCues().filter((cue) => sources.get(cue.id) === cue.source) : [];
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
    const { saved, handover, session } = message;
    useConnection.setState({ ready: true, online: true, saved, handover, session });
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
  store.setState((state) => ({
    cues: incoming.size > 0 ? state.cues.map((cue) => incoming.get(cue.id) ?? cue) : state.cues,
    ...(message.context && { context: message.context }),
  }));
}

/** Keeps this tab and the local server in step. */
export function connect() {
  const listen = () => {
    const events = new EventSource(`/api/events?client=${clientId}`);
    events.onopen = () => useConnection.setState({ online: true });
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

/** Stops the run, goes on with it, or leaves it stopped. The server answers with a message to every open editor. */
export async function controlRun(action: RunControl) {
  finishTyping();
  await flush()
    .then(() => post('/api/run', { action }))
    .catch(() => {});
}

/** Writes the subtitle file, including a line that is still being edited. */
export async function saveFile(): Promise<{ path: string; warnings: SaveWarning[] }> {
  useEditorStore.getState().saveEdit();
  await flush();
  return post('/api/save');
}

export async function fetchSubtitles(): Promise<SubtitleChoice[]> {
  const response = await fetch('/api/subtitles').catch(() => null);
  return response?.ok ? response.json() : [];
}

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** Opens other subtitles: beside the open file by name, or the given file. The server sends them to every tab. */
export async function openSubtitles(name: string, file?: File): Promise<boolean> {
  useConnection.setState({ openError: null });
  try {
    // What was typed belongs to the file that is about to close.
    useEditorStore.getState().saveEdit();
    await flush();
    await post('/api/subtitles', { name, ...(file && { content: await toBase64(file) }) });
    return true;
  } catch (error) {
    useConnection.setState({ openError: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

export async function fetchVideos(): Promise<MediaChoice[]> {
  const response = await fetch('/api/media/choices');
  return response.ok ? response.json() : [];
}

/** Links a recording beside the subtitles. The server answers with a message to every open editor. */
export async function linkVideo(name: string, size?: number): Promise<boolean> {
  isLinking = true;
  try {
    return (await post<{ linked: boolean }>('/api/media', { name, size })).linked;
  } finally {
    // The message may arrive after the answer.
    setTimeout(() => (isLinking = false), 1000);
  }
}

/** A file the user picked or dropped. One beside the subtitles stays linked; others play in this tab only. */
export async function linkFile(file: File) {
  const isLinked = await linkVideo(file.name, file.size).catch(() => false);
  if (!isLinked) pickMedia(file);
}

/** Text that only this tab has, with a line that is still being edited. Without a connection it would be lost. */
export function unsentLines(): { id: number; text: string }[] {
  const { cues, editing } = useEditorStore.getState();
  const unsent = new Set(unsentCues());
  return cues.flatMap((cue) => {
    const text = editing?.id === cue.id ? editing.text : currentText(cue);
    const isUnsent = unsent.has(cue) || text !== currentText(cue);
    return isUnsent ? [{ id: cue.id, text: cue.deleted ? '' : text }] : [];
  });
}

/** Changes lines in this tab; the subscription above sends them to the server. Without it, nothing changes. */
export function updateCues(ids: Iterable<number>, update: (cue: Cue) => Cue) {
  if (!useConnection.getState().online) return;
  finishTyping();
  const wanted = new Set(ids);
  useEditorStore.setState((state) => ({ cues: state.cues.map((cue) => (wanted.has(cue.id) ? update(cue) : cue)) }));
}
