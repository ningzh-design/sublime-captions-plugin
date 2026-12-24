# SubLime Captions plugin

English · [简体中文](README.zh-CN.md)

A plugin for Claude Code, Codex and Gemini CLI to proofread and translate subtitles (SRT, VTT, ASS, SSA), then review every change side by side in a browser editor. Your own AI client does the language work: no other model is called and no extra API key is needed.

Status: early version (0.3).

| AI client | State |
| --- | --- |
| Claude Code, also in the Claude desktop app | Supported |
| Codex CLI | Installing, proofreading and translating tested with 0.179; runs started from the editor are untested |
| Gemini CLI | Installing and connecting tested with 0.74; a whole run is untested |
| Regular chats in the Claude desktop app, claude.ai, Antigravity, others | Untested |

## Install

Needs [Node.js](https://nodejs.org) 20 or newer.

### Claude Code

```bash
claude plugin marketplace add ningzh-design/sublime-captions-plugin
```

```bash
claude plugin install sublime-captions@sublime-captions
```

Restart Claude Code, then say: "Translate ~/Movies/talk.srt into English. Terms: …"

Or open the editor with a command and pick a file there:

```
/sublime-captions:captions
```

### Codex

```bash
codex plugin marketplace add ningzh-design/sublime-captions-plugin
```

```bash
codex plugin add sublime-captions@sublime-captions
```

Start a new Codex session and ask in the same way. Codex may ask you to approve the tools.

### Gemini CLI

```bash
gemini extensions install https://github.com/ningzh-design/sublime-captions-plugin
```

Restart Gemini CLI and ask in the same way, or open the editor with `/captions`.

If your client cannot be woken by a background command, write "continue" in the chat after you press Start in the editor.

## What it does

- Proofreads speech-recognition errors, translates, applies a glossary, and cleans up fillers and repetitions. Timing and format stay intact.
- Marks each change by kind (wording, pronouns and particles, punctuation, fillers), so you can undo one kind at once and keep the rest.
- Lists the lines the AI could not make out under "Needs review", with suggested readings.
- Starts, stops and continues a run from the editor or the chat, and shows how far it is.
- Adds a line that speech recognition missed, with its time taken from the video (SRT and VTT).
- Carries your work over when the subtitles are exported again with other times: lines with the same text keep their result, and only new or different ones are left to do.
- Remembers names and terms for other files: subtitles in the same folder start with them, and a glossary can be used by name anywhere else.
- Points out lines that are too fast to read, overlap, flash by or have no text, before the file goes into a video.
- Tells the AI client when you save in the editor, so that it can go on with a step you asked for, such as burning the subtitles in.
- Saves a translation alone or as bilingual subtitles, with either language on top, under the name and in the folder you choose, and converts between SRT and VTT (ASS to both).
- Works in the browser pane of the Claude desktop app or in your default browser; you can move the editor between them during a run.
- Plays a line with sound and picture when a video is linked. A video with the same name in the same folder is linked automatically.
- Editor in English, Simplified Chinese, Traditional Chinese and French.

## How it works

```
AI client ──MCP (stdio)── local server ──HTTP (127.0.0.1)── browser editor
```

- `src/`: the MCP tools, the session the AI and the editor share, and the local web server.
- `editor/`: the browser editor (React).
- `components/`, `domain/`, `features/`, `hooks/`, `shared/`: basic components and subtitle code taken from the SubLime Captions website.
- `gemini-extension.json`, `commands/`, `skills` (a link to `plugin/skills`): the extension for Gemini CLI, which has to be at the root.
- `plugin/`: what gets installed in Claude Code (`.claude-plugin/`) and Codex (`.codex-plugin/`). `dist/` is built and committed, so installing needs no build.

## Your data

- Subtitles pass only between the local server and your AI client, which sends them to its model in its usual way. There are no analytics.
- Linked videos play on your computer only. The AI cannot hear or see them.
- The server listens on `127.0.0.1` and the editor link carries a key, kept in `~/.sublime-captions/editor.json`.
- Unsaved edits are kept in `~/.sublime-captions/drafts` and are not cleaned up automatically. Subtitles picked from another folder are copied to `~/.sublime-captions/imports`. Names kept for other files are in `~/.sublime-captions/glossaries.json`. Set `CAPTIONS_DATA_DIR` to use another folder.
- The original file is never overwritten.

## Known limits

- The video and the subtitles must come from the same cut; there is no offset setting. Playback depends on the codecs your browser supports.
- Changes are sorted into kinds by comparing text, tested mainly with Chinese.
- In ASS files, style tags inside a line are lost when the text around them changes, as in a translation. Saving lists the lines affected. Drawings are left as they are.
- The times of existing lines cannot be changed.
- Results are saved as UTF-8 with LF line endings.
- Each AI session has one file open at a time.

## Development

```bash
npm install
```

```bash
npm run build
```

```bash
claude --plugin-dir plugin
```

`npm run check` runs lint, formatting, types, tests and the build. The version stands in `package.json`, `src/index.ts` and three manifests; a test compares them. After changing `src/` or `editor/`, rebuild and commit `plugin/dist` too.

## License

[MIT](LICENSE). Licences of the third-party code and font bundled in `plugin/dist` are in [THIRD_PARTY_LICENSES.txt](plugin/THIRD_PARTY_LICENSES.txt).
