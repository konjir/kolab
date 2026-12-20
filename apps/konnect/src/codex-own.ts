/**
 * A person's own Codex developer instructions, where konnect gives Codex the agent's prompt
 * (docs/plans/konnect-control-board.md, step 7).
 *
 * Codex's `developer_instructions` is one value, and the last one given replaces the rest: of two
 * `-c developer_instructions=…` only the second reaches the model, and a `-c` replaces the one in
 * `config.toml` (tried on Codex 0.179.0 with `codex debug prompt-input`). konnect gives the
 * agent's prompt as a `-c` of that key (agents.ts), so a person's own would either replace it or
 * be replaced by it. Here is what lets konnect join the two itself, as it does for Claude Code's
 * `--append-system-prompt`:
 *
 *  - `ownDeveloperInstructions` takes the person's `-c developer_instructions=…` (and `--config`)
 *    out of what follows `codex`, and reads its value as Codex does (`codexValue`);
 *  - `codexKeptInstructions` says whether Codex's own `config.toml` names any, which konnect's
 *    `-c` replaces for the session, so the person is told as the agent starts.
 *
 * No TOML library, and no reading of Codex's configuration beyond that one line: a string's value
 * is read by hand, and anything that isn't one string is taken as the words typed, as Codex takes it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The value of a `-c key=value` as Codex reads it: a TOML string when it is one and nothing more
 * (basic or literal, on one line or several, a comment after it), else the words as typed, without
 * the white space and the quotes around them. Held to what Codex 0.179.0 does with each.
 */
export function codexValue(typed: string): string {
  const s = tomlString(typed);
  return s !== undefined ? s : typed.trim().replace(/^["']+/, '').replace(/["']+$/, '');
}

/** The string a TOML value spells, or undefined when it isn't one string and nothing more. */
function tomlString(typed: string): string | undefined {
  const v = typed.replace(/^[ \t]+/, '');
  const ends = (i: number) => /^[ \t]*(#[^\n]*)?\r?\n?$/.test(v.slice(i));
  for (const q of ['"""', "'''"]) {
    if (!v.startsWith(q)) continue;
    // A newline right after the opening quotes is not the string's; up to two quotes may stand before the closing three.
    let i = 3 + (v.startsWith('\r\n', 3) ? 2 : v[3] === '\n' ? 1 : 0);
    let out = '';
    for (;;) {
      if (i >= v.length) return undefined;
      if (v.startsWith(q, i)) {
        let end = i + 3;
        while (v[end] === q[0] && end < i + 5) { out += q[0]; end++; }
        return ends(end) ? out : undefined;
      }
      if (q === '"""' && v[i] === '\\') {
        // A backslash at a line's end takes the newline with it, and the white space that follows.
        const fold = /^\\[ \t]*\r?\n[ \t\r\n]*/.exec(v.slice(i));
        if (fold) { i += fold[0].length; continue; }
        const e = escapeAt(v, i);
        if (!e) return undefined;
        out += e.text; i += e.length; continue;
      }
      out += v[i++];
    }
  }
  if (v[0] === "'") {
    const end = v.indexOf("'", 1);
    return end > 0 && !/[\n\r]/.test(v.slice(1, end)) && ends(end + 1) ? v.slice(1, end) : undefined;
  }
  if (v[0] !== '"') return undefined;
  let out = '';
  for (let i = 1; i < v.length;) {
    const c = v[i];
    if (c === '"') return ends(i + 1) ? out : undefined;
    if (c === '\n' || c === '\r') return undefined;
    if (c === '\\') {
      const e = escapeAt(v, i);
      if (!e) return undefined;
      out += e.text; i += e.length; continue;
    }
    out += c; i++;
  }
  return undefined;
}

/** The escape that starts at `i` in a basic string: what it stands for, and how long it is. */
function escapeAt(v: string, i: number): { text: string; length: number } | undefined {
  const plain = ({ b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\u001b', '"': '"', '\\': '\\' } as Record<string, string>)[v[i + 1]];
  if (plain !== undefined) return { text: plain, length: 2 };
  const digits = ({ x: 2, u: 4, U: 8 } as Record<string, number>)[v[i + 1]];
  const hex = digits ? v.slice(i + 2, i + 2 + digits) : '';
  if (!digits || hex.length !== digits || !/^[0-9a-fA-F]+$/.test(hex)) return undefined;
  const code = parseInt(hex, 16);
  if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined;
  return { text: String.fromCodePoint(code), length: 2 + digits };
}

/** The value a `key=value` gives developer_instructions, as typed; undefined for any other key. Codex trims the key, and takes it bare. */
const typedFor = (kv: string): string | undefined => {
  const at = kv.indexOf('=');
  return at > 0 && kv.slice(0, at).trim() === 'developer_instructions' ? kv.slice(at + 1) : undefined;
};

/**
 * What follows `codex`, without the person's own developer instructions, and those as Codex reads
 * them: `-c developer_instructions=…`, `--config …`, and each with its value joined on (`-c…`,
 * `-c=…`, `--config=…`). Of several, the last, as in Codex. Nothing after `--` is a flag.
 */
export function ownDeveloperInstructions(extra: string[]): { rest: string[]; theirs?: string } {
  const rest: string[] = [];
  let theirs: string | undefined;
  for (let i = 0; i < extra.length; i++) {
    const w = extra[i];
    if (w === '--') { rest.push(...extra.slice(i)); break; }
    const apart = (w === '-c' || w === '--config') && extra[i + 1] !== undefined;
    const typed = apart ? typedFor(extra[i + 1])
      : w.startsWith('--config=') ? typedFor(w.slice('--config='.length))
      : /^-c./.test(w) ? typedFor(w.slice(2).replace(/^=/, '')) : undefined;
    if (typed === undefined) { rest.push(w); continue; }
    theirs = codexValue(typed);
    if (apart) i++;
  }
  return { rest, ...(theirs !== undefined ? { theirs } : {}) };
}

/**
 * Codex's own configuration file when it names developer instructions, which the `-c` konnect
 * gives replaces for the session: `config.toml` in `$CODEX_HOME`, `~/.codex` unless set. konnect
 * doesn't parse Codex's configuration: it looks only for a top-level `developer_instructions`
 * line, which is one before the file's first table. Home is read from the environment given,
 * never asked of the system, so nothing is read where none is named.
 */
export function codexKeptInstructions(env: Record<string, string | undefined>): string | undefined {
  const home = env.HOME || env.USERPROFILE;
  const dir = env.CODEX_HOME || (home ? join(home, '.codex') : undefined);
  if (!dir) return undefined;
  const path = join(dir, 'config.toml');
  let text: string;
  try { text = readFileSync(path, 'utf8'); } catch { return undefined; }
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) return undefined;
    if (/^\s*developer_instructions\s*=/.test(line)) return path;
  }
  return undefined;
}
