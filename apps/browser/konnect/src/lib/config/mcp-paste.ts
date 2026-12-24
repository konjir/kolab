/**
 * MCP servers read from what a server's README gives to paste, whichever program it was written
 * for: JSON as Claude Code, Claude Desktop and Cursor (`mcpServers`), VS Code (`servers`) and
 * OpenCode (`mcp`) have it, Codex's TOML (`[mcp_servers.…]`), or a `claude mcp add` or
 * `codex mcp add` line. Each is turned into the one shape a profile keeps (ProfileMcp), so it runs
 * in every harness.
 *
 * A token is not to be kept (secrets.ts). A header's or a variable's value is kept only when it is
 * plainly harmless; any other is swapped for the name of a variable, and `notes` says which to set
 * on the machine. One in an argument or an address can't be named there, so that server is refused,
 * and `problems` says why. What a profile has no place for is said, never dropped in silence.
 * Nothing here throws, and nothing pasted is run.
 */
import { MCP_NAME, McpProblem, checkMcpServer, namesOf, type ProfileMcp } from '@konjir/types';
import { addressHoldsSecret, argumentHoldsSecret, harmless, isVariable } from './secrets.ts';

export interface Pasted { servers: ProfileMcp[]; notes: string[]; problems: string[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): Record<string, string> => (isObj(v) ? Object.fromEntries(Object.entries(v).filter((e) => ['string', 'number', 'boolean'].includes(typeof e[1])).map(([k, x]) => [k, String(x)])) : {});
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/** A name as a profile keeps one: "GitHub MCP" is github-mcp. */
export function serverName(given: string): string {
  const n = given.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 24).replace(/-+$/, '');
  return MCP_NAME.test(n) ? n : 'server';
}
const envName = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(?=\d)/, '_').slice(0, 64) || 'TOKEN';

/** The variable a whole value names, in any of the programs' ways of writing one; `$name` only in capitals, as a password may start with $. */
function variableIn(v: string): { name: string; default?: string } | undefined {
  const m = /^(?:\$\{(?:env:)?([A-Za-z_]\w{0,63})(?::-([^}]*))?\}|\{env:([A-Za-z_]\w{0,63})\}|\$([A-Z_][A-Z0-9_]{0,63}))$/.exec(v);
  const name = m && (m[1] ?? m[3] ?? m[4]);
  if (name) return isVariable(name) ? { name, ...(m[2] ? { default: m[2] } : {}) } : undefined;
  const input = /^\$\{input:([^}]+)\}$/.exec(v);
  return input && isVariable(envName(input[1]!)) ? { name: envName(input[1]!) } : undefined;
}
/** Words that stand where a value goes: <YOUR_TOKEN>, your-api-key, xxxx. */
const PLACEHOLDER = /^(?:<[^>]+>|\[[A-Za-z _-]+\]|your[-_ ].*|x{3,}|\.{3}|…)$/i;
/** What a harness would fill in, in an argument: only Claude Code does, and konnect passes arguments as they are. */
const FILLED_IN = /\$\{|\{env:|^\$[A-Z_]/;

/** A header's or a variable's value as a profile keeps it: plain, or a variable's name; `wants` is the variable to name in the place of one that may be a secret. */
function valueOf(key: string, given: string, wants: string, say: (note: string) => void): string {
  const authorization = /^authorization$/i.test(key);
  const bearer = authorization ? /^Bearer\s+(.+)$/i.exec(given.trim()) : null;
  const inner = bearer ? bearer[1]!.trim() : given.trim();
  const put = (name: string) => (bearer ? `Bearer \${${name}}` : `\${${name}}`);
  const named = variableIn(inner);
  if (named) {
    if (named.default) say(`${named.name} has no default here: set it on each machine that runs the agent.`);
    return put(named.name);
  }
  if (!bearer && !authorization && !PLACEHOLDER.test(inner) && !given.includes('${') && harmless(key, inner)) return inner;
  const scheme = authorization && !bearer ? /^([A-Za-z]+)\s+\S/.exec(inner)?.[1] : undefined;
  say(`the value of ${key} isn't kept here, as it may be a secret. Set ${wants} on each machine that runs the agent${scheme ? `, to all of it, ${scheme} included` : ''}.`);
  return put(wants);
}

/** Fields that say nothing a profile needs, or that are read elsewhere. */
const READ = new Set(['name', 'type', 'transport', 'url', 'serverUrl', 'httpUrl', 'uri', 'headers', 'http_headers', 'env_http_headers', 'bearer_token_env_var', 'command', 'args', 'env', 'environment', 'env_vars', 'enabled', 'disabled', 'description', 'title', 'gallery', 'version', '$schema']);

/** One server, whichever program's fields it has. */
function serverOf(given: string, s: Obj, out: Pasted): void {
  const plain = serverName(given);
  let name = plain;
  for (let n = 2; out.servers.some((x) => x.name === name); n++) name = `${plain.slice(0, 24 - `-${n}`.length)}-${n}`;
  const say = (note: string) => { out.notes.push(`${name}: ${note}`); };
  const refuse = (why: string) => { out.problems.push(`${name}: ${why}`); };
  const add = (server: Obj) => {
    try {
      out.servers.push(checkMcpServer({ ...server, unasked: false }));
    } catch (e) {
      if (!(e instanceof McpProblem)) throw e;
      refuse(`${e.message}.`);
      return;
    }
    const left = Object.keys(s).filter((k) => !READ.has(k));
    if (left.length) say(`${left.join(', ')} ${left.length === 1 ? 'isn\'t' : 'aren\'t'} kept: a profile has no place for ${left.length === 1 ? 'it' : 'them'}.`);
    if (s.disabled === true || s.enabled === false) say('it is turned off where this came from. Here it is on.');
  };
  const url = [s.url, s.serverUrl, s.httpUrl, s.uri].find((u): u is string => typeof u === 'string');
  const remote = (to: string, headers: Obj) => {
    if ([s.type, s.transport].some((t) => /^sse$/i.test(String(t))) || /\/sse\/?(?:[?#]|$)/i.test(to)) { refuse('it is reached over SSE, which konnect doesn\'t start agents with. Look for its HTTP address, which often ends in /mcp.'); return; }
    if (addressHoldsSecret(to)) { refuse('its address may hold a token. Take it out, and send it in a header that names a variable, if the server takes one.'); return; }
    add({ name, url: to, ...(Object.keys(headers).length ? { headers } : {}) });
  };
  const notVariable = 'something given as a variable\'s name isn\'t one. If it is a token, name the variable that holds it.';
  if (url !== undefined) {
    const headers: Record<string, string> = {};
    const own = envName(plain);
    // Each server's own, so that no server is ever sent another's key.
    const wants = (k: string) => { const v = /^authorization$/i.test(k) ? 'TOKEN' : envName(/^x-/i.test(k) ? k.slice(2) : k); return v.startsWith(`${own}_`) ? v : `${own}_${v}`.slice(0, 64); };
    for (const [k, v] of Object.entries(strings(s.headers ?? s.http_headers))) headers[k] = valueOf(k, v, wants(k), say);
    const fromNames = Object.entries(strings(s.env_http_headers));
    const bearer = typeof s.bearer_token_env_var === 'string' ? s.bearer_token_env_var : undefined;
    if ([...fromNames.map(([, v]) => v), ...(bearer === undefined ? [] : [bearer])].some((v) => !isVariable(v))) { refuse(notVariable); return; }
    for (const [k, v] of fromNames) headers[k] = `\${${v}}`;
    if (bearer !== undefined) headers.Authorization = `Bearer \${${bearer}}`;
    remote(url, headers);
    return;
  }
  // A program written with its arguments in one line is split, unless it is a path, which may hold spaces.
  const line = typeof s.command === 'string' ? (/^(?:[/~.]|[A-Za-z]:)/.test(s.command) ? [s.command] : shellWords(s.command)) : list(s.command);
  const words = [...line, ...list(s.args)];
  if (!words.length) { refuse('it has neither an address nor a command.'); return; }
  const [command, ...args] = words;
  // A bridge from a program to a URL, which every harness konnect starts reaches by itself.
  const plainArgs = args.filter((a) => a !== '-y' && a !== '--yes');
  if (command === 'npx' && plainArgs.length === 2 && /^mcp-remote(?:@.+)?$/.test(plainArgs[0]!) && /^https?:/.test(plainArgs[1]!)) {
    const before = out.servers.length;
    remote(plainArgs[1]!, {});
    if (out.servers.length > before) say('reached at its address, without mcp-remote.');
    return;
  }
  if (words.some((a, i) => argumentHoldsSecret(a, words[i - 1]))) { refuse('its command may hold a token, and konnect can\'t name a variable there. If the server can read it from a variable, fill it in by hand with that.'); return; }
  if (words.some((a) => FILLED_IN.test(a))) { refuse('its command has a variable in it, which only some programs fill in. Fill it in by hand, with the value itself if it is no secret, or a variable the server reads.'); return; }
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(strings(s.env ?? s.environment))) {
    if (!isVariable(k)) { refuse(notVariable); return; }
    env[k] = valueOf(k, v, k, say);
  }
  for (const k of list(s.env_vars)) { if (!isVariable(k)) { refuse(notVariable); return; } env[k] = `\${${k}}`; }
  add({ name, command, ...(args.length ? { args } : {}), ...(Object.keys(env).length ? { env } : {}) });
}

/** A name for a server given without one: its host's, or its package's. */
function guessName(s: Obj): string {
  const url = [s.url, s.serverUrl, s.httpUrl].find((u): u is string => typeof u === 'string');
  if (url) { try { const parts = new URL(url).hostname.split('.').filter((p) => !['www', 'mcp', 'api', 'com', 'dev', 'app', 'io', 'net', 'org', 'ai'].includes(p)); return parts[0] ?? 'server'; } catch { return 'server'; } }
  const words = [...(Array.isArray(s.command) ? list(s.command) : [String(s.command ?? '')]), ...list(s.args)].filter((w) => w && !w.startsWith('-') && !['npx', 'uvx', 'node', 'docker', 'run', 'bunx'].includes(w));
  const [last = 'server', scope = last] = (words[0] ?? 'server').replace(/(.)@[\w.-]+$/, '$1').split('/').reverse();
  // @playwright/mcp is playwright; @modelcontextprotocol/server-files is files.
  return (/^(?:mcp|server|mcp-server)$/.test(last) ? scope : last).replace(/^@/, '').replace(/^(?:mcp-server|server|mcp)-|-(?:mcp-server|mcp|server)$/g, '') || 'server';
}
const isServer = (v: unknown): v is Obj => isObj(v) && ['url', 'serverUrl', 'httpUrl', 'command'].some((k) => typeof v[k] === 'string' || Array.isArray(v[k]));

function fromObject(root: Obj, out: Pasted): void {
  const vs = isObj(root.mcp) && isObj(root.mcp.servers) ? root.mcp.servers : undefined;
  const held = [root.mcpServers, root.mcp_servers, root.servers, vs, root.mcp, root.context_servers].find(isObj);
  if (!held && isServer(root)) { serverOf(typeof root.name === 'string' ? root.name : guessName(root), root, out); return; }
  const servers = Object.entries(held ?? root).filter((e): e is [string, Obj] => isServer(e[1]));
  for (const [name, s] of servers) serverOf(name, s, out);
}

// ---- JSON, as it is pasted: with comments, a comma too many, or its braces left out ----

function readJson(text: string): Obj | undefined {
  let clean = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') { const from = i; for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++; clean += text.slice(from, i + 1); continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; clean += '\n'; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2); if (i < 0) break; i++; continue; }
    if (c === ',' && /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*(?:[}\]]|$)/.test(text.slice(i + 1))) continue;
    clean += c;
  }
  for (const t of [clean, `{${clean}}`]) { try { const v: unknown = JSON.parse(t); if (isObj(v)) return v; } catch { /* the next way */ } }
  return undefined;
}

// ---- Codex's TOML: its tables of MCP servers, and the values they hold ----

function readToml(text: string): Obj | undefined {
  let i = 0;
  const space = (lines = false) => { for (; i < text.length; i++) { if (text[i] === '#') { while (i < text.length && text[i] !== '\n') i++; i--; } else if (!(text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || (lines && text[i] === '\n'))) return; } };
  const fail = (): never => { throw new Error('not TOML konnect reads'); };
  const string = (): string => {
    const q = text[i]!;
    const from = i++;
    while (i < text.length && text[i] !== q) { if (text[i] === '\n') fail(); if (q === '"' && text[i] === '\\') i++; i++; }
    if (i >= text.length) fail();
    i++;
    return q === '"' ? JSON.parse(text.slice(from, i)) as string : text.slice(from + 1, i - 1);
  };
  const key = (): string[] => {
    const out: string[] = [];
    for (;;) {
      space();
      if (text[i] === '"' || text[i] === "'") out.push(string());
      else { const m = /^[\w-]+/.exec(text.slice(i, i + 200)); if (!m) return fail(); out.push(m[0]); i += m[0].length; }
      space();
      if (text[i] !== '.') return out;
      i++;
    }
  };
  const into = (o: Obj, path: string[]): Obj => path.reduce<Obj>((at, k) => { if (k === '__proto__') fail(); return (isObj(at[k]) ? at[k] : (at[k] = {})) as Obj; }, o);
  const pair = (o: Obj) => { const k = key(); if (text[i] !== '=') fail(); i++; space(); const last = k.pop()!; into(o, k)[last] = value(); };
  const value = (): unknown => {
    const c = text[i];
    if (c === '"' || c === "'") return string();
    if (c === '[') { i++; const out: unknown[] = []; for (;;) { space(true); if (text[i] === ']') { i++; return out; } if (i >= text.length) fail(); out.push(value()); space(true); if (text[i] === ',') i++; else if (text[i] !== ']') fail(); } }
    if (c === '{') { i++; const out: Obj = {}; for (;;) { space(true); if (text[i] === '}') { i++; return out; } if (i >= text.length) fail(); pair(out); space(true); if (text[i] === ',') i++; else if (text[i] !== '}') fail(); } }
    const m = /^[^\s,\]}#]+/.exec(text.slice(i, i + 200));
    if (!m) return fail();
    i += m[0].length;
    return m[0] === 'true' ? true : m[0] === 'false' ? false : Number(m[0].replaceAll('_', ''));
  };
  const root: Obj = {};
  let at = root;
  try {
    for (space(true); i < text.length; space(true)) {
      if (text[i] === '[') { i++; const k = key(); if (text[i] !== ']') fail(); i++; at = into(root, k); } else pair(at);
    }
    return root;
  } catch { return undefined; }
}

// ---- a command that adds one ----

/** Each command in some lines, as its words, as a shell splits them; a comment is left out, and nothing is expanded. */
function commandsIn(text: string): string[][] {
  const out: string[][] = [[]];
  let word: string | undefined;
  const end = () => { if (word !== undefined) out.at(-1)!.push(word); word = undefined; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "'") { const to = text.indexOf("'", i + 1); word = (word ?? '') + text.slice(i + 1, to < 0 ? undefined : to); i = to < 0 ? text.length : to; }
    else if (c === '"') { word ??= ''; for (i++; i < text.length && text[i] !== '"'; i++) { if (text[i] === '\\' && /["\\$`]/.test(text[i + 1] ?? '')) i++; word += text[i]; } }
    else if (c === '\\') { i++; if (text[i] === '\r') i++; if (text[i] !== undefined && text[i] !== '\n') word = (word ?? '') + text[i]; }
    else if (c === '#' && word === undefined) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; }
    else if (/[\n;|&]/.test(c)) { end(); if (out.at(-1)!.length) out.push([]); }
    else if (/\s/.test(c)) end();
    else word = (word ?? '') + c;
  }
  end();
  return out.filter((w) => w.length);
}
/** The words of a command. */
export const shellWords = (line: string): string[] => commandsIn(line)[0] ?? [];

/** Options of `mcp add` that take a value konnect has no use for. */
const TAKES_VALUE = new Set(['-s', '--scope', '--client-id', '--callback-port']);
const TAKES_NONE = new Set(['--client-secret']);

function fromCommand(words: string[], out: Pasted): void {
  const at = words.indexOf('mcp') + 1;
  if (words[at] === 'add-json') {
    const [name, given] = words.slice(at + 1).filter((w, i, all) => !w.startsWith('-') && !/^(?:-s|--scope)$/.test(all[i - 1] ?? ''));
    const s = given === undefined ? undefined : readJson(given);
    if (name && s) serverOf(name, s, out);
    return;
  }
  const s: { url?: string; transport?: string; headers: Record<string, string>; env: Record<string, string>; bearer_token_env_var?: string } = { headers: {}, env: {} };
  const rest: string[] = [];
  const dropped: string[] = [];
  const setEnv = (v: string) => { const [k, ...x] = v.split('='); s.env[k!] = x.join('='); };
  for (let i = at + 1; i < words.length; i++) {
    const w = words[i]!;
    if (w === '--') { rest.push(...words.slice(i + 1)); break; }
    // Once its name and program are read, what follows is the program's.
    if (rest.length > 1 && !/^https?:/.test(rest[1]!)) { rest.push(w); continue; }
    const [, name, inline] = /^(--?[\w-]+)(?:=(.*))?$/s.exec(w) ?? [];
    if (!name) { rest.push(w); continue; }
    const value = () => inline ?? words[++i] ?? '';
    if (name === '-e' || name === '--env') { setEnv(value()); while (/^[A-Za-z_]\w*=/.test(words[i + 1] ?? '')) setEnv(words[++i]!); }
    else if (name === '-H' || name === '--header') { const [k, ...v] = value().split(':'); s.headers[k!.trim()] = v.join(':').trim(); }
    else if (name === '--url') s.url = value();
    else if (name === '--bearer-token-env-var') s.bearer_token_env_var = value();
    else if (name === '-t' || name === '--transport') s.transport = value();
    else if (TAKES_VALUE.has(name)) { value(); if (!/^(?:-s|--scope)$/.test(name)) dropped.push(name); }
    else if (TAKES_NONE.has(name)) dropped.push(name);
    else { out.problems.push(`konnect doesn't know ${name.length > 30 ? 'an option' : name} in that command. Paste the server's JSON instead, or fill it in by hand.`); return; }
  }
  const [name, first, ...args] = rest;
  if (!name) return;
  const { env, headers, ...more } = s;
  const had = out.servers.length;
  if (s.url ?? (first && /^https?:/.test(first))) serverOf(name, { ...more, url: s.url ?? first, headers }, out);
  else if (first) serverOf(name, { command: [first, ...args], env }, out);
  if (dropped.length && out.servers.length > had) out.notes.push(`${out.servers.at(-1)!.name}: ${dropped.join(', ')} ${dropped.length === 1 ? 'isn\'t' : 'aren\'t'} kept: sign in to it from the harness, if it asks.`);
}

const ADDS = (w: string[]) => /^(?:claude|codex)$/.test(w[0] ?? '') && w[1] === 'mcp' && /^add(?:-json)?$/.test(w[2] ?? '');
const COMMAND = /^\s*(?:[$>%]\s+)?(?:claude|codex)\s+mcp\s+add(?:-json)?(?:\s|$)/m;

/** Every MCP server in what was pasted. Nothing found is a problem said; nothing pasted is nothing. */
export function readMcp(pasted: string): Pasted {
  const out: Pasted = { servers: [], notes: [], problems: [] };
  // Without a README's code fence.
  const text = pasted.replace(/^\s*```[\w-]*\s*$/gm, '').trim();
  if (!text) return out;
  if (!/^[{["]/.test(text) && COMMAND.test(text)) { for (const words of commandsIn(text)) { const w = /^[$>%]$/.test(words[0]!) ? words.slice(1) : words; if (ADDS(w)) fromCommand(w, out); } }
  else {
    const root = /^\s*\[\s*mcp_servers\s*\./m.test(text) ? readToml(text) : readJson(text);
    if (root) fromObject(root, out);
    else { out.problems.push('That can\'t be read. Paste the whole block: JSON, Codex\'s TOML, or a claude mcp add line.'); return out; }
  }
  if (!out.servers.length && !out.problems.length) out.problems.push('There is no MCP server in that.');
  // Two that read one variable, each given a value of its own there: it can hold only one.
  const by = new Map<string, string[]>();
  for (const s of out.servers) for (const n of namesOf(s)) by.set(n, [...(by.get(n) ?? []), s.name]);
  for (const [n, names] of by) if (names.length > 1) out.notes.push(`${names.join(' and ')} both read ${n}, so they are given the same value.`);
  out.notes = [...new Set(out.notes)];
  return out;
}

/** Servers many people add, each as its own documentation has it. A token is a variable to set on the machine. */
export const COMMON_SERVERS: { says: string; server: ProfileMcp }[] = [
  { says: 'Repositories, issues and pull requests', server: { name: 'github', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' }, unasked: false } },
  { says: 'Issues and projects', server: { name: 'linear', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' }, unasked: false } },
  { says: 'A browser it can drive', server: { name: 'playwright', command: 'npx', args: ['-y', '@playwright/mcp@latest'], unasked: false } },
  { says: 'Current documentation for libraries', server: { name: 'context7', url: 'https://mcp.context7.com/mcp', unasked: false } },
];

/** The servers the person's other profiles have that this one doesn't, one of each name, with the profile it is from. */
export function reusable(profiles: readonly { name: string; mcp?: ProfileMcp[] }[], here: string, has: readonly ProfileMcp[]): { from: string; server: ProfileMcp }[] {
  const seen = new Set(has.map((s) => s.name));
  return profiles.filter((p) => p.name !== here).flatMap((p) => (p.mcp ?? []).flatMap((server) => { if (seen.has(server.name)) return []; seen.add(server.name); return [{ from: p.name, server }]; }));
}
