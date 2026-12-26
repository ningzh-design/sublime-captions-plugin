import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { writeAtomically } from './files';

/** Files that are remembered, for all subtitles together. */
const MAX_OUTPUTS = 500;

const outputSchema = z.object({
  /** The subtitles it was made from. */
  source: z.string(),
  file: z.string(),
  /** The version and the format in it. */
  contents: z.string(),
  hash: z.string(),
});
export type Output = z.infer<typeof outputSchema>;

const hashOf = (content: string | Uint8Array) => createHash('sha256').update(content).digest('hex');

/** The file is still as it was written here. The user may have changed it since, or put another in its place. */
function isAsWritten({ file, hash }: Output): boolean {
  try {
    return hashOf(readFileSync(file)) === hash;
  } catch {
    return false;
  }
}

/**
 * The files written here, also by earlier sessions. Saving the same version again takes the place of its file, so that one
 * subtitle does not leave a row of numbered copies.
 */
export class Outputs {
  private readonly record: string;
  private last: Promise<unknown> = Promise.resolve();
  /** Of this session: they count even if the record cannot be kept. */
  private recent: Output[] = [];

  constructor(directory: string) {
    this.record = path.join(directory, 'outputs.json');
  }

  private read(): Output[] {
    try {
      return z.array(outputSchema).parse(JSON.parse(readFileSync(this.record, 'utf8')));
    } catch {
      return [];
    }
  }

  /** Files with the same version and format of these subtitles, which a new one may replace. */
  replaceable(source: string, contents: string): Set<string> {
    const known = new Map([...this.read(), ...this.recent].map((output) => [output.file, output]));
    return new Set(
      [...known.values()]
        .filter((output) => output.source === source && output.contents === contents && isAsWritten(output))
        .map(({ file }) => file),
    );
  }

  add(source: string, file: string, contents: string, written: string): Promise<void> {
    const output = { source, file, contents, hash: hashOf(written) };
    this.recent = [...this.recent.filter((other) => other.file !== file), output];
    return this.change((outputs) => [...outputs.filter((other) => other.file !== file), output]);
  }

  /** The work on these subtitles starts afresh, and leaves what was saved before alone. */
  async forget(source: string): Promise<Output[]> {
    const known = new Map([...this.read(), ...this.recent].map((output) => [output.file, output]));
    const forgotten = [...known.values()].filter((output) => output.source === source);
    if (forgotten.length === 0) return [];
    this.recent = this.recent.filter((output) => output.source !== source);
    await this.change((outputs) => outputs.filter((output) => output.source !== source));
    return forgotten;
  }

  /** Takes that back. */
  async remember(forgotten: Output[]): Promise<void> {
    if (forgotten.length === 0) return;
    const files = new Set(forgotten.map(({ file }) => file));
    const withThem = (outputs: Output[]) => [...outputs.filter(({ file }) => !files.has(file)), ...forgotten];
    this.recent = withThem(this.recent);
    return this.change(withThem);
  }

  /** Changes come one after another, so that none is lost. Without the record, only later sessions know less. */
  private change(update: (outputs: Output[]) => Output[]): Promise<void> {
    const next = this.last.then(async () => {
      await mkdir(path.dirname(this.record), { recursive: true, mode: 0o700 });
      await writeAtomically(this.record, JSON.stringify(update(this.read()).slice(-MAX_OUTPUTS)));
    });
    this.last = next.catch((error) => console.error('Could not remember a saved file:', error));
    return this.last as Promise<void>;
  }
}
