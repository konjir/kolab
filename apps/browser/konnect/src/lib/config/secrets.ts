/**
 * Whether something pasted may be kept in a profile, which the service keeps and every machine is
 * given. It is asked the safe way round: a value is kept when it is plainly harmless (a word, a
 * number, a path, an address with nothing in it), and anything else is taken for a secret. No list
 * of what tokens look like is ever whole, so one is used only where a value can't be swapped for a
 * variable's name and refusing everything unknown would refuse every server: arguments and addresses.
 */

/** A name's words: `clientSecret`, `X-API-Key` and `DB_PASS` alike. */
const wordsOf = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const SECRET_WORD = /^(?:.*(?:auth|token|secret|passw|passphrase|credential|cookie|apikey|bearer|signature|webhook).*|.*(?:pass|pwd|key)|pw|pat|pin|keys|session|sig|jwt|dsn|connection|conn|private|k)$/;
/** Whether a header, a variable or an option is named as a secret is. */
export const namesSecret = (name: string): boolean => wordsOf(name).some((w) => SECRET_WORD.test(w) && !ORDINARY.test(w));
/** Words that only end as a secret's name does. */
const ORDINARY = /^(?:mon|tur|turn|don|hoc|joc|whis|hot)key$|^(?:com|by|encom|sur|tres)pass$/;
/** Named for where something is reached, which is no secret when its address holds none. */
const namesConnection = (name: string) => wordsOf(name).every((w) => !SECRET_WORD.test(w) || /^(?:connection|conn|dsn)$/.test(w));
/** Whole words, so that MAX_TOKENS is a number of them and ACCOUNT_PIN is no count. */
const namesAmount = (name: string) => wordsOf(name).some((w) => /^(?:max|min|limit|count|size|num|timeout|ttl|seconds|ms|port)$/.test(w));
const namesPlace = (name: string) => /^(?:file|path|dir|folder)$/.test(wordsOf(name).at(-1) ?? '');

/** How the tokens of services many people use begin. */
const PREFIX = /(?:^|[^A-Za-z0-9])(?:(?:gh[a-z]_|github_pat_|glpat-|sk[-_]|pk[-_]|rk[-_]|xox[a-z]-|xapp-|AKIA|ASIA|AIza|ya29\.|eyJ|tvly-|fc-|ntn_|pypi-|hf_|lin_api_|figd_|dop_v1_|shp[a-z]{2}_|sbp_|whsec_|r8_|gsk_|xai-)[A-Za-z0-9]|(?:npm_|secret_)[A-Za-z0-9]{20})/;
/** How often a run turns between small and capital letters and digits: seldom in what people name, often in what is made at random. */
const turnsIn = (run: string) => (run.match(/(?<=[a-z])[A-Z]|(?<=\d)[A-Za-z]|(?<=[A-Za-z])\d/g) ?? []).length;
/** Whether text holds a run of characters nobody would write by hand: a token, wherever it is. */
export function holdsToken(given: string): boolean {
  // Without an image's digest and a model's day (claude-3-5-sonnet-20241022), which are no secret.
  const text = given.replace(/@sha256:[0-9a-f]{64}(?![0-9a-f])/gi, '').replace(/-20\d{6}(?!\w)/g, '');
  if (PREFIX.test(text) || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(text)) return true;
  // Base64, whose own / and + would cut it into runs too short to tell.
  if ((text.match(/[A-Za-z0-9+/]{24,}=*/g) ?? []).some((run) => turnsIn(run) >= run.length / 4)) return true;
  return (text.match(/[A-Za-z0-9_-]+/g) ?? []).some((run) => {
    const digits = run.replace(/\D/g, '').length;
    if (run.length >= 24 && digits >= 6 && /[A-Za-z]/.test(run) && !/^\w+(?:-[a-z]+)*-\d{4}-\d{2}-\d{2}$/.test(run)) return true;
    return run.split(/[_-]/).some((part) => {
      const mixed = /\d/.test(part) && /[A-Za-z]/.test(part);
      const turns = (part.match(/\d[A-Za-z]|[A-Za-z]\d/g) ?? []).length;
      return (part.length >= 16 && (mixed || /^\d+$/.test(part))) || (part.length >= 10 && turns >= 3) || (part.length >= 12 && turnsIn(part) >= part.length / 3)
        || (part.length >= 20 && (part.match(/[a-z][A-Z]/g) ?? []).length >= 5) || /[a-z]{28}/.test(part);
    });
  });
}

const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/** Whether an address holds a user or a password, a parameter that may be a secret, or a token in its path or host. */
export function addressHoldsSecret(url: string): boolean {
  // Read from the text and not by URL, which would refuse some of what is being looked for. A
  // password may hold a / of its own, so an @ anywhere before the query is a user's.
  const [, rest = ''] = /^[\w+.:-]+:\/\/(.*)$/is.exec(url.trim()) ?? [];
  const [path = '', ...query] = rest.split(/[?#]/);
  const colon = path.indexOf(':');
  if ((colon >= 0 && path.lastIndexOf('@') > colon) || /^[^/]*@/.test(path) || holdsToken(decoded(path)) || /hooks\./i.test(path)) return true;
  // SQL Server's parameters follow a ;, with no ? before them.
  const [place = '', ...after] = path.split(';');
  // …/key/abc and …/token=abc: what is named as a secret has it beside it. /auth/ and /session/ are places more often than not.
  const parts = place.split(/[/,]/).map(decoded);
  if (parts.some((p, i) => {
    // A port follows the host's own :.
    const at = p.search(i ? /[=:]/ : /=/);
    if (at > 0) return namesSecret(p.slice(0, at)) && !harmless(p.slice(0, at), p.slice(at + 1));
    const next = parts[i + 1];
    return i > 0 && !!next && !/^(?:oauth2?|auth|authorize|authenticate|authentication|sessions?|connections?|conn|private|pin|k)$/i.test(p) && !/^(?:mcp|sse|api|v\d+)$/i.test(next) && namesSecret(p);
  })) return true;
  return [...after, ...query].join('&').split(/[&;]/).filter(Boolean).some((pair) => {
    const at = pair.indexOf('=');
    const name = decoded(at < 0 ? '' : pair.slice(0, at)), value = decoded(pair.slice(at + 1));
    return !harmless(name, value);
  });
}

const WORD = /^[A-Za-z]+(?:[ _.-][A-Za-z]+)*(?:-\d{1,2})?$/;
const PATH = /^(?:\.{1,2}|~|[A-Za-z]:)?(?:[\\/][\w .@+-]*)+$/;
/** Whether a value can be kept as it is, under this name: only what is plainly no secret. */
export function harmless(name: string, value: string): boolean {
  const v = value.trim();
  if (v.length > 200) return false;
  if (v === '' || /^(?:true|false|yes|no|on|off|none|null)$/i.test(v)) return true;
  if (/^-?\d{1,7}(?:\.\d{1,4})?$/.test(v)) return !namesSecret(name) || namesAmount(name);
  // Where a secret is kept isn't one: --token-file /run/token.
  if (namesSecret(name)) return !holdsToken(v) && ((namesPlace(name) && PATH.test(v)) || (namesConnection(name) && /^[a-z][\w+.-]*:\/\/[^\s,;]+$/i.test(v) && !addressHoldsSecret(v)));
  if (holdsToken(v)) return false;
  if (/^[a-z][\w+.-]*:\/\//i.test(v)) return !addressHoldsSecret(v);
  // Words, and lists of them: eu-west-1, my-database, repos,issues, application/json.
  if (v.split(/\s*,\s*/).every((p) => (WORD.test(p) && p.length <= 40) || /^[a-z]+\/[a-z.+*-]+$/i.test(p))) return true;
  // A version or a day, and a path.
  return /^v?\d{1,4}(?:[.-]\d{1,3}){1,3}$/.test(v) || PATH.test(v) || /^\.{1,2}$/.test(v);
}

const ADDRESS = /(?<![\w+.-])[\w+.-]+:\/\/[^\s"']+/g;
/** A user and a password before an @, with no scheme to say so: root:x@tcp(host), admin:x@host. A package from somewhere else (npm:x@1, github:x/y@v1) isn't one, nor a port or a folder after the colon, nor JSON's "name":"@x/y". */
const USER = /(?:^|\/\/|[\s"'=(,])(?!(?:npm|jsr|github|gitlab|bitbucket|gist|git|file|workspace):)[^\s:/@"'=(,]*:(?!\d+\/|\/)[^\s@"']+@/;
/** An option that takes a user and a password, as curl's --user does; and what Docker's is given, which is no password. */
const TAKES_USER = /^-*(?:u|user|userpwd|proxy-user|login)$/i;
const userHoldsPassword = (v: string) => /^[^:/]+:./.test(v) && !/^(?:\d+:\d+|node:node|root:root|app:app|nobody:nogroup|nobody:nobody|www-data:www-data)$/.test(v);
/** An option on its own, whose value comes after it. */
const OPTION = /^--?([A-Za-z][\w.-]*)$/;

/** Whether what follows a name and its = or : may be a secret under that name: `text` from there on. */
function valueHoldsSecret(name: string, text: string): boolean {
  // Within { are names of their own, unless it is how a value is quoted: PWD={x}.
  if (/^\s*\{\s*(?:\}|\\*["']?[\w.-]+\\*["']?\s*[:=])/.test(text)) return false;
  // Through a bracket, and quotes that are themselves in quotes.
  const [lead, quote = ''] = /^[\s[{]*(\\*["'])?/.exec(text)!;
  const rest = text.slice(lead.length);
  const end = quote ? rest.indexOf(quote) : rest.search(/[\s;&|,"'\]}]/);
  return !harmless(name, end < 0 ? rest : rest.slice(0, end));
}

/** Whether a word after an option is that option's secret. */
function optionHoldsSecret(before: string, word: string): boolean {
  // --set password x, --header X-Api-Key x: the name is a word of its own.
  if (/^(?:x-)?(?:api[-_]?key|password|passwd|token|secret|access[-_]?token|auth[-_]?token|client[-_]?secret)$/i.test(before) && !word.startsWith('-') && !harmless(before, word)) return true;
  const name = OPTION.exec(before)?.[1];
  if (!name || /^(?:no|disable|skip|without)-/i.test(name)) return false;
  if (TAKES_USER.test(name) && userHoldsPassword(word)) return true;
  // Another option follows one that takes no value; a password may start with - too.
  if (/^--?[A-Za-z][A-Za-z-]*(?:=.*)?$|^-[A-Za-z]\d{1,5}$/s.test(word)) return false;
  return namesSecret(name) && !harmless(name, word);
}

/**
 * Whether a program or one of its arguments may hold a secret: `before` is the argument before it,
 * for an option whose value it is. A plain word can't be told from a password typed as one, so the
 * preview shows every argument that is kept.
 */
export function argumentHoldsSecret(arg: string, before = ''): boolean {
  if (holdsToken(arg) || /\b(?:bearer|basic)\s+\S/i.test(arg) || optionHoldsSecret(before, arg)) return true;
  if ((arg.match(ADDRESS) ?? []).some(addressHoldsSecret)) return true;
  const text = arg.replace(ADDRESS, ' ');
  if (USER.test(text.replace(/@sha256:[0-9a-f]{64}/gi, ''))) return true;
  // One that is a line of its own, as `sh -c` is given: each of its words, after the one before.
  const words = arg.split(/\s+/).map((w) => w.replace(/^[\\"'`(]+|[\\"'`);]+$/g, ''));
  if (words.some((w, i) => (i > 0 && optionHoldsSecret(words[i - 1]!, w)) || (/^-u./.test(w) && userHoldsPassword(w.slice(2))))) return true;
  // `--api_key=x`, `--env=DB_PASS=x`, `Password=x;` and `"Authorization": "x"`: every name there is, against what follows it.
  for (const m of text.matchAll(/(?<![\w.-])([\w.-]+)[\\"'\][]*\s*([=:])/g)) {
    const from = m.index + m[0].length;
    // An image and its tag: ghcr.io/x/token-server:latest.
    if (m[2] === ':' && text[m.index - 1] === '/' && /[\w.-]/.test(text[m.index - 2] ?? '') && /^[\w.-]+(?:[\s@]|$)/.test(text.slice(from))) continue;
    if (namesSecret(m[1]!) && valueHoldsSecret(m[1]!, text.slice(from))) return true;
    if (m[2] === '=' && TAKES_USER.test(m[1]!) && userHoldsPassword(/^\S*/.exec(text.slice(from))![0])) return true;
  }
  return false;
}

/** Whether something given as a variable's name is one, and not a token put in its place. */
export const isVariable = (name: string): boolean => /^[A-Za-z_]\w{0,63}$/.test(name) && !holdsToken(name);
