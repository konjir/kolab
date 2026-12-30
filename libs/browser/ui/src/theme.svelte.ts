import type { Theme } from '@konjir/brand';
import { THEME_STORAGE_KEY, chosenTheme } from './brand.ts';

/**
 * The page's theme, as shared state: read from storage (or the system) when first asked in a
 * browser, written to `<html data-theme>` and to storage when chosen. On the server (a
 * prerendered page) it is Predawn until the page hydrates.
 */
class ThemeState {
  #theme = $state<Theme>('dark');
  #read = false;

  get current(): Theme {
    if (!this.#read && typeof window !== 'undefined') {
      this.#read = true;
      let stored: string | null = null;
      try { stored = localStorage.getItem(THEME_STORAGE_KEY); } catch { /* storage refused */ }
      this.#theme = chosenTheme(stored, matchMedia('(prefers-color-scheme: light)').matches);
    }
    return this.#theme;
  }

  set(t: Theme) {
    this.#read = true;
    this.#theme = t;
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem(THEME_STORAGE_KEY, t); } catch { /* storage refused */ }
  }
}

export const theme = new ThemeState();
