/**
 * Where the sign-in is kept on a phone: expo-secure-store (the Keychain on iOS, the Keystore on
 * Android), readable after the phone's first unlock (so a refresh can run in the background later),
 * and on this device only: never in a backup, never restored to another phone. In a browser,
 * secure-kv.web.ts.
 */
import * as SecureStore from 'expo-secure-store';
import type { SecureKV } from './store';

const ACCESS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const secureKV: SecureKV = {
  get: (k) => SecureStore.getItemAsync(k, ACCESS),
  set: (k, v) => SecureStore.setItemAsync(k, v, ACCESS),
  remove: (k) => SecureStore.deleteItemAsync(k, ACCESS),
};
