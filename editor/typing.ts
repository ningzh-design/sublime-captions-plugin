import { create } from 'zustand';
import { currentText } from '../domain/subtitle/cueOps';
import type { Cue } from '../domain/subtitle/model';
import { changeOf } from '../src/changes';

/** As on the website, unless a batch has too much text: all of it has to be there within a few seconds. */
const MS_PER_CHARACTER = 15;
const MAX_MS = 5000;

interface TypingState {
  /** Lines whose new text is shown letter by letter, one after the other. The first is being typed. */
  ids: readonly number[];
  speed: number;
}

/** Only how results appear. The text itself has arrived and is saved whatever happens here. */
export const useTyping = create<TypingState>()(() => ({ ids: [], speed: MS_PER_CHARACTER }));

function isInView(id: number) {
  const row = document.querySelector(`[data-cue-id="${id}"]`);
  const list = row?.closest('main');
  if (!row || !list) return false;
  const { top, bottom } = row.getBoundingClientRect();
  const view = list.getBoundingClientRect();
  return bottom > view.top && top < view.bottom;
}

/** Call before the results are in the list. A batch that arrives meanwhile replaces the one being typed. */
export function typeResults(results: Cue[]) {
  if (results.length === 0) return;
  const isOff = document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lines = isOff
    ? []
    : results.filter((cue) => {
        const { kind, base } = changeOf(cue);
        // A line with a question shows its choices instead.
        if (cue.deleted || kind === 'check' || currentText(cue) === '') return false;
        return (cue.revision.mode === 'translate' || currentText(cue) !== base) && isInView(cue.id);
      });
  const characters = lines.reduce((sum, cue) => sum + currentText(cue).length, 0);
  useTyping.setState({
    ids: lines.map((cue) => cue.id),
    speed: Math.min(MS_PER_CHARACTER, MAX_MS / Math.max(1, characters)),
  });
}

export const typed = (id: number) => useTyping.setState(({ ids }) => (ids[0] === id ? { ids: ids.slice(1) } : {}));

/** Shows everything at once. */
export function finishTyping() {
  if (useTyping.getState().ids.length > 0) useTyping.setState({ ids: [] });
}

// Nothing is drawn in a hidden tab, so the typing would wait there and look stuck.
document.addEventListener('visibilitychange', finishTyping);
