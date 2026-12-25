import { create } from 'zustand';
import { savedTextSize, saveTextSize } from './preferences';

/** In percent of the size that goes with the width of the list (see `.line-text` in styles.css). */
export const TEXT_SIZES = { min: 80, max: 160, step: 5 };
export const USUAL_SIZE = 100;

const show = (size: number) => document.documentElement.style.setProperty('--text-size', String(size / 100));

export const useTextSize = create<number>()(() => {
  const saved = savedTextSize();
  return saved !== null && saved >= TEXT_SIZES.min && saved <= TEXT_SIZES.max ? saved : USUAL_SIZE;
});
show(useTextSize.getState());

export function setTextSize(size: number) {
  useTextSize.setState(size, true);
  saveTextSize(size);
  show(size);
}
