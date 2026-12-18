/**
 * A profile's MCP servers and models (docs/plans/konnect-agent-config.md, section 10): their shape,
 * their limits, and the one check the engine keeps them to, which the CLI and the app read too.
 *
 * A secret is named, never kept: a header's or a variable's value is a plain value or the name of
 * an environment variable (`${NAME}`), which each machine supplies. konnect gives the harness the
 * name in the harness's own way of reading one, so the value never passes through konnect.
 */

/** The harnesses konnect starts, by the names `konnect agent run` takes. */
export const HARNESSES = ['claude', 'codex', 'opencode'] as const;
export type Harness = typeof HARNESSES[number];
/** What each is called to a person. */
export const HARNESS_NAMES: Record<Harness, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

/** One MCP server of a profile's: `url` or `command`, never both. */
export interface ProfileMcp {
  /** 1 to 24 lowercase letters, digits and hyphens; none starts with konnect, which is the agent's own. */
  name: string;
  /** Reached over the network: https, or http on the machine itself. */
  url?: string;
  /** With url: each value plain, a name alone (`${API_KEY}`), or for Authorization `Bearer ${NAME}`. */
  headers?: Record<string, string>;
  /** Started by the harness on the machine: a program, and its arguments. */
  command?: string;
  args?: string[];
  /** With command: each value plain, or a name alone (`${GITHUB_TOKEN}`). */
  env?: Record<string, string>;
  /** Whether the agent uses its tools without asking. */
  unasked: boolean;
}
/** The harness's own name for a model, for each harness a profile names one for. */
export type ProfileModels = Partial<Record<Harness, string>>;

/** MCP servers in one profile. */
export const MAX_PROFILE_MCP = 20;
/** A server's arguments, headers or variables, each. */
export const MAX_MCP_ENTRIES = 20;
/** A URL, a program, an argument or a value, in characters. */
export const MAX_MCP_VALUE = 1_000;
/** A model's name, in characters. */
export const MAX_MODEL = 100;
/** An MCP server's name. */
export const MCP_NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** An environment variable's name, as a value names one. */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** A header's name. */
const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
/** A value that is a name alone. */
const NAMED = /^\$\{([A-Za-z_][A-Za-z0-9_]{0,63})\}$/;
/** Authorization's one mix of words and a name. */
const BEARER = /^Bearer \$\{([A-Za-z_][A-Za-z0-9_]{0,63})\}$/;
/** What no value holds: control characters, and what hides or reorders text. */
const UNSEEN = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/;

/** What a profile's MCP servers or models are refused for: said to whoever wrote them. */
export class McpProblem extends Error {}

/** The variable a value names, when it is a name alone or Authorization's `Bearer ${NAME}`. */
export function namedIn(value: string): { name: string; bearer: boolean } | undefined {
  const alone = NAMED.exec(value);
  if (alone) return { name: alone[1], bearer: false };
  const bearer = BEARER.exec(value);
  return bearer ? { name: bearer[1], bearer: true } : undefined;
}

/** Every variable a server names: what must be set on a machine for it to start there. */
export const namesOf = (s: ProfileMcp): string[] => [...new Set([...Object.values(s.headers ?? {}), ...Object.values(s.env ?? {})].flatMap((v) => namedIn(v)?.name ?? []))];

const plain = (what: string, v: unknown): string => {
  if (typeof v !== 'string' || !v) throw new McpProblem(`${what} is text`);
  if (v.length > MAX_MCP_VALUE) throw new McpProblem(`${what} is at most ${MAX_MCP_VALUE.toLocaleString('en-US')} characters`);
  if (UNSEEN.test(v)) throw new McpProblem(`${what} holds a control character, or one that hides text`);
  return v;
};

/** A header's or a variable's value: plain, or a name alone; `Bearer ${NAME}` for Authorization alone. */
function value(what: string, v: unknown, authorization: boolean): string {
  const s = plain(what, v);
  if (namedIn(s) && (authorization || !BEARER.test(s))) return s;
  if (s.includes('${')) {
    throw new McpProblem(`${what} mixes words and a variable's name: it is a plain value or a name alone, as \${API_KEY}${authorization ? ', or Bearer ${GITHUB_TOKEN}' : ''}. Codex can't be given any other mix without konnect reading the secret`);
  }
  return s;
}

function entries(what: string, given: unknown, key: RegExp, keyWord: string, check: (k: string, v: unknown) => string): Record<string, string> {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new McpProblem(`${what} is an object of names and values`);
  const out: Record<string, string> = {};
  const list = Object.entries(given as Record<string, unknown>);
  if (list.length > MAX_MCP_ENTRIES) throw new McpProblem(`${what} holds at most ${MAX_MCP_ENTRIES}`);
  for (const [k, v] of list) {
    if (!key.test(k)) throw new McpProblem(`${what} has ${JSON.stringify(k.slice(0, 64))}, which isn't ${keyWord}`);
    out[k] = check(k, v);
  }
  return out;
}

/** Whether a URL is one a server may be reached at: https, or http on the machine itself. */
function checkUrl(what: string, given: unknown): string {
  const s = plain(`${what}'s url`, given);
  if (s.includes('${')) throw new McpProblem(`${what}'s url names a variable: a token goes in a header, as Authorization: Bearer \${NAME}, never in the url`);
  let u: URL;
  try { u = new URL(s); } catch { throw new McpProblem(`${what}'s url isn't one: it is https://…, or http://localhost:… on the machine itself`); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new McpProblem(`${what}'s url is https, or http on the machine itself (localhost, 127.0.0.1): ${u.protocol.slice(0, -1)} to ${u.hostname} isn't`);
  if (u.username || u.password) throw new McpProblem(`${what}'s url holds a user or a password: name a variable in a header instead`);
  return s;
}

/** One server, checked, with only the fields it may have, in one order. */
export function checkMcpServer(given: unknown, at = 'an MCP server'): ProfileMcp {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new McpProblem(`${at} is an object: name, url or command, and unasked`);
  const x = given as Record<string, unknown>;
  const known = ['name', 'url', 'headers', 'command', 'args', 'env', 'unasked'];
  const unknown = Object.keys(x).filter((k) => !known.includes(k));
  if (unknown.length) throw new McpProblem(`${at} has no ${unknown.join(', ')}: it has ${known.join(', ')}`);
  if (typeof x.name !== 'string' || !MCP_NAME.test(x.name)) throw new McpProblem(`${at}'s name is 1 to 24 lowercase letters, digits and -, such as github`);
  if (x.name.startsWith('konnect')) throw new McpProblem(`an MCP server's name doesn't start with konnect, which is the agent's own (${x.name})`);
  const what = `MCP server ${x.name}`;
  if (x.unasked !== undefined && typeof x.unasked !== 'boolean') throw new McpProblem(`${what}'s unasked is true or false`);
  const unasked = x.unasked === true;
  if ((x.url === undefined) === (x.command === undefined)) throw new McpProblem(`${what} has a url or a command, and not both`);
  if (x.url !== undefined) {
    if (x.args !== undefined || x.env !== undefined) throw new McpProblem(`${what} has a url: args and env are for a command`);
    const headers = x.headers === undefined ? {} : entries(`${what}'s headers`, x.headers, HEADER_NAME, 'a header\'s name', (k, v) => value(`${what}'s header ${k}`, v, k.toLowerCase() === 'authorization'));
    return { name: x.name, url: checkUrl(what, x.url), ...(Object.keys(headers).length ? { headers } : {}), unasked };
  }
  if (x.headers !== undefined) throw new McpProblem(`${what} has a command: headers are for a url`);
  const command = plain(`${what}'s command`, x.command);
  if (x.args !== undefined && !Array.isArray(x.args)) throw new McpProblem(`${what}'s args is a list`);
  const args = ((x.args ?? []) as unknown[]).map((a, i) => plain(`${what}'s argument ${i + 1}`, a));
  if (args.length > MAX_MCP_ENTRIES) throw new McpProblem(`${what} has at most ${MAX_MCP_ENTRIES} arguments`);
  const env = x.env === undefined ? {} : entries(`${what}'s env`, x.env, ENV_NAME, 'a variable\'s name', (k, v) => value(`${what}'s variable ${k}`, v, false));
  return { name: x.name, command, ...(args.length ? { args } : {}), ...(Object.keys(env).length ? { env } : {}), unasked };
}

/** A profile's MCP servers, whole: each checked, none named twice, at most MAX_PROFILE_MCP. */
export function checkMcp(given: unknown): ProfileMcp[] {
  if (!Array.isArray(given)) throw new McpProblem('mcp is a list, the whole of it: each { name, url or command, unasked }');
  if (given.length > MAX_PROFILE_MCP) throw new McpProblem(`a profile holds at most ${MAX_PROFILE_MCP} MCP servers (this is ${given.length})`);
  const seen = new Set<string>();
  return given.map((g, i) => {
    const s = checkMcpServer(g, `MCP server ${i + 1}`);
    if (seen.has(s.name)) throw new McpProblem(`two MCP servers are named ${s.name}: a name is one server's in its profile`);
    seen.add(s.name);
    return s;
  });
}

/** A profile's models, whole: for each harness named, its own name for a model, passed as written. */
export function checkModels(given: unknown): ProfileModels {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new McpProblem(`models is an object: a model for any of ${HARNESSES.join(', ')}`);
  const out: ProfileModels = {};
  for (const [k, v] of Object.entries(given as Record<string, unknown>)) {
    if (!(HARNESSES as readonly string[]).includes(k)) throw new McpProblem(`models names a model for ${HARNESSES.join(', ')}: ${JSON.stringify(k.slice(0, 40))} is none of them`);
    if (v === null || v === '') continue;
    if (typeof v !== 'string' || v.length > MAX_MODEL || !/^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/.test(v)) throw new McpProblem(`the model for ${HARNESS_NAMES[k as Harness]} is its own name for one, at most ${MAX_MODEL} letters, digits and . _ : / @ + -, such as claude-sonnet-5-5`);
    out[k as Harness] = v;
  }
  return out;
}
