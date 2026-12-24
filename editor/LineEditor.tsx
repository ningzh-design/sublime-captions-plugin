import React from 'react';
import { PlayIcon, TrashIcon } from '../components/ui/Icons';
import { IconButton } from '../components/ui/IconButton';
import type { Cue } from '../domain/subtitle/model';
import { playLine, usePlayer } from './player';
import { settle } from './review';
import { editorActions } from './store';
import { useText } from './text';

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const REPLAY_KEYS = IS_MAC ? '⌥↵' : 'Alt+Enter';
const SAVE_KEYS = IS_MAC ? '⌘↵' : 'Ctrl+Enter';

/** A shortcut on its button. Where buttons are cramped there is rarely a keyboard. */
const Keys: React.FC<{ children: string }> = ({ children }) => (
  <kbd aria-hidden="true" className="hidden md:inline ml-1.5 font-sans text-l4 font-normal opacity-80">
    {children}
  </kbd>
);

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
        className="w-full min-h-[4.25rem] [field-sizing:content] bg-white dark:bg-slate-950 border-2 border-slate-300 dark:border-slate-600 rounded-lg p-2 text-slate-900 dark:text-slate-100 text-sm sm:text-base leading-relaxed"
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
      <div className="flex items-center gap-2 pb-1">
        <button
          type="button"
          onClick={saveEdit}
          className="text-l5 px-3 py-1.5 rounded-lg font-medium bg-slate-700 hover:bg-slate-800 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 transition-colors"
        >
          {text.saveBtn}
          <Keys>{SAVE_KEYS}</Keys>
        </button>
        <button
          type="button"
          onClick={cancelEdit}
          className="text-l5 px-3 py-1.5 rounded-lg font-medium bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors"
        >
          {text.cancelBtn}
          <Keys>Esc</Keys>
        </button>
        {hasMedia && (
          <button
            type="button"
            // Keeps the cursor in the text.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => playLine(cue)}
            title={`${text.replay} (${REPLAY_KEYS})`}
            className="inline-flex items-center gap-1 text-l5 px-2 py-1.5 rounded-lg font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
          >
            <PlayIcon className="w-4 h-4" />
            {text.replay}
            <Keys>{REPLAY_KEYS}</Keys>
          </button>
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
