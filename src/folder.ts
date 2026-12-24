import { execFile } from 'node:child_process';

/** Browsers do not tell where a folder is, so the system asks for it. Only on macOS so far; elsewhere the path is typed. */
export const canPickFolder = process.platform === 'darwin';

const SCRIPT = `on run argv
  activate
  POSIX path of (choose folder with prompt (item 1 of argv) default location (POSIX file (item 2 of argv)))
end run`;

/** The folder the user picks in a window of the system, or null when they close it. */
export const pickFolder = (prompt: string, start: string, signal: AbortSignal): Promise<string | null> =>
  new Promise((resolve, reject) => {
    execFile('osascript', ['-e', SCRIPT, prompt, start], { signal }, (error, stdout, stderr) => {
      if (!error) resolve(stdout.trimEnd());
      else if (signal.aborted || stderr.includes('-128')) resolve(null);
      else reject(new Error(stderr.trim() || error.message));
    });
  });
