/**
 * Turns the wheel the right way round over an inverted list. A phone scrolls by touch, which the
 * list's flip carries with it, so there is nothing to do; in a browser, inverted-wheel.web.ts.
 */
import type { RefObject } from 'react';

export const useInvertedWheel = (_list: RefObject<{ getScrollableNode(): unknown } | null>, _mounted?: unknown): void => {};
