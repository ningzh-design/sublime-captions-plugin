import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { writeAtomically } from './files';

/** Names and terms that hold for more than one file, such as all videos of a speaker or a series. */
export interface Glossary {
  name: string;
  /** Subtitles in these folders, and in folders inside them, start with the terms. */
  folders: string[];
  terms: string[];
}

export interface GlossaryChange {
  /** Without it: the one of the folder, or a new one named like the folder. */
  name?: string;
  /** Subtitles from here use the glossary from now on. */
  folder?: string;
  add?: string[];
  remove?: string[];
}

const stored = z.object({
  glossaries: z.array(z.object({ name: z.string(), folders: z.array(z.string()), terms: z.array(z.string()) })),
});

/** Files about anything land here, so one of them says nothing about the next. */
const isShared = (folder: string) =>
  folder === path.parse(folder).root ||
  folder === homedir() ||
  (path.dirname(folder) === homedir() &&
    /^(?:Downloads|Desktop|Documents|Movies|Videos|Music|Pictures)$/i.test(path.basename(folder)));

export const canHaveGlossary = (folder: string) => !isShared(folder);

export const linesOf = (text = '') =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

const isInside = (folder: string, parent: string) => folder === parent || folder.startsWith(parent + path.sep);
const same = (a: string, b: string) => a.normalize().toLowerCase() === b.normalize().toLowerCase();

/** Kept in one file for all AI sessions, so it is read anew each time. */
export class Glossaries {
  private readonly file: string;
  /** Changes of this session, one after another. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(directory: string) {
    this.file = path.join(directory, 'glossaries.json');
  }

  /** Throws when the file cannot be understood: writing over it would lose what is in it. */
  async list(): Promise<Glossary[]> {
    const content = await readFile(this.file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (content === null) return [];
    try {
      return stored.parse(JSON.parse(content)).glossaries;
    } catch {
      throw new Error(`${this.file} cannot be read as glossaries. Nothing was changed.`);
    }
  }

  /** The glossary of the folder itself or of the nearest one around it. */
  async forFolder(folder: string): Promise<Glossary | undefined> {
    return nearest(await this.list(), folder);
  }

  /** Returns the glossary as it is now, or null when nothing is left in it. */
  change(change: GlossaryChange): Promise<Glossary | null> {
    const next = this.last.then(() => this.apply(change));
    this.last = next.catch(() => {});
    return next;
  }

  private async apply({ name, folder, add = [], remove = [] }: GlossaryChange): Promise<Glossary | null> {
    const all = await this.list();
    const wanted = name?.trim();
    const found = wanted ? all.find((item) => same(item.name, wanted)) : folder && nearest(all, folder);
    if (!found && add.length === 0) throw new Error(`There is no glossary ${wanted ?? 'for this folder'} yet.`);
    if (!found && !wanted && !folder) throw new Error('A new glossary needs a name.');

    const glossary = found || { name: wanted || freeName(all, folder!), folders: [], terms: [] };
    const dropped = new Set(remove.map((term) => term.trim()));
    const terms = [...new Set([...glossary.terms.filter((term) => !dropped.has(term)), ...add])];
    const isLinked = !folder || nearest(all, folder) === glossary;
    const changed = { ...glossary, terms, folders: isLinked ? glossary.folders : [...glossary.folders, folder] };

    const others = all
      .filter((item) => item !== glossary)
      .map((item) => (isLinked ? item : { ...item, folders: item.folders.filter((other) => other !== folder) }));
    const glossaries = terms.length > 0 ? [...others, changed] : others;
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    await writeAtomically(this.file, `${JSON.stringify({ glossaries }, null, 2)}\n`);
    return terms.length > 0 ? changed : null;
  }
}

function nearest(all: Glossary[], folder: string): Glossary | undefined {
  let best: { glossary: Glossary; length: number } | undefined;
  for (const glossary of all)
    for (const parent of glossary.folders)
      if (isInside(folder, parent) && parent.length > (best?.length ?? -1)) best = { glossary, length: parent.length };
  return best?.glossary;
}

function freeName(all: Glossary[], folder: string): string {
  const name = path.basename(folder);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name} (${n})`;
    if (!all.some((item) => same(item.name, candidate))) return candidate;
  }
}
