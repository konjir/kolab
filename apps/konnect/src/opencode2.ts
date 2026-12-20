/**
 * OpenCode 2 (docs/plans/konnect-agent-config.md, 12). Its terminal app has no `--port` and none of
 * the `/tui/…` calls OpenCode 1 is woken by (opencode.ts). It has a server of its own instead, which
 * konnect starts for the agent and talks to:
 *
 * 1. `opencode serve` on 127.0.0.1, on a port konnect picks, with konnect's configuration
 *    (OPENCODE_CONFIG_CONTENT) and a password made for this run (OPENCODE_PASSWORD). By default
 *    2.x uses one server for everything its person runs, which keeps the environment it started
 *    with and never sees konnect's configuration: so the agent has a server of its own.
 * 2. A session, named by OpenCode (`POST /api/session`); or the one the person names with
 *    `--session`.
 * 3. The terminal app, joined to that server and that session (`--server`, `--session`).
 *
 * A notice is given as a synthetic message (`POST /api/session/<id>/synthetic`): one the model reads
 * as user input that nobody typed. It starts a turn by itself, and waits behind one in hand. Nothing
 * is put in the person's prompt box. The terminal shows its short label (`description`).
 *
 * What the agent is doing is read from the server: a session listed by `GET /api/session/active` is
 * in a turn; one that isn't is idle, or failed when its last turn left an `idle` item with
 * `outcome: failed`. It is kept beside the agent's login (servedFile), where the agent's own server
 * (`konnect mcp`, KONNECT_WAKE=served) reads it and says it to the service.
 *
 * Only `opencode --version` is ever run beside the server: other commands start OpenCode's shared
 * server, which konnect never wants. Nothing under `/api/experimental` is used.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AgentState } from './names.js';
import { noteOf } from './cmd-harness.js';

/** The major version `opencode --version` printed (`opencode v2.6.3`, or `1.18.25`); undefined when it printed none. */
export function openCodeMajor(printed: string): number | undefined {
  const m = /(?:^|[\sv])(\d+)\.(\d+)\.(\d+)/.exec(printed);
  return m ? Number(m[1]) : undefined;
}

/** Where what the agent's OpenCode 2 is doing is kept: beside the agent's login (`file`). */
export const servedFile = (file: string, label: string) => join(dirname(file), `${label}.served.json`);

/** What is kept there. */
export interface ServedState { state: 'idle' | 'working' | 'failed'; note?: string }

/** Keeps what the agent is doing, for its server to say. */
export function keepServed(path: string, s: ServedState) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...s, at: new Date().toISOString() }), { mode: 0o600 });
  renameSync(tmp, path);
}

/** What the agent's OpenCode 2 was last seen doing, as its server says it; undefined when nothing is kept. */
export function servedSaid(path: string): AgentState | { state: AgentState; note?: string } | undefined {
  try {
    const s = JSON.parse(readFileSync(path, 'utf8')) as { state?: unknown; note?: unknown };
    if (s?.state === 'failed') { const note = noteOf(s.note); return { state: 'failed', ...(note ? { note } : {}) }; }
    return s?.state === 'idle' || s?.state === 'working' ? s.state : undefined;
  } catch { return undefined; }
}

/** How konnect calls an OpenCode 2 server: its address and the password it was started with. */
export interface OpenCodeApi { base: string; password: string; fetch?: typeof fetch }

/** One call to the server; undefined when it didn't answer, or answered with an error. */
export async function api<T = unknown>(o: OpenCodeApi, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T | undefined> {
  try {
    const r = await (o.fetch ?? fetch)(`${o.base}${path}`, {
      method,
      headers: { authorization: `Basic ${Buffer.from(`opencode:${o.password}`).toString('base64')}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(5_000),
    });
    if (!r.ok) return undefined;
    return (await r.json()) as T;
  } catch { return undefined; }
}

/** The person's own `--session` (`-s`) among OpenCode's arguments, and the rest without it. */
export function theirSession(extra: string[]): { session?: string; rest: string[] } {
  const rest: string[] = [];
  let session: string | undefined;
  const end = extra.indexOf('--');
  for (let i = 0; i < extra.length; i++) {
    const w = extra[i];
    if (end >= 0 && i >= end) { rest.push(w); continue; }
    if ((w === '--session' || w === '-s') && extra[i + 1] !== undefined) { session = extra[++i]; continue; }
    if (w.startsWith('--session=')) { session = w.slice('--session='.length); continue; }
    rest.push(w);
  }
  return { ...(session ? { session } : {}), rest };
}

/** OpenCode's own flags that would take it off konnect's server: refused, since the agent would then be woken nowhere. */
export function checkOwnServer(extra: string[]) {
  const end = extra.indexOf('--');
  const flags = end < 0 ? extra : extra.slice(0, end);
  const own = flags.find((w) => w === '--server' || w.startsWith('--server=') || w === '--standalone');
  if (own) throw new Error(`konnect starts OpenCode 2 on a server of the agent's own, so it can wake it: leave out ${own.replace(/=.*/, '')}`);
}

/** A running server of the agent's own, with its session. */
export interface OpenCodeServer extends OpenCodeApi {
  session: string;
  /** The terminal app's arguments and environment, to join this server and session. */
  terminal: (extra: string[]) => { args: string[]; env: Record<string, string> };
  /** Ends the server. */
  stop: () => Promise<void>;
}

/** How long konnect waits for the server to answer, and how often it looks. */
const UP_WAIT_MS = 30_000, UP_LOOK_MS = 200;

/**
 * Starts `opencode serve` for the agent, in `cwd`, and its session: the person's own `session`, or
 * one OpenCode names. Throws, having ended the server, when it doesn't come up or makes no session.
 */
export async function serveOpenCode(o: {
  cwd: string; env: Record<string, string | undefined>; config: Record<string, string>; port: number; session?: string;
  /** For tests: how the server is started, and how it is called. */
  start?: (args: string[], env: Record<string, string | undefined>, cwd: string) => ChildProcess;
  fetch?: typeof fetch; upWaitMs?: number;
}): Promise<OpenCodeServer> {
  const password = randomBytes(18).toString('base64url');
  const base = `http://127.0.0.1:${o.port}`;
  const env = { ...o.env, ...o.config, OPENCODE_PASSWORD: password };
  const args = ['serve', '--hostname', '127.0.0.1', '--port', String(o.port)];
  const child = (o.start ?? ((a, e, cwd) => spawn('opencode', a, { cwd, env: e as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'pipe'] })))(args, env, o.cwd);
  let said = '';
  child.stderr?.on('data', (d) => { said = (said + d).slice(-2_000); });
  let ended: string | undefined;
  child.on('error', (e) => { ended = (e as { code?: string }).code === 'ENOENT' ? 'opencode isn\'t installed here (no opencode on PATH)' : String(e.message); });
  child.on('exit', (code, signal) => { ended ??= `opencode serve ended (${code ?? signal})${said.trim() ? `: ${said.trim().split('\n').at(-1)}` : ''}`; });
  const call: OpenCodeApi = { base, password, ...(o.fetch ? { fetch: o.fetch } : {}) };
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null || ended) return;
    const gone = new Promise<void>((r) => child.once('exit', () => r()));
    child.kill('SIGTERM');
    const late = setTimeout(() => child.kill('SIGKILL'), 3_000);
    let give: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([gone, new Promise((r) => { give = setTimeout(r, 5_000); })]);
    clearTimeout(late);
    clearTimeout(give);
  };
  try {
    for (const end = Date.now() + (o.upWaitMs ?? UP_WAIT_MS); ;) {
      if (ended) throw new Error(ended);
      if (await api(call, 'GET', '/api/info')) break;
      if (Date.now() > end) throw new Error(`OpenCode's server didn't answer within ${Math.round((o.upWaitMs ?? UP_WAIT_MS) / 1000)} seconds`);
      await new Promise((r) => setTimeout(r, UP_LOOK_MS));
    }
    let session = o.session;
    if (session === undefined) {
      // No id of konnect's own: OpenCode names the session. Its free models refused every call from a session konnect had named.
      const made = await api<{ data?: { id?: unknown } }>(call, 'POST', '/api/session', {});
      if (typeof made?.data?.id !== 'string') throw new Error('OpenCode\'s server made no session');
      session = made.data.id;
    }
    const id = session;
    return {
      ...call, session: id, stop,
      terminal: (extra) => ({ args: ['--server', base, '--session', id, ...extra], env: { OPENCODE_PASSWORD: password } }),
    };
  } catch (e) {
    await stop();
    throw e;
  }
}

/** Gives the session a notice, as a message nobody typed: it starts a turn, or waits behind the one in hand. False when the server didn't take it. */
export async function giveNotice(o: OpenCodeApi & { session: string }, text: string): Promise<boolean> {
  return (await api(o, 'POST', `/api/session/${encodeURIComponent(o.session)}/synthetic`, { text, description: labelOf(text), delivery: 'queue' })) !== undefined;
}

/** The notice's short label, which the terminal shows in place of its words: its first sentence. */
export const labelOf = (text: string) => `konnect: ${(/^[^\n]*?[.:](?=\s|$)/.exec(text)?.[0] ?? text.split('\n')[0]).slice(0, 120)}`;

/** One of a session's items, as far as konnect reads it. */
interface Item { type?: unknown; outcome?: unknown; error?: { type?: unknown; message?: unknown } }

/** What the session is doing now; undefined when the server didn't answer. */
export async function sessionState(o: OpenCodeApi & { session: string }): Promise<ServedState | undefined> {
  const active = await api<{ data?: Record<string, unknown> }>(o, 'GET', '/api/session/active');
  if (!active?.data || typeof active.data !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(active.data, o.session)) return { state: 'working' };
  // Idle: failed when its last turn says so.
  const items = await api<{ data?: Item[] }>(o, 'GET', `/api/session/${encodeURIComponent(o.session)}/message?limit=10&order=desc`);
  const last = Array.isArray(items?.data) ? items.data.find((i) => i?.type === 'idle') : undefined;
  if (last?.outcome === 'failed') {
    const why = [last.error?.type, last.error?.message].filter((x): x is string => typeof x === 'string' && !!x.trim());
    const note = noteOf(why.length ? why.join(': ') : 'its last turn failed');
    return { state: 'failed', ...(note ? { note } : {}) };
  }
  return { state: 'idle' };
}

/**
 * Follows what the session is doing, every `everyMs`, keeping it in `path` for the agent's server;
 * `idleFrom` is told when it last went idle (undefined while it works), for the heartbeat. Resolves
 * with what stops it, which takes the file away.
 */
export function watchSession(o: OpenCodeApi & { session: string; path: string; everyMs?: number; idleFrom?: (at: number | undefined) => void; now?: () => number }): () => void {
  let last: string | undefined;
  let busy = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    try {
      const s = await sessionState(o);
      if (!s) return;
      const key = `${s.state}\n${s.note ?? ''}`;
      if (key === last) return;
      const was = last;
      last = key;
      keepServed(o.path, s);
      if (s.state === 'working') o.idleFrom?.(undefined);
      else if (!was || was.startsWith('working')) o.idleFrom?.((o.now ?? Date.now)());
    } finally { busy = false; }
  };
  void look();
  const t = setInterval(() => void look(), o.everyMs ?? 2_000);
  t.unref?.();
  return () => { clearInterval(t); rmSync(o.path, { force: true }); };
}
