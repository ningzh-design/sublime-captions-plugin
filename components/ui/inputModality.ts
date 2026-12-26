export type InputModality = 'keyboard' | 'pointer';

// Until the user presses a key, focus is treated as pointer-driven: no ring for focus moved by script on load.
// A page can mark a key press made before this module loads.
let modality: InputModality =
  typeof document !== 'undefined' && document.documentElement.dataset.inputModality === 'keyboard'
    ? 'keyboard'
    : 'pointer';

/** Held for another key or for a click. Alone they are no keyboard use: Shift is also the first key of a screenshot. */
const MODIFIERS = new Set(['Shift', 'CapsLock', 'Fn', 'AltGraph']);

const setModality = (next: InputModality) => {
  if (modality === next) return;
  modality = next;
  document.documentElement.dataset.inputModality = next;
};

/**
 * Tracks whether the user last interacted by keyboard or pointer and mirrors it on
 * `<html data-input-modality>`. styles.css only draws the global focus ring after keyboard use,
 * so focus moved by script after a click (menus, dialogs, native pickers) stays quiet.
 */
if (typeof document !== 'undefined') {
  document.addEventListener(
    'keydown',
    (event) => {
      if (MODIFIERS.has(event.key)) return;
      if (!event.metaKey && !event.ctrlKey && !event.altKey) setModality('keyboard');
    },
    true,
  );
  document.addEventListener('pointerdown', () => setModality('pointer'), true);
}

export const getInputModality = () => modality;
