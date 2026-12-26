<picture>
  <source media="(prefers-color-scheme: dark)" srcset="editor/assets/logo_dark.svg">
  <img src="editor/assets/logo_light.svg" alt="SubLime Captions Plugin" width="360">
</picture>

# SubLime Captions plugin

English · [简体中文](README.zh-CN.md)

This plugin is made specifically for proofreading subtitles while you edit long videos in an AI client.

The subtitles of an interview, podcast, course or livestream often run to a thousand lines or more, and speech recognition mishears words, misspells names and leaves the filler words in. With this plugin, the AI client you already use (Claude Code, Codex or Gemini CLI) proofreads the whole file in batches, then opens an editor where you compare it line by line. Changes are marked, and you can play the lines the AI was unsure of with the video.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/editor-en-dark.webp">
  <img src="docs/images/editor-en-light.webp" alt="The editor after proofreading: original lines on the left, corrected lines on the right with the changes underlined, and one line that needs review with a choice of readings">
</picture>

- Your own AI client does the proofreading. The plugin calls no other model and needs no extra API key.
- It works with SRT, VTT, ASS and SSA. The AI never touches the times of the lines, and the original file is never overwritten.
- It can also translate subtitles and make bilingual ones.

The plugin does not transcribe speech or shift the timing of a whole file, and it does not cut video or burn in subtitles itself. For those, use your transcription software, your video editor or the other tools of your AI client.

## Where it fits in your edit

1. Finish the cut and export its subtitles from your speech-to-text software.
2. Open the editor from your AI client with the command, or ask the AI to open it.
3. Choose the subtitle file in the editor, or drop it on the page. You can also tell the AI in the chat where the file is.
4. Choose "Proofread" and press the arrow to start. The AI works through the file in batches while the editor shows how far it is.
5. Look through the changes, check the unclear lines against the video, and save.

If you change the cut later, export the subtitles again and open the same file. Your earlier results carry over, and only lines that are new or worded differently are left to do.

## Install

Needs [Node.js](https://nodejs.org) 20 or newer.

### Claude Code

```bash
claude plugin marketplace add ningzh-design/sublime-captions-plugin
```

```bash
claude plugin install sublime-captions@sublime-captions
```

Restart Claude Code and say which file to proofread. You can also open the editor with a command, followed by the path of a subtitle file if you like:

```
/lime
```

If another command of yours is already called `/lime`, use `/sublime-captions:lime`.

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

Restart Gemini CLI and ask in the same way, or open the editor with `/lime`.

### Supported clients

Early version (0.4).

| AI client | State |
| --- | --- |
| Claude Code, also in the Claude desktop app | Supported |
| Codex CLI | Installing, proofreading and translating tested with 0.179; runs started from the editor are untested |
| Gemini CLI | Installing and connecting tested with 0.74; a whole run is untested |
| Regular chats in the Claude desktop app, claude.ai, Antigravity, others | Untested |

## Features

### Proofreading

- Corrects misheard words, typos and grammar errors from the context, and keeps the speaker's wording, slang and dialect.
- Removes meaningless filler words and accidental repetitions by default. Either can be turned off.
- Keeps punctuation, removes it at the end of lines, or removes all of it. Profanity stays unless you ask to soften it.
- Spells names and terms the same way throughout. If you add one halfway, earlier lines are corrected too.
- Works on particular lines when you ask, as in "make lines 30 to 40 more casual".

### Reviewing changes

- Shows the original and the result line by line with the changes marked, or only one of the two.
- Sorts changes by kind: wording, cuts, pronouns and particles, punctuation, fillers and repeats. You can show one kind, or undo or re-apply all of it, without touching other changes.
- Collects lines the AI could not make out under "Needs review", with the reason, the lines around them and possible readings. Pick one with a click or a number key, or write your own. Decisions can be undone.
- You can edit, delete or restore any line, and search by text, number or time.
- Select some lines to have only those proofread or translated again with the arrow at the top right, or to go back to the original in all of them, which you can take back. For special wishes, call them "the selected lines" in the chat.

### Listening against the video

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/video-en-dark.webp">
  <img src="docs/images/video-en-light.webp" alt="The line that needs review plays in a small video window at the bottom right of the editor">
</picture>

- Plays any line with sound and picture in a small window that you can move and resize, or float above other apps in browsers that support it.
- When you hear something wrong, the button beside the time of the video pauses it and takes you to that line in the list.
- In a line that needs review, press "Before" or "After" to hear the line before or after it.
- "Review by ear" plays the lines that need review one after another, moving on each time you decide.
- Links a video or audio file with the same name in the same folder automatically. You can also choose one, drop it in, or give the AI its path. If its length clearly does not match the subtitles, you get a warning, as it may be the raw footage.
- Once there is a translation, the video can show it, the original, or both at once.
- The size, position and font of the captions can be changed for playback. This does not affect the subtitle file.

### Adding missed lines

When speech recognition missed a sentence, add a line in the editor and take its start and end from where the video is (SRT and VTT only).

### Adjusting times

Press the pencil button on a line to change when it starts and ends, together with its text: drag a time left or right, use `↑` `↓`, or take the position of the video. The times of the file are kept, and one click goes back to them.

### Names and terms

Names and terms you give or confirm can be kept for later files. New subtitles in the same folder start with them, and you can use a glossary by name in any other folder. If you often work with the same host, guests or series, you do not have to repeat them each time.

### Picking up after a new export

- Export the subtitles again, open the same file and carry on. Lines with the same text keep their proofreading, translation, edits and review marks, and the times come from the new file.
- If you export again while the editor is open, click the folder icon before the file name and choose the file again. If you save before doing that, the editor tells you that the original file has changed.
- If a line you edited is missing from the new file, you get a list of what was lost.
- If you changed the file name, tell the AI which earlier subtitles the new file belongs to.

### Translation and bilingual subtitles

- Translates into 15 languages, with Simplified or Traditional Chinese, in a faithful, natural or localized style.
- Aims for a length that can be read in the time each line is shown.
- You can proofread before translating, or proofread the translation. When you change tasks, the text as it is then becomes the new original. If you change back before processing or editing anything, your progress is restored.

### Saving and checking before the render

- Saves a new file with the format, name and folder you choose. Converts between SRT and VTT, and from ASS to either.
- For your editing software, saves a Final Cut Pro file (`.fcpxml`, with an editable title for each line) or an After Effects script (`.jsx`, which adds a text layer for each line). DaVinci Resolve and Premiere Pro can import the SRT file.
- Once there is a translation, saves it alone or as bilingual subtitles with either language on top. The original and the translation before proofreading can be saved too.
- If something is not saved to a file when you change tasks, the editor asks first, and one click saves it and carries on. It can remember your choice, which you can change later under "⋯".
- Lists lines that are too fast to read, overlap, show for less than half a second or have no text.
- Tells the AI client when you save in the editor, so that it can go on with a step you asked for.

### Using the editor with the chat

- Start, stop and continue from either one. They share the same settings.
- Use the editor in the browser pane of the Claude desktop app or in your default browser, and switch even during a run.
- Unsaved edits are kept. The next time you open the file, you can continue with them or start over, which you can undo until you edit or process something.
- The editor comes in English, Simplified Chinese, Traditional Chinese and French, with light and dark themes.

If your client cannot be woken by a background command, write "continue" in the chat after you press Start in the editor.

## Things to say

- "Proofread these subtitles. It's Maya Lindqvist, not Maja Lindquist."
- "Remove the punctuation at the end of lines."
- "Change line 12 to …"
- "Undo all the filler word changes."
- "Shorten the lines that are too fast."
- "Remember these names for my next videos."
- "Translate into English and save a bilingual file with Chinese on top."

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `↑` `↓` | Previous or next line |
| `1`–`9` | Pick a reading for a line that needs review |
| `Shift+1`–`9` | Edit that reading, or start from the original |
| `⌘Z` / `Ctrl+Z` | Undo the last decision |
| `E` | Edit the current line |
| `I` / `Shift+I` | Add a line below or above |
| `⌘Enter` / `Ctrl+Enter` | Confirm an edit |
| `Esc` | Cancel an edit |
| `Option+Enter` / `Alt+Enter` | Play the line again while editing |
| `Option+[` `]` / `Alt+[` `]` | Set the start or end to where the video is, while editing or adding a line |

## Your data

- The editor and its local server run on your computer only, without analytics. Your AI client sends the subtitles to its model in its usual way.
- Videos play on your computer only. The AI cannot hear or see them, which is why unclear lines are left for you to check.
- Drafts, glossaries and copies of subtitles picked from elsewhere are kept in `~/.sublime-captions`. Drafts are not cleaned up automatically. Set `CAPTIONS_DATA_DIR` to use another folder.

## Known limits

- The video and the subtitles must come from the same cut. You cannot shift all the times at once, only change them line by line in the editor.
- Playback depends on the codecs your browser supports. If a video does not play, use an MP4 with H.264.
- Sorting changes by kind has been tested mainly with Chinese.
- ASS and SSA files cannot get new lines. When a whole line is reworded, as in a translation, style tags inside it are lost; saving lists the lines affected.
- Vector drawings in ASS files do not count as subtitles and stay in the file unchanged. If only a few words of a line change, its style tags stay too.
- `.fcpxml` and `.jsx` files have the text and times but not the original styles, and the plugin cannot open them again. We have not yet tried importing them into Final Cut Pro or After Effects.
- A Final Cut Pro project takes its size and frame rate from the linked MP4 or MOV. If they cannot be read, it uses 1920 × 1080 at 30 fps.
- The system dialog for choosing a folder is available on macOS only. Elsewhere, type the path.
- Results are saved as UTF-8 with LF line endings. Subtitle files can be up to 10 MB.
- Each AI session has one file open at a time.

## Development

```
AI client ──MCP (stdio)── local server ──HTTP (127.0.0.1)── browser editor
```

`src/` has the MCP tools and the local server, `editor/` the editor, and `plugin/` what gets installed in the clients. [Implementation notes](docs/internals.zh-CN.md) are in Chinese.

```bash
npm install
```

```bash
npm run build
```

```bash
claude --plugin-dir plugin
```

`npm run check` runs lint, formatting, types, tests and the build. `npm run test:full` tests the built plugin through a real MCP client and a real browser, in a temporary folder; it needs Google Chrome, and ffmpeg for the tests with a video. The version stands in `package.json`, `src/index.ts` and three manifests; a test compares them. After changing `src/` or `editor/`, rebuild and commit `plugin/dist` too.

## Author

I am Ning Zhang, a UX, product, graphic and multimedia designer. I am looking for a job in Canada, so if you have a role that might fit, please get in touch on [LinkedIn](https://www.linkedin.com/in/ningzh-design/). My work is at [ningzh.design](https://ningzh.design/?utm_source=github&utm_medium=readme&utm_campaign=sublime-captions-plugin).

## Support

If this plugin helped you, you can [buy me a coffee](https://buymeacoffee.com/ningzhang).

## License

[MIT](LICENSE). Licences of the third-party code and font bundled in `plugin/dist` are in [THIRD_PARTY_LICENSES.txt](plugin/THIRD_PARTY_LICENSES.txt).
