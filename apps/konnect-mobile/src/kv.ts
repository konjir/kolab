/**
 * The app's own storage for what is no secret: this device's settings and, on a phone, the cache.
 * On a phone it is expo-sqlite's kv-store; in a browser, kv.web.ts.
 */
export { default } from 'expo-sqlite/kv-store';
