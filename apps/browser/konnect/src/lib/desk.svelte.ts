/**
 * The desk layout (the Expo app's src/desk.ts): at least DESK_MIN pixels wide, Home's list is a
 * sidebar beside whatever is open, and the tab bar gives way to its foot. Narrower, the phone's
 * layout: one screen at a time, with the tab bar along the bottom of a tab's screen.
 */
import { MediaQuery } from 'svelte/reactivity';

export const DESK_MIN = 1000;
export const desk = new MediaQuery(`min-width: ${DESK_MIN}px`, false);
