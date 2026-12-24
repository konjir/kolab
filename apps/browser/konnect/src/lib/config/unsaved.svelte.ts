/**
 * Keeps what is typed and not saved from being lost by leaving: a link, Back or a row of the finder
 * asks first (ask.svelte.ts), and closing the tab or reloading gets the browser's own question.
 * Called as a component is set up. Opening or closing the finder over the page isn't leaving it.
 */
import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
import { ask } from '../ask.svelte.ts';

/** `dirty`, whether something would be lost; `what`, what it is, to start a sentence: "Profile researcher". */
export function guardUnsaved(dirty: () => boolean, what: () => string): void {
  let leaving = false;
  // Left, or left to the same page for something else: what is typed next is asked about again.
  afterNavigate(() => { leaving = false; });
  beforeNavigate((nav) => {
    if (leaving || nav.shallow || !dirty()) return;
    // The page is unloaded: only the browser may ask, and does once this is refused.
    if (nav.type === 'leave') { nav.cancel(); return; }
    if (!nav.to || nav.to.url.href === nav.from?.url.href) return;
    const { url } = nav.to;
    const away = nav.willUnload;
    const delta = nav.type === 'popstate' ? nav.delta : undefined;
    nav.cancel();
    void ask({ title: 'Leave without saving?', message: `${what()} has changes you haven't saved. Leaving discards them.`, yes: 'Discard changes', destructive: true }).then((yes) => {
      if (!yes) return;
      leaving = true;
      if (delta) history.go(delta); else if (away) location.assign(url); else void goto(url);
    });
  });
}

/** ⌘S on a Mac, Ctrl+S elsewhere (either, wherever), but not behind an open dialog, which has its own question. */
export const isSave = (e: KeyboardEvent) => !document.querySelector('dialog:modal') && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's';
