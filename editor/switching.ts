import { create } from 'zustand';
import type { Look } from '../src/look';
import { saveLook } from './sync';

/** What a switch of tasks does with work that is not in a file yet: ask, save a copy first, or go on without one. */
export type Switching = NonNullable<Look['switching']>;

export const useSwitching = create<{ choice: Switching }>()(() => ({ choice: 'ask' }));

/** Kept for every browser and for later sessions. */
export function setSwitching(choice: Switching) {
  useSwitching.setState({ choice });
  saveLook({ switching: choice });
}
