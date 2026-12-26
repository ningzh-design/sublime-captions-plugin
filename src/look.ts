import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { writeAtomically } from './files';

/** How the user wants the editor to look and to ask. Kept here, as each browser has a storage of its own. */
export const lookSchema = z.object({
  lang: z.enum(['en', 'zh', 'tw', 'fr']).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  /** Before a switch of tasks, when the work is not in a file yet. */
  switching: z.enum(['ask', 'save', 'skip']).optional(),
  /** The line shown with the video. */
  caption: z
    .object({
      /** Counts once there is a translation. Choices from before there was this one do not have it. */
      content: z.enum(['translation', 'both', 'original']).default('translation'),
      size: z.enum(['small', 'normal', 'large', 'huge']),
      position: z.enum(['below', 'bottom', 'top']),
      font: z.string().max(60),
    })
    .optional(),
});
export type Look = z.infer<typeof lookSchema>;

/** What the user has chosen, in one file for all AI sessions. */
export class LookFile {
  private readonly file: string;
  private last: Promise<unknown> = Promise.resolve();

  constructor(directory: string) {
    this.file = path.join(directory, 'look.json');
  }

  read(): Look {
    try {
      return lookSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      return {};
    }
  }

  /** Changes come one after another, so that none is lost. */
  save(change: Look): Promise<void> {
    const next = this.last.then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      await writeAtomically(this.file, JSON.stringify({ ...this.read(), ...change }));
    });
    this.last = next.catch(() => {});
    return next;
  }
}
