---
name: edit-subtitles
description: Proofread, translate or edit subtitle files (SRT, VTT, ASS, SSA) for video creators, and open them in a side-by-side browser editor. Use when the user wants to fix speech-recognition errors in captions, translate subtitles, apply a glossary, clean up filler words, change particular lines, or review captions by hand. Also for 校对字幕, 翻译字幕, 修改字幕, 双语字幕. Not for generating subtitles from audio, retiming, or burning subtitles into video.
---

# Edit subtitles

Use the `captions` tools for the whole job. They keep ids, timing and format intact; do not rewrite the subtitle file with other file tools. You do the proofreading or translating yourself: no other model is called.

## Workflow

If the user wants to pick the file in the editor, start at “Files the user opens in the editor”.

1. **Open.** Call `open_subtitles` with the absolute path. If it reports `resumedUnsavedWork`, tell the user and continue from it. Use `fresh` only if they want to discard it. `video` is the recording it linked. If `video` is null and there are `videoCandidates`, ask which one is the finished video these subtitles belong to, naming the ones whose length fits first; a much longer one is probably the raw footage. Put this in the same message as any other question, and go on without a video if the user does not care. Then call `link_video`. If its `length` does not fit, tell the user before they review.
2. **Settle the brief.** Take the target language, topic, names and terminology from the user's message. For a translation, ask only if the target language is missing. If the sample shows names or terms you cannot resolve, ask about them once, in one message.
3. **Run.** Call `start_run`. Put the topic and glossary in `notes`, one term per line. Pass on wishes such as keeping filler words or removing punctuation as options. If the user only wants to edit by hand, skip this step.
4. **Work through the batches.** Follow the `rules` and `notes` in each batch and answer with `submit_lines`. Continue with `next` until it is null. Keep recurring names and terms the same across batches. Do not print the lines in the chat. Add `check` only where you cannot tell what was said or meant, with a short reason in the user's language and up to three complete readings of the line. Do not question tone, bluntness or word choice, and do not offer rewrites: the speaker's meaning and attitude stay as they are unless the user asks for a change. In a normal file that is a few lines in a hundred at most.
   The user can press Stop in the editor. `submit_lines` then says `stoppedByUser`: end the run there, say in a sentence how far you got, and do not start the lines again on your own. When they ask to go on, or the watcher ends because they pressed Continue, call `continue_run`; it hands out the lines that are left, with the same settings.
5. **Hand over for review.** Sum up the result in a few sentences: what was changed, with the numbers from `changes`, and what is left to decide. Lines where you cannot tell what was said are best settled by ear: when a video is linked, call `open_editor` for those even if there are few, and say that “Listen through” (逐句听) under “Needs you” plays them one after another, moving on after each decision. Otherwise, with up to about ten open decisions, ask them in the chat and apply the answers with `edit_lines`; offer the editor, and mention that a video can be linked there. With more, or when the user wants to look through the changes, call `open_editor` and give them the link. Start the watcher described below, then end your turn: do not wait for the editor.
6. **Pick up again.** When the user writes after the editor was opened, call `get_editor_state` first. It has the selected lines ("make the selected lines shorter"), the lines the user changed, the decisions still open, and whether the file is saved.
7. **Save.** The user saves in the editor, or asks you to: `save_subtitles`. Mention decisions that are still open.

In the editor every changed line has a mark: needs you, wording, pronouns and particles, punctuation, fillers and repeats, edited, deleted; in translations also too fast to read. A line with several kinds of edits has a mark for each. The user can show one kind and undo or re-apply all of its changes at once; other edits in the same lines stay. Under “Needs you”, each line shows its reason, the lines around it and, side by side, the current text, your `options` and the original; the user picks one by click or number key, or edits the line, and can undo each decision. Do not repeat the current text or the original in `options`. There is no instruction box: requests are made in the chat. The line under the file name shows the settings of the last run and opens the full list, including `notes`, so keep `notes` readable for the user.

The play button on a line plays that line with sound and picture in a small window over the list. The window can be moved, enlarged, or floated above other apps. When the whole video runs, it pauses while a line is edited and goes on from that line afterwards; Option/Alt+Enter plays the line again while editing. To link or change the video, the user opens the video menu at the top right, which lists the recordings beside the subtitles with their lengths, drops a file on the page, or gives you its path. A file from another folder plays in that tab only until it is reloaded; linking it by path with `link_video` keeps it.

## Files the user opens in the editor

The user can open other subtitle files in the editor: a new one takes the place of the open one, and its unsaved work is kept. You are not told by the server itself, so leave a watcher running:

- After `open_editor`, run its `watch` command as a background command (in Claude Code: Bash with `run_in_background`), once. Do not wait for it, poll it or mention it. It ends when the user opens a file or presses Continue, and that wakes you. After you have dealt with the file, run the same command again. If the user declines it, do not ask again: they can tell you in the chat instead.
- To start from nothing (“open the editor, I will pick a file”), call `open_editor` without opening a file first.
- When it says that the user pressed Continue, see step 4 of the workflow, then run it again.
- When it says that a file was opened, or a tool says that another file was opened, stop any work on the previous file and call `get_editor_state`. Its `openedByUser`, `ask` and `sample` describe the new file.

Then ask what to do before any run. Use selectable options (in Claude Code: `AskUserQuestion`), in the user's language, naming the file and its number of lines. Put what fits the sample first and mark it as recommended.

1. **Task:** proofread; translate; only edit by hand. With `changedLines` above 0, also: go on with the earlier work.
2. **Then, in one call, only what belongs to that task:**
   - Proofread: punctuation (keep / remove at line ends / remove all → `punctuation`), fillers and repetitions (remove both / only repetitions / keep both → `keep_fillers`, `keep_stutters`), profanity, only if the sample or topic suggests it (keep / soften → `keep_profanity`).
   - Translate: target language (the likely ones; “Other” covers the rest → `target_language`), style (natural / faithful / localized → `style`), punctuation (→ `punctuation`).
   - Names or terms in the sample that you cannot resolve.

Skip what the user has already said. Then `start_run` with the answers and work through the batches as usual: every batch appears in the editor as you submit it, with the progress, and the list follows along. For “only edit by hand”, start nothing. For a video, see step 1 of the workflow.

## Changes asked for in the chat

- "Change line 12 to …": `edit_lines`.
- "Make lines 30 to 40 more casual": `start_run` with `line_ids` and the wish in `notes`.
- "Undo the filler word changes": `get_lines` with `mark`, then `edit_lines` with each line's `source` as text.
- "Shorten the lines that are too fast": `get_lines` with `mark: "fast"`, then `start_run` with those `line_ids`.
- To find lines, use `get_lines` with `search` or a range. Read the current text first: the user may have edited it.

## Limits to state when relevant

- You cannot hear or see the linked video. Never say or suggest that you checked a line against it.
- Lines play at the times in the subtitle file. With another cut of the video they do not match, and there is no offset setting: the user needs the video these subtitles were made for, or subtitles exported again from the final cut. Only clear differences in length are noticed.
- Profanity is kept unless the user asks to soften it (`keep_profanity: false`).
- The original file is never overwritten. The result is a new UTF-8 file beside it.
- In ASS files, changed lines keep the style tags at the start of each text line, as long as the number of text lines stays the same. Tags in the middle of a line are lost. In bilingual files, keep the line break between the two languages. `save_subtitles` lists affected lines in `warnings`; pass that on.
- Report any `unfinishedLines` as unfinished.
