import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Inbox, watchInbox } from './inbox';
import { Studio } from './studio';
import { createMcpServer } from './tools';
import { startWebServer } from './web';

// stdout carries the MCP protocol; everything else must go to stderr.
console.log = console.error;

const VERSION = '0.4.1';
const here = path.dirname(path.resolve(process.argv[1]));
const dataDirectory = process.env.CAPTIONS_DATA_DIR || path.join(homedir(), '.sublime-captions');

const inbox = new Inbox(path.join(dataDirectory, 'inbox'));
const studio = new Studio(dataDirectory, inbox);
const watchCommand = `node "${path.resolve(process.argv[1])}" --watch "${inbox.file}"`;
let web: ReturnType<typeof startWebServer> | undefined;

const readProgram = () => {
  try {
    return readFileSync(process.argv[1], 'utf8');
  } catch {
    return null;
  }
};
const program = createHash('sha256')
  .update(readProgram() ?? '')
  .digest('hex');
/** Whether this program is still the one on the disk. After an update there, the page is new and this is not. */
const isCurrent = () => {
  const now = readProgram();
  return now === null || createHash('sha256').update(now).digest('hex') === program;
};
const editorUrl = async () =>
  (
    await (web ??= startWebServer(
      studio,
      path.join(here, 'editor'),
      path.join(dataDirectory, 'editor.json'),
      isCurrent,
    ))
  ).url;

const shutDown = async () => {
  await studio.flushDraft();
  inbox.remove();
  process.exit(0);
};
const [, , mode, watched] = process.argv;
if (mode === '--watch') watchInbox(watched);
else {
  process.stdin.on('close', shutDown);
  process.on('SIGINT', shutDown);
  process.on('SIGTERM', shutDown);
  void createMcpServer(studio, editorUrl, watchCommand, VERSION).connect(new StdioServerTransport());
}
