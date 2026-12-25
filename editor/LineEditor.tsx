import React from 'react';
import { PlayIcon, TrashIcon } from '../components/ui/Icons';
import { EditButton } from './EditButton';
import { IconButton } from '../components/ui/IconButton';
import type { Cue } from '../domain/subtitle/model';
import { playLine, usePlayer } from './player';
import { settle } from './review';
import { editorActions } from './store';
import { useText } from './text';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const REPLAY_KEYS = IS_MAC ? '⌥↵' : 'Alt+Enter';
const SAVE_KEYS = IS_MAC ? '⌘↵' : 'Ctrl+Enter';

interface LineEditorProps {
  cue: Cue;
  value: string;
  /** It stands in for one of several choices, where a bin would seem to remove only that one. */
  isChoice?: boolean;
}

/** The text field for one line, the same in the review and in the preview. */
export const LineEditor: React.FC<LineEditorProps> = ({ cue, value, isChoice }) => {
  const text = useText();
  const hasMedia = usePlayer((state) => state.media !== null);
  const actions = editorActions();
  const saveEdit = () => settle(cue.id, actions.saveEdit);
  const cancelEdit = () => settle(cue.id, actions.cancelEdit);

  return (
    <div>
      <textarea
        // As tall as its text, where the browser can do that.
        className="w-full min-h-[4.25rem] [field-sizing:content] bg-white dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-600 rounded-lg p-2 text-slate-900 dark:text-slate-100 line-text text-sm sm:text-base leading-relaxed"
        value={value}
        aria-label={`${text.actionEdit} #${cue.id}`}
        onChange={(event) => actions.changeEditText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            cancelEdit();
          } else if (event.key === 'Enter' && event.altKey && hasMedia) {
            event.preventDefault();
            playLine(cue);
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            saveEdit();
          }
        }}
        // Focus follows the user's explicit "edit" action.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onFocus={({ target }) => {
          target.setSelectionRange(value.length, value.length);
          // The row has just grown, and its buttons should show too.
          target.closest('[data-cue-id]')?.scrollIntoView({ block: 'nearest' });
        }}
        rows={2}
      />
      <div className="flex flex-wrap items-center gap-2 pb-1">
        <EditButton variant="filled" keys={SAVE_KEYS} onClick={saveEdit}>
          {text.saveBtn}
        </EditButton>
        <EditButton variant="tonal" keys="Esc" onClick={cancelEdit}>
          {text.cancelBtn}
        </EditButton>
        {hasMedia && (
          <EditButton
            variant="text"
            keys={REPLAY_KEYS}
            // Keeps the cursor in the text.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => playLine(cue)}
            title={`${text.replay} (${REPLAY_KEYS})`}
          >
            <PlayIcon className="w-4 h-4 mr-1" />
            {text.replay}
          </EditButton>
        )}
        {!isChoice && (
          <IconButton
            label={text.deleteLine}
            onClick={() => settle(cue.id, () => actions.remove(cue.id))}
            className="ml-auto p-2 rounded-full text-slate-500 dark:text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
          >
            <TrashIcon className="w-4 h-4" />
          </IconButton>
        )}
      </div>
    </div>
  );
};
