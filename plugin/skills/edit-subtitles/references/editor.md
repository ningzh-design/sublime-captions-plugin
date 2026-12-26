# The editor

Labels are given in English and Simplified Chinese; the editor also speaks Traditional Chinese and French.

## Marks

Every changed line has a mark for each kind of edit in it:

| `mark` | English | 中文 |
| --- | --- | --- |
| `check` | Needs review | 待确认 |
| `wording` | Wording | 改用词 |
| `cut` | Cut | 删减 |
| `grammar` | Grammar words | 人称、的地得 |
| `punctuation` | Punctuation | 标点、格式 |
| `cleanup` | Fillers, repeats | 语气词、重复 |
| `manual` | Edited | 手动修改 |
| `added` | Added | 新增 |
| `deleted` | Deleted | 已删除 |
| `fast` | Too fast (translations) | 字数过多 |

The user can show one kind and undo or re-apply all of its changes at once; other edits in the same lines stay.

Under “Needs review”, each line shows your reason, the lines around it and, side by side, the current text, your `options` and the original. The user picks one by click or number key, or edits the line, and can undo each decision. So do not repeat the current text or the original in `options`.

## A new export

When the original was exported again while it is open, the user presses the folder button before the file name, “Open subtitles” (打开字幕), and chooses the file again. It opens the new version with the earlier work: lines with the same text keep their result, and the times are those of the new file. A message says how many lines are new and which of the user's own lines were not found.

“Open subtitles” brings up the window of the system to choose a file. While you are still working on the open file, or when it has finished lines or changes that are not saved as a file, the editor first says so and asks. If something is not saved, it offers to save a copy with the same press; you are not told about that copy. Either way the finished lines and the changes are kept.

## Views

The first button above the list chooses what it shows:

- “All” (全部): the original beside the result, with the changes marked.
- “Result” (仅结果), in a translation “Translation” (仅译文): the text as it will be saved. Lines can be edited here too.
- “Original” (仅原文): the text of the file, or as it was when the task was last switched. It cannot be changed.

## Runs

The progress button above the list shows the task, “Proofread” (校对) or “Translate” (翻译), with a ring once a run has begun. Its menu has the settings. It has no text field: names, terms and wishes are said in the chat, and the row “Custom instructions” (自定义指令) shows them. The line under the file name says how many lines are done. When the user picks the other task there and the work is not saved as a file yet, the editor first offers to save a copy. The user can have it remember the answer, and change that with “When switching tasks” (切换校对/翻译时) in the panel of the “⋯” button; while lines wait for a decision, it asks anyway. You are not told about that copy; it is no sign that the subtitles are finished. After the switch the text as it is now is the original, and every line is to be done again; switched back before anything was processed or edited, the earlier results return.

## Selected lines

With the checkboxes the user can select lines, also by dragging. “Use the original” (还原为原文), in the menu of the small arrow beside the box above the list, goes back to the original in these lines. It is taken back by “Restore” (恢复), with what the user had typed, until something else is selected. To have only these lines proofread or translated, also again, the user presses the arrow at the top right: the button there then says “Proofread 8 lines” (校对 8 行), its menu names the lines beside the title, where a click goes to them, group by group, and clearing the selection makes it all lines again. Wishes for these lines are said in the chat, as “the selected lines”.

## Saving

“Save” (保存) opens a dialog with the file format, the file name and the location, which is the folder of the original unless the user changes it. Once there is a translation, it also has the content: the translation only, both languages with either on top, the original, and the translation before it was proofread. The list of formats also has files for Final Cut Pro (`.fcpxml`) and After Effects (`.jsx`), with a note on how to import them. The dialog keeps the choices while the file is open. A name that is taken gets a number, which the dialog says before. “Saved” (已保存) under the file name is only about the current text in the format of the file; everything else is an extra file. The message after saving also counts lines that are too fast, overlap, are shown for less than half a second or have no text.

## Adding a line

The user can add a line that the file misses: with the “＋” on a line, the key I, or, with a video, “Add a subtitle here” (在这里加字幕) in the video window while it is paused where no subtitle is shown (the “＋” over the dot of the progress bar). It is labelled like `#37a`, has its own start and end time, and is written at its place when the file is saved, with all lines numbered anew. ASS files cannot get new lines. `get_lines` reports it with `added` (its label) and `after` (the id of the line it follows). Runs on the whole file leave it alone.

## Changing times

The pencil button of a line (key E) turns the time beside its number into two fields; a click on the time itself does nothing. The user can drag them left or right, type, use the arrow keys (0.1 s, with Shift 1 s) or take the time the video is at. They are saved and cancelled together with the text. The text is edited where it stands: at the left in a line without changes, at the right in a proofread or translated one. A second press of the pencil cancels, like Esc. A line that waits for a decision has its choices at the right, under the label “Alternative” (备选): numbered, on grey ground, with “Keep the original” (保留原文) last. A press on a choice takes it; the pencil at its end opens it for changes, and the one of “Keep the original” starts from the original. Such a line has no pencil of its own. In the “Needs review” list the numbers are also keys: a number picks, Shift and the number edits. Changed times are green in the list; while the line is edited, a button beside them goes back to the times of the file. In ASS files they are rounded down to hundredths. `get_lines` shows the changed times. There is no way to shift all lines at once.

## Video

The play button on a line plays that line in a small window over the list, which can be moved, enlarged or floated above other apps. When the whole video runs, it pauses while a line is edited; Option/Alt+Enter plays the line again while editing.

Once there is a translation, the player settings (播放器设置) choose what the video shows: the translation, both languages with the translation on top, or the original. This does not change the file; for a bilingual file, save that version.

To link or change the video, the user presses the video button beside the search above the list, or “Link video” (关联视频) under “Needs review”, or “Choose another file” (换一个文件) in the player settings (播放器设置), drops a file on the page, or gives you its path for `link_video`. A file from another folder is looked up on this computer. If it cannot be found, it plays in that tab only until it is reloaded; linking it by path keeps it.
