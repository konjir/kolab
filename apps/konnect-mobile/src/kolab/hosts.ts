/**
 * The person's machines that host (`konnect host run`), and asking one to start or stop an agent
 * of theirs (docs/plans/konnect-feature-gaps.md, phase 7): what konnect's command line does with
 * `konnect host pair`, `konnect agent run --on` and `konnect agent stop --on` (its host-ask.ts),
 * from the phone.
 *
 * - konjir_list_hosts {}: { hosts }, each { name, folder, serving, started_at, seen_at, agents, running, public_key }.
 * - konjir_ask_host {host, kind, body}: { request, expires_at }; the body is sealed here.
 * - konjir_read_host_request {request}: { request: { state, ok?, result? } }; the result is sealed there.
 *
 * The machine doesn't take the server's word for a request, and the phone doesn't take it for an
 * answer: both are sealed with a key made from the machine's pairing code (seal.ts), which the
 * person typed here once and the server never has. Asking takes two steps, so that a request kept
 * and sent again later does nothing: a `hello`, answered with a word the machine takes once, then
 * the request carrying it.
 *
 * The code is kept in the phone's secure store, for one server, person, team and machine, and
 * goes nowhere but into the sealing: never into a log, the query cache or a route. It is forgotten
 * with the sign-in, however that ends (AuthProvider). A browser keeps
 * none (it has no store a page's script can't read), so pairing and asking are the phone's alone
 * for now. An agent with no login on the machine is not given one from here: the machine says so,
 * and the app says to run `konnect agent add` there once.
 */
import type { Client } from '@modelcontextprotocol/client';
import { getRandomBytes } from 'expo-crypto';
import type { Href } from 'expo-router';
import { Platform } from 'react-native';
import { PERMISSION_LEVELS, PROFILE_NAME, type ActFor, type PermissionLevel } from '@konjir/types';
import { secureKV } from '@/auth/secure-kv';
import type { SecureKV } from '@/auth/store';
import { callNew, hasTool, KolabRefused } from './api';
import { FINGERPRINT, fingerprint, keyOf, readCode, seal, unseal } from '@/seal';

/** A machine of the person's that hosts, as the server lists one. `public_key` is its code's fingerprint. */
export interface Host { name: string; folder: string | null; serving: boolean; started_at: string; seen_at: string; agents: string[]; running: string[]; public_key: string }

/** A machine's name, as the command line takes one (its HOST_NAME): the only names shown, asked or kept a code for. */
export const HOST_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** One line of someone else's words, safe to show: no control characters, and not long. */
const shown = (s: unknown, most = 300) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most);

/**
 * A machine as the server lists it, taken no further than the command line takes one: its name is
 * a machine's name or it isn't listed, and everything else it says is read as words to show.
 */
export function readHost(h: unknown): Host | undefined {
  if (!h || typeof h !== 'object') return undefined;
  const o = h as Record<string, unknown>;
  if (typeof o.name !== 'string' || !HOST_NAME.test(o.name)) return undefined;
  const names = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string' && HOST_NAME.test(n)).slice(0, 200) : []);
  const when = (v: unknown) => (typeof v === 'string' ? shown(v, 40) : '');
  return {
    name: o.name, folder: typeof o.folder === 'string' ? shown(o.folder, 200) : null, serving: o.serving === true,
    started_at: when(o.started_at), seen_at: when(o.seen_at), agents: names(o.agents), running: names(o.running),
    public_key: typeof o.public_key === 'string' && FINGERPRINT.test(o.public_key) ? o.public_key : '',
  };
}

type Kind = 'hello' | 'start' | 'stop';
type Asked = { state: 'waiting' | 'taken' | 'done' | 'expired'; ok?: boolean | null; result?: string | null };

export const hostsApi = (client: Client) => ({
  /** Whether this server knows machines that host at all. */
  has: () => hasTool(client, 'konjir_list_hosts'),
  list: async () => { const { hosts } = await callNew<{ hosts?: unknown }>(client, 'konjir_list_hosts', {}); return (Array.isArray(hosts) ? hosts : []).flatMap((h) => readHost(h) ?? []); },
  ask: (host: string, kind: Kind, body: string) => callNew<{ request: string; expires_at: string }>(client, 'konjir_ask_host', { host, kind, body }),
  read: async (request: string) => (await callNew<{ request: Asked }>(client, 'konjir_read_host_request', { request })).request,
});
export type HostsApi = ReturnType<typeof hostsApi>;

/** The harnesses konnect starts, as a request names one. */
export const HARNESSES = ['claude', 'codex', 'opencode'] as const;
export type Harness = typeof HARNESSES[number];
export const HARNESS_NAMES: Record<Harness, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

/** Whether this copy of the app pairs and asks: a phone does; a browser keeps no code. */
export const CAN_PAIR = Platform.OS !== 'web';
export const WEB_SAYS = 'Pairing with a machine, and starting and stopping agents on it, are in konnect\'s phone app for now: a browser has nowhere safe to keep a machine\'s code.';

/** The Machines screen, in `team`. */
export const machinesHref = (team: string): Href => ({ pathname: '/[team]/machines', params: { team } });

// ---- the codes this phone keeps ----

/** Whose code: a person's, in a team, at a server (its address, as the sign-in has it). */
export interface Mine { server: string; me: string; team: string }

/** Secure store keys allow letters, digits, '.', '-' and '_' only: anything else is written as its code point, so no two names make one key. */
const part = (s: string) => [...s].map((c) => (/[A-Za-z0-9-]/.test(c) ? c : `_${c.codePointAt(0)!.toString(16)}_`)).join('');
/** The server, as the sign-in's own keys name it (LoginStore): its host and path. */
const serverOf = (url: string) => { try { const u = new URL(url); return `${u.host}${u.pathname}`; } catch { return url; } };
interface Kept { server: string; me: string; team: string; host: string }
const keyOf1 = (k: Kept) => `konnect.pair.${part(k.server)}.${part(k.me)}.${part(k.team)}.${part(k.host)}`;
const keptFor = (m: Mine, host: string): Kept => ({ server: serverOf(m.server), me: m.me, team: m.team, host });
const keyFor = (m: Mine, host: string) => keyOf1(keptFor(m, host));
/** Which machines this phone keeps a code for: names only, so they can be listed and forgotten. The secure store lists nothing itself. */
const INDEX = 'konnect.pairs';

async function index(kv: SecureKV = secureKV): Promise<Kept[]> {
  const said = await kv.get(INDEX);
  let kept: unknown;
  try { kept = JSON.parse(said ?? '[]'); } catch { return []; }
  return Array.isArray(kept) ? kept.filter((k): k is Kept => !!k && typeof k.server === 'string' && typeof k.me === 'string' && typeof k.team === 'string' && typeof k.host === 'string') : [];
}
const sameKept = (a: Kept, b: Kept) => a.server === b.server && a.me === b.me && a.team === b.team && a.host === b.host;
const without = (all: Kept[], k: Kept) => all.filter((x) => !sameKept(x, k));
// One change to the list at a time: two that each read it, then wrote, would lose one.
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(f: () => Promise<T>): Promise<T> => { const next = chain.then(f, f); chain = next.catch(() => undefined); return next; };

/** The machines of the team this phone keeps the person's code for, by name: those the server no longer lists among them. */
export async function pairedHosts(m: Mine): Promise<string[]> {
  if (!CAN_PAIR) return [];
  const mine = keptFor(m, '');
  return (await index()).filter((k) => sameKept({ ...k, host: '' }, mine) && HOST_NAME.test(k.host)).map((k) => k.host).sort();
}

/**
 * Whether what the phone keeps for a machine still opens it: `paired`, `stale` when the machine
 * shows another code now (it was paired again there, or its code made anew), or `unpaired`.
 */
export async function pairingOf(m: Mine, host: Host): Promise<'paired' | 'stale' | 'unpaired'> {
  if (!CAN_PAIR || !HOST_NAME.test(host.name)) return 'unpaired';
  const code = await secureKV.get(keyFor(m, host.name));
  if (!code) return 'unpaired';
  try { return fingerprint(keyOf(code, m.team, host.name), m.team, host.name) === host.public_key ? 'paired' : 'stale'; } catch { return 'stale'; }
}

/** What is wrong with a code as typed for a machine, or nothing: it must be a code, and the one the machine shows. */
export function codeProblem(typed: string, team: string, host: Host): string | undefined {
  if (!HOST_NAME.test(host.name)) return 'That isn\'t a machine\'s name.';
  const code = readCode(typed);
  if (!code) return 'A code is six groups of four letters and digits, as konnect host run shows it on that machine.';
  if (fingerprint(keyOf(code, team, host.name), team, host.name) !== host.public_key) return `That isn't the code ${host.name} shows now. Look at konnect host run on ${host.name}, and type it again.`;
  return undefined;
}

/**
 * Keeps a machine's code on this phone, once it matches what the machine publishes. Throws, saying
 * why, when it doesn't. The machine is listed before its code is kept, so no code is ever kept
 * that the list doesn't name (and forgetting wouldn't find): a code that couldn't be kept leaves
 * nothing, or at most a name with no code, which forgetting takes away.
 */
export async function pair(m: Mine, host: Host, typed: string): Promise<void> {
  if (!CAN_PAIR) throw new Error(WEB_SAYS);
  const problem = codeProblem(typed, m.team, host);
  if (problem) throw new Error(problem);
  const kept = keptFor(m, host.name);
  await serial(async () => {
    const before = await index();
    await secureKV.set(INDEX, JSON.stringify([...without(before, kept), kept]));
    try { await secureKV.set(keyOf1(kept), readCode(typed)!); } catch (e) {
      // Whatever became of the write, no code stays; and the name goes too, unless one was kept before (its code is gone now: pair again).
      await secureKV.remove(keyOf1(kept)).then(async () => secureKV.set(INDEX, JSON.stringify(without(await index(), kept)))).catch(() => undefined);
      throw e;
    }
  });
}

/** Forgets a machine's code: the code first, and its name once the code is gone. */
export async function unpair(m: Mine, host: string): Promise<void> {
  const gone = keptFor(m, host);
  await serial(async () => {
    await secureKV.remove(keyOf1(gone));
    await secureKV.set(INDEX, JSON.stringify(without(await index(), gone)));
  });
}

/**
 * Forgets every code this phone keeps, at every server: as the sign-in ends, however it ends, so
 * nothing of the person's is left for whoever signs in next. A code that couldn't be removed stays
 * listed, so the next time takes it; a list that can't be read is taken away whole.
 */
export async function forgetPairings(kv: SecureKV = secureKV): Promise<void> {
  await serial(async () => {
    let kept: Kept[];
    try { kept = await index(kv); } catch { await kv.remove(INDEX); return; }
    const left: Kept[] = [];
    for (const k of kept) await kv.remove(keyOf1(k)).catch(() => { left.push(k); });
    if (left.length) await kv.set(INDEX, JSON.stringify(left)); else await kv.remove(INDEX);
    if (left.length) throw new Error('Some of this phone\'s machine codes couldn\'t be forgotten.');
  });
}

/** The key the phone asks `host` with; throws, saying to pair, when it keeps none or the machine's code has changed. */
async function keyToAsk(m: Mine, host: Host): Promise<Uint8Array> {
  if (!CAN_PAIR) throw new HostSaid(WEB_SAYS);
  if (!HOST_NAME.test(host.name)) throw new HostSaid('That isn\'t a machine\'s name.');
  const { team } = m;
  const code = await secureKV.get(keyFor(m, host.name));
  if (!code) throw new HostSaid(`This phone isn't paired with ${host.name}. Pair it under You, Machines, with the code konnect host run shows there.`);
  let key: Uint8Array;
  try { key = keyOf(code, team, host.name); } catch { throw new HostSaid(`This phone's code for ${host.name} can't be read. Pair it again under You, Machines.`); }
  if (fingerprint(key, team, host.name) !== host.public_key) throw new HostSaid(`${host.name} shows another code now than the one this phone was paired with. Pair it again under You, Machines.`);
  return key;
}

/**
 * The key this phone keeps for a machine by its name, for opening what the machine sealed for the
 * person (a question, questions.ts); nothing when it keeps no code for it, or in a browser. The
 * machine's fingerprint isn't asked for here: what a wrong key is given doesn't open.
 */
export async function keyKept(m: Mine, host: string): Promise<Uint8Array | undefined> {
  if (!CAN_PAIR || !HOST_NAME.test(host)) return undefined;
  const code = await secureKV.get(keyFor(m, host));
  if (!code) return undefined;
  try { return keyOf(code, m.team, host); } catch { return undefined; }
}

// ---- asking ----

/** Something to tell the person, in words written for them. */
export class HostSaid extends Error {}

/** What a sealed request is: of one kind, for one machine in one team. As the command line binds it. */
export const requestBound = (kind: string, team: string, host: string) => `konnect host request v1\n${kind}\n${team}\n${host}`;
/** What a sealed answer is: the answer to one request, from one machine in one team. */
export const answerBound = (team: string, host: string, id: string) => `konnect host answer v1\n${team}\n${host}\n${id}`;

const WORD = /^[a-f0-9]{32}$/;
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

/** How often the phone looks for the answer, how long it waits for one, and how many looks in a row may fail. As the command line's. */
export const WAIT = { every: 1_000, most: 150_000, unreached: 20 };
export interface AskOpts { pause?: (ms: number) => Promise<void>; every?: number; most?: number }
const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/**
 * One sealed request and its sealed answer, which only that machine could have written: it opens
 * with the pairing key, as the answer to this request and no other. `carried` says what a request
 * that went unanswered may have done there: nothing, for a hello, or nobody knows.
 */
async function sealedAsk(api: HostsApi, team: string, host: string, key: Uint8Array, kind: Kind, inner: Record<string, unknown>, carried: 'nothing' | 'unknown', opts: AskOpts): Promise<Record<string, unknown>> {
  const id = hex(getRandomBytes(16));
  const { request } = await api.ask(host, kind, seal(key, JSON.stringify({ v: 1, id, ...inner }), requestBound(kind, team, host)));
  const after = carried === 'nothing' ? 'Nothing was asked of it.' : `Whether it was carried out there isn't known: look at your agents, and at konnect host run on ${host}.`;
  const [pause, every, most] = [opts.pause ?? sleep, opts.every ?? WAIT.every, opts.most ?? WAIT.most];
  let unreached = 0;
  for (let waited = 0; waited < most; waited += every) {
    await pause(every);
    let r: Asked;
    try { r = await api.read(request); unreached = 0; } catch (e) {
      // A look that didn't reach the server is tried again: the request is on its way all the same.
      if (e instanceof KolabRefused || ++unreached >= WAIT.unreached) throw new HostSaid(`${host}'s answer couldn't be read. ${after}`);
      continue;
    }
    if (r.state === 'expired') throw new HostSaid(`${host} didn't take the request in time. Check that konnect host run is still running on it. ${carried === 'nothing' ? after : `If it did take it: ${after.toLowerCase()}`}`);
    if (r.state !== 'done') continue;
    let said: string;
    try { said = unseal(key, r.result ?? '', answerBound(team, host, id)); } catch {
      // The one thing a machine says unsealed: that it couldn't open the request.
      let why: unknown;
      try { why = (JSON.parse(r.result ?? '{}') as { why?: unknown }).why; } catch { /* nothing readable */ }
      if (why === 'unpaired') throw new HostSaid(`${host} couldn't open the request: its code isn't the one this phone was paired with. Pair it again under You, Machines.`);
      throw new HostSaid(`${host}'s answer wasn't sealed with its code, so it isn't taken as its own. ${after}`);
    }
    try { const a = JSON.parse(said) as unknown; if (a && typeof a === 'object' && !Array.isArray(a)) return a as Record<string, unknown>; } catch { /* said below */ }
    throw new HostSaid(`${host}'s answer isn't one this app can read: update konnect's app.`);
  }
  throw new HostSaid(`${host} took the request and hasn't answered. ${after}`);
}

/** Asks the machine and waits for its answer: a hello, for the word the machine takes once, then the request carrying it. */
async function ask(api: HostsApi, team: string, host: string, key: Uint8Array, kind: 'start' | 'stop', inner: Record<string, unknown>, opts: AskOpts): Promise<Record<string, unknown>> {
  const hello = await sealedAsk(api, team, host, key, 'hello', {}, 'nothing', opts);
  if (hello.ok !== true || typeof hello.word !== 'string' || !WORD.test(hello.word)) throw new HostSaid(`${host} gave no word to ask it with${typeof hello.why === 'string' ? ` (${shown(hello.why)})` : ''}. Nothing was asked of it.`);
  return sealedAsk(api, team, host, key, kind, { ...inner, word: hello.word }, 'unknown', opts);
}

/** What the person chose to start an agent with. `profile` and `permissions` make the request version 2; with neither it is written as it always was. */
export interface StartWith {
  agent: string; harness: Harness;
  profile?: string; permissions?: PermissionLevel;
  /** Whose messages it carries out and what wakes it: the profile's where it says, as the command line asks. */
  act_for?: ActFor | null; wake_on?: string[];
}

/** What became of a start. */
export type Started =
  | { outcome: 'started'; folder?: string; profile?: string; level?: PermissionLevel; allowance?: PermissionLevel; said: string[]; untrusted: boolean }
  | { outcome: 'needs_login' }
  | { outcome: 'older' }
  | { outcome: 'refused'; why: string };

const level = (v: unknown) => (typeof v === 'string' && (PERMISSION_LEVELS as readonly string[]).includes(v) ? v as PermissionLevel : undefined);

/** What a start request holds: the command line's, without a login (none is made from the phone). */
export function startRequest(w: StartWith): Record<string, unknown> {
  const v2 = w.profile !== undefined || w.permissions !== undefined;
  return {
    ...(v2 ? { v: 2, ...(w.profile !== undefined ? { profile: w.profile } : {}), ...(w.permissions !== undefined ? { permissions: w.permissions } : {}) } : {}),
    harness: w.harness,
    agents: [{ name: w.agent }],
    // Always named: a machine given none reads it as nobody.
    act_for: w.act_for ?? 'me',
    ...(w.wake_on?.length ? { wake_on: w.wake_on.slice(0, 20) } : {}),
  };
}

/** Asks `host` to start the person's agent there, in the background, and says what the machine answered. */
export async function startOn(api: HostsApi, m: Mine, host: Host, w: StartWith, opts: AskOpts = {}): Promise<Started> {
  const { team } = m;
  if (!host.serving) throw new HostSaid(`${host.name} isn't hosting now. On that machine, run konnect host run ${host.name}.`);
  if (host.running.includes(w.agent)) throw new HostSaid(`${w.agent} is running on ${host.name} already.`);
  const key = await keyToAsk(m, host);
  const asked = startRequest(w);
  const r = await ask(api, team, host.name, key, 'start', asked, opts);
  const why = typeof r.why === 'string' ? r.why : '';
  // A machine whose konnect is from before requests named a profile or a level refuses one whole, in its own
  // words. Only a request that named one is answered so: any other refusal is said as the machine said it.
  if (r.ok !== true && asked.v === 2 && /newer konnect than this machine's|which this konnect doesn't know/.test(why)) return { outcome: 'older' };
  if (Array.isArray(r.needs_login) && r.needs_login.includes(w.agent)) return { outcome: 'needs_login' };
  const started = (Array.isArray(r.started) ? r.started : []).find((s): s is Record<string, unknown> => !!s && typeof s === 'object' && (s as { name?: unknown }).name === w.agent);
  const failed = (Array.isArray(r.failed) ? r.failed : []).find((f): f is { name: string; why: string } => !!f && typeof f === 'object' && (f as { name?: unknown }).name === w.agent && typeof (f as { why?: unknown }).why === 'string');
  if (r.ok !== true || failed || !started) return { outcome: 'refused', why: shown(failed?.why ?? (why || 'it didn\'t say why')) };
  return {
    outcome: 'started',
    ...(typeof r.folder === 'string' ? { folder: shown(r.folder, 200) } : {}),
    ...(typeof started.profile === 'string' && PROFILE_NAME.test(started.profile) ? { profile: started.profile } : {}),
    ...(level(started.level) ? { level: level(started.level) } : {}),
    ...(level(r.allowance) ? { allowance: level(r.allowance) } : {}),
    said: Array.isArray(started.said) ? started.said.filter((l): l is string => typeof l === 'string').slice(0, 4).map((l) => shown(l, 400)) : [],
    untrusted: r.untrusted === true && w.harness === 'claude',
  };
}

/** Asks `host` to end the agent's background harness there. Throws, in words for the person, when it didn't. */
export async function stopOn(api: HostsApi, m: Mine, host: Host, agent: string, opts: AskOpts = {}): Promise<void> {
  const { team } = m;
  if (!host.serving) throw new HostSaid(`${host.name} isn't hosting now. On that machine, run konnect host run ${host.name}.`);
  const key = await keyToAsk(m, host);
  const r = await ask(api, team, host.name, key, 'stop', { agent }, opts);
  if (r.ok !== true) throw new HostSaid(typeof r.why === 'string' ? `${host.name}: ${shown(r.why)}` : `${host.name} didn't stop ${agent}, and didn't say why.`);
}

// ---- words ----

/** What a start came to, for the person to read. */
export function startedWords(r: Started, agent: string, host: string, harness: Harness): string[] {
  switch (r.outcome) {
    case 'needs_login': return [`${agent} has no login on ${host} yet. On that machine, run konnect agent add ${agent} once, then start it here again.`];
    case 'older': return [`${host} runs an earlier konnect, which takes no profile or level from another device. Update konnect on ${host} (konnect update, there), or start it with neither.`];
    case 'refused': return [`${host} didn't start ${agent}: ${r.why}`];
    case 'started': return [
      `${HARNESS_NAMES[harness]} is running as ${agent} on ${host}${r.folder ? `, in ${r.folder}` : ''}${r.profile ? `, with profile ${r.profile}` : ''}${r.level ? `, at ${r.level}` : ''}.`,
      ...r.said,
      ...(r.untrusted ? [`Claude Code hasn't been run in that folder: it waits at its question whether to trust it, until you answer on ${host}.`] : []),
    ];
  }
}

/** A machine's line in a list: hosting or when it was last seen, and what runs there. */
export function hostLine(h: Host, now = Date.now()): string {
  const running = h.running.length ? `running ${shown(h.running.join(', '), 200)}` : 'nothing running';
  return h.serving ? `Hosting · ${running}` : `Not hosting · last seen ${seenAgo(h.seen_at, now)}`;
}

/** How long ago, in a few words. */
export function seenAgo(at: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (!Number.isFinite(s)) return 'some time ago';
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}

/** What went wrong, for the person: the app's own words as they are, the server's without the tools it names. */
export function hostProblem(e: unknown): string {
  if (e instanceof HostSaid) return e.message;
  const said = (e instanceof Error ? e.message : String(e)).replace(/^(?:[A-Z][A-Za-z]*Error: )+/, '').replace(/\s*\((?:[^()]*\s)?konjir_[a-z_]+[^()]*\)/g, '').replace(/\bkonjir_[a-z_]+\b/g, 'konnect').replace(/\bkolab (\S+)/g, 'team $1').replace(/\bKolab\b/g, 'konnect').trim();
  return said.replace(/^./, (c) => c.toUpperCase());
}
