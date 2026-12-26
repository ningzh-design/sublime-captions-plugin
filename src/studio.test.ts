import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { ReviewCue } from './changes';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentText } from '../domain/subtitle/cueOps';
import { Inbox } from './inbox';
import * as locating from './locate';
import { placeOf, type ServerMessage, type View } from './messages';
import { Studio } from './studio';

const srt = (text: string) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n`;

const options = {
  processingMode: 'optimize',
  punctuationMode: 'keep',
  keepFillers: false,
  keepStutters: false,
  keepProfanity: true,
  targetLanguage: 'en',
  uiLanguage: 'zh',
  translationStyleLevel: 2,
  redo: false,
} as const;

const { redo: _, ...runOptions } = options;

async function setUp() {
  const folder = mkdtempSync(path.join(tmpdir(), 'captions-'));
  const data = path.join(folder, 'data');
  for (const name of ['a', 'b']) writeFileSync(path.join(folder, `${name}.srt`), srt(name));
  const inbox = new Inbox(path.join(data, 'inbox'));
  const studio = new Studio(data, inbox);
  await studio.openFile(path.join(folder, 'a.srt'), false);
  return { folder: path.dirname(studio.open.source), inbox, studio };
}

vi.mock('./locate', { spy: true });
afterEach(() => vi.restoreAllMocks());

describe('opening a file in the editor', () => {
  it('opens a file of the folder by name', async () => {
    const { folder, studio } = await setUp();
    await studio.openFromEditor('b.srt');
    expect(studio.open.source).toBe(path.join(folder, 'b.srt'));
    await expect(studio.openFromEditor('../a.srt')).rejects.toThrow();
  });

  it('says what a file would bring before it is opened, and changes nothing', async () => {
    const { studio } = await setUp();
    const check = (name: string) => studio.checkFromEditor(name, new TextEncoder().encode(srt(name[0])));
    const { id } = studio.open;
    expect(await check('a.srt')).toEqual({ isOpen: true, earlier: null });
    expect(await check('b.srt')).toEqual({ isOpen: false, earlier: null });
    studio.edit([{ id: 1, text: 'mine' }]);
    // Only the user has worked on it, not a run.
    const earlier = { isProcessed: false, done: 1, total: 1 };
    expect(await check('a.srt')).toMatchObject({ isOpen: true, earlier });
    expect(studio.open.id).toBe(id);
    await studio.openFromEditor('b.srt');
    expect(await check('a.srt')).toMatchObject({ isOpen: false, earlier });
    await expect(studio.checkFromEditor('c.srt', new TextEncoder().encode('nothing'))).rejects.toThrow();
    expect(studio.open.source).toMatch(/b\.srt$/);
  });

  it('starts over when told to, and takes that back until something is done with the file', async () => {
    const { studio } = await setUp();
    const text = () => currentText(studio.open.session.data.cues[0]);
    const canUndo = () => {
      let last: boolean | undefined;
      const listen = (message: ServerMessage) => {
        if (message.type === 'session') last = message.canUndoRestart;
      };
      studio.connect('tab', listen)();
      return last;
    };
    studio.edit([{ id: 1, text: 'mine' }]);
    const { start, end } = studio.open.session.data.cues[0];
    studio.changeTimes(studio.open.id, { id: 1, start, end: end.replace(/\d$/, '5') });
    const { path: saved } = await studio.save({});
    const before = studio.open.session.data.cues;

    await studio.openFromEditor('a.srt');
    expect([text(), canUndo()]).toEqual(['mine', false]);
    await studio.openFromEditor('a.srt', undefined, 'restart');
    expect(studio.open.session.data.cues[0]).toMatchObject({ source: 'a', start, end });
    expect([text(), canUndo()]).toEqual(['a', true]);
    await expect(studio.undoRestart('other')).rejects.toThrow();
    await studio.undoRestart(studio.open.id);
    expect(studio.open.session.data.cues).toEqual(before);
    expect(canUndo()).toBe(false);
    // What was saved from this work is still its own.
    expect((await studio.save({})).path).toBe(saved);

    await studio.openFromEditor('a.srt', undefined, 'restart');
    studio.edit([{ id: 1, text: 'new' }]);
    expect(canUndo()).toBe(false);
    await studio.undoRestart(studio.open.id);
    expect(text()).toBe('new');
  });

  it('starts over without the work on an earlier export, and brings that back too', async () => {
    const { studio } = await setUp();
    const encode = (text: string) => new TextEncoder().encode(text);
    await studio.openFromEditor('talk.srt', encode(srt('talk')));
    studio.edit([{ id: 1, text: 'TALK' }]);
    const again = encode(srt('talk') + '\n');
    expect(await studio.checkFromEditor('talk.srt', again)).toMatchObject({ isOpen: false, earlier: { done: 1 } });
    await studio.openFromEditor('talk.srt', again, 'restart');
    expect(studio.open.carried).toBeUndefined();
    expect(studio.open.session.changedCount).toBe(0);
    await studio.undoRestart(studio.open.id);
    expect(currentText(studio.open.session.data.cues[0])).toBe('TALK');
  });

  it('keeps the AI client’s old work out of the new file and does not wake it', async () => {
    const { inbox, studio } = await setUp();
    studio.startRun({ processingMode: 'optimize' });
    await studio.openFromEditor('b.srt');
    expect(existsSync(inbox.file)).toBe(false);
    expect(() => studio.requireTakenOver()).toThrow(/b\.srt/);

    studio.takeOver();
    expect(() => studio.requireTakenOver()).not.toThrow();
    expect(studio.handover).toBe('seen');
    studio.startRun({ processingMode: 'optimize' });
    expect(studio.handover).toBe('none');
  });

  it('starts or only saves as the form in the chat says, and does neither when it is closed or no longer needed', async () => {
    const { studio } = await setUp();
    const { id } = studio.open;
    const form = {
      language: '简体中文',
      message: '',
      instructions: { title: '', description: '' },
      then: { title: '', start: 'Save and start', save: 'Save only' },
    };
    expect(await studio.askThenStart(id, options, form)).toEqual({ unavailable: true });

    const ask = vi.fn<NonNullable<typeof studio.chatForm>['ask']>();
    studio.chatForm = { isAvailable: () => true, ask };
    // Closed before anyone could have seen it.
    ask.mockResolvedValueOnce(null);
    expect(await studio.askThenStart(id, options, form)).toEqual({ unavailable: true });
    expect(studio.open.session.remaining).toBe(0);

    ask.mockResolvedValueOnce({ wishes: 'casual', start: false });
    expect(await studio.askThenStart(id, options, form)).toEqual({ saved: true });
    expect(studio.open.session.data.context.wishes).toBe('casual');
    expect(studio.open.session.remaining).toBe(0);

    let submit = (_: { terms: string; start: boolean }) => {};
    ask.mockImplementation(() => new Promise((resolve) => (submit = resolve)));
    const first = studio.askThenStart(id, options, form);
    const second = studio.askThenStart(id, options, form);
    expect(ask.mock.calls[2][2].aborted).toBe(true);
    submit({ terms: 'Li', start: true });
    expect(await second).toEqual({ queued: 1 });
    expect(studio.open.session.data.context.userContext).toBe('Li');
    expect(ask.mock.calls[3][2].aborted).toBe(false);
    void first;

    // Asked for with a selection, the start is only for these lines, also when they are done.
    studio.nextBatch();
    studio.submit([{ id: 1, text: 'A' }]);
    ask.mockReset().mockResolvedValue({ wishes: 'casual', start: true });
    expect(await studio.askThenStart(id, options, form)).toEqual({ queued: 0 });
    expect(await studio.askThenStart(id, { ...options, lineIds: [1] }, form)).toEqual({ queued: 1 });
    expect(studio.open.session.data.context.lineCount).toBe(1);
  });

  it('has the AI client ask in the chat when it listens, and starts with its answers or only keeps them', async () => {
    const { inbox, studio } = await setUp();
    const { id } = studio.open;
    const form = {
      language: '简体中文',
      message: '',
      instructions: { title: '', description: '' },
      then: { title: '', start: 'Save and start', save: 'Save only' },
    };
    const ask = vi.fn<NonNullable<typeof studio.chatForm>['ask']>();
    studio.chatForm = { isAvailable: () => true, ask };
    mkdirSync(path.dirname(inbox.file), { recursive: true });
    writeFileSync(`${inbox.file}.watch`, String(process.pid));

    expect(await studio.askThenStart(id, options, form)).toEqual({ asked: true });
    expect(ask).not.toHaveBeenCalled();
    expect(readFileSync(inbox.file, 'utf8')).toContain('"Save and start", "Save only"');
    expect(readFileSync(inbox.file, 'utf8')).toContain('in 简体中文');
    expect(studio.open.session.remaining).toBe(0);
    expect(studio.startAsked).toBe(true);
    // Once the AI client has heard, it can listen again, also when the user never answers.
    studio.startAskHeard();
    expect(readFileSync(inbox.file, 'utf8')).toBe('');
    expect(studio.startAsked).toBe(true);

    studio.continueRun({ terms: 'Li' });
    expect(studio.startAsked).toBe(false);
    expect(studio.isStarting).toBe(true);
    expect(studio.open.session.remaining).toBe(1);
    expect(studio.open.session.data.context.userContext).toBe('Li');

    // The arrow in the editor starts without the answers.
    studio.controlRun(id, 'stop');
    studio.nextBatch();
    // "Save only": the answers are kept, and nothing waits to start any more.
    expect(await studio.askThenStart(id, { ...options, redo: true }, form)).toEqual({ asked: true });
    studio.setNotes({ wishes: 'casual' });
    expect(studio.startAsked).toBe(false);
    expect(studio.open.session.data.context.wishes).toBe('casual');
    expect(studio.open.session.remaining).toBe(0);
    expect(await studio.askThenStart(id, { ...options, redo: true }, form)).toEqual({ asked: true });
    studio.startFromEditor(id, { ...options, redo: true });
    expect(studio.startAsked).toBe(false);
  });

  it('restores unsaved work, and forgets it for good after a fresh open', async () => {
    const { studio } = await setUp();
    const { source } = studio.open;
    studio.edit([{ id: 1, text: 'changed' }]);
    expect((await studio.openFile(source, false)).resumed).toBe(true);
    expect((await studio.openFile(source, true)).resumed).toBe(false);
    expect((await studio.openFile(source, false)).resumed).toBe(false);
  });

  it('lets the user start a run, which the AI client takes with continue_run', async () => {
    const { inbox, studio } = await setUp();
    vi.spyOn(inbox, 'isWatched', 'get').mockReturnValue(true);
    await studio.openFromEditor('b.srt');
    const { id } = studio.open;
    expect(studio.startFromEditor(id, { ...options, punctuationMode: 'remove-all' })).toEqual({ queued: 1 });
    expect(studio.resuming).toBe('told');
    expect(readFileSync(inbox.file, 'utf8')).toMatch(/b\.srt.*continue_run/);
    expect(() => studio.startFromEditor(id, options)).toThrow(/in progress/);
    // Work on the previous file.
    expect(() => studio.submit([{ id: 1, text: 'late' }])).toThrow(/continue_run/);

    studio.continueRun();
    expect(studio.nextBatch()?.lines).toEqual([{ id: 1, text: 'b' }]);
    expect(readFileSync(inbox.file, 'utf8')).toBe('');
    expect(studio.open.session.data.context.punctuationMode).toBe('remove-all');
    expect(studio.submit([{ id: 1, text: 'B' }])).toEqual([1]);
  });

  it('starts a run on the lines selected in the editor, also when they are done', async () => {
    const { inbox, studio } = await setUp();
    const { id } = studio.open;
    studio.startRun({ processingMode: 'optimize' });
    studio.nextBatch();
    studio.submit([{ id: 1, text: 'A' }]);
    expect(studio.startFromEditor(id, options)).toEqual({ queued: 0 });
    expect(studio.startFromEditor(id, { ...options, lineIds: [1] })).toEqual({ queued: 1 });
    expect(readFileSync(inbox.file, 'utf8')).toMatch(/selected lines of "a\.srt".*only these.*continue_run/);
    expect(() => studio.startFromEditor(id, { ...options, lineIds: [1] })).toThrow(/in progress/);
    studio.continueRun();
    // From the text as it is now.
    expect(studio.nextBatch()?.lines).toEqual([{ id: 1, text: 'A' }]);
  });

  it('fills in from the start menu what the user did not say in the chat', async () => {
    const { studio } = await setUp();
    studio.connect('tab', () => {});
    const chosen = { ...runOptions, punctuationMode: 'remove-all' } as const;
    studio.setView('tab', studio.open.id, { runOptions: chosen } as unknown as View);
    studio.setNotes({ terms: 'SubLime', wishes: 'formal' });
    studio.startRun({ processingMode: 'optimize', keepFillers: true, userContext: '林晓雨', wishes: 'casual' });
    expect(studio.open.session.data.context).toMatchObject({
      punctuationMode: 'remove-all',
      keepFillers: true,
      userContext: 'SubLime\n林晓雨',
      wishes: 'casual',
    });
    // Wishes for a few lines must not drop the rest of the run.
    expect(() => studio.startRun({ processingMode: 'optimize', lineIds: [1] })).toThrow(/edit_lines/);
    expect(studio.open.session.remaining).toBe(1);

    await studio.openFromEditor('b.srt');
    expect(studio.panel).toBeNull();
  });

  it('takes a start back when the user presses Stop before the AI client has begun', async () => {
    const { inbox, studio } = await setUp();
    const { id } = studio.open;
    studio.startFromEditor(id, options);
    studio.controlRun(id, 'stop');
    expect(readFileSync(inbox.file, 'utf8')).toBe('');
    expect(studio.resuming).toBeNull();
    expect(studio.submit([{ id: 1, text: 'late' }])).toEqual([]);
  });

  it('tells editors which lines the AI client has now', async () => {
    const { studio } = await setUp();
    const messages: ServerMessage[] = [];
    studio.startRun({ processingMode: 'optimize' });
    studio.connect('tab', (message) => messages.push(message));
    studio.nextBatch();
    expect(messages.at(-1)).toMatchObject({ type: 'activity', activity: { lineIds: [1] } });
    studio.submit([{ id: 1, text: 'A' }]);
    studio.nextBatch();
    expect(messages.at(-1)).toMatchObject({ type: 'activity', activity: { lineIds: [] } });
  });

  it('tells the AI client that the user wants to go on after a stop', async () => {
    const { inbox, studio } = await setUp();
    studio.startRun({ processingMode: 'optimize' });
    studio.nextBatch();
    studio.controlRun(studio.open.id, 'stop');
    expect(studio.nextBatch()).toBeNull();
    studio.controlRun(studio.open.id, 'continue');
    expect(studio.resuming).toBe('unheard');
    expect(readFileSync(inbox.file, 'utf8')).toContain('continue_run');
    studio.continueRun();
    expect(studio.nextBatch()?.lines).toHaveLength(1);
    expect(studio.resuming).toBeNull();
    expect(readFileSync(inbox.file, 'utf8')).toBe('');
  });

  it('finds the original of a file from the browser, or keeps a copy', async () => {
    const { folder, studio } = await setUp();
    const bytes = (text: string) => new TextEncoder().encode(srt(text));
    await studio.openFromEditor('b.srt', bytes('b'));
    expect(studio.open.source).toBe(path.join(folder, 'b.srt'));

    await studio.openFromEditor('b.srt', bytes('another b'));
    expect(studio.open.source).toContain(`${path.sep}imports${path.sep}`);
    expect(studio.open.outputDirectory).not.toBe(path.dirname(studio.open.source));
    expect(readFileSync(path.join(folder, 'b.srt'), 'utf8')).toBe(srt('b'));
    await expect(studio.openFromEditor('../evil.srt', bytes('x'))).rejects.toThrow();
    expect(existsSync(path.join(folder, 'evil.srt'))).toBe(false);
  });

  it('links the video beside the original of a file from the browser', async () => {
    const { folder, studio } = await setUp();
    const [without, beside] = ['without', 'beside'].map((name) => path.join(folder, name));
    for (const place of [without, beside]) mkdirSync(place);
    writeFileSync(path.join(beside, 'talk.webm'), 'x');
    writeFileSync(path.join(beside, 'other.webm'), 'x');
    vi.spyOn(locating, 'findPlaces').mockImplementation(async function* () {
      yield path.join(without, 'talk.srt');
      yield path.join(beside, 'talk.srt');
    });
    const messages: ServerMessage[] = [];
    studio.connect('tab', (message) => messages.push(message));
    await studio.openFromEditor('talk.srt', new TextEncoder().encode(srt('talk')));
    await vi.waitFor(() => expect(messages.at(-1)).toMatchObject({ type: 'media', media: { name: 'talk.webm' } }));
    expect((await studio.mediaChoices()).map(({ name }) => name).sort()).toEqual(['other.webm', 'talk.webm']);
  });

  it('leaves a video alone that the user linked during the search', async () => {
    const { folder, studio } = await setUp();
    writeFileSync(path.join(folder, 'talk.webm'), 'x');
    writeFileSync(path.join(folder, 'mine.webm'), 'x');
    let goOn = () => {};
    const search = new Promise<void>((resolve) => (goOn = resolve));
    const ended = vi.fn();
    vi.spyOn(locating, 'findPlaces').mockImplementation(async function* () {
      try {
        await search;
        yield path.join(folder, 'talk.srt');
      } finally {
        ended();
      }
    });
    await studio.openFromEditor('talk.srt', new TextEncoder().encode(srt('talk')));
    await studio.attachMedia(path.join(folder, 'mine.webm'));
    goOn();
    await vi.waitFor(() => expect(ended).toHaveBeenCalled());
    expect(studio.open.media?.name).toBe('mine.webm');
  });
});

describe('moving the editor to another browser', () => {
  const view: View = {
    filter: 'changed',
    query: '',
    isFollowing: false,
    selectedIds: [1],
    editing: { id: 1, text: 'half' },
    top: { id: 1, offset: 4 },
    decisions: [],
    currentId: null,
    runOptions,
    video: null,
  };
  const tab = (studio: Studio, id: string, place: 'built-in' | 'external') => {
    const messages: ServerMessage[] = [];
    studio.connect(id, (message) => messages.push(message), place);
    return messages;
  };

  it('recognises the Claude app', () => {
    expect(placeOf('Mozilla/5.0 Claude/19.3 Chrome/156 Safari/537.36')).toBe('built-in');
    expect(placeOf('Mozilla/5.0 Chrome/156 Safari/537.36')).toBe('external');
  });

  it('recognises the built-in browser of any client by the link', () => {
    expect(placeOf('Mozilla/5.0 Chrome/156 Safari/537.36', '?in=built-in')).toBe('built-in');
    expect(placeOf('Mozilla/5.0 Chrome/156 Safari/537.36', '?client=a')).toBe('external');
  });

  const looks = (messages: ServerMessage[]) =>
    messages.flatMap((message) => (message.type === 'look' ? [message.look] : []));

  it('keeps the language when nobody has chosen one', async () => {
    const { studio } = await setUp();
    tab(studio, 'in', 'built-in');
    await studio.reportLook('in', {}, 'zh');
    await studio.move('in', 'external');
    const outside = tab(studio, 'out', 'external');
    expect(outside[0]).toEqual({ type: 'look', look: { lang: 'zh' } });
    // An old choice of the other browser does not change what the user was just looking at.
    await studio.reportLook('out', { lang: 'en', theme: 'dark' }, 'en');
    expect(looks(tab(studio, 'later', 'external'))).toEqual([{ lang: 'zh', theme: 'dark' }]);
  });

  it('takes a choice to the other tabs and to later sessions', async () => {
    const { folder, studio } = await setUp();
    const inside = tab(studio, 'in', 'built-in');
    await studio.reportLook('in', { theme: 'dark' }, 'en');
    await studio.move('in', 'external');
    const outside = tab(studio, 'out', 'external');
    await Promise.all([studio.changeLook('out', { lang: 'fr' }), studio.changeLook('out', { theme: 'light' })]);
    expect(looks(inside)).toEqual([{ lang: 'fr' }, { theme: 'light' }]);
    expect(looks(outside)).toEqual([{ lang: 'en', theme: 'dark' }]);

    const next = new Studio(path.join(folder, 'data'), new Inbox(path.join(folder, 'data', 'inbox')));
    await next.openFile(path.join(folder, 'a.srt'), false);
    expect(looks(tab(next, 'new', 'built-in'))).toEqual([{ lang: 'fr', theme: 'light' }]);
  });

  it('gives the new tab what the old one showed, and keeps the run', async () => {
    const { studio } = await setUp();
    studio.startRun({ processingMode: 'optimize' });
    studio.nextBatch();
    const inside = tab(studio, 'in', 'built-in');
    studio.setView('in', studio.open.id, view);
    expect(await studio.move('in', 'external')).toBe('opening');
    expect(inside.at(-1)).not.toMatchObject({ type: 'place' });

    const outside = tab(studio, 'out', 'external');
    expect(outside[0]).toEqual({ type: 'place', isActive: true, view });
    expect(outside[1]).toMatchObject({ type: 'session', activity: { lineIds: [1] } });
    expect(inside.at(-1)).toEqual({ type: 'place', isActive: false, view: null });
    expect(studio.submit([{ id: 1, text: 'done' }])).toEqual([1]);

    // The pane is still there, so nobody has to open it.
    expect(await studio.move('in', 'built-in')).toBe('moved');
    expect(inside.at(-1)).toMatchObject({ type: 'place', isActive: true });
    expect(studio.places.browser).toBe('built-in');
    expect(await studio.preferredPlace()).toBe('built-in');
  });

  it('asks the AI client to open its own browser, beside other messages', async () => {
    const { inbox, studio } = await setUp();
    tab(studio, 'out', 'external');
    await studio.openFromEditor('b.srt');
    expect(await studio.move('out', 'built-in')).toBe('unheard');
    expect(studio.places.wanted).toBe('built-in');
    studio.takeOver();
    expect(readFileSync(inbox.file, 'utf8')).toContain('open_editor');
    expect(await studio.expectIn('built-in', true)).toBe(false);
    expect(readFileSync(inbox.file, 'utf8')).toBe('');
  });

  it('takes along a video the user picked in another folder', async () => {
    const { folder, studio } = await setUp();
    const video = path.join(folder, 'elsewhere.mp4');
    writeFileSync(video, 'x');
    const picked = { name: 'talk.mp4', size: 1, sample: 'abc' };
    const search = vi.spyOn(locating, 'locate').mockResolvedValue(video);
    tab(studio, 'in', 'built-in');
    expect(await studio.chooseMedia('talk.mp4', picked)).toBe(true);
    expect(search).toHaveBeenCalledWith(picked);

    await studio.move('in', 'external');
    expect(tab(studio, 'out', 'external')[1]).toMatchObject({ type: 'session', media: { name: 'elsewhere.mp4' } });

    search.mockResolvedValue(undefined);
    expect(await studio.chooseMedia('talk.mp4', picked)).toBe(false);
  });

  it('does not show one file with the view of another', async () => {
    const { studio } = await setUp();
    tab(studio, 'in', 'built-in');
    studio.setView('in', studio.open.id, view);
    await studio.openFromEditor('b.srt');
    await studio.move('in', 'external');
    expect(tab(studio, 'out', 'external')[0]).toEqual({ type: 'place', isActive: true, view: null });
  });
});

describe('adding a line in the editor', () => {
  const line = (start: number, text = 'mine') => ({ start: `00:00:0${start},000`, end: `00:00:0${start},500`, text });
  const listen = (studio: Studio) => {
    const messages: ServerMessage[] = [];
    studio.connect('tab', (message) => messages.push(message));
    messages.length = 0;
    return messages;
  };
  const labelsOf = (cues: ReviewCue[]) => cues.map((cue) => cue.added?.label);

  it('tells editors the new line and the order of all lines, and that the file is not saved', async () => {
    const { studio } = await setUp();
    const messages = listen(studio);
    expect(studio.saveState).toBe('none');
    expect(studio.editAdded(studio.open.id, { line: line(3) })).toEqual({ id: 2 });
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      type: 'update',
      cues: [{ id: 2, start: '00:00:03,000', end: '00:00:03,500', added: { after: 1, label: '1a' } }],
      order: [1, 2],
    });
    expect(messages[0]).toHaveProperty('context');
    expect(messages[1]).toEqual({ type: 'saved', saved: 'unsaved' });
    expect(studio.saveState).toBe('unsaved');
  });

  it('sends along the lines that got another label', async () => {
    const { studio } = await setUp();
    const { id } = studio.open;
    studio.editAdded(id, { line: line(5, 'later') });
    const messages = listen(studio);

    expect(studio.editAdded(id, { line: line(3, 'sooner') })).toEqual({ id: 3 });
    const added = messages.find((message) => message.type === 'update');
    expect(added).toMatchObject({ order: [1, 3, 2] });
    expect(added?.type === 'update' && added.cues.map((cue) => cue.id)).toEqual([3, 2]);
    expect(added?.type === 'update' && labelsOf(added.cues)).toEqual(['1a', '1b']);

    messages.length = 0;
    expect(studio.editAdded(id, { id: 3, line: { ...line(3, 'sooner'), start: '00:00:00,100' } })).toEqual({ id: 3 });
    expect(messages[0]).toMatchObject({ type: 'update', order: [3, 1, 2] });
    expect(messages[0].type === 'update' && labelsOf(messages[0].cues)).toEqual(['0a', '1a']);

    messages.length = 0;
    expect(studio.editAdded(id, { id: 3 })).toEqual({ id: 3 });
    expect(messages).toEqual([{ type: 'update', cues: [], context: studio.open.session.data.context, order: [1, 2] }]);
  });

  it('counts the file as saved once the added line is written, and not after the next change', async () => {
    const { studio } = await setUp();
    const { id } = studio.open;
    studio.editAdded(id, { line: line(3) });
    const messages = listen(studio);

    const { path: file, lines } = await studio.save();
    expect(lines).toBe(2);
    expect(readFileSync(file, 'utf8')).toBe(
      '1\n00:00:01,000 --> 00:00:02,000\na\n\n2\n00:00:03,000 --> 00:00:03,500\nmine\n',
    );
    expect(studio.saveState).toBe('saved');
    expect(messages).toEqual([{ type: 'saved', saved: 'saved' }]);

    studio.editAdded(id, { id: 2, line: { ...line(3), end: '00:00:04,000' } });
    expect(studio.saveState).toBe('unsaved');
    studio.editAdded(id, { id: 2, line: line(3) });
    expect(studio.saveState).toBe('saved');
    studio.editAdded(id, { id: 2, line: line(3, 'other') });
    expect(studio.saveState).toBe('unsaved');
    studio.editAdded(id, { id: 2, line: line(3) });
    expect(studio.saveState).toBe('saved');

    studio.editAdded(id, { id: 2 });
    expect(studio.saveState).toBe('unsaved');
    // The same line again, but the file on disk was written with the one before.
    studio.editAdded(id, { line: line(3) });
    expect(studio.saveState).toBe('saved');
    studio.editAdded(id, { line: line(4) });
    expect(studio.saveState).toBe('unsaved');
    expect(messages.filter((message) => message.type === 'saved').at(-1)).toEqual({ type: 'saved', saved: 'unsaved' });
  });

  it('is unsaved again when a line is added to a saved file', async () => {
    const { studio } = await setUp();
    studio.edit([{ id: 1, text: 'changed' }]);
    await studio.save();
    expect(studio.saveState).toBe('saved');
    studio.editAdded(studio.open.id, { line: line(3) });
    expect(studio.saveState).toBe('unsaved');
    studio.editAdded(studio.open.id, { id: 2 });
    expect(studio.saveState).toBe('saved');
  });

  it('refuses a line for another file or a bad line, and tells nobody', async () => {
    const { studio } = await setUp();
    const messages = listen(studio);
    expect(() => studio.editAdded('other', { line: line(3) })).toThrow(/Another file/);
    expect(() => studio.editAdded(studio.open.id, { line: { ...line(3), end: '00:00:03,000' } })).toThrow(/end after/);
    expect(() => studio.editAdded(studio.open.id, { id: 1 })).toThrow(/not a line that was added/);
    expect(() => studio.editAdded(studio.open.id, { id: 1, line: line(3) })).toThrow(/not a line that was added/);
    expect(messages).toEqual([]);
    expect(studio.open.session.data.cues).toHaveLength(1);
    expect(studio.saveState).toBe('none');
  });

  it('keeps added lines in the draft, with their place and label', async () => {
    const { studio } = await setUp();
    const { source } = studio.open;
    studio.editAdded(studio.open.id, { line: line(3) });
    studio.editAdded(studio.open.id, { line: { ...line(0), text: 'first' } });
    const before = studio.open.session.data.cues;

    expect((await studio.openFile(source, false)).resumed).toBe(true);
    const { session } = studio.open;
    expect(session.data.cues).toEqual(before);
    expect(session.data.cues.map((cue) => cue.id)).toEqual([3, 1, 2]);
    expect(labelsOf(session.data.cues)).toEqual(['0a', undefined, '1a']);
    // A restored line can still be changed and taken out, and a new one gets the next id.
    studio.editAdded(studio.open.id, { id: 2, line: line(3, 'better') });
    expect(studio.editAdded(studio.open.id, { line: line(5) })).toEqual({ id: 4 });
    studio.editAdded(studio.open.id, { id: 3 });
    expect(session.serialize().content).toContain('2\n00:00:03,000 --> 00:00:03,500\nbetter\n\n3\n00:00:05,000');

    expect((await studio.openFile(source, true)).resumed).toBe(false);
    expect(studio.open.session.data.cues.map((cue) => cue.id)).toEqual([1]);
  });
});

describe('saving versions', () => {
  const translate = (studio: Studio, text = 'eins') => {
    studio.startRun({ processingMode: 'translate', targetLanguage: 'de' });
    studio.submit([{ id: 1, text }]);
  };
  const read = (file: string) => readFileSync(file, 'utf8');

  it('writes them as extra files that do not count as saving the work', async () => {
    const { folder, studio } = await setUp();
    translate(studio);
    const messages: ServerMessage[] = [];
    studio.connect('tab', (message) => message.type === 'saved' && messages.push(message));

    const { path: bilingual } = await studio.save({ version: 'original-first' });
    expect(bilingual).toBe(path.join(folder, 'a_original-DE.srt'));
    expect(read(bilingual)).toBe(srt('a\neins'));
    expect((await studio.save({ format: 'vtt' })).path).toBe(path.join(folder, 'a_DE.vtt'));
    expect(studio.saveState).toBe('unsaved');
    expect(studio.open.saved).toBeUndefined();
    expect(messages).toEqual([]);

    // Named in the menu or not, the current text in the format of the file is the work.
    expect((await studio.save({ version: 'current', format: 'srt' })).path).toBe(path.join(folder, 'a_DE.srt'));
    expect(studio.saveState).toBe('saved');
    await studio.save({ version: 'original' });
    expect(studio.saveState).toBe('saved');
    expect(studio.open.saved?.path).toBe(path.join(folder, 'a_DE.srt'));
    expect(read(path.join(folder, 'a.srt'))).toBe(srt('a'));
  });

  it('replaces the file of an earlier session, unless the user changed it or began afresh', async () => {
    const { folder, studio } = await setUp();
    const source = path.join(folder, 'a.srt');
    const later = async (fresh = false) => {
      const next = new Studio(path.join(folder, 'data'), new Inbox(path.join(folder, 'data', 'inbox')));
      expect((await next.openFile(source, fresh)).resumed).toBe(!fresh);
      return next;
    };
    const edit = async (one: Studio, text: string) => {
      one.edit([{ id: 1, text }]);
      await one.flushDraft();
    };
    const [first, second] = ['a_proofread.srt', 'a_proofread (2).srt'].map((name) => path.join(folder, name));

    await edit(studio, 'one');
    expect((await studio.save()).path).toBe(first);
    let next = await later();
    await edit(next, 'two');
    expect((await next.save()).path).toBe(first);
    expect(read(first)).toBe(srt('two'));

    // Changed outside of the editor, it is the user's, also within the session.
    writeFileSync(first, 'of the user');
    expect((await next.save()).path).toBe(second);
    next = await later();
    await edit(next, 'three');
    expect((await next.save()).path).toBe(second);
    expect([read(first), read(second)]).toEqual(['of the user', srt('three')]);

    next = await later(true);
    await edit(next, 'four');
    expect((await next.save()).path).toBe(path.join(folder, 'a_proofread (3).srt'));
    expect(read(second)).toBe(srt('three'));
  });

  it('replaces its own file of the same version, and no other', async () => {
    const { folder, studio } = await setUp();
    writeFileSync(path.join(folder, 'a_original.srt'), 'of the user');
    translate(studio);
    const original = path.join(folder, 'a_original (2).srt');
    expect((await studio.save({ version: 'original' })).path).toBe(original);
    expect((await studio.save({ version: 'original' })).path).toBe(original);
    expect(read(path.join(folder, 'a_original.srt'))).toBe('of the user');

    // The work was saved under the name the bilingual file would get.
    const taken = path.join(folder, 'a_DE-original.srt');
    await studio.save({ path: taken });
    expect((await studio.save({ version: 'translation-first' })).path).toBe(path.join(folder, 'a_DE-original (2).srt'));
    expect(studio.saveState).toBe('saved');
    await expect(studio.save({ path: taken, version: 'original' })).rejects.toThrow(/already exists/);
    // Agreed to, the original takes the place of the work, which is then not saved any more.
    await studio.save({ path: taken, version: 'original', overwrite: true });
    expect(studio.saveState).toBe('unsaved');
  });

  it('keeps the proofread file when the translation is proofread', async () => {
    const { folder, studio } = await setUp();
    studio.startRun({ processingMode: 'optimize' });
    studio.submit([{ id: 1, text: 'one' }]);
    expect((await studio.save()).path).toBe(path.join(folder, 'a_proofread.srt'));
    translate(studio);
    studio.startRun({ processingMode: 'optimize' });
    studio.submit([{ id: 1, text: 'Eins' }]);
    expect((await studio.save()).path).toBe(path.join(folder, 'a_DE.srt'));
    expect(read(path.join(folder, 'a_proofread.srt'))).toBe(srt('one'));
    expect(read((await studio.save({ version: 'unproofread' })).path)).toBe(srt('eins'));
  });

  it('keeps .ssa only while the format stays the same', async () => {
    const { folder, studio } = await setUp();
    const file = path.join(folder, 'c.ssa');
    const line = 'Dialogue: 0:00:01.00,0:00:02.00,one';
    writeFileSync(file, `[Events]\nFormat: Start, End, Text\n${line}\n`);
    await studio.openFile(file, false);
    translate(studio);
    expect((await studio.save({ version: 'translation-first' })).path).toBe(path.join(folder, 'c_DE-original.ssa'));
    expect((await studio.save({ version: 'original', format: 'srt' })).path).toBe(path.join(folder, 'c_original.srt'));
    const wrong = path.join(folder, 'mine.ssa');
    await expect(studio.save({ path: wrong, format: 'vtt' })).rejects.toThrow(/ending in \.vtt/);
  });

  it('writes under the name and in the folder of the user, and says before where', async () => {
    const { folder, studio } = await setUp();
    translate(studio);
    const other = path.join(folder, 'final');
    mkdirSync(other);
    writeFileSync(path.join(other, 'mine.srt'), 'of the user');
    expect(await studio.saveTarget({})).toMatchObject({ fileName: 'a_DE.srt', isTaken: false, replaces: false });

    const request = { version: 'original', name: 'mine.srt', folder: other } as const;
    const target = { fileName: 'mine (2).srt', isTaken: true };
    expect(await studio.saveTarget(request)).toMatchObject({ ...target, replaces: false });
    expect((await studio.save(request)).path).toBe(path.join(other, 'mine (2).srt'));
    expect(await studio.saveTarget(request)).toMatchObject({ ...target, replaces: true });
    expect(read(path.join(other, 'mine.srt'))).toBe('of the user');

    // The source is a file like any other, so it is never replaced.
    expect((await studio.save({ name: 'a' })).path).toBe(path.join(folder, 'a (2).srt'));
    expect(studio.saveState).toBe('saved');
  });

  it('refuses a folder that is not there and a name that leads elsewhere', async () => {
    const { folder, studio } = await setUp();
    for (const wrong of ['', 'final', path.join(folder, 'none'), path.join(folder, 'a.srt')])
      await expect(studio.save({ folder: wrong })).rejects.toMatchObject({ code: 'noFolder' });
    for (const wrong of ['', ' ', '.srt', '../b', 'a/b', 'a\\b', '.hidden'])
      await expect(studio.save({ name: wrong })).rejects.toMatchObject({ code: 'badName' });
  });
});

describe('saving in the editor', () => {
  const messageOf = (inbox: Inbox) => (existsSync(inbox.file) ? readFileSync(inbox.file, 'utf8') : '');

  it('tells the AI client once per change, until it has looked', async () => {
    const { folder, inbox, studio } = await setUp();
    studio.edit([{ id: 1, text: '改过' }]);
    await studio.saveFromEditor({});
    expect(messageOf(inbox)).toContain(path.join(folder, 'a_proofread.srt'));
    expect(studio.savedFiles).toEqual([
      { path: path.join(folder, 'a_proofread.srt'), version: 'current', format: 'srt' },
    ]);

    studio.takeOver();
    expect(messageOf(inbox)).toBe('');
    await studio.saveFromEditor({});
    expect(messageOf(inbox)).toBe('');
    studio.edit([{ id: 1, text: '又改过' }]);
    await studio.saveFromEditor({});
    expect(messageOf(inbox)).not.toBe('');
  });

  it('says nothing about a backup, until the user saves the same as the result', async () => {
    const { inbox, studio } = await setUp();
    studio.edit([{ id: 1, text: '改过' }]);
    await studio.saveFromEditor({ isBackup: true });
    expect(messageOf(inbox)).toBe('');
    expect(studio.saveState).toBe('saved');
    await studio.saveFromEditor({});
    expect(messageOf(inbox)).toContain('a_proofread.srt');
  });

  it('says nothing during a run, about a file the AI client does not know, or when the AI client saves', async () => {
    const { inbox, studio } = await setUp();
    await studio.save();
    expect(messageOf(inbox)).toBe('');
    studio.startRun({ processingMode: 'optimize' });
    studio.nextBatch();
    await studio.saveFromEditor({ name: 'half' });
    expect(messageOf(inbox)).toBe('');
    await studio.openFromEditor('b.srt');
    await studio.saveFromEditor({});
    expect(messageOf(inbox)).toBe('');
  });
});

describe('a file that was exported again', () => {
  const read = (file: string) => readFileSync(file, 'utf8');
  /** Lines of two seconds, one after another from `from` on. */
  const exported = (texts: string[], from = 0) =>
    texts
      .map((text, index) => {
        const time = (second: number) => `00:00:${String(from + second).padStart(2, '0')},000`;
        return `${index + 1}\n${time(index * 2)} --> ${time(index * 2 + 2)}\n${text}\n`;
      })
      .join('\n');
  const textsOf = (studio: Studio) => studio.open.session.data.cues.map(currentText);

  async function proofread(texts = ['one', 'too', 'three', 'four']) {
    const { folder, inbox, studio } = await setUp();
    const file = path.join(folder, 'talk.srt');
    writeFileSync(file, exported(texts));
    await studio.openFile(file, false);
    studio.setNotes({ terms: 'Wang' });
    studio.startRun({ processingMode: 'optimize' });
    studio.submit(texts.map((text, index) => ({ id: index + 1, text: text === 'too' ? 'two' : text })));
    studio.edit([{ id: 4, text: 'FOUR' }]);
    return { folder, inbox, studio, file };
  }

  it('keeps the results with the new times, and only the new lines are left', async () => {
    const { folder, studio, file } = await proofread();
    const { path: saved } = await studio.save();
    writeFileSync(file, exported(['one', 'new', 'too', 'three', 'four'], 5));
    expect(await studio.isSourceChanged()).toBe(true);

    const { carried, resumed } = await studio.openFile(file, false);
    expect(resumed).toBe(false);
    expect(carried).toEqual({ lines: 4, left: 1, lost: [] });
    expect(textsOf(studio)).toEqual(['one', 'new', 'two', 'three', 'FOUR']);
    expect(studio.open.session.data.context.userContext).toBe('Wang');
    expect(studio.open.session.data.cues[4]).toMatchObject({ id: 5, start: '00:00:13,000' });

    // The file from before gives way to the one with the new times.
    expect((await studio.save()).path).toBe(saved);
    expect(read(saved)).toBe(exported(['one', 'new', 'two', 'three', 'FOUR'], 5));

    expect(studio.startRun({ processingMode: 'optimize' }).queued).toBe(1);
    expect(studio.nextBatch()?.lines).toEqual([{ id: 2, text: 'new' }]);
    expect(studio.open.source).toBe(path.join(folder, 'talk.srt'));
  });

  it('finds the work after a restart, and again when the new export is opened once more', async () => {
    const { folder, studio, file } = await proofread();
    await studio.flushDraft();
    writeFileSync(file, exported(['one', 'too', 'three', 'four'], 5));
    const restart = () => new Studio(path.join(folder, 'data'), new Inbox(path.join(folder, 'data', 'inbox')));
    const next = restart();
    expect((await next.openFile(file, false)).carried?.lines).toBe(4);
    await next.flushDraft();
    const last = restart();
    expect(await last.openFile(file, false)).toMatchObject({ resumed: true, carried: undefined });
    expect(textsOf(last)).toEqual(['one', 'two', 'three', 'FOUR']);
  });

  it('starts over when asked, and stays that way', async () => {
    const { studio, file } = await proofread();
    writeFileSync(file, exported(['one', 'too', 'three', 'four'], 5));
    expect((await studio.openFile(file, true)).carried).toBeUndefined();
    expect((await studio.openFile(file, false)).carried).toBeUndefined();
    expect(textsOf(studio)).toEqual(['one', 'too', 'three', 'four']);
  });

  it('leaves other subtitles with the same name alone', async () => {
    const { studio, file } = await proofread();
    writeFileSync(file, exported(['alpha', 'beta', 'gamma', 'delta', 'one'], 5));
    expect((await studio.openFile(file, false)).carried).toBeUndefined();
    expect(textsOf(studio)).toEqual(['alpha', 'beta', 'gamma', 'delta', 'one']);
  });

  it('takes the work from a file with another name when told to', async () => {
    const { folder, studio, file } = await proofread();
    const other = path.join(folder, 'talk v2.srt');
    writeFileSync(other, exported(['one', 'too'], 5));
    expect((await studio.openFile(other, false)).carried).toBeUndefined();
    const { carried } = await studio.openFile(other, false, false, file);
    expect(carried).toMatchObject({ lines: 2, left: 0, lost: [{ label: '4', source: 'four', text: 'FOUR' }] });
  });

  it('finds the work on a file picked in the browser by its name', async () => {
    const { studio } = await setUp();
    const encode = (text: string) => new TextEncoder().encode(text);
    await studio.openFromEditor('picked.srt', encode(exported(['one', 'too'])));
    studio.edit([{ id: 2, text: 'two' }]);
    await studio.openFromEditor('picked.srt', encode(exported(['one', 'too'], 5)));
    expect(studio.open.carried?.lines).toBe(1);
    expect(textsOf(studio)).toEqual(['one', 'two']);
  });

  it('tells an editor once', async () => {
    const { studio, file } = await proofread();
    writeFileSync(file, exported(['one', 'too', 'three', 'four'], 5));
    await studio.openFile(file, false);
    const told: unknown[] = [];
    const listen = (message: ServerMessage) => message.type === 'session' && told.push(message.carried?.lines);
    studio.connect('tab', listen)();
    studio.connect('tab', listen);
    expect(told).toEqual([4, undefined]);
  });
});

describe('glossaries', () => {
  const termsOf = (studio: Studio) => studio.open.session.data.context.userContext;

  it('gives later files in the folder the names, and files with results keep theirs', async () => {
    const { folder, studio } = await setUp();
    studio.setNotes({ terms: 'only here' });
    await studio.changeGlossary({ name: 'Series', add: ['Li Lei', 'Han Mei'] });
    expect(termsOf(studio)).toBe('only here\nLi Lei\nHan Mei');
    studio.edit([{ id: 1, text: 'done' }]);

    mkdirSync(path.join(folder, 'part 2'));
    const inside = path.join(folder, 'part 2', 'c.srt');
    writeFileSync(inside, srt('c'));
    await studio.openFile(inside, false);
    expect(termsOf(studio)).toBe('Li Lei\nHan Mei');
    expect((await studio.glossaryState()).inUse?.name).toBe('Series');

    await studio.changeGlossary({ add: ['Lucy'], remove: ['Han Mei'] });
    expect(termsOf(studio)).toBe('Li Lei\nLucy');
    await studio.openFile(path.join(folder, 'a.srt'), false);
    expect(termsOf(studio)).toBe('only here\nLi Lei\nHan Mei');
    await studio.openFile(path.join(folder, 'b.srt'), false);
    expect(termsOf(studio)).toBe('Li Lei\nLucy');
  });

  it('puts another one in the place of the one in use', async () => {
    const { folder, studio } = await setUp();
    await studio.changeGlossary({ name: 'One', add: ['Ann'] });
    await studio.changeGlossary({ name: 'Two', add: ['Bob'] });
    expect(termsOf(studio)).toBe('Bob');
    await studio.changeGlossary({ name: 'one' });
    expect(termsOf(studio)).toBe('Ann');
    expect(await studio.glossaryState()).toMatchObject({ inUse: { name: 'One' }, others: ['Two'] });
    await studio.openFile(path.join(folder, 'b.srt'), false);
    expect(termsOf(studio)).toBe('Ann');
  });

  it('asks for a name where files of all kinds are, and links no folder then', async () => {
    const { studio } = await setUp();
    await studio.openFromEditor('picked.srt', new TextEncoder().encode(srt('x')));
    await expect(studio.changeGlossary({ add: ['Ann'] })).rejects.toThrow(/needs a name/);
    const { glossary, isLinked } = await studio.changeGlossary({ name: 'One', add: ['Ann'] });
    expect(isLinked).toBe(false);
    expect(glossary?.folders).toEqual([]);
    expect(termsOf(studio)).toBe('Ann');
  });
});
