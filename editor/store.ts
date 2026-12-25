import { create } from 'zustand';
import type { SetStateAction } from 'react';
import { currentText, editCue, setDeleted } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { isSpan } from './lineTime';
import { createInitialContext } from '../features/session/initialContext';
import { withTimes, type Times } from '../src/changes';
import type { SessionData } from '../src/session';

export interface Inserting {
  /** The added line that is changed; without it, a new line. */
  id?: number;
  /** The form stands below the line with this id; 0 puts it above the first line. */
  after: number;
  /** Times as the file writes them: 00:01:02,500. */
  start: string;
  end: string;
  text: string;
  /** The end follows the length of the text until the user sets it. */
  isEndSet: boolean;
}

/** The line that is being edited. */
export interface Editing {
  id: number;
  text: string;
  /** The wording it started from, when that is one of the choices for a line that waits for a decision. */
  choice?: string;
  /** When the line is shown, once the user has changed that. It may be half typed. */
  times?: Times;
}

interface EditorState extends Omit<SessionData, 'document'> {
  /** Null until a file is open. */
  document: SessionData['document'] | null;
  selectedIds: Set<number>;
  editing: Editing | null;
  /** A line being added, or an added line being changed. It is no line of the list until it is saved. */
  inserting: Inserting | null;

  /** Replaces the open file, with nothing selected or being edited. */
  open: (data: SessionData) => void;
  setSelectedIds: (action: SetStateAction<Set<number>>) => void;
  changeEditText: (text: string) => void;
  changeEditTimes: (times: Partial<Times>) => void;
  saveEdit: () => void;
  cancelEdit: () => void;
  remove: (id: number) => void;
}

const mapCue = (cues: Cue[], id: number, update: (cue: Cue) => Cue) =>
  cues.map((cue) => (cue.id === id ? update(cue) : cue));

/** The open file as this tab shows it; `sync.ts` keeps it in step with the local server. */
export const useEditorStore = create<EditorState>()((set, get) => ({
  document: null,
  cues: [],
  context: createInitialContext(),
  selectedIds: new Set(),
  editing: null,
  inserting: null,

  open: ({ document, cues, context }) =>
    set({ document, cues, context, selectedIds: new Set(), editing: null, inserting: null }),

  setSelectedIds: (action) =>
    set((state) => ({ selectedIds: typeof action === 'function' ? action(state.selectedIds) : action })),

  changeEditText: (text) => {
    const { editing } = get();
    if (editing) set({ editing: { ...editing, text } });
  },

  changeEditTimes: (times) => {
    const { editing, cues } = get();
    const cue = cues.find(({ id }) => id === editing?.id);
    if (!editing || !cue) return;
    const { start, end } = editing.times ?? cue;
    set({ editing: { ...editing, times: { start, end, ...times } } });
  },

  saveEdit: () => {
    const { editing } = get();
    if (!editing) return;
    set((state) => ({
      cues: mapCue(state.cues, editing.id, (cue) => {
        const timed = withEditedTimes(editing, cue);
        // New times alone say nothing about the text, which a run may still work on. A wording that was opened is taken.
        return timed !== cue && editing.choice === undefined && !isTyped(editing, cue)
          ? timed
          : editCue(timed, editing.text);
      }),
      editing: null,
    }));
  },

  cancelEdit: () => set({ editing: null }),

  remove: (id) =>
    set((state) => {
      const selectedIds = new Set(state.selectedIds);
      selectedIds.delete(id);
      return {
        cues: mapCue(state.cues, id, (cue) => setDeleted(cue, true)),
        selectedIds: selectedIds.size === state.selectedIds.size ? state.selectedIds : selectedIds,
        editing: state.editing?.id === id ? null : state.editing,
      };
    }),
}));

/** Whether something was typed. An alternative differs from the line already, without being the user's decision. */
export const isTyped = (editing: Editing, cue: Cue) => editing.text !== (editing.choice ?? currentText(cue));

/** The line with the times it was given while it was edited. Times that are none are left out. */
export function withEditedTimes({ times }: Editing, cue: Cue): Cue {
  const isNew = times && (times.start !== cue.start || times.end !== cue.end);
  return isNew && isSpan(times) ? withTimes(cue, times) : cue;
}

/** Actions are stable, so components can call them without subscribing. */
export const editorActions = () => useEditorStore.getState();
