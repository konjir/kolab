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
import { MAX_MCP_VALUE, MCP_NAME, McpProblem, checkMcpServer, namesOf, type ProfileMcp } from '@konjir/types';
import { addressHoldsSecret, argumentHoldsSecret, harmless, isVariable, namesSecret } from './secrets.ts';

export interface Pasted { servers: ProfileMcp[]; notes: string[]; problems: string[] }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v);
const strings = (v: unknown): Record<string, string> => (isObj(v) ? Object.fromEntries(Object.entries(v).filter((e) => isText(e[1])).map(([k, x]) => [k, String(x)])) : {});
/** Those of them whose value isn't text, by name. */
const notText = (v: unknown): string[] => (isObj(v) ? Object.keys(v).filter((k) => !isText(v[k])) : []);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isText).map(String) : []);
const some = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !(isObj(v) && !Object.keys(v).length);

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
/** Put before what a shell would have filled in, in a command that was pasted: $HOME, $(pwd), ~/x. Nothing pasted holds one (readMcp). */
const SHELL = '\ue000';
const unshelled = (s: string) => s.replaceAll(SHELL, '');
/** What a harness or a shell would fill in, in an argument: konnect passes arguments as they are. */
const FILLED_IN = /\ue000|\$\{|\{(?:env|file):|^\$[A-Z_]|%[A-Z_]{3,}%/;

/** A header's or a variable's value as a profile keeps it: plain, a variable's name, or nothing when it is empty; `wants` is the variable to name in the place of one that may be a secret. */
function valueOf(key: string, given: string, wants: string, say: (note: string) => void): string | undefined {
  if (!given.trim() && !namesSecret(key)) { say(`${key} is left out, as it has no value.`); return undefined; }
  const authorization = /^authorization$/i.test(key);
  const bearer = authorization ? /^Bearer\s+(.+)$/i.exec(given.trim()) : null;
  const inner = bearer ? bearer[1]!.trim() : given.trim();
  const put = (name: string) => (bearer ? `Bearer \${${name}}` : `\${${name}}`);
  const named = variableIn(inner);
  // A password may start with $ and go on in capitals.
  if (named && !(inner.startsWith('$') && inner[1] !== '{' && namesSecret(key) && !namesSecret(named.name))) {
    if (named.default) say(`${named.name} has no default here: set it on each machine that runs the agent.`);
    return put(named.name);
  }
  if (inner && !bearer && !authorization && !PLACEHOLDER.test(inner) && !given.includes('${') && harmless(key, inner)) return inner;
  const scheme = authorization && !bearer ? /^([A-Za-z]+)\s+\S/.exec(inner)?.[1] : undefined;
  say(inner ? `the value of ${key} isn't kept here, as it may be a secret. Set ${wants} on each machine that runs the agent${scheme ? `, to all of it, ${scheme} included` : ''}.` : `${key} has no value there. Set ${wants} on each machine that runs the agent.`);
  return put(wants);
}

/** Fields that say nothing a profile needs, or that are read either way. */
const READ = ['name', 'type', 'transport', 'enabled', 'disabled', 'description', 'title', 'gallery', 'version', '$schema'];
const READ_OF_URL = ['url', 'serverUrl', 'httpUrl', 'uri', 'headers', 'http_headers', 'env_http_headers', 'bearer_token_env_var'];
const READ_OF_COMMAND = ['command', 'args', 'env', 'environment', 'env_vars'];

/** One server, whichever program's fields it has. */
function serverOf(given: string, s: Obj, out: Pasted): void {
  const plain = serverName(given);
  let name = plain;
  for (let n = 2; out.servers.some((x) => x.name === name); n++) name = `${plain.slice(0, 24 - `-${n}`.length)}-${n}`;
  const say = (note: string) => { out.notes.push(`${name}: ${note}`); };
  const refuse = (why: string) => { out.problems.push(`${name}: ${why}`); };
  /** Adds it, and says what wasn't read of what it came with: `read` are the fields that were. */
  const add = (server: Obj, read: string[]) => {
    try {
      out.servers.push(checkMcpServer({ ...server, unasked: false }));
    } catch (e) {
      if (!(e instanceof McpProblem)) throw e;
      refuse(`${e.message}.`);
      return;
    }
    const variables = [...new Set([...Object.keys(isObj(s.env) ? s.env : {}), ...Object.keys(isObj(s.environment) ? s.environment : {}), ...list(s.env_vars)])].filter(isVariable);
    if (server.url !== undefined && variables.length) say(`${variables.join(', ')} ${variables.length === 1 ? 'isn\'t' : 'aren\'t'} kept: a server at an address is given no variables. If it needs a key, send it in a header.`);
    const left = Object.keys(s).filter((k) => ![...READ, ...read].includes(k) && some(s[k]) && !(server.url !== undefined && variables.length && ['env', 'environment', 'env_vars'].includes(k)));
    if (left.length) say(`${left.join(', ')} ${left.length === 1 ? 'isn\'t' : 'aren\'t'} kept: a profile has no place for ${left.length === 1 ? 'it' : 'them'}.`);
    if (s.disabled === true || s.enabled === false) say('it is turned off where this came from. Here it is on.');
  };
  const url = [s.url, s.serverUrl, s.httpUrl, s.uri].find((u): u is string => typeof u === 'string');
  // Before anything is looked for in it: a profile takes none so long, and looking would hold the page up.
  const long = `it has an address or an argument of more than ${MAX_MCP_VALUE.toLocaleString('en-US')} characters, the most a profile takes.`;
  const remote = (to: string, headers: Obj, read = READ_OF_URL) => {
    if (to.length > MAX_MCP_VALUE) { refuse(long); return; }
    if (FILLED_IN.test(to)) { refuse('its address has a variable in it, and konnect can\'t name one there. Fill it in by hand, with a token in a header.'); return; }
    if ([s.type, s.transport].some((t) => typeof t === 'string' && /^(?:ws|wss|websocket)$/i.test(t))) { refuse('it is reached over a WebSocket, which konnect doesn\'t start agents with. Look for its HTTP address.'); return; }
    if ([s.type, s.transport].some((t) => typeof t === 'string' && /^sse$/i.test(t)) || /\/sse\/?(?:[?#]|$)/i.test(to)) { refuse('it is reached over SSE, which konnect doesn\'t start agents with. Look for its HTTP address, which often ends in /mcp.'); return; }
    if (addressHoldsSecret(to)) { refuse('its address may hold a token. Take it out, and send it in a header that names a variable, if the server takes one.'); return; }
    add({ name, url: to, ...(Object.keys(headers).length ? { headers } : {}) }, read);
  };
  const notVariable = 'something given as a variable\'s name isn\'t one. If it is a token, name the variable that holds it.';
  // Something else in a field's place can't be read, and may be what the server needs.
  const odd = [['env', isObj], ['environment', isObj], ['headers', isObj], ['http_headers', isObj], ['env_http_headers', isObj], ['env_vars', (v: unknown) => Array.isArray(v) && v.every(isText)], ['bearer_token_env_var', (v: unknown) => typeof v === 'string']] as const;
  const [wrong] = odd.find(([k, ok]) => some(s[k]) && !ok(s[k])) ?? [];
  if (wrong) { refuse(`its ${wrong} isn't written in a way konnect reads.`); return; }
  if (new Set([s.url, s.serverUrl, s.httpUrl, s.uri].filter((u) => typeof u === 'string')).size > 1) say('it has more than one address: the first is kept.');
  if (url !== undefined) {
    const headers: Record<string, string> = {};
    const own = envName(plain);
    // Each server's own, so that no server is ever sent another's key.
    const wants = (k: string) => { const v = /^authorization$/i.test(k) ? 'TOKEN' : envName(/^x-/i.test(k) ? k.slice(2) : k); return v.startsWith(`${own}_`) ? v : `${own}_${v}`.slice(0, 64); };
    for (const of of [s.http_headers, s.headers]) {
      for (const [k, v] of Object.entries(strings(of))) { const kept = valueOf(k, unshelled(v), wants(k), say); if (kept !== undefined) headers[k] = kept; }
      for (const k of notText(of)) say(`${k} is left out, as its value isn't text.`);
    }
    const fromNames = Object.entries(strings(s.env_http_headers));
    const bearer = typeof s.bearer_token_env_var === 'string' ? s.bearer_token_env_var : undefined;
    if ([...fromNames.map(([, v]) => v), ...(bearer === undefined ? [] : [bearer])].some((v) => !isVariable(v))) { refuse(notVariable); return; }
    for (const [k, v] of fromNames) headers[k] = `\${${v}}`;
    if (bearer !== undefined) headers.Authorization = `Bearer \${${bearer}}`;
    remote(url, headers);
    return;
  }
  // A program written with its arguments in one line is split, unless it is a path, which may hold spaces.
  let line = list(s.command);
  if (typeof s.command === 'string') {
    line = [s.command];
    if (/\s/.test(s.command.trim()) && !/^(?:[/~.]|[A-Za-z]:)/.test(s.command)) {
      // Windows' \ is a folder's, and only a shell's before a quote or a space.
      const { commands, unclosed } = commandsIn(s.command.replace(/\\(?=[\w.%@-])/g, '\\\\'));
      if (commands.length !== 1 || unclosed || commands[0]!.some((w) => /^\d?[<>]/.test(w))) { refuse('its command is a line for a shell. Give the program alone, or run it with sh -c.'); return; }
      line = commands[0]!.map(unshelled);
    }
  }
  if (some(s.args) && !Array.isArray(s.args)) { refuse('its args aren\'t a list, so it can\'t be told where each ends.'); return; }
  if ([s.command, s.args].some((v) => Array.isArray(v) && !v.every(isText))) { refuse('its arguments aren\'t all text.'); return; }
  const words = [...line, ...list(s.args)];
  if (!words.length) { refuse('it has neither an address nor a command.'); return; }
  if (words.some((w) => unshelled(w).length > MAX_MCP_VALUE)) { refuse(long); return; }
  const [command, ...args] = words;
  // A bridge from a program to a URL, which every harness konnect starts reaches by itself.
  const plainArgs = args.filter((a) => a !== '-y' && a !== '--yes');
  if (command === 'npx' && plainArgs.length === 2 && /^mcp-remote(?:@.+)?$/.test(plainArgs[0]!) && /^https?:/.test(plainArgs[1]!)) {
    const before = out.servers.length;
    remote(plainArgs[1]!, {}, ['command', 'args']);
    if (out.servers.length > before) say('reached at its address, without mcp-remote.');
    return;
  }
  if (words.some((a) => FILLED_IN.test(a))) { refuse('its command has a variable in it, which a shell or only some programs fill in. Fill it in by hand, with the value itself if it is no secret, or a variable the server reads.'); return; }
  if (words.some((a, i) => argumentHoldsSecret(a, words[i - 1]))) { refuse('its command may hold a token, and konnect can\'t name a variable there. If the server can read it from a variable, fill it in by hand with that.'); return; }
  const env: Record<string, string> = {};
  for (const of of [s.environment, s.env]) {
    for (const [k, v] of Object.entries(strings(of))) {
      if (!isVariable(k)) { refuse(notVariable); return; }
      const kept = valueOf(k, unshelled(v), k, say);
      if (kept !== undefined) env[k] = kept;
    }
    for (const k of notText(of)) { if (!isVariable(k)) { refuse(notVariable); return; } say(`${k} is left out, as its value isn't text.`); }
  }
  for (const k of list(s.env_vars)) { if (!isVariable(k)) { refuse(notVariable); return; } env[k] = `\${${k}}`; }
  add({ name, command, ...(args.length ? { args } : {}), ...(Object.keys(env).length ? { env } : {}) }, READ_OF_COMMAND);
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
  const vs = isObj(root.mcp) && isObj(root.mcp.servers) ? root.mcp.servers : root.mcp;
  const held = [root.mcpServers, root.mcp_servers, root.servers, vs, root.context_servers].filter(isObj);
  if (!held.length && isServer(root)) { serverOf(typeof root.name === 'string' ? root.name : guessName(root), root, out); return; }
  // With nothing to say these are servers, one that is says so of those beside it.
  const all = held.length ? held.flatMap((h) => Object.entries(h)) : Object.values(root).some(isServer) ? Object.entries(root).filter(([, v]) => isObj(v)) : [];
  for (const [name, s] of all) {
    if (isServer(s)) serverOf(name, s, out);
    else out.problems.push(`${serverName(name)}: it has neither an address nor a command konnect knows.`);
  }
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

/**
 * The commands from `from` to the end of a line, each as its words, as a shell splits them; a comment
 * is left out. Nothing is expanded: SHELL is put before what a shell would have. `unclosed`: a quote
 * or a bracket isn't closed, so what was read runs on past its end.
 */
function commandsIn(text: string, from = 0): { commands: string[][]; end: number; unclosed: boolean } {
  const out: string[][] = [[]];
  let word: string | undefined;
  let unclosed = false;
  let i = from;
  const end = () => { if (word !== undefined) out.at(-1)!.push(word); word = undefined; };
  /** What starts here that a shell fills in, whole: $(…), `…` or $NAME. */
  const filled = (): string | undefined => {
    if (text[i] === '`') { const to = text.indexOf('`', i + 1); if (to < 0) unclosed = true; return text.slice(i, to < 0 ? undefined : to + 1); }
    if (text[i] !== '$') return undefined;
    if (text[i + 1] !== '(') return /^\$(?:\{[^}\n]*\}|\w+)/.exec(text.slice(i, i + 200))?.[0];
    let deep = 0;
    for (let at = i + 1; at < text.length; at++) { if (text[at] === '(') deep++; else if (text[at] === ')' && --deep === 0) return text.slice(i, at + 1); }
    unclosed = true;
    return text.slice(i);
  };
  const fill = (f: string) => { word = `${word ?? ''}${SHELL}${f}`; i += f.length - 1; };
  for (; i < text.length; i++) {
    const c = text[i]!;
    const f = filled();
    if (f) fill(f);
    else if (c === "'") { const to = text.indexOf("'", i + 1); if (to < 0) unclosed = true; word = (word ?? '') + text.slice(i + 1, to < 0 ? undefined : to); i = to < 0 ? text.length : to; }
    else if (c === '"') {
      word ??= '';
      for (i++; i < text.length && text[i] !== '"'; i++) {
        const g = filled();
        if (g) { fill(g); continue; }
        if (text[i] === '\\' && /["\\$`]/.test(text[i + 1] ?? '')) i++;
        word += text[i];
      }
      if (i >= text.length) unclosed = true;
    }
    else if (c === '\\') { i++; if (text[i] === '\r') i++; if (text[i] !== undefined && text[i] !== '\n') word = (word ?? '') + text[i]; }
    else if (c === '#' && word === undefined) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; }
    else if (c === '~' && word === undefined && /^~(?:[/\s]|$)/.test(text.slice(i, i + 2))) fill('~');
    else if (c === '\n') break;
    else if (/[;|&]/.test(c)) { end(); if (out.at(-1)!.length) out.push([]); }
    else if (/\s/.test(c)) end();
    else word = (word ?? '') + c;
  }
  end();
  return { commands: out.filter((w) => w.length), end: i, unclosed };
}
/** The words of a command. */
export const shellWords = (line: string): string[] => (commandsIn(line).commands[0] ?? []).map(unshelled);

/** Options of `mcp add` that take a value konnect has no use for. */
const TAKES_VALUE = new Set(['-s', '--scope', '--client-id', '--callback-port']);
const TAKES_NONE = new Set(['--client-secret']);

function fromCommand(words: string[], out: Pasted): void {
  const at = words.indexOf('mcp') + 1;
  if (words[at] === 'add-json') {
    const [name, given] = words.slice(at + 1).filter((w, i, all) => !w.startsWith('-') && !/^(?:-s|--scope)$/.test(all[i - 1] ?? ''));
    const s = given === undefined ? undefined : readJson(unshelled(given));
    if (name && s) serverOf(name, s, out);
    else if (name) out.problems.push(`${serverName(name)}: its JSON can't be read.`);
    return;
  }
  const s: { url?: string; transport?: string; headers: Record<string, string>; env: Record<string, string>; bearer_token_env_var?: string } = { headers: {}, env: {} };
  const rest: string[] = [];
  const dropped: string[] = [];
  const setEnv = (v: string) => { const [k, ...x] = v.split('='); s.env[k!] = x.join('='); };
  const setHeader = (v: string) => { const [k, ...x] = v.split(':'); s.headers[unshelled(k!).trim()] = x.join(':').trim(); };
  for (let i = at + 1; i < words.length; i++) {
    const w = words[i]!;
    if (w === '--') { rest.push(...words.slice(i + 1)); break; }
    // Once its name and program are read, what follows is the program's.
    if (rest.length > 1 && !/^https?:/.test(rest[1]!)) { rest.push(w); continue; }
    const [, name, inline] = /^(--?[\w-]+)(?:=(.*))?$/s.exec(w) ?? [];
    if (!name) { rest.push(w); continue; }
    const value = () => inline ?? words[++i] ?? '';
    if (name === '-e' || name === '--env') { setEnv(value()); while (/^[A-Za-z_]\w*=/.test(words[i + 1] ?? '')) setEnv(words[++i]!); }
    else if (name === '-H' || name === '--header') { setHeader(value()); while (/^[A-Za-z][\w-]*:\s/.test(words[i + 1] ?? '')) setHeader(words[++i]!); }
    else if (name === '--url') s.url = value();
    else if (name === '--bearer-token-env-var') s.bearer_token_env_var = value();
    else if (name === '-t' || name === '--transport') s.transport = value();
    else if (TAKES_VALUE.has(name)) { value(); if (!/^(?:-s|--scope)$/.test(name)) dropped.push(name); }
    else if (TAKES_NONE.has(name)) dropped.push(name);
    else { out.problems.push(`konnect doesn't know ${name.length > 30 ? 'an option' : name} in that command. Paste the server's JSON instead, or fill it in by hand.`); return; }
  }
  const [given, first, ...args] = rest;
  if (!given) return;
  const name = unshelled(given);
  const had = out.servers.length;
  const url = s.url ?? (first && /^https?:/.test(first) ? first : undefined);
  // It is asked for, never given in the line: a word after it would be taken for the server's name.
  if (dropped.includes('--client-secret') && !url) { out.problems.push('--client-secret takes no value in that command, so it can\'t be told which word is the server\'s name.'); return; }
  const more = s.url === undefined ? args : rest.slice(1);
  if (url !== undefined && more.length) { out.problems.push(`${serverName(name)}: there is more after its address than konnect knows. Paste the server's JSON instead, or fill it in by hand.`); return; }
  if (url !== undefined) serverOf(name, { ...s, url }, out);
  else if (first) serverOf(name, { ...s, command: [first, ...args] }, out);
  else out.problems.push(`${serverName(name)}: it has neither an address nor a command.`);
  if (dropped.length && out.servers.length > had) out.notes.push(`${out.servers.at(-1)!.name}: ${dropped.join(', ')} ${dropped.length === 1 ? 'isn\'t' : 'aren\'t'} kept: sign in to it from the harness, if it asks.`);
}

const ADDS = (w: string[]) => /^(?:claude|codex)$/.test(w[0] ?? '') && w[1] === 'mcp' && /^add(?:-json)?$/.test(w[2] ?? '');
/** A line that starts with a command that adds a server, after a prompt or sudo. */
const COMMAND = /^[ \t]*(?:[$>%][ \t]+)?(?:sudo[ \t]+)?(?=(?:claude|codex)[ \t]+mcp[ \t]+add(?:-json)?(?:\s|$))/gm;
/** Every such command, each read from the line it starts, so that a README's words around them (an apostrophe, say) are no part of them. */
function fromLines(text: string, out: Pasted): void {
  let left = '';
  let at = 0;
  let more = false;
  for (const m of text.matchAll(COMMAND)) {
    const from = m.index + m[0].length;
    if (from < at) continue;
    left += text.slice(at, m.index);
    const { commands, end, unclosed } = commandsIn(text, from);
    at = end;
    if (unclosed) { out.problems.push('A quote or a bracket in that command isn\'t closed.'); continue; }
    for (const w of commands) { if (ADDS(w)) fromCommand(w, out); else if (w.some((_, i) => ADDS(w.slice(i)))) left += ' claude mcp add x'; else more = true; }
    // Its options on a line of their own, with no \ before them.
    if (/^\s*\n[ \t]*--?[A-Za-z]/.test(text.slice(at))) out.problems.push('The line after that command starts with an option and isn\'t read. Join the two, or end the first with a \\.');
  }
  left += text.slice(at);
  if (more) out.notes.push('What comes after that command on its line isn\'t read. An address with & in it needs quotes around it.');
  if (/\bmcp\s+add(?:-json)?\s+\S|"(?:mcpServers|servers|command|url|serverUrl|httpUrl)"\s*:|^\s*\[mcp_servers\b/m.test(left.replace(/^\s*(?:#|\/\/).*$/gm, ''))) out.problems.push('Another line there looks like a server and isn\'t read. If it is one, paste it on its own.');
}

/** Every MCP server in what was pasted. Nothing found is a problem said; nothing pasted is nothing. */
export function readMcp(pasted: string): Pasted {
  const out: Pasted = { servers: [], notes: [], problems: [] };
  // Without a README's code fence.
  const text = unshelled(pasted).replace(/^\s*```[\w-]*\s*$/gm, '').trim();
  if (!text) return out;
  if (!/^[{["]/.test(text) && text.search(COMMAND) >= 0) fromLines(text, out);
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
