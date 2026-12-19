/**
 * Asking before something that can't simply be taken back (the Expo app's dialogs.tsx confirm):
 * `ask(…)` shows konnect's dialog (Ask.svelte, in the root layout) and resolves true when the person
 * says yes, false when they cancel. One question at a time: a second asked while one shows answers
 * the first no.
 */
export interface Question { title: string; message: string; yes: string; destructive?: boolean }

class Asking {
  current = $state<(Question & { answer: (yes: boolean) => void }) | undefined>(undefined);
}
export const asking = new Asking();

export function ask(q: Question): Promise<boolean> {
  asking.current?.answer(false);
  return new Promise((resolve) => {
    asking.current = { ...q, answer: (yes) => { asking.current = undefined; resolve(yes); } };
  });
}
