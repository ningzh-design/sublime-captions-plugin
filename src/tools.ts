import { spawn } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ContextInfo } from '../types';
import { TRANSLATION_LANGUAGES } from '../shared/languages';
import { currentText } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { rulesFor } from './rules';
import { CHANGE_KINDS, changeOf, countChanges } from './changes';
import { lastEnd } from './length';
import type { Batch, Result } from './session';
import type { Studio } from './studio';

const MAX_LISTED_LINES = 200;

// Not a separate language code in the editor: Chinese with a Traditional UI means Traditional Chinese.
const TRADITIONAL = 'zh-Hant';
const languageCodes: string[] = [...TRANSLATION_LANGUAGES.map(({ code }) => code), TRADITIONAL];

const lineIds = z.array(z.number().int()).min(1);

const check = z
  .object({
    reason: z.string().max(200).describe("What is unclear, in one short sentence in the user's language"),
    options: z
      .array(z.string())
      .max(3)
      .optional()
      .describe(
        'Complete readings of this line that the speaker may have said or meant, best first. No rewrites or changes of tone.',
      ),
  })
  .describe(
    'Only when it is unclear what was said or meant: marks the line for the user in the editor. Not for style or tone.',
  );

const LENGTH_NOTES = {
  fits: 'fits the subtitles',
  long: 'much longer than the subtitles, probably the raw footage: lines would play at the wrong place',
  short: 'shorter than the subtitles, probably another cut: lines would play at the wrong place',
  unknown: 'could not be read',
};

/** What to settle with the user before a run on a file they opened in the editor. Also for clients without the skill. */
const ASK = [
  "Ask in the user's language, with selectable options if you have a tool for that. Start no run before the answer.",
  'First: proofread, translate, or only edit by hand.',
  'Proofread: punctuation (keep, remove at line ends, remove all), filler words and repetitions (remove, keep), profanity (keep, soften).',
  'Translate: target language, style (natural, faithful, localized), punctuation.',
  'If the sample shows names or terms you cannot resolve, ask about them too.',
  'If changedLines is not 0, this is unfinished work from earlier: offer to go on with it, or to start over (open_subtitles with fresh). Lines that are done are not processed again.',
];

const reply = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });

const describeLine = (cue: Cue) => ({
  id: cue.id,
  time: `${cue.start} --> ${cue.end}`,
  source: cue.source,
  ...(currentText(cue) !== cue.source && { text: currentText(cue) }),
  ...(cue.revision.edited !== undefined && { userEdited: true }),
  ...(cue.deleted && { deleted: true }),
  ...(changeOf(cue).kinds.length > 0 && { marks: changeOf(cue).kinds }),
});

function openInBrowser(url: string) {
  const [command, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  const child = spawn(command as string, args as string[], { stdio: 'ignore', detached: true });
  child.on('error', () => {});
  child.unref();
}

const stoppedNote = (left: number) =>
  `The user pressed Stop in the editor with ${left} lines left. Do not start them again. Say briefly how far you got ` +
  'and that Continue in the editor or a word in the chat goes on.';

export function createMcpServer(
  studio: Studio,
  editorUrl: () => Promise<string>,
  watchCommand: string,
  version: string,
) {
  const server = new McpServer({ name: 'captions', version });

  const work = (context: ContextInfo, batch: Batch) => ({
    rules: rulesFor(context),
    notes: context.userContext,
    ...batch,
  });
  const runBatch = () => {
    const batch = studio.nextBatch();
    return batch && work(studio.open.session.data.context, batch);
  };

  server.registerTool(
    'open_subtitles',
    {
      title: 'Open subtitles',
      description:
        'Open a local SRT, VTT, ASS or SSA file. Unsaved work on the same file is restored unless fresh is true. A video or audio file with the same name in the same folder is linked if its length fits. Otherwise videoCandidates lists the recordings in the folder. Returns a summary and the first lines.',
      inputSchema: {
        path: z.string().describe('Absolute path of the subtitle file'),
        fresh: z.boolean().optional().describe('Discard unsaved work from an earlier session. Ask the user first.'),
      },
    },
    async ({ path, fresh = false }) => {
      const { file, session, resumed, media, candidates } = await studio.openFile(path, fresh);
      const { cues, document } = session.data;
      return reply({
        file,
        format: document.format,
        lines: cues.length,
        characters: cues.reduce((sum, cue) => sum + cue.source.length, 0),
        resumedUnsavedWork: resumed,
        changedLines: session.changedCount,
        video: media ?? null,
        ...(candidates.length > 0 && {
          videoCandidates: candidates.map(({ path, duration, length }) => ({
            path,
            ...(duration !== undefined && { seconds: Math.round(duration) }),
            length: LENGTH_NOTES[length],
          })),
          subtitlesEndAtSecond: Math.round(lastEnd(cues)),
        }),
        sample: cues.slice(0, 8).map(describeLine),
      });
    },
  );

  server.registerTool(
    'link_video',
    {
      title: 'Link a video',
      description:
        'Link the local video or audio file that belongs to the open subtitles, so the user can hear and see each line in the editor. The file is only played on this computer. You do not get its sound or picture.',
      inputSchema: { path: z.string().describe('Absolute path of the video or audio file') },
    },
    async ({ path }) => {
      studio.requireTakenOver();
      const { file, length } = await studio.attachMedia(path);
      return reply({ video: file, length: LENGTH_NOTES[length] });
    },
  );

  server.registerTool(
    'start_run',
    {
      title: 'Start proofreading or translating',
      description:
        'Start processing the open file. You do the language work: this returns the first batch with rules; answer with submit_lines, which returns the next batch, until none is left. Without line_ids, lines the user edited are kept.',
      inputSchema: {
        mode: z.enum(['proofread', 'translate']),
        target_language: z
          .enum(languageCodes)
          .optional()
          .describe('Required for translate. zh-Hant is Traditional Chinese.'),
        source_language: z.enum(['auto', ...languageCodes]).optional(),
        notes: z.string().max(20_000).optional().describe('Topic, names, terminology and wishes from the user'),
        style: z.enum(['faithful', 'natural', 'localized']).optional().describe('Translation style, default natural'),
        punctuation: z.enum(['keep', 'remove-trailing', 'remove-all']).optional(),
        keep_fillers: z.boolean().optional(),
        keep_stutters: z.boolean().optional(),
        keep_profanity: z.boolean().optional(),
        line_ids: lineIds.optional().describe('Only redo these lines, including ones the user edited'),
      },
    },
    (input) => {
      studio.requireTakenOver();
      const translate = input.mode === 'translate';
      if (translate && !input.target_language) throw new Error('target_language is required for translate.');
      const code = (language: string) => (language === TRADITIONAL ? 'zh' : language);
      const options: Partial<ContextInfo> = {
        userContext: input.notes,
        translationStyleLevel: input.style && { faithful: 1, natural: 2, localized: 3 }[input.style],
        punctuationMode: input.punctuation,
        keepFillers: input.keep_fillers,
        keepStutters: input.keep_stutters,
        keepProfanity: input.keep_profanity,
        sourceLanguage: input.source_language && code(input.source_language),
        targetLanguage: translate ? code(input.target_language!) : undefined,
      };
      const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
      const result = studio.startRun({
        ...given,
        ...(translate && { uiLanguage: input.target_language === TRADITIONAL ? 'tw' : undefined }),
        processingMode: translate ? 'translate' : 'optimize',
        lineIds: input.line_ids,
      });
      return reply({ ...result, next: runBatch() });
    },
  );

  server.registerTool(
    'submit_lines',
    {
      title: 'Submit finished lines',
      description:
        'Submit results for lines from start_run or submit_lines. Results appear in the editor at once. Returns the next batch in next, or null when finished; then changes counts the lines per mark, as the editor shows them; a line can have several marks.',
      inputSchema: {
        lines: z.array(z.object({ id: z.number().int(), text: z.string(), check: check.optional() })).min(1),
      },
    },
    async ({ lines }) => {
      studio.requireTakenOver();
      const { session } = studio.open;
      const translating = session.data.context.processingMode === 'translate';
      const unique = new Map<number, Result>(lines.map((line) => [line.id, line]));
      const empty = translating ? [...unique.values()].filter((line) => !line.text.trim()).map((line) => line.id) : [];
      empty.forEach((id) => unique.delete(id));

      const accepted = new Set(studio.submit([...unique.values()]));
      const notWaiting = [...unique.keys()].filter((id) => !accepted.has(id));
      const next = runBatch();
      return reply({
        accepted: accepted.size,
        ...(empty.length > 0 && { rejectedEmpty: empty }),
        ...(notWaiting.length > 0 && {
          ignored: notWaiting,
          ignoredReason: 'Not waiting for a result: unknown, already done, or stopped by the user.',
        }),
        remainingInRun: session.remaining,
        ...(session.stoppedIds.length > 0 && { stoppedByUser: stoppedNote(session.stoppedIds.length) }),
        next,
        ...(!next && { changes: countChanges(session.data.cues) }),
      });
    },
  );

  server.registerTool(
    'continue_run',
    {
      title: 'Go on with a stopped run',
      description:
        'Go on with the lines left over after the user pressed Stop in the editor, with the same settings. Only when the user asks for it, in the chat or with Continue in the editor. Returns the next batch like start_run.',
      inputSchema: {},
    },
    () => {
      studio.requireTakenOver();
      studio.continueRun();
      return reply({ remainingInRun: studio.open.session.remaining, next: runBatch() });
    },
  );

  server.registerTool(
    'get_lines',
    {
      title: 'Read lines',
      description: `Read lines of the open file with the current text, including the user's edits. At most ${MAX_LISTED_LINES} per call.`,
      annotations: { readOnlyHint: true },
      inputSchema: {
        from: z.number().int().optional(),
        to: z.number().int().optional(),
        filter: z.enum(['all', 'changed', 'user_edited']).optional(),
        mark: z.enum(CHANGE_KINDS).optional().describe('Only lines with this mark in the editor'),
        search: z.string().optional().describe('Only lines whose source or current text contains this'),
      },
    },
    ({ from = 1, to = Infinity, filter = 'all', mark, search }) => {
      const query = search?.toLowerCase();
      const found = studio.open.session.data.cues.filter(
        (cue) =>
          cue.id >= from &&
          cue.id <= to &&
          (filter !== 'changed' || cue.deleted || currentText(cue) !== cue.source) &&
          (filter !== 'user_edited' || cue.revision.edited !== undefined) &&
          (!mark || changeOf(cue).kinds.includes(mark)) &&
          (!query || `${cue.source}\n${currentText(cue)}`.toLowerCase().includes(query)),
      );
      const lines = found.slice(0, MAX_LISTED_LINES).map(describeLine);
      return reply({
        total: found.length,
        ...(found.length > lines.length && { nextFrom: found[lines.length].id }),
        lines,
      });
    },
  );

  server.registerTool(
    'edit_lines',
    {
      title: 'Edit lines',
      description:
        'Change or delete specific lines when the user asks for it in the chat. Replaces their current text, including user edits. Send only check to mark a line for the user without changing it.',
      inputSchema: {
        edits: z
          .array(
            z.object({
              id: z.number().int(),
              text: z.string().optional(),
              deleted: z.boolean().optional(),
              check: check.optional(),
            }),
          )
          .min(1),
      },
    },
    ({ edits }) => {
      studio.requireTakenOver();
      studio.edit(edits);
      return reply({ lines: studio.open.session.cuesById(edits.map((edit) => edit.id)).map(describeLine) });
    },
  );

  server.registerTool(
    'open_editor',
    {
      title: 'Open the editor',
      description:
        'Open the subtitle editor in the browser, where changes are marked by kind and the user decides, edits and saves. The user can also open other subtitle files there; it works without an open file. If you can run a command in the background and are told when it ends, run the returned watch command that way, once: it ends when the user opens a file, and after that you run it again. Do not wait for them: finish your turn, and call get_editor_state when they write again.',
      inputSchema: {
        launch: z
          .boolean()
          .optional()
          .describe(
            'Open the default browser (default true). Use false to open the returned URL in a built-in browser.',
          ),
      },
    },
    async ({ launch = true }) => {
      const url = await editorUrl();
      if (launch) openInBrowser(url);
      return reply({ url, launched: launch, watch: watchCommand });
    },
  );

  server.registerTool(
    'get_editor_state',
    {
      title: 'See what the user did in the editor',
      description:
        'The open file, the lines selected in the editor, lines the user changed, lines still waiting for their decision, and whether the result is saved. Call it before acting on a message sent after the editor was opened, above all when the user says "selected", "these lines" or "done".',
      annotations: { readOnlyHint: true },
      inputSchema: {},
    },
    () => {
      if (!studio.isFileOpen) return reply({ editorOpen: studio.editorOpen, file: null });
      const isNew = studio.handover !== 'none';
      const continueAsked = studio.resuming !== null;
      studio.takeOver();
      const { source, session, saved, media } = studio.open;
      const { cues, document } = session.data;
      const idsOf = (found: Cue[]) => found.map((cue) => cue.id);
      return reply({
        editorOpen: studio.editorOpen,
        file: source,
        format: document.format,
        lines: cues.length,
        ...(isNew && {
          openedByUser: 'The user opened this file in the editor and has not said yet what to do with it.',
          ask: ASK,
          changedLines: session.changedCount,
          sample: cues.slice(0, 20).map(describeLine),
        }),
        ...(session.stoppedIds.length > 0 && { stoppedByUser: stoppedNote(session.stoppedIds.length) }),
        ...(continueAsked && { continueAsked: 'The user pressed Continue in the editor: call continue_run.' }),
        video: media?.path ?? null,
        selectedIds: session.selectedIds,
        selected: session.cuesById(session.selectedIds).slice(0, MAX_LISTED_LINES).map(describeLine),
        waitingForDecision: idsOf(session.toCheck),
        userEdited: idsOf(cues.filter((cue) => cue.revision.edited !== undefined)),
        deleted: idsOf(cues.filter((cue) => cue.deleted)),
        ...(saved && { savedTo: saved.path }),
        unsavedChanges: studio.saveState === 'unsaved',
      });
    },
  );

  server.registerTool(
    'save_subtitles',
    {
      title: 'Save subtitles',
      description:
        'Write the result as a new file in the original format, next to the source by default. The original is never overwritten.',
      inputSchema: {
        path: z.string().optional().describe('Output path. Default: source name plus _proofread or the language code'),
        overwrite: z.boolean().optional().describe('Replace an existing file. Only after the user agreed.'),
      },
    },
    async ({ path, overwrite }) => {
      studio.requireTakenOver();
      const { session } = studio.open;
      const remaining = session.remaining + session.stoppedIds.length;
      const result = await studio.save(path, overwrite);
      const warnings = result.warnings.map(
        ({ lineIds }) => `Some inline ASS style tags were removed from changed lines: ${lineIds.join(', ')}`,
      );
      return reply({ ...result, warnings, ...(remaining > 0 && { unfinishedLines: remaining }) });
    },
  );

  return server;
}
