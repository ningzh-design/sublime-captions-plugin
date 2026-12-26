import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { UserError } from './errors';
import type { SavedSession } from './session';

const EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa']);
const MAX_BYTES = 10 * 1024 * 1024;
const DRAFT_VERSION = 1;

export const resolvePath = (input: string) => path.resolve(input.replace(/^~(?=$|[\\/])/, homedir()));

const requireSubtitleExtension = (file: string) => {
  if (!EXTENSIONS.has(path.extname(file).toLowerCase()))
    throw new UserError(
      'notSubtitles',
      `${path.basename(file)} is not a subtitle file. Supported: .srt, .vtt, .ass, .ssa`,
    );
};

export async function readSubtitle(input: string) {
  const file = await realpath(resolvePath(input));
  requireSubtitleExtension(file);
  const { size } = await stat(file);
  if (size > MAX_BYTES) throw new UserError('tooLarge', 'The subtitle file is larger than 10 MB.');
  return { file, bytes: new Uint8Array(await readFile(file)) };
}

/** The subtitle files beside another one, by name. */
async function listSubtitles(file: string): Promise<string[]> {
  const names = await readdir(path.dirname(file)).catch(() => []);
  return names
    .filter((name) => EXTENSIONS.has(path.extname(name).toLowerCase()) && !name.startsWith('.'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** The full path of a subtitle file beside another one, named by the editor. With contents, only that very file. */
export async function subtitleBeside(file: string, name: string, bytes?: Uint8Array): Promise<string | undefined> {
  const found = (await listSubtitles(file)).find((item) => item.normalize() === name.normalize());
  if (!found) return undefined;
  const beside = path.join(path.dirname(file), found);
  return !bytes || Buffer.from(bytes).equals(await readFile(beside)) ? beside : undefined;
}

/** Keeps a file the browser handed over: it does not say where the file is. The same contents get the same place. */
export async function importSubtitle(directory: string, name: string, bytes: Uint8Array): Promise<string> {
  if (path.basename(name) !== name || name.startsWith('.')) throw new Error('Not a file name.');
  requireSubtitleExtension(name);
  if (bytes.length > MAX_BYTES) throw new UserError('tooLarge', 'The subtitle file is larger than 10 MB.');
  const folder = path.join(directory, createHash('sha256').update(bytes).digest('hex').slice(0, 16));
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, name);
  await writeFile(file, bytes, { mode: 0o600 });
  return file;
}

/** Where results go when the folder of the original is not known. */
export const downloadsFolder = () => {
  const folder = path.join(homedir(), 'Downloads');
  return existsSync(folder) ? folder : homedir();
};

/** `talk_EN.srt`, or `talk_EN (2).srt` when that name is taken by a file that is not in `ours`. */
export function freePath(directory: string, name: string, ours: ReadonlySet<string>): string {
  const { name: base, ext } = path.parse(name);
  for (let n = 1; ; n++) {
    const candidate = path.join(directory, n === 1 ? name : `${base} (${n})${ext}`);
    if (ours.has(candidate) || !existsSync(candidate)) return candidate;
  }
}

/** Short for people to read, and `resolvePath` takes it back. */
export const shortPath = (file: string) => {
  const inside = path.relative(homedir(), file);
  if (inside === '') return '~';
  return inside.startsWith('..') || path.isAbsolute(inside) ? file : path.join('~', inside);
};

/** The folder the user named for a file. It has to be there already. */
export async function checkFolder(input: string): Promise<string> {
  const typed = input.trim();
  const folder = /^~(?=$|[\\/])/.test(typed) || path.isAbsolute(typed) ? resolvePath(typed) : undefined;
  if (!folder || !(await stat(folder).catch(() => null))?.isDirectory())
    throw new UserError('noFolder', `There is no folder ${typed}`);
  return realpath(folder);
}

/** The name the user gave a file, without the extension, which goes with the format. */
export function checkFileName(input: string, extension: string): string {
  const typed = input.trim();
  const name = typed.toLowerCase().endsWith(extension.toLowerCase()) ? typed.slice(0, -extension.length) : typed;
  // Windows and macOS keep these characters for themselves.
  // eslint-disable-next-line no-control-regex
  if (!name || name.startsWith('.') || /[\\/:*?"<>|\u0000-\u001f]/.test(name))
    throw new UserError('badName', 'This cannot be the name of a file.');
  return name;
}

export async function checkOutputPath(
  input: string,
  {
    source,
    extension,
    overwrite,
    ours,
  }: { source: string; extension: string; overwrite: boolean; ours: ReadonlySet<string> },
): Promise<string> {
  let file = resolvePath(input);
  requireSubtitleExtension(file);
  const [wanted, expected] = [path.extname(file), extension].map((ext) => ext.toLowerCase().replace('.ssa', '.ass'));
  if (wanted !== expected)
    throw new Error(`The format is that of the source unless you pass format. Use a name ending in ${expected}`);
  if (existsSync(file)) {
    file = await realpath(file);
    if (file === source) throw new Error('The original file is never overwritten. Choose another name.');
    if (!overwrite && !ours.has(file))
      throw new Error(`${file} already exists. Pass overwrite only if the user agreed.`);
  }
  return file;
}

export async function writeAtomically(file: string, content: string) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, content, 'utf8');
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Unsaved work, kept so that closing the AI client does not lose it. Tied to the exact source content. */
export class Draft {
  private readonly name: string;
  /** Says which draft was the last one for these subtitles, whatever was in the file then. */
  private readonly latest: string;
  private isLatest = false;

  /** `identity`: what stays the same when the file is exported again. */
  constructor(
    private readonly directory: string,
    source: string,
    bytes: Uint8Array,
    identity = source,
  ) {
    const key = createHash('sha256').update(source).update('\0').update(bytes).digest('hex').slice(0, 32);
    this.name = `${key}.json`;
    this.latest = Draft.latestFile(directory, identity);
  }

  private static latestFile(directory: string, identity: string) {
    const key = createHash('sha256').update('latest\0').update(identity).digest('hex').slice(0, 32);
    return path.join(directory, `${key}.latest`);
  }

  private get file() {
    return path.join(this.directory, this.name);
  }

  /** The last work on an export of these subtitles, or on those with another `identity`. */
  async loadEarlier(identity?: string): Promise<SavedSession | undefined> {
    const latest = identity === undefined ? this.latest : Draft.latestFile(this.directory, identity);
    const name = (await readFile(latest, 'utf8').catch(() => '')).trim();
    return /^[0-9a-f]{32}\.json$/.test(name) ? Draft.read(path.join(this.directory, name)) : undefined;
  }

  /** The same contents of the same file. */
  isSame(other: Draft) {
    return this.name === other.name;
  }

  async markLatest() {
    if (this.isLatest) return;
    await writeAtomically(this.latest, this.name);
    this.isLatest = true;
  }

  async load(): Promise<SavedSession | undefined> {
    return Draft.read(this.file);
  }

  private static async read(file: string): Promise<SavedSession | undefined> {
    try {
      const { version, data } = JSON.parse(await readFile(file, 'utf8'));
      return version === DRAFT_VERSION ? data : undefined;
    } catch {
      return undefined;
    }
  }

  async save(data: SavedSession) {
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    await writeAtomically(this.file, JSON.stringify({ version: DRAFT_VERSION, data }));
    await this.markLatest();
  }

  async discard() {
    await rm(this.file, { force: true });
    await rm(this.latest, { force: true });
    this.isLatest = false;
  }
}
