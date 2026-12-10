/**
 * What a machine that hosts remembers of the agents it was asked to run, so it starts them again
 * when it comes back (`konnect host run` after a restart, or the unit `konnect host install` wrote):
 *
 *   hosts/<team>/<name>.agents.json     beside the machine's own file, the person's alone
 *
 * For each agent it keeps what the sealed request said, and nothing a request couldn't say: the
 * harness, konnect's own options (whom it acts for, what wakes it, the asker's own words), and, for
 * a request that named them, the profile's name and the level asked. It also keeps the level the
 * agent ran at, to show; that level is never what it starts at again. Starting again is the request
 * carried out again: the profile is read from the service as it is then, and the level is capped at
 * the machine's allowance as it is then (allowance.ts), so an allowance lowered since holds, and a
 * profile changed since is what runs.
 *
 * What is kept is read as strictly as a request is (host-ask.ts reads each entry as one), and a file
 * that isn't exactly what konnect wrote, that someone else owns or may write, or that is a link,
 * remembers nothing. As with the allowance, that bounds what arrives from elsewhere, not what runs
 * on this machine as the person: such a program can write this file, as it can start a harness
 * itself. An entry it wrote would still start only an agent this machine holds a login for, in a
 * harness konnect starts, at no more than the machine's allowance.
 *
 * An agent is forgotten when it is stopped: by a request, by `konnect agent stop` here, or when it
 * is removed. One whose harness ended by itself is still remembered, and starts with the machine.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { LEVELS, type Level } from './args.js';
import { readStart, type Start } from './host-ask.js';
import { hostFile, hostFileReady } from './teams.js';

/** One agent a machine was asked to run, as the request said it. */
export interface Remembered {
  name: string;
  /** The folder the machine hosted in when it was asked: it starts the agent again only there. */
  folder?: string;
  /** The request's version: a profile and a level are 2's alone. */
  v: 1 | 2;
  harness: Start['harness'];
  profile?: string;
  permissions?: Level;
  act_for?: Start['act_for'];
  wake_on?: string[];
  system_prompt?: string;
  /** What it last ran with and at, to show: never what it starts with again. */
  ran?: { profile?: string; level?: Level };
}

/** The most agents one machine remembers under one name. */
const MOST = 50;
const KEYS = ['name', 'folder', 'v', 'harness', 'profile', 'permissions', 'act_for', 'wake_on', 'system_prompt', 'ran'];

export const rememberedFile = (team: string, host: string, env: Record<string, string | undefined> = process.env) => `${hostFile(team, host, env).slice(0, -5)}.agents.json`;

/** One entry, read as the request it came from would be; undefined for anything else. */
function entry(e: unknown): Remembered | undefined {
  try {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return undefined;
    const r = e as Record<string, unknown>;
    if (Object.keys(r).some((k) => !KEYS.includes(k)) || typeof r.name !== 'string' || (r.v !== 1 && r.v !== 2)) return undefined;
    // Read as a request: the same names, harnesses, options and limits, and nothing more.
    const s = readStart(JSON.stringify({
      v: r.v, id: '0'.repeat(32), word: '0'.repeat(32), harness: r.harness, agents: [{ name: r.name }],
      ...(r.profile !== undefined ? { profile: r.profile } : {}), ...(r.permissions !== undefined ? { permissions: r.permissions } : {}),
      ...(r.act_for !== undefined ? { act_for: r.act_for } : {}), ...(r.wake_on !== undefined ? { wake_on: r.wake_on } : {}),
      ...(r.system_prompt !== undefined ? { system_prompt: r.system_prompt } : {}),
    }));
    // eslint-disable-next-line no-control-regex
    if (r.folder !== undefined && (typeof r.folder !== 'string' || !isAbsolute(r.folder) || r.folder.length > 4096 || /[\u0000-\u001f\u007f]/.test(r.folder))) return undefined;
    let ran: Remembered['ran'];
    if (r.ran !== undefined) {
      const x = r.ran as Record<string, unknown> | null;
      if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some((k) => k !== 'profile' && k !== 'level')) return undefined;
      if (x.profile !== undefined && (typeof x.profile !== 'string' || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(x.profile))) return undefined;
      if (x.level !== undefined && (typeof x.level !== 'string' || !(LEVELS as readonly string[]).includes(x.level))) return undefined;
      ran = { ...(typeof x.profile === 'string' ? { profile: x.profile } : {}), ...(typeof x.level === 'string' ? { level: x.level as Level } : {}) };
    }
    return {
      name: s.agents[0].name, ...(typeof r.folder === 'string' ? { folder: r.folder } : {}), v: s.v, harness: s.harness,
      ...(s.profile !== undefined ? { profile: s.profile } : {}), ...(s.permissions !== undefined ? { permissions: s.permissions } : {}),
      ...(s.act_for !== undefined ? { act_for: s.act_for } : {}), ...(s.wake_on ? { wake_on: s.wake_on } : {}),
      ...(s.system_prompt !== undefined ? { system_prompt: s.system_prompt } : {}), ...(ran ? { ran } : {}),
    };
  } catch { return undefined; }
}

/** The agents this machine remembers as `host` in `team`: none when nothing is kept, or what is kept isn't konnect's own. */
export function remembered(team: string, host: string, env: Record<string, string | undefined> = process.env): Remembered[] {
  try {
    const file = rememberedFile(team, host, env);
    const st = lstatSync(file);
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid()) || (st.mode & 0o022)) return [];
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { v?: unknown; agents?: unknown } | null;
    if (!kept || typeof kept !== 'object' || Array.isArray(kept) || Object.keys(kept).length !== 2 || kept.v !== 1 || !Array.isArray(kept.agents) || kept.agents.length > MOST) return [];
    const all = kept.agents.map(entry);
    // One entry that isn't konnect's, and the file isn't: nothing of it is carried out.
    if (all.some((a) => a === undefined)) return [];
    const agents = all as Remembered[];
    return new Set(agents.map((a) => a.name)).size === agents.length ? agents : [];
  } catch { return []; }
}

function keep(team: string, host: string, agents: Remembered[], env: Record<string, string | undefined>) {
  const file = rememberedFile(team, host, env);
  if (!agents.length) { rmSync(file, { force: true }); return; }
  hostFileReady(team, host, env);
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify({ v: 1, agents: agents.slice(-MOST) }), { mode: 0o600, flag: 'wx' });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** Remembers an agent as it was just started, in place of what was remembered of it. */
export function remember(team: string, host: string, a: Remembered, env: Record<string, string | undefined> = process.env) {
  keep(team, host, [...remembered(team, host, env).filter((x) => x.name !== a.name), a], env);
}

/** Forgets an agent under one name this machine hosts as; whether it was remembered. */
export function forget(team: string, host: string, agent: string, env: Record<string, string | undefined> = process.env): boolean {
  const before = remembered(team, host, env);
  if (!before.some((x) => x.name === agent)) return false;
  keep(team, host, before.filter((x) => x.name !== agent), env);
  return true;
}

/** Forgets an agent under every name this machine hosts as in the team: it was stopped, or removed, here. */
export function forgetEverywhere(team: string, agent: string, env: Record<string, string | undefined> = process.env): string[] {
  let names: string[] = [];
  try { names = readdirSync(dirname(hostFile(team, 'x', env))).filter((f) => /^[a-z0-9][a-z0-9-]{0,39}\.agents\.json$/.test(f)).map((f) => f.slice(0, -'.agents.json'.length)); } catch { /* this machine hosts nothing */ }
  return names.filter((host) => { try { return forget(team, host, agent, env); } catch { return false; } });
}

/** One remembered agent, in a line's worth of words. */
export const rememberedSays = (a: Remembered) => `${a.name} (${a.harness}${a.ran?.profile ?? a.profile ? `, profile ${a.ran?.profile ?? a.profile}` : ''}${a.ran?.level ? `, last at ${a.ran.level}` : ''})`;

// ---- what it started an agent for ----------------------------------------------------------------

/** Where a machine keeps the schedule it last started each remembered agent for, to show (`konnect host list`): never read to decide anything. */
export const scheduledFile = (team: string, host: string, env: Record<string, string | undefined> = process.env) => `${hostFile(team, host, env).slice(0, -5)}.scheduled.json`;

/** The schedule each agent was last started for, and when. */
export function scheduledStarts(team: string, host: string, env: Record<string, string | undefined> = process.env): Record<string, { schedule: string; at: string }> {
  try {
    const kept = JSON.parse(readFileSync(scheduledFile(team, host, env), 'utf8')) as Record<string, { schedule?: unknown; at?: unknown }> | null;
    if (!kept || typeof kept !== 'object' || Array.isArray(kept)) return {};
    return Object.fromEntries(Object.entries(kept).filter(([agent, x]) => /^[a-z0-9][a-z0-9-]{0,23}$/.test(agent) && !!x && typeof x.schedule === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(x.schedule) && typeof x.at === 'string' && Number.isFinite(Date.parse(x.at))).slice(0, MOST).map(([agent, x]) => [agent, { schedule: x.schedule as string, at: x.at as string }]));
  } catch { return {}; }
}

/** Keeps that `agent` was just started for its schedule `schedule`. */
export function noteScheduled(team: string, host: string, agent: string, schedule: string, at: number, env: Record<string, string | undefined> = process.env) {
  try {
    const file = scheduledFile(team, host, env);
    hostFileReady(team, host, env);
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...scheduledStarts(team, host, env), [agent]: { schedule, at: new Date(at).toISOString() } }), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, file);
  } catch { /* only shown: nothing depends on it */ }
}
