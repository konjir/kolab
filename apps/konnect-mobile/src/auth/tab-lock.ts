/**
 * The turn every copy of the app takes before it changes the sign-in. A phone runs one copy,
 * so there is nothing to wait for; in a browser each tab is a copy (tab-lock.web.ts).
 */
export const tabLock = <T,>(_name: string, f: () => Promise<T>, _waitMs?: number): Promise<T> => f();
