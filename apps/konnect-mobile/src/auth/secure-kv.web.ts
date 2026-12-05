/**
 * Where the sign-in is kept in a browser: the page's localStorage (Lee, 2026-11-30;
 * docs/plans/konnect-web.md, "What guards the refresh token"). A browser has no store a page's own
 * script can't read, so what guards it is that only this origin's script runs here (the page's
 * Content-Security-Policy) and that Kolab ends a grant whose refresh token is used twice.
 *
 * Every tab of the app shares it, so `watch` tells a tab when another one changed a key: signed
 * out, signed in, or moved to another team.
 */
import type { SecureKV } from './store';

export const secureKV: SecureKV = {
  get: async (k) => localStorage.getItem(k),
  set: async (k, v) => { localStorage.setItem(k, v); },
  remove: async (k) => { localStorage.removeItem(k); },
  watch: (key, changed) => {
    // The storage event reaches every tab but the one that wrote; a null key is a whole clear.
    const heard = (e: StorageEvent) => { if (e.storageArea === localStorage && (e.key === key || e.key === null)) changed(); };
    window.addEventListener('storage', heard);
    return () => window.removeEventListener('storage', heard);
  },
};
