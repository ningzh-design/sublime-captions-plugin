# SubLime Captions

Proofread, translate and review the subtitles of long videos with the AI client you already use. The AI corrects misheard words, names and filler words in batches, then opens an editor in your browser where you compare the original and the result line by line.

- Works with SRT, VTT, ASS and SSA files.
- Marks every change and sorts them by kind. You can undo one change or a whole kind.
- Collects the lines the AI was unsure of, with possible readings. You can play them with the video before you decide.
- Translates into 15 languages and saves bilingual subtitles.
- Keeps names and terms for later files if you ask.
- Never overwrites the original file, and the AI never touches the times of the lines.

It does not transcribe speech, cut video or burn in subtitles.

## Install

Needs [Node.js](https://nodejs.org) 20 or newer. In Claude Code 2.1.275 or later:

```
/plugin install sublime-captions --marketplace ningzh-design/sublime-captions-plugin
```

For older versions, Codex and Gemini CLI, see the [full guide](https://github.com/ningzh-design/sublime-captions-plugin#install).

## Use

Say what you want in the chat:

- "Proofread the subtitles in ~/Videos/interview.srt. It's Maya Lindqvist, not Maja Lindquist."
- "Translate them into English and save a bilingual file with Chinese on top."
- "Change line 12 to …"

Or open the editor with `/lime` in Claude Code (`/sublime-captions:lime` if you already have a command of that name) and choose a subtitle file there.

## What it runs and stores

- **Local server.** The plugin starts one Node.js program, `dist/server.cjs`. It gives the AI client its tools and serves the editor on `127.0.0.1` only. The link to the editor contains a secret key, so websites you visit cannot read your subtitles through it.
- **Waiting for the editor.** While the editor is open, the AI client can run the same program with `--watch` in the background, to notice when you start a run or save a file in the editor.
- **Programs of your system.** It opens the editor in your default browser if you choose that. On macOS it shows the system dialog for choosing a folder (`osascript`) and looks up a file you picked in the editor (`mdfind`).
- **Finding the file you picked.** A browser does not tell where a picked file is. The plugin looks for the same file on your computer, by size and a sample of its contents. Without a search index, it looks by name in Downloads, Movies, Videos, Desktop and Documents.
- **Network.** The plugin itself sends nothing over the internet, has no analytics and needs no API key. Your AI client sends the text of the subtitles to its model in its usual way.
- **Video.** Linked videos play on your computer only. The AI cannot see or hear them.
- **Files it writes.** Subtitles go where you choose to save them. Drafts, glossaries, settings and copies of subtitles picked from elsewhere are kept in `~/.sublime-captions`, or in the folder set in `CAPTIONS_DATA_DIR`. Drafts stay until you delete them.

`dist/` is built from the readable source in the [repository](https://github.com/ningzh-design/sublime-captions-plugin), which also has the full guide in [English](https://github.com/ningzh-design/sublime-captions-plugin/blob/main/README.md) and [Chinese](https://github.com/ningzh-design/sublime-captions-plugin/blob/main/README.zh-CN.md).

## Help

Report a problem or ask a question in the [issues](https://github.com/ningzh-design/sublime-captions-plugin/issues).

## License

[MIT](https://github.com/ningzh-design/sublime-captions-plugin/blob/main/LICENSE). Licences of the bundled third-party code and font are in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).
