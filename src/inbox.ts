import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/**
 * How the AI client hears that the user opened a file in the editor. An MCP server cannot start a turn, but clients
 * wake up when a command they left running ends. That command (`watchInbox`) looks at the file kept here.
 */
export class Inbox {
  readonly file: string;

  constructor(directory: string) {
    this.file = path.join(directory, `${process.pid}.txt`);
  }

  put(message: string) {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, message, { mode: 0o600 });
  }

  /** The AI client knows. */
  clear() {
    if (existsSync(this.file)) this.put('');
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
