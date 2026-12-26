import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { currentText } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import {
  Draft,
  checkFileName,
  checkFolder,
  checkOutputPath,
  downloadsFolder,
  freePath,
  importSubtitle,
  readSubtitle,
  resolvePath,
  shortPath,
  subtitleBeside,
  writeAtomically,
} from './files';
import { carryOver, type Carried } from './carry';
import { canPickFolder, pickFolder } from './folder';
import { canHaveGlossary, Glossaries, linesOf, type Glossary, type GlossaryChange } from './glossary';
import { DEFAULT_FRAME, type VideoFrame } from './handoff';
import type { Inbox } from './inbox';
import { UserError } from './errors';
import { hasNoResult, isAsInFile, isLineDone, isResult, type Times } from './changes';
import { LookFile, type Look } from './look';
import { compareLength, lastEnd } from './length';
import { describeFile, findPlaces, locate } from './locate';
import { checkMedia, linkMedia, listMedia, mediaBeside, mediaDuration, videoFrame } from './media';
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
  View,
} from './messages';
import {
  addTerms,
  CaptionSession,
  type NewLine,
  type Notes,
  type Result,
  type RunRequest,
  type SavedSession,
  type SessionPatch,
} from './session';
import { PROBLEM_KINDS } from './problems';
import { Outputs, type Output } from './outputs';
import { versionName } from './versions';

const DRAFT_DELAY_MS = 500;
/** Nobody reads and closes a form faster than this. */
const UNSEEN_MS = 400;

interface OpenFile {
  /** Changes whenever editor tabs must drop what they have. */
  id: string;
  source: string;
  /** Where the user has the file, when the source is our copy and the place was found. */
  original?: string;
  /** Where the result goes. Not beside the source when that is only our copy of a file from the browser. */
  outputDirectory: string;
  session: CaptionSession;
  draft: Draft;
  /** The files this session wrote, with the version and format in each. */
  written: Map<string, string>;
  /** Those the AI client was not told about, as the user went on working. */
  backups: Set<string>;
  /** The video or audio the user can check lines against. */
  media?: MediaInfo & { path: string };
  /** The glossary in use. Its terms are among those of the file, which can have others of its own. */
  glossary?: string;
  /** Set when the work came from an earlier export. */
  carried?: Carried;
  /** What the user threw away by starting over, to take that back. Only kept as long as the file is open. */
  undo?: { work: SavedSession; outputs: Output[] };
  /** The last save of the current text in the format of the file, with the lines as they were then. */
  saved?: { path: string; cues: Cue[] };
}

const asMedia = (file: string) => ({ id: randomUUID(), name: path.basename(file), path: file });
/** What editors get to know: not where the file is. */
const describeMedia = ({ id, name }: MediaInfo): MediaInfo => ({ id, name });

interface Client {
  send: (message: ServerMessage) => void;
  place: Place;
}

/** What the user gave in the chat, and whether the run is to start with it. */
export type Answer = Notes & { start: boolean };

/** Shows a form in the chat. Answers null when the user closes it. */
export interface ChatForm {
  isAvailable(): boolean;
  ask(form: NotesForm, known: Notes, signal: AbortSignal): Promise<Answer | null>;
}

/** The open file plus everything watching it: AI tools on one side, editor tabs on the other. */
/** The size and frame rate a project was written for. */
export interface SavedFrame extends VideoFrame {
  /** Read from the linked video. */
  isKnown: boolean;
}

export class Studio {
  private current: OpenFile | null = null;
  private clients = new Map<string, Client>();
  /** Tabs the editor has moved away from. They stay in step, but show only that it is elsewhere. */
  private left = new Set<string>();
  private known = new Set<string>();
  /** The next new tab there takes the editor over. */
  private expected: Place | null = null;
  /** What the tab in use last showed, for the file it belongs to. */
  private view: { session: string; view: View } | null = null;
  private readonly placeFile: string;
  private readonly lookFile: LookFile;
  private readonly outputs: Outputs;
  /** The language of the first tab. Others use it too as long as the user has chosen none. */
  private shownLang: Look['lang'];
  /** An editor has shown what was carried over. */
  private hasToldCarried = false;
  /** What editors were last told. */
  private toldSaved: SaveState = 'none';
  /** A file the user opened in the editor: the AI client has not heard of it, or knows it but has not begun. */
  handover: 'none' | 'new' | 'seen' = 'none';
  /** The user pressed Start and the AI client has not taken lines yet. */
  isStarting = false;
  /** When the AI client last took lines. */
  private activeAt = 0;
  resuming: Activity['resuming'] = null;
  /** What `continueRun` starts once the AI client has asked for names and wishes. */
  private waitingStart: (RunOptions & { redo: boolean }) | null = null;
  chatForm: ChatForm | null = null;
  /** The form that is open in the chat. */
  private asking: AbortController | null = null;
  private readonly drafts: string;
  private readonly imports: string;
  private readonly glossaries: Glossaries;
  private draftTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    dataDirectory: string,
    private readonly inbox: Inbox,
  ) {
    this.drafts = path.join(dataDirectory, 'drafts');
    this.imports = path.join(dataDirectory, 'imports');
    this.glossaries = new Glossaries(dataDirectory);
    this.lookFile = new LookFile(dataDirectory);
    this.outputs = new Outputs(dataDirectory);
    this.placeFile = path.join(dataDirectory, 'browser.json');
  }

  get isFileOpen(): boolean {
    return this.current !== null;
  }

  get open(): OpenFile {
    if (!this.current) throw new Error('No subtitle file is open. Call open_subtitles first.');
    return this.current;
  }

  private sessionMessage(): ServerMessage {
    const { id = '', session, media, carried } = this.current ?? {};
    const isNews = !this.hasToldCarried;
    if (this.editorOpen) this.hasToldCarried = true;
    return {
      type: 'session',
      session: id,
      data: session?.data ?? null,
      media: media ? describeMedia(media) : null,
      saved: this.saveState,
      carried: (isNews && carried) || null,
      canUndoRestart: this.canUndoRestart,
      activity: this.activity,
    };
  }

  private get activity(): Activity {
    const { batchIds = [], stoppedIds = [] } = this.current?.session ?? {};
    return {
      lineIds: batchIds,
      quietMs: Date.now() - this.activeAt,
      stoppedIds,
      resuming: this.resuming,
      canAsk: (this.chatForm?.isAvailable() ?? false) || this.inbox.isWatched,
    };
  }

  /** Compares what would be written, so a change that was taken back counts as saved again. */
  get saveState(): SaveState {
    if (!this.current) return 'none';
    const { saved, session } = this.current;
    if (!saved) return session.changedCount > 0 ? 'unsaved' : 'none';
    // Lines can be added and taken out, so the two are compared line by line only when they have the same lines.
    const isSame =
      session.data.cues.length === saved.cues.length &&
      session.data.cues.every((cue, index) => {
        const written = saved.cues[index];
        if (cue === written) return true;
        const isSameLine = cue.id === written.id && cue.start === written.start && cue.end === written.end;
        return isSameLine && cue.deleted === written.deleted && currentText(cue) === currentText(written);
      });
    return isSame ? 'saved' : 'unsaved';
  }

  private tellSaved() {
    const saved = this.saveState;
    if (saved === this.toldSaved) return;
    this.toldSaved = saved;
    this.broadcast({ type: 'saved', saved });
  }

  /**
   * `workFrom`: subtitles with another name that this file is a new export of. The work on an earlier export under the
   * same name is found without it.
   */
  async openFile(input: string, fresh: boolean, isFromEditor = false, workFrom?: string) {
    const found = await this.findWork(input, workFrom);
    const { file, bytes, draft } = found;
    const { session, restored, brought } = fresh ? { session: new CaptionSession(path.basename(file), bytes) } : found;
    // Times the user changed are not for the AI client to throw away. The user can, and is told so before.
    const thrownAway = fresh && !isFromEditor ? found.restored : undefined;
    const isUndoable = fresh && isFromEditor && !found.session.data.cues.every(isAsInFile);
    const work = isUndoable ? found.session.saved : undefined;
    // Otherwise the discarded work would be back the next time the file is opened.
    if (fresh) await draft.discard();
    else if (restored) await draft.markLatest();
    // Without the earlier work, what was saved from it is not for this one to replace.
    const outputs = restored || brought ? [] : await this.outputs.forget(file);
    const undo = work && { work, outputs };
    const keptTimes = thrownAway ? session.keepTimes(thrownAway.cues) : 0;
    const folder = this.glossaryFolder(file);
    const glossary =
      folder &&
      (await this.glossaries.forFolder(folder).catch((error) => {
        console.error('Could not read the glossaries:', error);
        return undefined;
      }));
    // Work that goes on has the terms it was begun with, less those the user took out.
    if (glossary && session.data.cues.every(hasNoResult))
      session.setNotes({ terms: addTerms(glossary.terms.join('\n'), session.data.context.userContext) });
    // Terms and settings alone are nothing to tell the user about.
    const carried = brought && brought.carried.lines + brought.carried.lost.length > 0 ? brought.carried : undefined;
    const previous = this.current?.source === file ? this.current : undefined;
    const known = previous?.media?.path;
    const { media: recording, candidates } = known
      ? { media: known, candidates: [] }
      : await linkMedia(file, lastEnd(session.data.cues));
    const media = recording ? asMedia(recording) : undefined;
    this.current = {
      id: randomUUID(),
      source: file,
      original: previous?.original,
      outputDirectory: this.isImported(file) ? downloadsFolder() : path.dirname(file),
      session,
      draft,
      written: brought && previous ? previous.written : new Map(),
      backups: new Set(),
      glossary: glossary ? glossary.name : undefined,
      carried,
      undo,
      media,
    };
    this.closeForm();
    this.resuming = null;
    this.isStarting = false;
    this.handover = isFromEditor ? 'new' : 'none';
    this.inbox.clear();
    this.inbox.clear('saved');
    this.toldSaved = this.saveState;
    this.hasToldCarried = false;
    this.broadcast(this.sessionMessage());
    if (brought || keptTimes > 0) this.scheduleDraft();
    // The lines are there first; the video joins them.
    if (!media && this.isImported(file))
      void this.linkBesideOriginal(this.current).catch((error) =>
        console.error('Could not look for the video:', error),
      );
    return { file, session, resumed: restored !== undefined, carried, keptTimes, media: media?.path, candidates };
  }

  /** The work there is on a file, on this very export or on an earlier one. Changes nothing. */
  private async findWork(input: string, workFrom?: string) {
    const { file, bytes } = await readSubtitle(input);
    const draft = new Draft(this.drafts, file, bytes, this.identityOf(file));
    await this.flushDraft();
    const restored = await draft.load();
    const session = new CaptionSession(path.basename(file), bytes, restored);
    const earlier = restored ? undefined : await draft.loadEarlier(workFrom && (await this.workOn(workFrom)));
    const brought = earlier && carryOver(earlier, session.data);
    return {
      file,
      bytes,
      draft,
      restored,
      brought,
      session: brought ? new CaptionSession(path.basename(file), bytes, { ...brought.data, stopped: [] }) : session,
    };
  }

  /** The folder that tells which glossary a file needs, if it does. */
  private glossaryFolder(file: string): string | undefined {
    const folder = path.dirname(file);
    return !this.isImported(file) && canHaveGlossary(folder) ? folder : undefined;
  }

  /** The glossary in use and the names of the others, from which the AI client can choose. */
  async glossaryState(): Promise<{ inUse?: Glossary; others: string[] }> {
    const all = await this.glossaries.list().catch(() => []);
    const inUse = all.find(({ name }) => name === this.current?.glossary);
    return { inUse, others: all.filter((item) => item !== inUse).map(({ name }) => name) };
  }

  /** Changes a glossary or takes another one into use, and gives the open file the same terms. */
  async changeGlossary({ name, add, remove }: Omit<GlossaryChange, 'folder'>) {
    const { current } = this;
    const folder = current && this.glossaryFolder(current.source);
    const wanted = name ?? current?.glossary;
    const { inUse } = await this.glossaryState();
    if (!wanted && !folder)
      throw new Error(
        'Nothing was kept: files of all kinds are in this folder, so the glossary needs a name, such as that of the speaker or the series.',
      );
    const glossary = await this.glossaries.change({ name: wanted, folder: folder || undefined, add, remove });
    if (current && this.current === current) {
      current.glossary = glossary?.name;
      const { session } = current;
      // Those of the glossary that was in use go when another one takes its place.
      const dropped = new Set([...(remove ?? []), ...(inUse && inUse.name !== glossary?.name ? inUse.terms : [])]);
      const own = linesOf(session.data.context.userContext).filter((term) => !dropped.has(term));
      const before = session.data.cues;
      session.setNotes({ terms: addTerms(own.join('\n'), glossary?.terms.join('\n')) });
      this.changed(before);
    }
    return { glossary, isLinked: Boolean(folder) };
  }

  /** What stays the same when a file is exported again. Copies of files from the browser have a new folder each time. */
  private identityOf(file: string) {
    return this.isImported(file) ? `imported\0${path.basename(file)}` : file;
  }

  /** The same for a file that may be gone by now. */
  private async workOn(input: string) {
    const file = resolvePath(input);
    return this.identityOf(await realpath(file).catch(() => file));
  }

  /** Looks for the video of subtitles from the browser: beside the original, as our copy has nothing beside it. */
  private async linkBesideOriginal(open: OpenFile) {
    const skip = realpathSync(this.imports);
    for await (const original of findPlaces(await describeFile(open.source), { skip })) {
      const { media } = await linkMedia(original, lastEnd(open.session.data.cues));
      // The search takes a moment, and the user may have gone on.
      if (this.current !== open || open.media) return;
      if (media || !open.original) open.original = original;
      if (media) {
        await this.attachMedia(media);
        return;
      }
    }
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

  /**
   * The original was written again since it was opened, as after another export of the edited video. The work here still
   * has the lines and times from before.
   */
  async isSourceChanged(): Promise<boolean> {
    const { source, original = source, session } = this.open;
    const bytes = await readFile(original).catch(() => null);
    return bytes !== null && !session.isFrom(bytes);
  }

  // --- AI side ---

  /** The AI client has been told which file is open and what was saved. */
  takeOver() {
    this.inbox.clear();
    this.inbox.clear('saved');
    if (this.handover !== 'none') this.handover = 'seen';
  }

  /** Work meant for the previous file must not land in the one the user has just opened. */
  requireTakenOver() {
    if (this.handover === 'new')
      throw new Error(
        `Nothing was done: the user has opened another file in the editor, ${path.basename(this.open.source)}. ` +
          'Stop work on the previous one and tell the user how far you got. They choose what to do with the new file in ' +
          'the editor or in the chat; call get_editor_state when they write.',
      );
  }

  /** The choices in the start menu of the editor, if it has shown this file. */
  get panel(): RunOptions | null {
    return this.view && this.view.session === this.current?.id ? (this.view.view.runOptions ?? null) : null;
  }

  /** A run asked for in the chat. What the user did not say there is as chosen in the editor. */
  startRun(request: RunRequest) {
    const { session } = this.open;
    if (request.lineIds?.length && session.remaining > 0)
      throw new Error(
        `Nothing was started: a run on the file still has ${session.remaining} lines, and this would drop them. ` +
          'Change these lines now with edit_lines, or finish the run first.',
      );
    const before = session.data.cues;
    const result = session.startRun(this.withPanel(request));
    this.closeForm();
    this.handover = 'none';
    this.isStarting = false;
    this.changed(before);
    return result;
  }

  private withPanel(request: RunRequest): RunRequest {
    if (!this.panel) return request;
    const { processingMode, targetLanguage, uiLanguage, ...settings } = this.panel;
    return {
      ...settings,
      // Without a choice to translate, the language is only a guess.
      ...(processingMode === 'translate' && !request.targetLanguage && { targetLanguage, uiLanguage }),
      ...request,
    };
  }

  /** From the chat, or dropped in the editor. A run in progress follows them from the next batch on. */
  setNotes(notes: Notes) {
    const { session } = this.open;
    // Asked for from the editor, the user chose to keep them without starting.
    this.startAskDone();
    session.setNotes(notes);
    this.changed(session.data.cues);
  }

  /** Hands out the next lines. Editors show that they are being worked on. */
  nextBatch() {
    const batch = this.open.session.nextBatch();
    this.activeAt = Date.now();
    if (this.resuming) this.inbox.clear();
    this.resuming = null;
    this.isStarting = false;
    this.tellActivity();
    return batch;
  }

  /** The AI client begins what the user started in the editor, or goes on with a stopped run. */
  continueRun(notes?: Notes) {
    // Whoever takes these lines knows about the file.
    if (this.resuming || this.waitingStart) this.takeOver();
    this.requireTakenOver();
    this.handover = 'none';
    const { id, session } = this.open;
    // The AI client asked for the names and wishes that the form in the chat could not.
    const waiting = this.waitingStart;
    if (waiting) {
      if (notes) this.setNotes(notes);
      this.startFromEditor(id, waiting);
    }
    const before = session.data.cues;
    session.continueRun();
    this.changed(before);
  }

  private tellActivity() {
    this.broadcast({ type: 'activity', activity: this.activity });
  }

  submit(lines: Result[]) {
    // Lines taken before the user pressed Start were done with other settings.
    if (this.isStarting)
      throw new Error(
        'Nothing was saved: the user has started a new run in the editor. Drop these lines and call continue_run.',
      );
    const { session } = this.open;
    const before = session.data.cues;
    const accepted = session.submit(lines);
    if (accepted.length > 0) this.changed(before);
    return accepted;
  }

  /** Replaces earlier results, for example when the user names a term that lines before it have wrong. */
  correct(lines: Result[]) {
    const { session } = this.open;
    const before = session.data.cues;
    const accepted = session.correct(lines);
    if (accepted.length > 0) this.changed(before);
    return accepted;
  }

  edit(edits: Parameters<CaptionSession['edit']>[0]) {
    const { session } = this.open;
    const before = session.data.cues;
    session.edit(edits);
    this.handover = 'none';
    this.changed(before);
  }

  // --- Editor side ---

  connect(clientId: string, send: Client['send'], place: Place = 'external'): () => void {
    // A tab that lost its connection for a moment is not the one that was asked for.
    const isArrival = this.expected === place && !this.known.has(clientId);
    this.known.add(clientId);
    this.clients.set(clientId, { send, place });
    // Tabs report their selection after connecting; one from a closed tab must not linger.
    if (!this.left.has(clientId)) this.clearSelection();
    const { look } = this;
    if (Object.keys(look).length > 0) send({ type: 'look', look });
    // What the other tab showed comes first, so that the file opens with it.
    if (isArrival) this.activate(clientId);
    send(this.sessionMessage());
    return () => {
      if (this.clients.get(clientId)?.send === send) this.clients.delete(clientId);
      if (!this.editorOpen) this.clearSelection();
    };
  }

  // --- Moving between browsers. Only the tab changes: the file, the run and all results are here. ---

  /** The browser used last; null until the user has chosen one. */
  async preferredPlace(): Promise<Place | null> {
    const saved = await readFile(this.placeFile, 'utf8').catch(() => '');
    return (['built-in', 'external'] as const).find((place) => saved.includes(`"${place}"`)) ?? null;
  }

  private async rememberPlace(place: Place) {
    await mkdir(path.dirname(this.placeFile), { recursive: true, mode: 0o700 });
    await writeFile(this.placeFile, JSON.stringify({ browser: place }), { mode: 0o600 });
  }

  // --- Look: the same in every browser ---

  private get look(): Look {
    return { ...(this.shownLang && { lang: this.shownLang }), ...this.lookFile.read() };
  }

  /** Tabs that were left are told too: the user may come back to them. */
  async changeLook(clientId: string, change: Look) {
    await this.lookFile.save(change);
    this.clients.forEach(({ send }, id) => id !== clientId && send({ type: 'look', look: change }));
  }

  /** A tab says what was chosen in its browser before, which only counts where nothing is known yet. */
  async reportLook(clientId: string, chosen: Look, lang: Look['lang']) {
    const { look } = this;
    const isNews = (key: string) => look[key as keyof Look] === undefined;
    const news: Look = Object.fromEntries(Object.entries(chosen).filter(([key, value]) => value && isNews(key)));
    this.shownLang ??= look.lang ?? lang;
    if (Object.keys(news).length > 0) await this.changeLook(clientId, news);
  }

  setView(clientId: string, session: string, view: View) {
    if (this.left.has(clientId) || session !== this.current?.id) return;
    this.view = { session, view };
  }

  private activate(clientId: string) {
    for (const [id, client] of this.clients) {
      if (id === clientId || this.left.has(id)) continue;
      this.left.add(id);
      client.send({ type: 'place', isActive: false, view: null });
    }
    this.left.delete(clientId);
    this.expected = null;
    this.inbox.clear('place');
    const view = this.view?.session === this.current?.id ? (this.view?.view ?? null) : null;
    this.clients.get(clientId)?.send({ type: 'place', isActive: true, view });
  }

  /** The user moves the editor. `opening`: the caller opens the page. */
  async move(clientId: string, to: Place): Promise<Move> {
    await this.rememberPlace(to);
    // Back to a tab that is still there.
    if (this.clients.get(clientId)?.place === to) {
      this.activate(clientId);
      return 'moved';
    }
    if (to === 'external') {
      this.expected = to;
      return 'opening';
    }
    const isWatched = this.inbox.isWatched;
    const isThere = this.activateIn(to);
    this.expected = isThere ? null : to;
    // The pane may be hidden, and only the AI client can show it.
    this.inbox.put(
      'The user is moving the editor to your built-in browser. Call open_editor with browser "built-in" and do what ' +
        'it says. If you are in the middle of a run, do this first and then carry on: nothing else has changed.',
      'place',
    );
    return isThere ? 'moved' : isWatched ? 'told' : 'unheard';
  }

  private activateIn(place: Place): boolean {
    const found = [...this.clients].filter(([, client]) => client.place === place).at(-1);
    if (found) this.activate(found[0]);
    return found !== undefined;
  }

  /** The AI client is about to show the editor there. True when a tab is there already. */
  async expectIn(place: Place, isChosen: boolean): Promise<boolean> {
    if (isChosen) await this.rememberPlace(place);
    this.inbox.clear('place');
    const isThere = place === 'built-in' && this.activateIn(place);
    this.expected = isThere ? null : place;
    return isThere;
  }

  /** Where the user looks at the editor, and where they asked for it. */
  get places(): { browser: Place | null; wanted: Place | null } {
    const active = [...this.clients].find(([id]) => !this.left.has(id));
    return { browser: active?.[1].place ?? null, wanted: this.expected };
  }

  patch(clientId: string, sessionId: string, patch: SessionPatch) {
    const { id, session } = this.open;
    // A late edit from a tab that still shows the previous file must not land in this one.
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    session.applyPatch(patch);
    if (!patch.cues) return;
    // As the session has them: the times may be newer than those of the tab.
    this.broadcast({ type: 'update', cues: session.cuesById(patch.cues.map((cue) => cue.id)) }, clientId);
    this.tellSaved();
    this.scheduleDraft();
  }

  controlRun(sessionId: string, action: RunControl) {
    const { id, session } = this.open;
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    const before = session.data.cues;
    if (action === 'stop') {
      session.stopRun();
      if (this.resuming) this.inbox.clear();
      this.resuming = null;
      this.isStarting = false;
    } else {
      session.continueRun();
      if (session.remaining > 0)
        this.callForWork(
          'The user pressed Continue in the editor. Call continue_run and work through the lines that are left. ' +
            'If you are in the middle of that already, carry on.',
        );
    }
    // First, so that editors do not take lines that get back an earlier text for new results.
    this.tellActivity();
    this.changed(before);
  }

  /** The user goes over to the other task in the editor. */
  switchTask(sessionId: string, mode: RunOptions['processingMode']) {
    const { id, session } = this.open;
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    if (session.remaining > 0) throw new UserError('runInProgress', 'A run is in progress.');
    this.closeForm();
    const before = session.data.cues;
    session.switchTask(mode);
    this.tellActivity();
    this.changed(before);
  }

  /**
   * The user starts a run in the editor, on the whole file or on the lines selected there. The lines wait here until
   * the AI client takes them.
   */
  startFromEditor(sessionId: string, request: RunOptions & { redo: boolean; lineIds?: number[] }) {
    const { id, source, session } = this.open;
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    if (session.remaining > 0) throw new UserError('runInProgress', 'A run is in progress.');
    this.closeForm();
    const before = session.data.cues;
    const { queued } = session.startRun({ sourceLanguage: 'auto', ...request });
    this.isStarting = queued > 0;
    if (queued > 0)
      this.callForWork(
        request.lineIds
          ? `The user selected lines of ${JSON.stringify(path.basename(source))} in the editor and wants only these ` +
              `${request.processingMode === 'translate' ? 'translated' : 'proofread'} (${queued} in all), with the ` +
              'settings chosen there. Ask nothing: call continue_run and work through them. One short sentence in the ' +
              'chat when they are done is enough.'
          : `The user pressed Start in the editor for ${JSON.stringify(path.basename(source))} and chose the settings ` +
              'there. Ask nothing: call continue_run, do what first in its result says, and work ' +
              'through all of them.',
      );
    this.tellActivity();
    this.changed(before);
    return { queued };
  }

  private closeForm() {
    this.asking?.abort();
    this.asking = null;
    this.startAskDone();
  }

  private startAskDone() {
    if (this.waitingStart) this.inbox.clear();
    this.waitingStart = null;
  }

  /** The user asked in the editor to give instructions, and the AI client is to ask for them in the chat. */
  get startAsked() {
    return this.waitingStart !== null;
  }

  /** The AI client knows that it is to ask. Until then the command it leaves running would end again at once. */
  startAskHeard() {
    if (this.waitingStart) this.inbox.clear();
  }

  /** Lets the user give instructions in the chat. There they choose whether the run starts or they are only kept. */
  async askThenStart(
    sessionId: string,
    request: Parameters<Studio['startFromEditor']>[1],
    form: NotesForm,
  ): Promise<StartResult> {
    const { id, session } = this.open;
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    if (session.remaining > 0) throw new UserError('runInProgress', 'A run is in progress.');
    this.closeForm();
    // A form that the client does not show leaves a note about it in the chat, so the AI client asks where it can.
    const useForm = !this.inbox.isWatched && this.chatForm?.isAvailable();
    const answer = useForm ? await this.askInForm(form) : 'unseen';
    if (answer === 'cancelled') return { cancelled: true };
    if (answer === 'unseen') return this.askInChat(sessionId, request, form);
    if (this.current?.id !== id) throw new UserError('otherFile', 'Another file has been opened.');
    const { start, ...notes } = answer;
    this.setNotes(notes);
    return start ? this.startFromEditor(id, request) : { saved: true };
  }

  private async askInForm(form: NotesForm): Promise<Answer | 'cancelled' | 'unseen'> {
    const asking = (this.asking = new AbortController());
    const { userContext: terms, wishes } = this.open.session.data.context;
    const askedAt = Date.now();
    let notes: Answer | null;
    try {
      notes = await this.chatForm!.ask(form, { terms, wishes }, asking.signal);
    } catch (error) {
      if (asking.signal.aborted) return 'cancelled';
      console.error('Could not ask in the chat:', error);
      return 'unseen';
    }
    if (asking.signal.aborted) return 'cancelled';
    this.asking = null;
    // A client that has nowhere to show the form closes it at once.
    if (!notes) return Date.now() - askedAt < UNSEEN_MS ? 'unseen' : 'cancelled';
    return notes;
  }

  /**
   * Some clients show a form only while they answer the user, and the user asks for it when the chat is idle.
   * The AI client asks in its own way, then starts with `continueRun` or only keeps the answer with `setNotes`.
   */
  private askInChat(
    sessionId: string,
    request: Parameters<Studio['startFromEditor']>[1],
    { language, message, instructions, then }: NotesForm,
  ): StartResult {
    if (!this.current || this.current.id !== sessionId)
      throw new UserError('otherFile', 'Another file has been opened.');
    if (this.current.session.remaining > 0) throw new UserError('runInProgress', 'A run is in progress.');
    if (!this.inbox.isWatched) return { unavailable: true };
    this.waitingStart = request;
    this.activeAt = Date.now();
    const quoted = (value: string) => JSON.stringify(value);
    this.inbox.put(
      [
        `In the editor, the user asked to give instructions of their own for ${quoted(path.basename(this.current.source))}${request.lineIds ? ', and then to have only the lines done that are selected there' : ''}. Say nothing before you ask.`,
        '1. Call get_editor_state. It has the terms and notes known so far. Only after it can the watch command run again: run it.',
        `2. Ask two questions in one go, with selectable options if you have a tool for that (AskUserQuestion in Claude Code), otherwise as a numbered list. Write all of it in ${language}, the language of the editor, whatever language the chat was in.`,
        `   First question, short label ${quoted(instructions.title)}. It says in substance: ${quoted(message)} (${instructions.description}). Make clear that they type their own answer and that none is needed. Options: no instructions (you work out names and terms yourself and mark what you cannot resolve); keep the known ones, if there are any; one or two short examples that fit this file.`,
        `   Second question, label ${quoted(then.title)}, with exactly these options in this order: ${quoted(then.start)}, ${quoted(then.save)}.`,
        `3. For ${quoted(then.start)}, call continue_run with names and spellings from the answer as terms and everything else as notes, and work through the batches. For ${quoted(then.save)}, call set_notes with the same two, start nothing, and say in one short sentence that the instructions are kept and that the arrow in the editor starts the run.`,
        '4. terms and notes each replace what is known: send them complete, send an empty text when the user wants none and some are known, and leave one out to keep it.',
        'If the user dismisses the questions, change and start nothing.',
      ].join('\n'),
    );
    return { asked: true };
  }

  private callForWork(message: string) {
    this.activeAt = Date.now();
    this.resuming = this.inbox.isWatched ? 'told' : 'unheard';
    this.inbox.put(message);
  }

  private isImported(file: string) {
    return existsSync(this.imports) && file.startsWith(realpathSync(this.imports) + path.sep);
  }

  /**
   * Opens a file for the user. The AI client hears of it when they start a run, or when it submits lines of the previous
   * file. Without contents, `name` is a file beside the open one.
   */
  async openFromEditor(name: string, bytes?: Uint8Array, choice: EarlierChoice = 'keep') {
    await this.openFile(await this.fileFromEditor(name, bytes), choice === 'restart', true);
  }

  private async fileFromEditor(name: string, bytes?: Uint8Array): Promise<string> {
    const beside = this.current && (await subtitleBeside(this.current.source, name, bytes));
    if (!beside && !bytes) throw new UserError('fileGone', `${name} is no longer there.`);
    return beside ?? importSubtitle(this.imports, name, bytes!);
  }

  /** What the user has to know before a file is opened. The open one stays as it is. */
  async checkFromEditor(name: string, bytes: Uint8Array): Promise<OpenCheck> {
    const { draft, session: found } = await this.findWork(await this.fileFromEditor(name, bytes));
    const isOpen = this.current?.draft.isSame(draft) ?? false;
    const { data, stoppedIds } = isOpen ? this.open.session : found;
    if (data.cues.every(isAsInFile)) return { isOpen, earlier: null };
    const kept = data.cues.filter((cue) => !cue.deleted);
    const stopped = new Set(stoppedIds);
    const done = kept.filter((cue) => isLineDone(cue, stopped)).length;
    return { isOpen, earlier: { isProcessed: data.cues.some(isResult), done, total: kept.length } };
  }

  /** Takes a restart back, as long as nothing was done with the file since. */
  async undoRestart(sessionId: string) {
    const { id, source, draft, undo } = this.open;
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    if (!undo || !this.canUndoRestart) return;
    await draft.save(undo.work);
    await this.outputs.remember(undo.outputs);
    await this.openFile(source, false, true);
  }

  private get canUndoRestart(): boolean {
    return this.current?.undo !== undefined && this.current.session.data.cues.every(isAsInFile);
  }

  async mediaChoices(): Promise<MediaChoice[]> {
    const { source, original = source, session, media } = this.open;
    const found = await listMedia(original, lastEnd(session.data.cues));
    return found.map(({ path: file, duration, length }) => ({
      name: path.basename(file),
      duration,
      length,
      isLinked: file === media?.path,
    }));
  }

  /** Links a recording beside the subtitles, or one the user picked anywhere. False when it cannot be found. */
  async chooseMedia(name: string, picked?: PickedFile): Promise<boolean> {
    const { id, source, original = source } = this.open;
    const file = (await mediaBeside(original, name, picked?.size)) ?? (picked && (await locate(picked)));
    // The search takes a moment, and other subtitles may be open by now.
    if (!file || this.open.id !== id) return false;
    await this.attachMedia(file);
    return true;
  }

  get editorOpen(): boolean {
    return [...this.clients.keys()].some((id) => !this.left.has(id));
  }

  private clearSelection() {
    if (this.current) this.current.session.selectedIds = [];
  }

  // --- Shared ---

  /** Writes the current text in the format of the file, or another version or format as an extra file. */
  async save({
    path: output,
    overwrite = false,
    ...request
  }: SaveRequest & { path?: string; overwrite?: boolean } = {}) {
    const { open } = this;
    const { session, source, written } = open;
    const { version = 'current', format } = request;
    const { cues } = session.data;
    const known = format === 'fcpxml' && open.media ? await videoFrame(open.media.path) : undefined;
    const frame: SavedFrame | undefined =
      format === 'fcpxml' ? { ...(known ?? DEFAULT_FRAME), isKnown: known !== undefined } : undefined;
    const { content, lines, warnings: found } = session.serialize(version, format, frame);
    const { problems } = session;
    const warnings: SaveWarning[] = [
      ...((await this.isSourceChanged()) ? [{ code: 'sourceChanged' as const, lineIds: [] }] : []),
      ...found,
      // They are about the current text, not about another version.
      ...(version === 'current' ? PROBLEM_KINDS : []).flatMap((code) =>
        problems[code] ? [{ code, lineIds: problems[code] }] : [],
      ),
    ];
    const { contents, extension, isOwnFormat, ours } = this.describeOutput(request);
    const file = output
      ? await checkOutputPath(output, { source, extension, overwrite, ours })
      : (await this.outputPath(request)).file;
    const isNew = (await readFile(file, 'utf8').catch(() => null)) !== content;
    await writeAtomically(file, content);
    written.set(file, contents);
    await this.outputs.add(source, file, contents, content);
    if (version === 'current' && isOwnFormat) open.saved = { path: file, cues };
    // The saved work is gone when the user let another version take its place.
    else if (open.saved?.path === file) open.saved = undefined;
    this.tellSaved();
    return { path: file, lines, warnings, isNew, frame };
  }

  /** The files written since the subtitles were opened. */
  get savedFiles() {
    return [...this.open.written].map(([file, contents]) => {
      const [version, format] = contents.split(' ');
      return { path: file, version, format };
    });
  }

  /**
   * The user saves in the editor. The AI client may have been asked for a step that needs the file, such as burning the
   * subtitles in, and would otherwise only hear of it when the user writes. It hears nothing of a backup, but does when
   * the user then saves the same as the result.
   */
  async saveFromEditor({ isBackup, ...request }: SaveRequest) {
    const { open } = this;
    const { isNew: isWritten, ...result } = await this.save(request);
    if (isBackup) {
      if (isWritten) open.backups.add(result.path);
      return result;
    }
    const isNew = open.backups.delete(result.path) || isWritten;
    // A run ends with a word from the AI client anyway, and a file it was never told about is the user's own work.
    if (isNew && this.current === open && open.session.remaining === 0 && this.handover !== 'new')
      this.inbox.put(
        `The user saved ${JSON.stringify(result.path)} in the editor (version: ${request.version ?? 'current'}). ` +
          'Call get_editor_state first; only after it can the watch command run again: run it. ' +
          'If the user asked in this chat for a step that comes after the subtitles, such as burning them in, rendering ' +
          'or importing them, go on with it and use this file. If get_editor_state shows waitingForDecision or ' +
          'problems, name them before you render. Files made earlier from these subtitles, such as a render plan, ' +
          'still have the old text: get_lines with filter "changed" has the lines to put right there. ' +
          'If they asked for no such step, start nothing and say at most one short sentence.',
        'saved',
      );
    return result;
  }

  private describeOutput({ version = 'current', format }: SaveRequest) {
    const { session, source } = this.open;
    const own = session.data.document.format;
    const isOwnFormat = !format || format === own;
    const contents = `${version} ${format ?? own}`;
    return {
      contents,
      isOwnFormat,
      // Keeps .ssa for SSA sources; the document only knows "ass".
      extension: isOwnFormat ? path.extname(source) : `.${format}`,
      // Saving again replaces the file from before, but never one with something else in it.
      ours: this.outputs.replaceable(source, contents),
    };
  }

  /** A name that is free, or the file from before. */
  private async outputPath(request: SaveRequest) {
    const { session, outputDirectory } = this.open;
    const { document, cues } = session.data;
    const { extension, ours } = this.describeOutput(request);
    const folder = request.folder === undefined ? outputDirectory : await checkFolder(request.folder);
    const name =
      request.name === undefined
        ? versionName(document.fileName, cues, request.version ?? 'current')
        : checkFileName(request.name, extension);
    return { file: freePath(folder, name + extension, ours), wanted: name + extension };
  }

  /** What the editor shows before it saves. */
  async saveTarget(request: SaveRequest): Promise<SaveTarget> {
    const { file, wanted } = await this.outputPath(request);
    return {
      folder: shortPath(path.dirname(file)),
      fileName: path.basename(file),
      isTaken: path.basename(file) !== wanted,
      replaces: existsSync(file),
      canPickFolder,
    };
  }

  /** Lets the user pick a folder in a window of the system. It opens where the file would go now. */
  async pickSaveFolder(prompt: string, folder: string | undefined, signal: AbortSignal): Promise<string | null> {
    const start = await checkFolder(folder ?? '').catch(() => this.open.outputDirectory);
    const picked = await pickFolder(prompt, start, signal);
    return picked && shortPath(await checkFolder(picked));
  }

  /** The user adds a line that the file misses, changes one they added, or takes it out again. */
  editAdded(sessionId: string, edit: { id?: number; line?: NewLine }) {
    const { id, session } = this.open;
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    let lineId = edit.id;
    this.editList(session, () => {
      if (lineId === undefined) lineId = session.addLine(edit.line!);
      else if (edit.line) session.changeLine(lineId, edit.line);
      else session.removeLine(lineId);
    });
    return { id: lineId };
  }

  /** The user changes when a line of the file starts and ends. */
  changeTimes(sessionId: string, { id: lineId, ...times }: Times & { id: number }) {
    const { id, session } = this.open;
    if (sessionId !== id) throw new UserError('otherFile', 'Another file has been opened.');
    this.editList(session, () => session.changeTimes(lineId, times));
  }

  /** Runs a change after which the list may have other lines or another order, and tells every tab. */
  private editList(session: CaptionSession, change: () => void) {
    const before = new Map(session.data.cues.map((cue) => [cue.id, cue]));
    change();
    const { cues, context } = session.data;
    this.broadcast({
      type: 'update',
      cues: cues.filter((cue) => before.get(cue.id) !== cue),
      context,
      order: cues.map((cue) => cue.id),
    });
    this.tellSaved();
    this.scheduleDraft();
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
    for (const [id, { send }] of this.clients) if (id !== except) send(message);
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
    await draft.save(session.saved).catch((error) => console.error('Could not keep a draft:', error));
  }
}
