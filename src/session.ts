import type { ContextInfo } from '../types';
import { createInitialContext } from '../features/session/initialContext';
import { needsNoProcessing } from '../domain/subtitle/skip';
import { decodeSubtitleBytes } from '../domain/subtitle/encoding';
import { parseSubtitleFile, serializeSubtitleFile } from '../domain/subtitle/formats';
import { replaceAssText, stripAssText } from '../domain/subtitle/formats/ass';
import { postProcessPunctuation } from '../domain/subtitle/punctuation';
import type { Cue, SubtitleDocument } from '../domain/subtitle/model';
import type { SaveWarning } from './messages';
import { changeOf, type Check, type ReviewCue } from './changes';
import {
  applyResults,
  currentText,
  editCue,
  isModified,
  prepareRun,
  setDeleted,
  settleRun,
  switchMode,
} from '../domain/subtitle/cueOps';

const BATCH_LINES = 60;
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
  lines: Line[];
  /** Neighbouring lines: finished text before the batch, source text after it. */
  before: string[];
  after: string[];
}

export interface RunRequest extends Partial<Omit<ContextInfo, 'processingMode'>> {
  processingMode: ContextInfo['processingMode'];
  lineIds?: number[];
}

/** Settings of the last run, as the editor shows them. */
export interface RunContext extends ContextInfo {
  /** Set when the run was limited to some lines. */
  lineCount?: number;
}

/** The open file and the work on it: what drafts keep and editors show. */
export interface SessionData {
  document: Omit<SubtitleDocument, 'cues'>;
  cues: Cue[];
  context: RunContext;
}

/** Changes made in the editor since its last sync. */
export interface SessionPatch {
  cues?: Cue[];
  selectedIds?: number[];
}

/** One open subtitle file. Holds the state shared by the AI client and the editor; does no I/O. */
export class CaptionSession {
  data: SessionData;
  /** Lines of the current AI run that have no result yet. */
  private pending = new Set<number>();
  /** Of those, the lines the AI client has now. */
  batchIds: number[] = [];
  /** Lines as they were before the run, to go back to when it is stopped. */
  private beforeRun = new Map<number, Cue>();
  /** After a stop: the lines left over, as they are now and as the run had them. */
  private stopped = new Map<number, { left: Cue; queued: Cue }>();
  /** Lines selected in the editor, so that the user can say "the selected lines" in the chat. */
  selectedIds: number[] = [];

  constructor(
    readonly fileName: string,
    private readonly bytes: Uint8Array,
    restored?: SessionData,
  ) {
    this.data = restored
      ? { document: restored.document, cues: settleRun(restored.cues), context: restored.context }
      : this.parse();
  }

  private parse(): SessionData {
    const { cues, ...document } = parseSubtitleFile(this.fileName, decodeSubtitleBytes(this.bytes));
    if (cues.length === 0) throw new Error(`No subtitles found in ${this.fileName}. Supported: SRT, VTT, ASS, SSA.`);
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
    this.data = { ...this.data, cues: this.data.cues.map((cue) => changed.get(cue.id) ?? cue) };
  }

  get stoppedIds(): number[] {
    return [...this.stopped.keys()];
  }

  /** Ends the run. Finished lines stay; the others get back what they had. */
  stopRun() {
    if (this.pending.size === 0) return;
    this.stopped.clear();
    const cues = this.data.cues.map((cue) => {
      if (!this.pending.has(cue.id)) return cue;
      const before = this.beforeRun.get(cue.id)?.revision;
      const { mode, targetLanguage, edited } = cue.revision;
      // An earlier result comes back, unless it was in another language or the user has typed something since.
      const isSameTask = before?.mode === mode && before.targetLanguage === targetLanguage;
      const hadResult = before?.generated !== undefined || before?.edited !== undefined;
      const left: Cue =
        isSameTask && hadResult && edited === undefined ? { ...cue, revision: before } : settleRun([cue])[0];
      this.stopped.set(cue.id, { left, queued: cue });
      return left;
    });
    this.data = { ...this.data, cues };
    this.pending.clear();
    this.batchIds = [];
  }

  /** Goes on with the lines left over, except those the user has changed since. */
  continueRun() {
    const cues = this.data.cues.map((cue) => {
      const entry = this.stopped.get(cue.id);
      if (!entry) return cue;
      const { left, queued } = entry;
      const isTouched = cue.deleted !== left.deleted || currentText(cue) !== currentText(left);
      if (isTouched || cue.deleted) return cue;
      this.pending.add(cue.id);
      return { ...queued, revision: { ...queued.revision, status: 'queued' as const } };
    });
    this.data = { ...this.data, cues };
    this.stopped.clear();
  }

  startRun({ lineIds, processingMode, ...options }: RunRequest) {
    const unknown = lineIds?.filter((id) => !this.data.cues.some((cue) => cue.id === id)) ?? [];
    if (unknown.length > 0) throw new Error(`Unknown line ids: ${unknown.join(', ')}`);

    const context: RunContext = { ...this.data.context, ...options, processingMode, lineCount: lineIds?.length };
    const prepared = prepareRun(
      this.data.cues.map((cue) => switchMode(cue, processingMode)),
      { mode: processingMode, targetLanguage: context.targetLanguage, selectedIds: new Set(lineIds) },
    );

    const queued = new Set(prepared.queuedIds);
    const trivial = new Map<number, string>();
    for (const cue of prepared.cues) {
      if (queued.has(cue.id) && needsNoProcessing(cue.revision.input, processingMode))
        trivial.set(cue.id, cue.revision.input);
    }
    this.stopped.clear();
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

    const lines: Line[] = [];
    let chars = 0;
    let end = start;
    for (; end < cues.length && lines.length < BATCH_LINES; end++) {
      const cue = cues[end];
      if (!this.pending.has(cue.id)) continue;
      chars += cue.revision.input.length;
      if (lines.length > 0 && chars > BATCH_CHARS) break;
      lines.push({ id: cue.id, text: cue.revision.input });
    }
    this.batchIds = lines.map((line) => line.id);
    return {
      lines,
      before: cues.slice(Math.max(0, start - CONTEXT_LINES), start).map(currentText),
      after: cues.slice(end, end + CONTEXT_LINES).map((cue) => cue.revision.input),
    };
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

  cuesById(ids: Iterable<number>): Cue[] {
    const wanted = new Set(ids);
    return this.data.cues.filter((cue) => wanted.has(cue.id));
  }

  get changedCount(): number {
    return this.data.cues.filter((cue) => cue.deleted || currentText(cue) !== cue.source || isModified(cue)).length;
  }

  /** Lines waiting for the user's decision. */
  get toCheck(): Cue[] {
    return this.data.cues.filter((cue) => changeOf(cue).kind === 'check');
  }

  /** The output file, checked by reading it back. */
  serialize(): { content: string; lines: number; warnings: SaveWarning[] } {
    const { document, cues } = this.data;
    const content = serializeSubtitleFile(document, cues, currentText);
    const kept = cues.filter((cue) => !cue.deleted);

    const written = parseSubtitleFile(`check.${document.format}`, content).cues;
    const sameTiming =
      written.length === kept.length &&
      written.every((cue, index) => cue.start === kept[index].start && cue.end === kept[index].end);
    if (!sameTiming) throw new Error('The output does not match the original timing, so nothing was written.');

    const lineIds = this.linesLosingTags();
    return { content, lines: kept.length, warnings: lineIds.length > 0 ? [{ code: 'styleTagsLost', lineIds }] : [] };
  }

  private linesLosingTags(): number[] {
    const { document, cues } = this.data;
    if (document.format !== 'ass') return [];
    const original = document.originalContent.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
    return cues
      .filter((cue) => {
        const line = original[cue.format?.assLineIndex ?? -1];
        if (!line || cue.deleted || currentText(cue) === cue.source) return false;
        const raw = textColumn(line, cue.source);
        return tagsIn(replaceAssText(raw, currentText(cue))) !== tagsIn(raw);
      })
      .map((cue) => cue.id);
  }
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
