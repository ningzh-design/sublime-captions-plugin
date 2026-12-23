import { homedir } from 'node:os';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Inbox, watchInbox } from './inbox';
import { Studio } from './studio';
import { createMcpServer } from './tools';
import { startWebServer } from './web';

// stdout carries the MCP protocol; everything else must go to stderr.
console.log = console.error;

const VERSION = '0.1.0';
const here = path.dirname(path.resolve(process.argv[1]));
const dataDirectory = process.env.CAPTIONS_DATA_DIR || path.join(homedir(), '.sublime-captions');

const inbox = new Inbox(path.join(dataDirectory, 'inbox'));
const studio = new Studio(dataDirectory, inbox);
const watchCommand = `node "${path.resolve(process.argv[1])}" --watch "${inbox.file}"`;
let web: ReturnType<typeof startWebServer> | undefined;
const editorUrl = async () =>
  (await (web ??= startWebServer(studio, path.join(here, 'editor'), path.join(dataDirectory, 'editor.json')))).url;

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
