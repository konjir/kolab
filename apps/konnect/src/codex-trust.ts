/**
 * Whether Codex trusts a folder. The first time Codex is started in one it asks, at every level,
 * `all` included, and it takes the answer from its own settings alone: a `-c` for it on the command
 * line is ignored (Codex 0.180). In a terminal that is the person's to answer, once. In the
 * background nobody is there to, and the agent would wait at the question for good. So before
 * `konnect agent run --background <name> codex` starts anything, konnect looks whether it was
 * answered, and asks the person here when it wasn't.
 *
 * The settings are read and written by Codex itself, through its app server (`codex app-server`,
 * JSON lines on its standard input and output: config/read, config/value/write), so konnect never
 * parses its config.toml or guesses where it is. Codex 0.149 to 0.180 answer both alike.
 */
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { createInterface } from 'node:readline';

type Env = Record<string, string | undefined>;
type Run = (cmd: string, args: string[], cwd: string) => Promise<{ code: number; out: string }>;

/** Codex's settings, as konnect asks Codex for them. */
export interface CodexSettings {
  /** The folders it holds an answer for, and the answer; undefined when Codex couldn't be asked. */
  folders(): Promise<Record<string, string | undefined> | undefined>;
  /** Keeps that the person trusts `folder`. */
  trust(folder: string): Promise<void>;
}

const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };

/**
 * The folders Codex looks for an answer under, when it is started in `cwd`: that folder, then the
 * repository it is in, whose own folder stands for its worktrees too. The last is where Codex keeps
 * an answer it is given, and so where konnect does.
 */
export async function trustFolders(cwd: string, run: Run): Promise<string[]> {
  const git = await run('git', ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], cwd).catch(() => undefined);
  const [top, common] = git?.code === 0 ? git.out.split('\n').map((l) => l.trim()) : [];
  // A submodule's shared folder is inside its parent's .git: its own top is its root.
  const root = top && common ? (basename(common) === '.git' ? dirname(common) : top) : undefined;
  return [...new Set([cwd, real(cwd), ...(root ? [real(root)] : [])])];
}

/** How long Codex is given to answer: it starts from nothing each time. */
const ANSWER_MS = 20_000;

/** One or more calls to `codex app-server`, in turn, each by its method; rejects when one fails or nothing answers. */
async function ask(env: Env, cwd: string, calls: [string, unknown][]): Promise<unknown[]> {
  const child = spawn('codex', ['app-server'], { cwd, env: env as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let over: Error | undefined;
  const fail = (e: Error) => { over ??= e; for (const w of waiting.values()) w.reject(over); waiting.clear(); };
  child.on('error', fail);
  child.on('exit', () => fail(new Error('codex app-server ended without answering')));
  child.stdin.on('error', fail);
  const timer = setTimeout(() => fail(new Error('codex app-server didn\'t answer')), ANSWER_MS);
  createInterface({ input: child.stdout }).on('line', (line) => {
    let m: { id?: unknown; result?: unknown; error?: { message?: unknown } };
    try { m = JSON.parse(line) as typeof m; } catch { return; }
    const w = typeof m?.id === 'number' ? waiting.get(m.id) : undefined;
    if (!w) return;
    waiting.delete(m.id as number);
    if (m.error) w.reject(new Error(String(m.error.message ?? 'codex refused'))); else w.resolve(m.result);
  });
  let id = 0;
  const call = (method: string, params: unknown) => new Promise<unknown>((resolve, reject) => {
    if (over) { reject(over); return; }
    waiting.set(++id, { resolve, reject });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  try {
    await call('initialize', { clientInfo: { name: 'konnect', title: 'konnect', version: '1' } });
    child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
    const out: unknown[] = [];
    for (const [method, params] of calls) out.push(await call(method, params));
    return out;
  } finally {
    clearTimeout(timer);
    child.kill();
  }
}

/**
 * A folder as one quoted word of a dotted key, as Codex reads a key's path: between the quotes a
 * backslash makes the next character itself, and nothing else is special. It is not JSON's
 * quoting, nor TOML's: from "\t" Codex reads a t, so a folder with a tab in its name, quoted as
 * JSON, had another folder trusted in its place (Codex 0.179).
 */
export const keyWord = (folder: string) => `"${folder.replace(/[\\"]/g, '\\$&')}"`;

export const codexSettings = (env: Env, cwd: string): CodexSettings => ({
  async folders() {
    try {
      const [read] = await ask(env, cwd, [['config/read', { includeLayers: false }]]) as [{ config?: { projects?: Record<string, { trust_level?: unknown } | null> | null } }];
      if (!read?.config) return undefined;
      return Object.fromEntries(Object.entries(read.config.projects ?? {}).map(([k, v]) => [k, typeof v?.trust_level === 'string' ? v.trust_level : undefined]));
    } catch { return undefined; }
  },
  async trust(folder) {
    await ask(env, cwd, [['config/value/write', { keyPath: `projects.${keyWord(folder)}.trust_level`, value: 'trusted', mergeStrategy: 'upsert' }]]);
  },
});

/** The folder Codex would ask about if it were started in `cwd`; null when it was answered already (either way), undefined when Codex can't say. */
export async function codexWouldAsk(cwd: string, settings: CodexSettings, run: Run): Promise<string | null | undefined> {
  const held = await settings.folders();
  if (!held) return undefined;
  const folders = await trustFolders(cwd, run);
  return folders.some((f) => held[f] !== undefined) ? null : folders.at(-1)!;
}

/** How many times a folder's trust is written before konnect gives up on Codex keeping it. */
const WRITES = 3;

/**
 * Has Codex keep that `folder` is trusted, and looks that it did. Codex reads its settings, changes
 * them and puts the whole file back, with nothing held between two of it: of two agents started at
 * once in different folders, one's answer can be lost to the other's write, though both writes
 * succeed. So what was written is read back, and written again when it isn't there. True when it
 * is seen kept; false when Codex could no longer be asked, so it may not be; an error when it was
 * written every time and never there after, whatever the cause.
 */
export async function keepTrusted(settings: CodexSettings, folder: string): Promise<boolean> {
  for (let i = 0; i < WRITES; i++) {
    await settings.trust(folder);
    const held = await settings.folders();
    if (!held) return false;
    if (held[folder] === 'trusted') return true;
  }
  throw new Error(`it wasn't in Codex's settings after ${WRITES} writes`);
}
