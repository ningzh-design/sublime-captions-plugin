import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PickedFile } from './messages';
import { sampleRanges } from './sample';

const SEARCH_MS = 5000;
/** Where recordings usually are, for computers without a search index. */
const FOLDERS = ['Downloads', 'Movies', 'Videos', 'Desktop', 'Documents'];
const MAX_DEPTH = 3;

async function sampleOf(file: string, size: number): Promise<string> {
  const handle = await open(file);
  try {
    const hash = createHash('sha256');
    for (const [start, end] of sampleRanges(size)) {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(end - start), 0, end - start, start);
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
}

/** Only the very file the user picked: the page has to know its contents. */
async function isPicked(file: string, { size, sample }: PickedFile): Promise<boolean> {
  try {
    const found = await stat(file);
    return found.isFile() && found.size === size && (await sampleOf(file, size)) === sample;
  } catch {
    return false;
  }
}

/** Asks the search index of macOS, which also covers external disks. */
async function searchIndex(size: number): Promise<string[]> {
  if (process.platform !== 'darwin') return [];
  const { stdout } = await promisify(execFile)('mdfind', ['-0', `kMDItemFSSize == ${size}`], {
    timeout: SEARCH_MS,
  }).catch(() => ({ stdout: '' }));
  return stdout.split('\0').filter(Boolean);
}

async function* searchFolder(folder: string, name: string, until: number, depth = MAX_DEPTH): AsyncGenerator<string> {
  if (Date.now() > until) return;
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries)
    if (entry.isFile() && entry.name.normalize() === name) yield path.join(folder, entry.name);
  if (depth === 0) return;
  for (const entry of entries)
    if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
      yield* searchFolder(path.join(folder, entry.name), name, until, depth - 1);
}

/** What the page says about a file the user picks, for one that is on the disk. */
export async function describeFile(file: string): Promise<PickedFile> {
  const { size } = await stat(file);
  return { name: path.basename(file), size, sample: await sampleOf(file, size) };
}

/** Every place of a file, as copies can be in several folders. Those below `skip` are our own. */
export async function* findPlaces(
  picked: PickedFile,
  { folders = FOLDERS.map((name) => path.join(homedir(), name)), skip }: { folders?: string[]; skip?: string } = {},
): AsyncGenerator<string> {
  if (!Number.isSafeInteger(picked.size) || picked.size <= 0) return;
  const extension = path.extname(picked.name).toLowerCase();
  const isWanted = async (file: string) =>
    path.extname(file).toLowerCase() === extension &&
    !(skip && file.startsWith(skip + path.sep)) &&
    (await isPicked(file, picked));

  let isIndexed = false;
  for (const file of await searchIndex(picked.size))
    if (await isWanted(file)) {
      isIndexed = true;
      yield file;
    }
  if (isIndexed) return;
  // Not in the index yet, or there is none.
  const until = Date.now() + SEARCH_MS;
  for (const folder of folders)
    for await (const file of searchFolder(folder, picked.name.normalize(), until)) if (await isWanted(file)) yield file;
}

/**
 * Where a file is that the user picked in the browser, which does not say so. Without its place, only that tab could
 * play it, and it would be lost with a reload or a move to another browser.
 */
export async function locate(picked: PickedFile, folders?: string[]): Promise<string | undefined> {
  for await (const file of findPlaces(picked, { folders })) return file;
  return undefined;
}
