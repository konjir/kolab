/**
 * A throwaway Kolab for tests (`@konjir/kolab-client/testing`): this checkout's `bin/kolab serve`
 * in a temporary directory, and a team seeded through Kolab's own verbs over /mcp, with this
 * library's teamClient, as the admin token's holder would from the CLI:
 *
 * - people `ann` (who owns the team) and the others named, each granted write;
 * - a hand-issued session token for each (konjir_admin_open_session), which this library's own
 *   tests call Kolab with (a browser signs in with Kolab's session cookie instead);
 * - `messages` channel messages in #general from the others in turn, of lengths that vary from a
 *   line to a paragraph, so a list's rows have different heights.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { call, kolab } from '../src/api.ts';
import { teamClient } from '../src/mcp.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

export interface LocalKolab { url: string; origin: string; adminToken: string; stop(): Promise<void> }

/** `bin/kolab serve` on `port` (0: any), with `env` added (KONJIR_KONNECT_HOST, say), once it listens. */
export async function startKolab(opts: { port?: number; env?: Record<string, string> } = {}): Promise<LocalKolab> {
  const data = mkdtempSync(join(tmpdir(), 'kolab-client-'));
  const adminToken = `test-admin-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  // Never a Konjir job's environment (CI runs the tests in one, W7.8), under which `kolab serve` refuses to start; as jest.global-setup.js clears it.
  const env = { ...process.env };
  for (const k of ['KONJIR_JOB', 'KONJIR_ITEM', 'KONJIR_JOB_KIND', 'KONJIR_TOKEN', 'KONJIR_URL']) delete env[k];
  const child: ChildProcess = spawn(join(ROOT, 'bin', 'kolab'), ['serve', '--port', String(opts.port ?? 0), '--data', data], {
    env: { ...env, ...opts.env, KONJIR_ADMIN_TOKEN: adminToken }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = await new Promise<string>((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`Kolab didn't start: ${out}`)), 60_000);
    const read = (b: Buffer) => {
      out += b.toString();
      const m = /"event":"listening","url":"([^"]+)"/.exec(out);
      if (m) { clearTimeout(timer); resolve(m[1]!); }
    };
    child.stdout!.on('data', read);
    child.stderr!.on('data', read);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Kolab exited (${code}): ${out}`)); });
  });
  return {
    url, origin: new URL(url).origin, adminToken,
    stop: async () => {
      const gone = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      await gone;
      rmSync(data, { recursive: true, force: true });
    },
  };
}

/** A fixed token, for a TokenSource: a hand-issued one doesn't renew. */
export const fixedToken = (token: string) => ({ token: async () => token, renew: async () => token });

/** Message `i`'s words: one line to a paragraph, by turns. */
export function seededText(i: number): string {
  const words = 'the release notes say the preview build is green and the composer reads well on a phone so we ship it after review'.split(' ');
  const length = [4, 12, 30, 7, 60, 18, 3, 90][i % 8]!;
  const body = Array.from({ length }, (_, k) => words[(i + k) % words.length]).join(' ');
  return `Message ${i}: ${body}${i % 5 === 0 ? '\n\nA second paragraph, so this one is taller.' : ''}`;
}

export interface Seeded { team: string; tokens: Record<string, string>; ids: string[] }

/**
 * Seeds `team`, owned by ann, with `people` (ann first) and `messages` messages in #general, sent
 * by the others in turn (each person may send 240 an hour, so up to 240 × the others).
 */
export async function seedTeam(url: string, adminToken: string, opts: { team?: string; people?: string[]; messages?: number } = {}): Promise<Seeded> {
  const team = opts.team ?? 'hub';
  const people = opts.people ?? ['ann', 'bo', 'cy', 'di'];
  const admin = await teamClient(url, fixedToken(adminToken), { name: 'seed' });
  for (const p of people) await call(admin, 'konjir_admin_add_actor', { id: p, name: p[0]!.toUpperCase() + p.slice(1) });
  await call(admin, 'konjir_admin_add_kolab', { name: team, owner: people[0] });
  for (const p of people.slice(1)) await call(admin, 'konjir_admin_grant', { kolab: team, to: p, level: 'write' });
  const tokens: Record<string, string> = {};
  for (const p of people) tokens[p] = (await call<{ token: string }>(admin, 'konjir_admin_open_session', { actor: p, role: 'product', kolab: team })).token;
  await admin.close();
  const clients = await Promise.all(people.slice(1).map((p) => teamClient(url, fixedToken(tokens[p]!), { name: `seed-${p}` })));
  const senders = clients.map((c) => kolab(c));
  // Each sender's in order, the senders at once: ids sort as Kolab took them, so `ids` is sorted after.
  const n = opts.messages ?? 0;
  const sent = await Promise.all(senders.map(async (s, j) => {
    const mine: string[] = [];
    for (let i = j + 1; i <= n; i += senders.length) mine.push((await s.sendChannelMessage('general', seededText(i))).sent.id);
    return mine;
  }));
  await Promise.all(clients.map((c) => c.close()));
  return { team, tokens, ids: sent.flat().toSorted() };
}
