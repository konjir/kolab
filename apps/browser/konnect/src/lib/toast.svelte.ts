/**
 * The app's one toast (Toast.svelte, in the team layout): a line at the foot of the screen, with
 * an action perhaps (Undo), gone after a while or when another comes. Shown from anywhere with
 * `toast.show`, so it outlives the screen that said it (a channel deleted, then its team's home).
 */
export interface ToastAction { label: string; run: () => Promise<unknown> | unknown }
export interface ToastShown { id: number; text: string; action?: ToastAction; testid?: string }

const SHOWN_MS = 8000;

/** The least a toast stays once it is let go of (no longer pointed at or focused). */
const AFTER_HELD_MS = 3000;

class Toasts {
  current = $state<ToastShown>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #next = 1;
  /** When the shown toast goes, while its timer runs; how long it had left, while it is held. */
  #endsAt = 0;
  #left = 0;
  #held = false;

  show(text: string, o: { action?: ToastAction; testid?: string; ms?: number } = {}) {
    const shown = { id: this.#next++, text, action: o.action, testid: o.testid };
    this.current = shown;
    this.#left = o.ms ?? SHOWN_MS;
    // A new toast's time starts afresh, held again only once it is pointed at or focused itself.
    this.#held = false;
    this.#start();
  }

  /** Dismisses the toast shown; with `id`, only if it is still that one. */
  dismiss(id?: number) {
    if (id !== undefined && this.current?.id !== id) return;
    clearTimeout(this.#timer);
    this.current = undefined;
    this.#held = false;
  }

  /** Pointed at or focused: it stays till let go of. */
  hold() {
    if (this.#held || !this.current) return;
    this.#held = true;
    clearTimeout(this.#timer);
    this.#left = Math.max(0, this.#endsAt - Date.now());
  }

  /** Let go of: it goes after what it had left, and never sooner than AFTER_HELD_MS. */
  release() {
    if (!this.#held) return;
    this.#held = false;
    this.#left = Math.max(this.#left, AFTER_HELD_MS);
    if (this.current) this.#start();
  }

  #start() {
    clearTimeout(this.#timer);
    const id = this.current?.id;
    this.#endsAt = Date.now() + this.#left;
    this.#timer = setTimeout(() => { if (this.current?.id === id) this.current = undefined; }, this.#left);
  }
}

export const toast = new Toasts();
