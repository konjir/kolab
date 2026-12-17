/**
 * The app's one toast (Toast.svelte, in the team layout): a line at the foot of the screen, with
 * an action perhaps (Undo), gone after a while or when another comes. Shown from anywhere with
 * `toast.show`, so it outlives the screen that said it (a channel deleted, then its team's home).
 */
export interface ToastAction { label: string; run: () => Promise<unknown> | unknown }
export interface ToastShown { id: number; text: string; action?: ToastAction; testid?: string }

const SHOWN_MS = 8000;

class Toasts {
  current = $state<ToastShown>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #next = 1;
  show(text: string, o: { action?: ToastAction; testid?: string; ms?: number } = {}) {
    clearTimeout(this.#timer);
    const shown = { id: this.#next++, text, action: o.action, testid: o.testid };
    this.current = shown;
    this.#timer = setTimeout(() => { if (this.current?.id === shown.id) this.current = undefined; }, o.ms ?? SHOWN_MS);
  }
  dismiss() { clearTimeout(this.#timer); this.current = undefined; }
}

export const toast = new Toasts();
