import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { currentText } from '../domain/subtitle/cueOps';
import { downloadFileName } from '../domain/subtitle/fileName';
import type { Cue } from '../domain/subtitle/model';
import {
  Draft,
  checkOutputPath,
  downloadsFolder,
  freePath,
  importSubtitle,
  listSubtitles,
  readSubtitle,
  subtitleBeside,
  writeAtomically,
} from './files';
import type { Inbox } from './inbox';
import { compareLength, lastEnd } from './length';
import { checkMedia, linkMedia, listMedia, mediaBeside, mediaDuration } from './media';
import type {
  Activity,
  Handover,
  MediaChoice,
  MediaInfo,
  RunControl,
  SaveState,
  ServerMessage,
  SubtitleChoice,
} from './messages';
import { CaptionSession, type Result, type RunRequest, type SessionPatch } from './session';

const DRAFT_DELAY_MS = 500;

interface OpenFile {
  /** Changes whenever editor tabs must drop what they have. */
  id: string;
  source: string;
  /** Where the result goes. Not beside the source when that is only our copy of a file from the browser. */
  outputDirectory: string;
  session: CaptionSession;
  draft: Draft;
  written: Set<string>;
  /** The video or audio the user can check lines against. */
  media?: MediaInfo & { path: string };
  /** The last save, with the lines as they were then. */
  saved?: { path: string; cues: Cue[] };
}

const asMedia = (file: string) => ({ id: randomUUID(), name: path.basename(file), path: file });
/** What editors get to know: not where the file is. */
const describeMedia = ({ id, name }: MediaInfo): MediaInfo => ({ id, name });

/** The open file plus everything watching it: AI tools on one side, editor tabs on the other. */
export class Studio {
  private current: OpenFile | null = null;
  private clients = new Map<string, (message: ServerMessage) => void>();
  /** What editors were last told. */
  private toldSaved: SaveState = 'none';
  handover: Handover = 'none';
  /** When the AI client last took lines. */
  private activeAt = 0;
  resuming: Activity['resuming'] = null;
  private readonly drafts: string;
  private readonly imports: string;
  private draftTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    dataDirectory: string,
    private readonly inbox: Inbox,
  ) {
    this.drafts = path.join(dataDirectory, 'drafts');
    this.imports = path.join(dataDirectory, 'imports');
  }

  get isFileOpen(): boolean {
    return this.current !== null;
  }

  get open(): OpenFile {
    if (!this.current) throw new Error('No subtitle file is open. Call open_subtitles first.');
    return this.current;
  }

  private sessionMessage(): ServerMessage {
    const { id = '', session, media } = this.current ?? {};
    return {
      type: 'session',
      session: id,
      data: session?.data ?? null,
      media: media ? describeMedia(media) : null,
      saved: this.saveState,
      handover: this.handover,
      activity: this.activity,
    };
  }

  private get activity(): Activity {
    const { batchIds = [], stoppedIds = [] } = this.current?.session ?? {};
    return { lineIds: batchIds, quietMs: Date.now() - this.activeAt, stoppedIds, resuming: this.resuming };
  }

  /** Compares what would be written, so a change that was taken back counts as saved again. */
  get saveState(): SaveState {
    if (!this.current) return 'none';
    const { saved, session } = this.current;
    if (!saved) return session.changedCount > 0 ? 'unsaved' : 'none';
    const isSame = session.data.cues.every((cue, index) => {
      const written = saved.cues[index];
      return cue === written || (cue.deleted === written.deleted && currentText(cue) === currentText(written));
    });
    return isSame ? 'saved' : 'unsaved';
  }

  private tellSaved() {
    const saved = this.saveState;
    if (saved === this.toldSaved) return;
    this.toldSaved = saved;
    this.broadcast({ type: 'saved', saved });
  }

  async openFile(input: string, fresh: boolean, handover: Handover = 'none') {
    const { file, bytes } = await readSubtitle(input);
    const draft = new Draft(this.drafts, file, bytes);
    await this.flushDraft();
    const restored = fresh ? undefined : await draft.load();
    const session = new CaptionSession(path.basename(file), bytes, restored);
    const known = this.current?.source === file ? this.current.media?.path : undefined;
    const { media: recording, candidates } = known
      ? { media: known, candidates: [] }
      : await linkMedia(file, lastEnd(session.data.cues));
    const media = recording ? asMedia(recording) : undefined;
    this.current = {
      id: randomUUID(),
      source: file,
      outputDirectory: this.isImported(file) ? downloadsFolder() : path.dirname(file),
      session,
      draft,
      written: new Set(),
      media,
    };
    this.resuming = null;
    this.handover = handover;
    if (handover === 'none') this.inbox.clear();
    this.toldSaved = this.saveState;
    this.broadcast(this.sessionMessage());
    return { file, session, resumed: restored !== undefined, media: media?.path, candidates };
  }

  async attachMedia(input: string) {
    const { open } = this;
    open.media = asMedia(await checkMedia(input));
    this.broadcast({ type: 'media', media: describeMedia(open.media) });
    const { path: file } = open.media;
    const duration = await mediaDuration(file);
    const length =
      duration === undefined ? ('unknown' as const) : compareLength(lastEnd(open.session.data.cues), duration);
    return { file, length };
  }

  private setHandover(handover: Handover) {
    if (this.handover === handover) return;
    this.handover = handover;
    this.broadcast({ type: 'handover', handover });
  }

  // --- AI side ---

  /** The AI client has been told which file is open. */
  takeOver() {
    this.inbox.clear();
    if (this.handover !== 'none') this.setHandover('seen');
  }

  /** Work meant for the previous file must not land in the one the user has just opened. */
  requireTakenOver() {
    if (this.handover === 'unheard' || this.handover === 'told')
      throw new Error(
        `Nothing was done: the user has opened another file in the editor, ${path.basename(this.open.source)}. ` +
          'Stop work on the previous one, call get_editor_state and ask what to do with the new file.',
      );
  }

  startRun(request: RunRequest) {
    const { session } = this.open;
    const before = session.data.cues;
    const result = session.startRun(request);
    this.setHandover('none');
    this.changed(before);
    return result;
  }

  /** Hands out the next lines. Editors show that they are being worked on. */
  nextBatch() {
    const batch = this.open.session.nextBatch();
    this.activeAt = Date.now();
    if (this.resuming) this.inbox.clear();
    this.resuming = null;
    this.tellActivity();
    return batch;
  }

  /** The user asked in the chat to go on with a stopped run. */
  continueRun() {
    const { session } = this.open;
    const before = session.data.cues;
    session.continueRun();
    this.changed(before);
  }

  private tellActivity() {
    this.broadcast({ type: 'activity', activity: this.activity });
  }

  submit(lines: Result[]) {
    const { session } = this.open;
    const before = session.data.cues;
    const accepted = session.submit(lines);
    if (accepted.length > 0) this.changed(before);
    return accepted;
  }

  edit(edits: Parameters<CaptionSession['edit']>[0]) {
    const { session } = this.open;
    const before = session.data.cues;
    session.edit(edits);
    this.setHandover('none');
    this.changed(before);
  }

  // --- Editor side ---

  connect(clientId: string, send: (message: ServerMessage) => void): () => void {
    this.clients.set(clientId, send);
    // Tabs report their selection after connecting; one from a closed tab must not linger.
    this.clearSelection();
    send(this.sessionMessage());
    return () => {
      if (this.clients.get(clientId) === send) this.clients.delete(clientId);
      if (!this.editorOpen) this.clearSelection();
    };
  }

  patch(clientId: string, sessionId: string, patch: SessionPatch) {
    const { id, session } = this.open;
    // A late edit from a tab that still shows the previous file must not land in this one.
    if (sessionId !== id) throw new Error('Another file has been opened.');
    session.applyPatch(patch);
    if (!patch.cues) return;
    this.broadcast({ type: 'update', cues: patch.cues }, clientId);
    this.tellSaved();
    this.scheduleDraft();
  }

  controlRun(sessionId: string, action: RunControl) {
    const { id, session } = this.open;
    if (sessionId !== id) throw new Error('Another file has been opened.');
    const before = session.data.cues;
    if (action === 'stop') {
      session.stopRun();
      if (this.resuming) this.inbox.clear();
      this.resuming = null;
    } else {
      session.continueRun();
      if (session.remaining > 0) {
        this.activeAt = Date.now();
        this.resuming = this.inbox.isWatched ? 'told' : 'unheard';
        this.inbox.put(
          'The user pressed Continue in the editor. Call continue_run and work through the lines that are left. ' +
            'If you are in the middle of that already, carry on.',
        );
      }
    }
    // First, so that editors do not take lines that get back an earlier text for new results.
    this.tellActivity();
    this.changed(before);
  }

  private isImported(file: string) {
    return existsSync(this.imports) && file.startsWith(realpathSync(this.imports) + path.sep);
  }

  async subtitleChoices(): Promise<SubtitleChoice[]> {
    if (!this.current || this.isImported(this.current.source)) return [];
    const { source } = this.current;
    return (await listSubtitles(source)).map((name) => ({ name, isOpen: name === path.basename(source) }));
  }

  /** Opens a file for the user and tells the AI client. Without contents, `name` is a file beside the open one. */
  async openFromEditor(name: string, bytes?: Uint8Array) {
    const beside = this.current && (await subtitleBeside(this.current.source, name, bytes));
    if (!beside && !bytes) throw new Error(`${name} is no longer there.`);
    const file = beside ?? (await importSubtitle(this.imports, name, bytes!));
    await this.openFile(file, false, this.inbox.isWatched ? 'told' : 'unheard');
    this.inbox.put(
      `The user opened another subtitle file in the editor: ${JSON.stringify(name)}. ` +
        'Call get_editor_state, then ask the user what to do with it.',
    );
  }

  async mediaChoices(): Promise<MediaChoice[]> {
    const { source, session, media } = this.open;
    const found = await listMedia(source, lastEnd(session.data.cues));
    return found.map(({ path: file, duration, length }) => ({
      name: path.basename(file),
      duration,
      length,
      isLinked: file === media?.path,
    }));
  }

  /** Links a recording beside the subtitles. False when there is no such file: the editor only knows its name. */
  async chooseMedia(name: string, size?: number): Promise<boolean> {
    const file = await mediaBeside(this.open.source, name, size);
    if (file) await this.attachMedia(file);
    return file !== undefined;
  }

  get editorOpen(): boolean {
    return this.clients.size > 0;
  }

  private clearSelection() {
    if (this.current) this.current.session.selectedIds = [];
  }

  // --- Shared ---

  async save(output?: string, overwrite = false) {
    const { open } = this;
    const { session, source, outputDirectory, written } = open;
    const { content, lines, warnings } = session.serialize();
    const { document, context, cues } = session.data;
    const file = output
      ? await checkOutputPath(output, { source, overwrite, ours: written })
      : freePath(
          outputDirectory,
          // Keeps .ssa for SSA sources; the document only knows "ass".
          path.parse(downloadFileName(document, 'current', context.processingMode, context.targetLanguage)).name +
            path.extname(source),
          written,
        );
    await writeAtomically(file, content);
    written.add(file);
    open.saved = { path: file, cues };
    this.tellSaved();
    return { path: file, lines, warnings };
  }

  private changed(before: Cue[]) {
    const { session } = this.open;
    const { cues, context } = session.data;
    this.broadcast({
      type: 'update',
      cues: cues.filter((cue, index) => cue !== before[index]),
      context,
    });
    this.tellSaved();
    this.scheduleDraft();
  }

  private broadcast(message: ServerMessage, except?: string) {
    for (const [id, send] of this.clients) if (id !== except) send(message);
  }

  private scheduleDraft() {
    clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => void this.flushDraft(), DRAFT_DELAY_MS);
  }

  async flushDraft() {
    if (!this.draftTimer) return;
    clearTimeout(this.draftTimer);
    this.draftTimer = undefined;
    const { draft, session } = this.open;
    await draft.save(session.data).catch((error) => console.error('Could not keep a draft:', error));
  }
}
