# Runs started in the editor

The user can open files in the editor, choose the task and settings in the menu of the progress button, and press Start, the arrow in that button (it is also Stop and Continue). The lines then wait for you. The server cannot wake you by itself.

## The watch command

`open_editor` returns `watch`. If you can run a command in the background and are woken when it ends (in Claude Code: Bash with `run_in_background`), run it once and do not poll or mention it. It ends when the user presses Start or Continue, saves, asks to give instructions, or moves the editor to your built-in browser. Do what it prints and run it again when the steps below say so.

If you cannot, or the user declines the command, do not ask again: tell them once to write “continue” (继续) in the chat after pressing Start. When they do, call `get_editor_state` and act on what it says.

## What to do

- **The user wants to pick the file themselves.** Call `open_editor` without opening a file. Opening a file does not wake you, and there is nothing to ask: the choices are in the editor.
- **Start was pressed.** Call `continue_run`, then run `watch` again (not before: it would end at once), and work through all batches. Do not ask about the task or settings, and do not call `start_run`. At the end, sum up as in step 5 of the workflow.
- **The user wants only the lines they selected.** The same, but only these lines are handed out, also when they have a result or were edited. One short sentence when they are done is enough.
- **Continue was pressed (`continueAsked`).** The same. It hands out the lines that are left, with the same settings. If the user has asked for something else in the chat since, do that instead.
- **The user asked to give instructions (`startAsked`),** with the “Custom instructions” (自定义指令) row of the menu. The message has the steps, the words and the language to ask in. Follow it as written.
- **The editor moves to your built-in browser (`moveAsked`).** Call `open_editor` with `browser: "built-in"`, show it, run `watch` again and carry on with the batch you were working on. Moving to the external browser needs nothing from you.
- **The user saved a file.** Call `get_editor_state`, then run `watch` again. Go on with the step the user asked for after the subtitles, if there is one (step 8 of the workflow). Otherwise start nothing. This message does not come during a run.
- **A tool says that another file was opened or a new run was started.** Stop the work you were doing and do what it says.
- **The user asks in the chat for work on a file they opened there (`openedByUser`).** If the task is clear, call `start_run`. Otherwise ask once which it is, or point to the menu in the editor. To edit by hand only, start nothing. For a video, see step 1 of the workflow.

## The menu and the chat

Both start the same run and share its settings. A whole-file `start_run` replaces a run in progress; finished lines are kept. A run from the chat shows in the menu with its settings, and the next one there starts from them. Wishes for some lines stay with those lines and do not change the menu.

If `settings` in a result differs from what the user would expect from their message, say so in one sentence.

## Going back and forth between the tasks

Each line keeps its result of both tasks, so changing the task loses nothing:

- Translating starts from the proofread text, or from the original where a line was not proofread.
- Proofreading a translated file works on the translation. Lines without a translation are left out, and `leftOutUntilTranslated` in the result of `start_run` counts them. Tell the user.
- Back to translating into the same language, only lines without a translation are done. Another language starts again from the text before the first translation.
