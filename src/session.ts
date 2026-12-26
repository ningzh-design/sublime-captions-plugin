import type { ContextInfo } from '../types';
import { createInitialContext } from '../features/session/initialContext';
import { needsNoProcessing } from '../domain/subtitle/skip';
import { decodeSubtitleBytes } from '../domain/subtitle/encoding';
import { parseSubtitleFile, serializeSubtitleFile } from '../domain/subtitle/formats';
import { parseAss, replaceAssText, stripAssText } from '../domain/subtitle/formats/ass';
import { postProcessPunctuation } from '../domain/subtitle/punctuation';
import {
  createCue,
  type Cue,
  type ProcessingMode,
  type SubtitleDocument,
  type SubtitleFormat,
} from '../domain/subtitle/model';
import type { SaveWarning } from './messages';
import { UserError } from './errors';
import { linesOf } from './glossary';
import { DEFAULT_FRAME, toAfterEffects, toFcpxml, withoutMarkup, type VideoFrame } from './handoff';
import { formatsFor, isHandoff, versionName, versionsOf, versionText, type SaveFormat, type Version } from './versions';
import { findProblems, type Problems } from './problems';
import {
  canRedo,
  changeOf,
  isFresh,
  isUnprocessed,
  readableLength,
  seconds,
  withTimes,
  withTimesOf,
  type Check,
  type ReviewCue,
  type Times,
} from './changes';
import {
  applyResults,
  beginAnew,
  beginTask,
  currentText,
  editCue,
  isModified,
  lineStates,
  prepareRun,
  setDeleted,
  settleRun,
} from '../domain/subtitle/cueOps';

const BATCH_LINES = 60;
/** Results show when a whole batch is done, so a run begins with a small one: the user soon sees that it works. */
const FIRST_BATCH_LINES = 15;
const BATCH_CHARS = 6000;
const CONTEXT_LINES = 4;

export interface Line {
  id: number;
  text: string;
}

export interface Result extends Line {
  /** Set when the user should decide on this line. */
  check?: Check;
}

export interface Batch {
  /** `max`: for translations, how many characters can be read in the time. */
  lines: (Line & { max?: number })[];
  /** Neighbouring lines: finished text before the batch, source text after it. */
  before: string[];
  after: string[];
}

export interface RunRequest extends Partial<Omit<ContextInfo, 'processingMode'>> {
  processingMode: ContextInfo['processingMode'];
  lineIds?: number[];
  wishes?: string;
  /** Also lines that have a result, again from the text they had before it. Lines the user edited are kept. */
  redo?: boolean;
}

export interface Notes {
  terms?: string;
  wishes?: string;
}

export const addTerms = (known: string, added?: string) =>
  [...new Set([...linesOf(known), ...linesOf(added)])].join('\n');

/** Settings of the last run, as the editor shows them. */
export interface RunContext extends ContextInfo {
  /** Set when the run was limited to some lines. */
  lineCount?: number;
  /** What the user asked for in the chat, for the whole file. Names and terms are in `userContext`. */
  wishes?: string;
  /** Wishes for the lines of this run only. */
  lineWishes?: string;
}

/** The open file and the work on it: what drafts keep and editors show. */
export interface SessionData {
  document: Omit<SubtitleDocument, 'cues'>;
  cues: Cue[];
  context: RunContext;
}

/** A line that a stopped run left over: as it is now and as the run had it. */
interface LeftOver {
  left: Cue;
  queued: Cue;
}

/** What a draft keeps. A run that is on is kept as a stopped one, as nobody works on it after a restart. */
export interface SavedSession extends SessionData {
  /** Missing in drafts of older versions. */
  stopped?: LeftOver[];
  /** There while nothing was done since the task was switched. */
  before?: TaskBefore;
}

/** The work on the task before a switch, to go back to as long as nothing was done with the other one. */
interface TaskBefore {
  mode: ProcessingMode;
  cues: Cue[];
  stopped: LeftOver[];
}

/** A line to add, or what an added line becomes. */
export interface NewLine {
  start: string;
  end: string;
  text: string;
}

const TIME = /^\d{2,}:[0-5]\d:[0-5]\d,\d{3}$/;

/** `a` to `z`, then `aa`, `ab` and so on. */
const letters = (index: number): string =>
  (index >= 26 ? letters(Math.floor(index / 26) - 1) : '') + String.fromCharCode(97 + (index % 26));

/** Names the added lines after the line of the file they follow: `37a`, `37b`. */
export function withLabels(cues: ReviewCue[]): ReviewCue[] {
  let after = 0;
  let count = 0;
  return cues.map((cue) => {
    if (!cue.added) {
      after = cue.id;
      count = 0;
      return cue;
    }
    const label = `${after}${letters(count++)}`;
    return cue.added.after === after && cue.added.label === label ? cue : { ...cue, added: { after, label } };
  });
}

/** For older drafts: a run on the whole file leaves no line without a result unless it was stopped. */
function untouched({ cues, context }: SessionData): LeftOver[] {
  const isOfRun = ({ revision }: Cue) => revision.mode === context.processingMode;
  const hasRun = cues.some((cue) => isOfRun(cue) && cue.revision.generated !== undefined);
  if (!hasRun || context.lineCount !== undefined) return [];
  return cues
    .filter(
      (cue) => isOfRun(cue) && cue.revision.status === 'idle' && cue.revision.edited === undefined && !cue.deleted,
    )
    .map((cue) => ({ left: cue, queued: cue }));
}

/** Older drafts have the drawings of ASS files as lines, and spaces written as `\h`. */
export function withoutDrawings(saved: SavedSession): SavedSession {
  if (saved.document.format !== 'ass') return saved;
  const readable = new Set(parseAss(saved.document.originalContent).map(({ format }) => format?.assLineIndex));
  const isText = (cue: Cue) => readable.has(cue.format?.assLineIndex);
  const spaced = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value), (_, item) => (typeof item === 'string' ? item.replace(/\\[hn]/g, ' ') : item));
  return {
    ...saved,
    cues: spaced(saved.cues.filter(isText)),
    stopped: saved.stopped && spaced(saved.stopped.filter(({ left }) => isText(left))),
  };
}

/** Changes made in the editor since its last sync. */
export interface SessionPatch {
  cues?: Cue[];
  selectedIds?: number[];
}

/** One open subtitle file. Holds the state shared by the AI client and the editor; does no I/O. */
export class CaptionSession {
  private current: SessionData;
  /** Lines of the current AI run that have no result yet. */
  private pending = new Set<number>();
  /** Of those, the lines the AI client has now. */
  batchIds: number[] = [];
  /** Nothing of the current run has been handed out yet. */
  private isBeginning = false;
  /** Lines as they were before the run, to go back to when it is stopped. */
  private beforeRun = new Map<number, Cue>();
  /** After a stop: the lines left over. */
  private stopped = new Map<number, LeftOver>();
  private before?: TaskBefore;
  /** Lines selected in the editor, so that the user can say "the selected lines" in the chat. */
  selectedIds: number[] = [];

  constructor(
    readonly fileName: string,
    private readonly bytes: Uint8Array,
    draft?: SavedSession,
  ) {
    const restored = draft && withoutDrawings(draft);
    this.current = restored
      ? { document: restored.document, cues: settleRun(restored.cues), context: restored.context }
      : this.parse();
    if (!restored) return;
    this.keepStopped(restored.stopped ?? untouched(this.data));
    this.before = restored.before;
  }

  get data(): SessionData {
    return this.current;
  }

  /**
   * Everything that changes the work goes through here, and nothing may change when lines are shown: the AI client has
   * no say in the times. Only the user does, in the editor, through `setTimeline`.
   */
  private set data(next: SessionData) {
    if (!isSameTimeline(this.current.cues, next.cues))
      throw new Error('Nothing was changed: only the user can change the times of lines, in the editor.');
    this.current = next;
  }

  /** For what the user does to the lines and their times in the editor. Nothing an AI client can call may use it. */
  private setTimeline(cues: ReviewCue[]) {
    this.current = { ...this.current, cues: withLabels(cues) };
  }

  /** The work as a draft keeps it. */
  get saved(): SavedSession {
    const leftOvers = this.leftOvers();
    const byId = new Map(leftOvers.map((entry) => [entry.left.id, entry.left]));
    return {
      ...this.data,
      cues: this.data.cues.map((cue) => byId.get(cue.id) ?? cue),
      stopped: this.pending.size > 0 ? leftOvers : [...this.stopped.values()],
      ...(this.before && this.isAsBegun(this.before) && { before: this.before }),
    };
  }

  /**
   * The user or the AI client goes over to the other task. The text as it is now becomes the original, and every line is
   * to be done, as with a new file. If nothing was done since the last switch, the work from before it comes back.
   */
  switchTask(mode: ProcessingMode) {
    const { cues, context } = this.data;
    if (cues.every(isFresh)) return;
    const { before } = this;
    const isBack = before?.mode === mode && this.isAsBegun(before);
    this.before = { mode: context.processingMode, cues, stopped: [...this.stopped.values()] };
    this.keepStopped(isBack ? before.stopped : []);
    const { lineCount: _count, lineWishes: _wishes, ...kept } = context;
    this.data = {
      ...this.data,
      context: { ...kept, processingMode: mode },
      cues: isBack ? before.cues : cues.map((cue) => begun(cue, mode)),
    };
  }

  /** Whether every line is as it was right after the switch. */
  private isAsBegun({ cues }: TaskBefore): boolean {
    const now: ReviewCue[] = this.data.cues;
    return (
      isSameTimeline(cues, now) &&
      now.every(
        (cue, index) =>
          isUnprocessed(cue.deleted ? { ...cue, deleted: false } : cue) &&
          cue.deleted === cues[index].deleted &&
          currentText(cue) === currentText(cues[index]),
      )
    );
  }

  private keepStopped(entries: LeftOver[]) {
    this.stopped = new Map(entries.map((entry) => [entry.left.id, entry]));
  }

  private parse(): SessionData {
    const { cues, ...document } = parseSubtitleFile(this.fileName, decodeSubtitleBytes(this.bytes));
    if (cues.length === 0)
      throw new UserError('noSubtitles', `No subtitles found in ${this.fileName}. Supported: SRT, VTT, ASS, SSA.`);
    // Softening swear words changes what someone said, so it only happens when the user asks.
    const context = { ...createInitialContext(), keepProfanity: true };
    return { document, cues, context };
  }

  get remaining(): number {
    return this.pending.size;
  }

  applyPatch({ cues, selectedIds }: SessionPatch) {
    if (selectedIds) this.selectedIds = selectedIds;
    if (!cues) return;
    const changed = new Map(cues.map((cue) => [cue.id, cue]));
    // Times change only through `changeTimes`: an edit from a tab that is behind must not take them back.
    this.data = {
      ...this.data,
      cues: this.data.cues.map((cue) => {
        const edited = changed.get(cue.id);
        return edited ? withTimesOf(cue, edited) : cue;
      }),
    };
  }

  get stoppedIds(): number[] {
    return [...this.stopped.keys()];
  }

  /** Ends the run. Finished lines stay; the others get back what they had. */
  stopRun() {
    if (this.pending.size === 0) return;
    this.keepStopped(this.leftOvers());
    this.data = { ...this.data, cues: this.data.cues.map((cue) => this.stopped.get(cue.id)?.left ?? cue) };
    this.pending.clear();
    this.batchIds = [];
  }

  /** The lines the run has not done yet, and what they go back to without it. */
  private leftOvers(): LeftOver[] {
    return this.cuesById(this.pending).map((cue) => {
      const { mode, targetLanguage, edited } = cue.revision;
      // A line that had a result of this task gets it back, unless the user has typed something since.
      const before = this.beforeRun.get(cue.id);
      const hadResult = !!before && lineStates([before], { mode, targetLanguage })[0] === 'done';
      const left: Cue =
        hadResult && edited === undefined
          ? { ...cue, revision: before.revision, history: before.history }
          : settleRun([cue])[0];
      return { left, queued: cue };
    });
  }

  /** Goes on with the lines left over, except those the user has changed since. */
  continueRun() {
    if (this.stopped.size > 0) this.isBeginning = true;
    const cues = this.data.cues.map((cue) => {
      const entry = this.stopped.get(cue.id);
      if (!entry) return cue;
      const { left, queued } = entry;
      const isTouched = cue.deleted !== left.deleted || currentText(cue) !== currentText(left);
      if (isTouched || cue.deleted) return cue;
      this.pending.add(cue.id);
      return withTimesOf(cue, { ...queued, revision: { ...queued.revision, status: 'queued' as const } });
    });
    this.data = { ...this.data, cues };
    this.stopped.clear();
  }

  /** Names, terms and wishes the user gave in the chat. They hold for this file until they are changed or dropped. */
  setNotes({ terms, wishes }: Notes) {
    this.data = {
      ...this.data,
      context: {
        ...this.data.context,
        ...(terms !== undefined && { userContext: terms.trim() }),
        ...(wishes !== undefined && { wishes: wishes.trim() }),
      },
    };
  }

  startRun({ lineIds, redo = false, processingMode, userContext, wishes, ...options }: RunRequest) {
    const unknown = lineIds?.filter((id) => !this.data.cues.some((cue) => cue.id === id)) ?? [];
    if (unknown.length > 0) throw new Error(`Unknown line ids: ${unknown.join(', ')}`);
    const chosen = this.cuesById(lineIds ?? [])
      .filter((cue) => canRedo(cue, processingMode))
      .map((cue) => cue.id);
    if (lineIds?.length && chosen.length === 0) return { queued: 0, unchanged: 0, keptUserEdits: 0 };

    // This run takes the place of one that is on: the same task goes on with its lines, another one leaves them as they were.
    if (this.pending.size > 0) {
      if (this.data.context.processingMode === processingMode)
        this.data = { ...this.data, cues: settleRun(this.data.cues) };
      else this.stopRun();
    }

    if (processingMode !== this.data.context.processingMode) this.switchTask(processingMode);
    const previous = this.data.context;
    const context: RunContext = {
      ...previous,
      ...options,
      userContext: addTerms(previous.userContext, userContext),
      wishes: lineIds?.length ? previous.wishes : (wishes ?? previous.wishes),
      lineWishes: lineIds?.length ? wishes : undefined,
      processingMode,
      lineCount: lineIds?.length ? chosen.length : undefined,
    };
    const task = { mode: processingMode, targetLanguage: context.targetLanguage };
    const prepared = prepareRun(this.data.cues, { ...task, selectedIds: new Set(chosen), redo });

    const queued = new Set(prepared.queuedIds);
    const trivial = new Map<number, string>();
    for (const cue of prepared.cues) {
      if (queued.has(cue.id) && needsNoProcessing(cue.revision.input, processingMode))
        trivial.set(cue.id, cue.revision.input);
    }
    this.stopped.clear();
    this.isBeginning = true;
    this.beforeRun = new Map(this.data.cues.map((cue) => [cue.id, cue]));
    this.pending = new Set(prepared.queuedIds.filter((id) => !trivial.has(id)));
    this.data = { ...this.data, context, cues: applyResults(prepared.cues, trivial).cues };

    return {
      queued: this.pending.size,
      unchanged: trivial.size,
      keptUserEdits: lineIds?.length
        ? 0
        : this.data.cues.filter((cue) => !cue.deleted && cue.revision.edited !== undefined).length,
    };
  }

  nextBatch(): Batch | null {
    const { cues } = this.data;
    const start = cues.findIndex((cue) => this.pending.has(cue.id));
    this.batchIds = [];
    if (start === -1) return null;

    const { processingMode, targetLanguage } = this.data.context;
    // A run that is short anyway is not worth a second round.
    const isSmall = this.isBeginning && this.pending.size > 2 * FIRST_BATCH_LINES;
    const limit = isSmall ? FIRST_BATCH_LINES : BATCH_LINES;
    this.isBeginning = false;
    const lines: Batch['lines'] = [];
    let chars = 0;
    let end = start;
    for (; end < cues.length && lines.length < limit; end++) {
      const cue = cues[end];
      if (!this.pending.has(cue.id)) continue;
      chars += cue.revision.input.length;
      if (lines.length > 0 && chars > BATCH_CHARS) break;
      const max = processingMode === 'translate' ? readableLength(cue, targetLanguage) : null;
      lines.push({ id: cue.id, text: cue.revision.input, ...(max && { max }) });
    }
    this.batchIds = lines.map((line) => line.id);
    return {
      lines,
      before: cues.slice(Math.max(0, start - CONTEXT_LINES), start).map(currentText),
      after: cues.slice(end, end + CONTEXT_LINES).map((cue) => beginTask(cue, processingMode).revision.input),
    };
  }

  /**
   * The lines of the batch up to this one, as results that change nothing. None if the AI client does not have this line
   * now, so that a wrong id never passes lines off as read.
   */
  unchangedUpTo(id: number): Result[] {
    const ids = new Set(this.batchIds.slice(0, this.batchIds.indexOf(id) + 1));
    return this.cuesById(ids).map((cue) => ({ id: cue.id, text: cue.revision.input }));
  }

  /** Records results for the current run. A line the user edited meanwhile keeps the user's text. */
  submit(lines: Result[]) {
    const accepted = lines.filter((line) => this.pending.has(line.id));
    const results = new Map(
      postProcessPunctuation(accepted, this.data.context.punctuationMode).map((line) => [line.id, line.text]),
    );
    const checks = new Map(accepted.map((line) => [line.id, line.check]));
    // The editor may have reset a line's status when it reloaded; it is still part of this run.
    const cues = this.data.cues.map((cue) =>
      results.has(cue.id)
        ? withCheck({ ...cue, revision: { ...cue.revision, status: 'queued' as const } }, checks.get(cue.id))
        : cue,
    );
    this.data = { ...this.data, cues: applyResults(cues, results).cues };
    results.forEach((_, id) => this.pending.delete(id));
    return [...results.keys()];
  }

  /**
   * Replaces results the AI gave earlier, during a run or after it. Lines without a result, and lines the user edited,
   * deleted or decided on, are left alone.
   */
  correct(lines: Result[]) {
    const isOpen = ({ revision, deleted, check }: ReviewCue) =>
      revision.status === 'done' && revision.edited === undefined && !deleted && !check?.done;
    const open = new Set(this.data.cues.filter(isOpen).map((cue) => cue.id));
    const accepted = lines.filter((line) => open.has(line.id));
    const texts = new Map(
      postProcessPunctuation(accepted, this.data.context.punctuationMode).map((line) => [line.id, line.text]),
    );
    const checks = new Map(accepted.map((line) => [line.id, line.check]));
    this.data = {
      ...this.data,
      cues: this.data.cues.map((cue) =>
        texts.has(cue.id)
          ? withCheck({ ...cue, revision: { ...cue.revision, generated: texts.get(cue.id) } }, checks.get(cue.id))
          : cue,
      ),
    };
    return [...texts.keys()];
  }

  /** Direct edits, outside a run. */
  edit(edits: { id: number; text?: string; deleted?: boolean; check?: Check }[]) {
    const byId = new Map(edits.map((edit) => [edit.id, edit]));
    const unknown = edits.filter((edit) => !this.data.cues.some((cue) => cue.id === edit.id)).map((edit) => edit.id);
    if (unknown.length > 0) throw new Error(`Unknown line ids: ${unknown.join(', ')}. Nothing was changed.`);

    this.data = {
      ...this.data,
      cues: this.data.cues.map((cue) => {
        const edit = byId.get(cue.id);
        if (!edit) return cue;
        const edited = edit.text === undefined ? cue : editCue(cue, edit.text);
        const checked = edit.check ? withCheck(edited, edit.check) : edited;
        return edit.deleted === undefined ? checked : setDeleted(checked, edit.deleted);
      }),
    };
  }

  /**
   * Adds a line that the file misses, where its start puts it among the others. It counts as the user's text: a run on
   * the whole file leaves it alone. Returns its id.
   */
  addLine(line: NewLine): number {
    const { start, end, text } = this.checked(line);
    const { cues } = this.data;
    const id = cues.reduce((max, cue) => Math.max(max, cue.id), 0) + 1;
    const { mode } = cues[0].revision;
    const cue: ReviewCue = {
      ...createCue(id, { start, end, text: '' }, mode),
      revision: { mode, input: '', edited: text, status: 'done' },
      added: { after: 0, label: '' },
    };
    this.setTimeline(placed(cues, cue));
    return id;
  }

  /** Changes when a line of the file starts and ends. The file's own times are kept, to go back to. */
  changeTimes(id: number, times: Times) {
    const { cues, document } = this.data;
    const cue: ReviewCue | undefined = cues.find((item) => item.id === id);
    if (!cue) throw new Error(`Unknown line ids: ${id}`);
    if (cue.added) throw new Error(`Line ${id} was added, and is changed with its text.`);
    this.checkTimes(times);
    const { start, end } = cue.fileTimes ?? cue;
    // ASS files have no thousandths. The times of the file itself are taken as they are.
    const exact = (time: string) => (document.format === 'ass' ? time.replace(/\d$/, '0') : time);
    const isBack = times.start === start && times.end === end;
    const next = isBack ? times : { start: exact(times.start), end: exact(times.end) };
    this.checkTimes(next);
    this.setTimeline(inOrder(cues, withTimes(cue, next), document.format));
  }

  /** Brings times the user changed over from work on the same file that is thrown away. Returns how many. */
  keepTimes(cues: ReviewCue[]): number {
    const changed = cues.filter(({ fileTimes, added, id }) => {
      const cue = this.data.cues.find((item) => item.id === id);
      return fileTimes && !added && cue?.start === fileTimes.start && cue.end === fileTimes.end;
    });
    changed.forEach(({ id, start, end }) => this.changeTimes(id, { start, end }));
    return changed.length;
  }

  /** Changes the text and the time of an added line. */
  changeLine(id: number, line: NewLine) {
    const { start, end, text } = this.checked(line);
    const cue = this.added(id);
    const changed: ReviewCue = { ...editCue(cue, text), start, end, deleted: false };
    const others = this.data.cues.filter((item) => item.id !== id);
    // A line that keeps its start keeps its place.
    const cues =
      start === cue.start ? this.data.cues.map((item) => (item.id === id ? changed : item)) : placed(others, changed);
    this.setTimeline(cues);
  }

  /** Takes an added line out again. A line of the file can only be marked as deleted. */
  removeLine(id: number) {
    this.added(id);
    this.pending.delete(id);
    this.stopped.delete(id);
    this.selectedIds = this.selectedIds.filter((item) => item !== id);
    this.setTimeline(this.data.cues.filter((cue) => cue.id !== id));
  }

  private added(id: number): ReviewCue {
    const cue: ReviewCue | undefined = this.data.cues.find((item) => item.id === id);
    if (!cue?.added) throw new Error(`Line ${id} is not a line that was added.`);
    return cue;
  }

  private checked({ start, end, text }: NewLine): NewLine {
    // A Dialogue line of an ASS file has a style and a layer, which a new line would have to take from somewhere.
    if (this.data.document.format === 'ass')
      throw new UserError('noAssLines', 'Lines cannot be added to ASS files yet.');
    this.checkTimes({ start, end });
    if (!text.trim()) throw new UserError('noText', 'The line has no text.');
    return { start, end, text: text.trim() };
  }

  private checkTimes({ start, end }: Times) {
    if (!TIME.test(start) || !TIME.test(end))
      throw new UserError('timeInvalid', 'Times are written like 00:01:02,500.');
    if (seconds(end) <= seconds(start)) throw new UserError('timeOrder', 'The line has to end after it starts.');
  }

  cuesById(ids: Iterable<number>): Cue[] {
    const wanted = new Set(ids);
    return this.data.cues.filter((cue) => wanted.has(cue.id));
  }

  get changedCount(): number {
    return this.data.cues.filter(
      (cue: ReviewCue) => cue.deleted || cue.fileTimes || currentText(cue) !== cue.source || isModified(cue),
    ).length;
  }

  /** Lines waiting for the user's decision. */
  get toCheck(): Cue[] {
    return this.data.cues.filter((cue) => changeOf(cue).kind === 'check');
  }

  /** Whether the file was written again since it was opened, for example by a new export. */
  isFrom(bytes: Uint8Array): boolean {
    return Buffer.from(this.bytes).equals(bytes);
  }

  /** What to look at before the text as it is now goes into a video. */
  get problems(): Problems {
    return findProblems(this.data.cues, this.data.document.format);
  }

  /** The output file, checked by reading it back. */
  serialize(
    version: Version = 'current',
    format: SaveFormat = this.data.document.format,
    frame: VideoFrame = DEFAULT_FRAME,
  ): { content: string; lines: number; warnings: SaveWarning[] } {
    const { document, cues } = this.data;
    if (!versionsOf(cues).includes(version))
      throw new Error(
        version === 'unproofread'
          ? 'Nothing was written: there is no translation that was proofread.'
          : 'Nothing was written: nothing is translated yet, so there is only the current text.',
      );
    if (!formatsFor(document.format).includes(format))
      throw new Error('Nothing was written: only ASS and SSA files can be saved as ASS.');
    const textOf = (cue: Cue) => versionText(cue, version);
    if (isHandoff(format)) {
      // As SRT, the lines are in the order of time and without what only VTT or ASS can say.
      const plain = serializeSubtitleFile(document, cues, textOf, 'srt');
      const written = parseSubtitleFile('plain.srt', plain).cues;
      const kept = cues.filter((cue) => !cue.deleted).sort((a, b) => seconds(a.start) - seconds(b.start));
      if (!hasTimesOf(written, kept)) throw timesDiffer();
      const lines = written
        .map((cue) => ({ start: seconds(cue.start), end: seconds(cue.end), text: withoutMarkup(cue.source) }))
        .filter(({ text }) => text !== '');
      const name = versionName(document.fileName, cues, version);
      const content = format === 'fcpxml' ? toFcpxml(lines, name, frame) : toAfterEffects(lines);
      return { content, lines: lines.length, warnings: [] };
    }
    const content = serializeSubtitleFile(document, cues, textOf, format);
    const kept = cues.filter((cue) => !cue.deleted);
    // A file keeps the order of its lines. ASS events may be in any order, and other formats get them by time.
    if (format !== document.format) kept.sort((a, b) => seconds(a.start) - seconds(b.start));

    const written = parseSubtitleFile(`check.${format}`, content).cues;
    if (!hasTimesOf(written, kept)) throw timesDiffer();

    // Another format has no styles at all, which the user knows when choosing it.
    const lineIds = format === 'ass' ? this.linesLosingTags(textOf) : [];
    return { content, lines: kept.length, warnings: lineIds.length > 0 ? [{ code: 'styleTagsLost', lineIds }] : [] };
  }

  private linesLosingTags(textOf: (cue: Cue) => string): number[] {
    const { document, cues } = this.data;
    const original = document.originalContent.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
    return cues
      .filter((cue) => {
        const line = original[cue.format?.assLineIndex ?? -1];
        if (!line || cue.deleted || textOf(cue) === cue.source) return false;
        const raw = textColumn(line, cue.source);
        return tagsIn(replaceAssText(raw, textOf(cue))) !== tagsIn(raw);
      })
      .map((cue) => cue.id);
  }
}

/** What was asked about the line is about the text of the task before. */
const begun = ({ check: _asked, ...cue }: ReviewCue, mode: ProcessingMode): Cue => beginAnew(cue, mode);

/** Whether a file that was read back has exactly the times of the lines, and no line more. */
const hasTimesOf = (written: Cue[], kept: Cue[]) =>
  written.length === kept.length &&
  written.every((cue, index) => cue.start === kept[index].start && cue.end === kept[index].end);

const timesDiffer = () =>
  new UserError('timingChanged', 'The output does not match the original timing, so nothing was written.');

/** Whether the same lines are shown at the same times, in the same order. */
const isSameTimeline = (before: ReviewCue[], after: ReviewCue[]) =>
  before.length === after.length &&
  before.every((cue, index) => {
    const other = after[index];
    if (cue === other) return true;
    const isSameSpan = cue.id === other.id && cue.start === other.start && cue.end === other.end;
    return isSameSpan && cue.fileTimes?.start === other.fileTimes?.start && cue.fileTimes?.end === other.fileTimes?.end;
  });

/** Puts a line after those that start no later than it does. */
export function placed(cues: Cue[], cue: Cue): Cue[] {
  const index = cues.findIndex((item) => seconds(item.start) > seconds(cue.start));
  const at = index === -1 ? cues.length : index;
  return [...cues.slice(0, at), cue, ...cues.slice(at)];
}

/**
 * Puts a line with new times in its place. It moves only when it has passed a line beside it. ASS events may be in any
 * order, and a file that is not in the order of time, such as one language after the other, keeps its own.
 */
export function inOrder(cues: Cue[], changed: Cue, format: SubtitleFormat): Cue[] {
  const isSorted = (list: Cue[]) =>
    list.every((cue, index) => index === 0 || seconds(list[index - 1].start) <= seconds(cue.start));
  const inPlace = cues.map((cue) => (cue.id === changed.id ? changed : cue));
  const others = cues.filter((cue) => cue.id !== changed.id);
  return format === 'ass' || isSorted(inPlace) || !isSorted(others) ? inPlace : placed(others, changed);
}

/** A new result replaces what was asked about the previous one. */
const withCheck = (cue: ReviewCue, check?: Check): ReviewCue => (check || cue.check ? { ...cue, check } : cue);

const tagsIn = (text: string) => (text.match(/\{[^}]*\}/g) ?? []).join('');

/** The raw text column of a Dialogue line: the shortest comma-separated tail that reads as `text`. */
function textColumn(line: string, text: string): string {
  const parts = line.split(',');
  for (let count = 1; count <= parts.length; count++) {
    const tail = parts.slice(-count).join(',');
    if (stripAssText(tail.trimEnd()) === text.trimEnd()) return tail;
  }
  return '';
}
