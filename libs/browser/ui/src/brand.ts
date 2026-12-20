import { HORIZON_CSS, THEMES, THEME_STORAGE_KEY, WORDMARK_CSS, themeCss, type Theme } from '@konjir/brand';

/** The style sheet every app loads (src/brand.css, generated from this): the tokens, the wordmark's and the horizon's rules. */
export function brandCss(): string {
  return `/* Generated from @konjir/brand by npm run brand -w @konjir/browser-ui. Don't edit. */\n${themeCss()}\n${WORDMARK_CSS}\n${HORIZON_CSS}\n`;
}

/** The theme a page shows: the one stored, else the system's. */
export function chosenTheme(stored: string | null, prefersLight: boolean): Theme {
  return (THEMES as readonly string[]).includes(stored ?? '') ? (stored as Theme) : prefersLight ? 'light' : 'dark';
}

/** The other theme. */
export const otherTheme = (t: Theme): Theme => (t === 'dark' ? 'light' : 'dark');

export { THEME_STORAGE_KEY };
