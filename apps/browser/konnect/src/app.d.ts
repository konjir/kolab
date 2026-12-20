// The app's own types for SvelteKit (https://svelte.dev/docs/kit/types#app.d.ts).
declare global {
  namespace App {
    interface PageState {
      /** The finder is open (src/lib/finder): a shallow entry of its own, so Back closes it. */
      finder?: boolean;
    }
  }
}

export {};
