import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const POLL_MS = 500;

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/** What the AI client should act on: the subtitles, where the editor is shown, or a file the user saved there. */
type Topic = 'work' | 'place' | 'saved';

/**
 * How the AI client hears that the user started a run or saved a file in the editor. An MCP server cannot start a turn, but clients
 * wake up when a command they left running ends. That command (`watchInbox`) looks at the file kept here.
 */
export class Inbox {
  readonly file: string;
  private messages = new Map<Topic, string>();

  constructor(directory: string) {
    this.file = path.join(directory, `${process.pid}.txt`);
  }

  /** A new message replaces an unread one on the same topic. */
  put(message: string, topic: Topic = 'work') {
    this.messages.set(topic, message);
    this.write();
  }

  /** The AI client knows. */
  clear(topic: Topic = 'work') {
    if (this.messages.delete(topic)) this.write();
  }

  private write() {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, [...this.messages.values()].join('\n'), { mode: 0o600 });
  }

  get isWatched(): boolean {
    const pid = Number(read(`${this.file}.watch`));
    return pid > 0 && isAlive(pid);
  }

  remove() {
    rmSync(this.file, { force: true });
    rmSync(`${this.file}.watch`, { force: true });
  }
}

/** Waits for a message, prints it and ends. Also ends with the server. */
export function watchInbox(file: string) {
  const server = Number(path.parse(file).name);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.watch`, String(process.pid), { mode: 0o600 });
  const look = () => {
    const message = read(file);
    if (message) process.stdout.write(`${message}\n`, () => process.exit(0));
    else if (!isAlive(server)) process.exit(0);
  };
  look();
  setInterval(look, POLL_MS);
}
