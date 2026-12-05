/**
 * The app's own storage in a browser: the page's localStorage, under the calls the phone's
 * kv-store answers (kv.ts). expo-sqlite's web build needs a WebAssembly file and a
 * cross-origin-isolated page, which a few settings don't earn. A browser that refuses storage
 * (some private windows) rejects, and every caller already falls back.
 */
const Storage = {
  async getItem(key: string): Promise<string | null> { return localStorage.getItem(key); },
  async setItem(key: string, value: string): Promise<void> { localStorage.setItem(key, value); },
  async removeItem(key: string): Promise<void> { localStorage.removeItem(key); },
};

export default Storage;
