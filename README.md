# SubLime Captions plugin

English · [简体中文](README.zh-CN.md)

A Claude Code plugin to proofread and translate subtitles (SRT, VTT, ASS, SSA), then review every change side by side in a browser editor. Your own AI client does the language work: no other model is called and no extra API key is needed.

Status: early version (0.2). It supports Claude Code only, including the Code tab of the Claude desktop app. Regular chats in the desktop app and claude.ai are untested.

## Install

Needs [Node.js](https://nodejs.org) 20 or newer.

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

## What it does

- Proofreads speech-recognition errors, translates, applies a glossary, and cleans up fillers and repetitions. Timing and format stay intact.
- Marks each change by kind (wording, pronouns and particles, punctuation, fillers), so you can undo one kind at once and keep the rest.
- Lists the lines the AI could not make out under "Needs review", with suggested readings.
- Starts, stops and continues a run from the editor or the chat, and shows how far it is.
- Adds a line that speech recognition missed, with its time taken from the video (SRT and VTT).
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
- `plugin/`: what gets installed. `dist/` is built and committed, so installing needs no build.

## Your data

- Subtitles pass only between the local server and your AI client, which sends them to its model in its usual way. There are no analytics.
- Linked videos play on your computer only. Claude cannot hear or see them.
- The server listens on `127.0.0.1` and the editor link carries a key, kept in `~/.sublime-captions/editor.json`.
- Unsaved edits are kept in `~/.sublime-captions/drafts` and are not cleaned up automatically. Subtitles picked from another folder are copied to `~/.sublime-captions/imports`. Set `CAPTIONS_DATA_DIR` to use another folder.
- The original file is never overwritten.

## Known limits

- The video and the subtitles must come from the same cut; there is no offset setting. Playback depends on the codecs your browser supports.
- Changes are sorted into kinds by comparing text, tested mainly with Chinese.
- In ASS files, style tags in the middle of a changed line are lost. Saving lists the lines affected.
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

`npm run check` runs lint, formatting, types, tests and the build. After changing `src/` or `editor/`, rebuild and commit `plugin/dist` too.

## License

[MIT](LICENSE). Licences of the third-party code and font bundled in `plugin/dist` are in [THIRD_PARTY_LICENSES.txt](plugin/THIRD_PARTY_LICENSES.txt).
