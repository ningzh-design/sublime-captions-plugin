---
name: lime
description: 打开字幕编辑器 · Open the subtitle editor
argument-hint: '[subtitle file]'
allowed-tools: mcp__plugin_sublime-captions_captions__open_editor, mcp__plugin_sublime-captions_captions__open_subtitles
disable-model-invocation: true
---

Open the subtitle editor, following the `edit-subtitles` skill of this plugin.

File or request from the user, may be empty: $ARGUMENTS

- Empty: call `open_editor` right away, without opening a file or asking anything first. The user picks a file in the editor.
- A subtitle file: call `open_subtitles` with its absolute path, then `open_editor`.
- A browser (built-in, external, 内置, 外部, 外置): call `open_editor` with that `browser`. An editor that is already open moves there with its progress.
- Any other text: treat it as the request and follow the skill.

Do what `next` in the result says, including the question about the browser the first time. Follow `watchHelp` too. Then say in one short sentence in the user's language that the editor is open, with the link if it is in the external browser, and end your turn.
