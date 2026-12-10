// Which of migrations.cases.ts's tests this file's run registers: every PARTS-th one, from the part
// its migrations-<n>.test.ts names. Every case is in exactly one part, whatever is added.
import { test as all } from '@jest/globals';

export const PARTS = 4;
const part = Number((globalThis as { MIGRATIONS_PART?: number }).MIGRATIONS_PART);
if (!(Number.isInteger(part) && part >= 1 && part <= PARTS)) throw new Error(`migrations.cases.ts runs from migrations-1.test.ts to migrations-${PARTS}.test.ts, not by itself`);

let seen = 0;
type Args = [name: string, fn: () => unknown, timeout?: number];
const mine = (register: (...args: Args) => void) => (...args: Args) => { if (seen++ % PARTS === part - 1) register(...args); };

export const test = Object.assign(mine((...a) => all(...(a as Parameters<typeof all>))), { skip: mine((...a) => all.skip(...(a as Parameters<typeof all.skip>))) });
