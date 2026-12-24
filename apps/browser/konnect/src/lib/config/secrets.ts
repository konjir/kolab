/**
 * Whether something pasted may be kept in a profile, which the service keeps and every machine is
 * given. It is asked the safe way round: a value is kept when it is plainly harmless (a word, a
 * number, a path, an address with nothing in it), and anything else is taken for a secret. No list
 * of what tokens look like is ever whole, so one is used only where a value can't be swapped for a
 * variable's name and refusing everything unknown would refuse every server: arguments and addresses.
 */

/** A name's words: `clientSecret`, `X-API-Key` and `DB_PASS` alike. */
const wordsOf = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const SECRET_WORD = /^(?:.*(?:auth|token|secret|passw|passphrase|credential|cookie|apikey|bearer|signature|webhook).*|pass|pwd|pw|pat|pin|key|keys|session|sig|jwt|dsn|connection|conn|private|k)$/;
/** Whether a header, a variable or an option is named as a secret is. */
export const namesSecret = (name: string): boolean => wordsOf(name).some((w) => SECRET_WORD.test(w));

/** How the tokens of services many people use begin. */
const PREFIX = /(?:^|[^A-Za-z0-9])(?:gh[a-z]_|github_pat_|glpat-|sk[-_]|pk[-_]|rk[-_]|xox[a-z]-|xapp-|AKIA|ASIA|AIza|ya29\.|eyJ|tvly-|fc-|ntn_|secret_|npm_|pypi-|hf_|lin_api_|figd_|dop_v1_|shp[a-z]{2}_|sbp_|pat-|whsec_|r8_|gsk_|xai-)[A-Za-z0-9]/;
/** Whether text holds a run of characters nobody would write by hand: a token, wherever it is. */
export function holdsToken(text: string): boolean {
  if (PREFIX.test(text) || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(text)) return true;
  return (text.match(/[A-Za-z0-9_-]+/g) ?? []).some((run) => {
    const digits = run.replace(/\D/g, '').length;
    if (run.length >= 24 && digits >= 6 && /[A-Za-z]/.test(run) && !/^\w+(?:-[a-z]+)*-\d{4}-\d{2}-\d{2}$/.test(run)) return true;
    return run.split(/[_-]/).some((part) => {
      const mixed = /\d/.test(part) && /[A-Za-z]/.test(part);
      const turns = (part.match(/\d[A-Za-z]|[A-Za-z]\d/g) ?? []).length;
      return (part.length >= 16 && (mixed || /^\d+$/.test(part))) || (part.length >= 10 && turns >= 3) || (part.length >= 20 && (part.match(/[a-z][A-Z]/g) ?? []).length >= 5);
    });
  });
}

const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
/** Whether an address holds a user or a password, a parameter that may be a secret, or a token in its path or host. */
export function addressHoldsSecret(url: string): boolean {
  // Read from the text and not by URL, which would refuse some of what is being looked for. A
  // password may hold a / of its own, so an @ anywhere before the query is a user's.
  const [, rest = ''] = /^[a-z][\w+.-]*:\/\/(.*)$/is.exec(url.trim()) ?? [];
  const [path = '', ...query] = rest.split(/[?#]/);
  if (/:[^/]*.*@|^[^/]*@/s.test(path) || holdsToken(decoded(path)) || /hooks\./i.test(path)) return true;
  return query.join('&').split('&').filter(Boolean).some((pair) => {
    const at = pair.indexOf('=');
    const name = decoded(at < 0 ? '' : pair.slice(0, at)), value = decoded(pair.slice(at + 1));
    return !harmless(name, value);
  });
}

const WORD = /^[A-Za-z]+(?:[ _.-][A-Za-z]+)*(?:-\d{1,2})?$/;
/** Whether a value can be kept as it is, under this name: only what is plainly no secret. */
export function harmless(name: string, value: string): boolean {
  const v = value.trim();
  if (v === '' || /^(?:true|false|yes|no|on|off)$/i.test(v)) return true;
  if (/^-?\d{1,7}(?:\.\d{1,4})?$/.test(v)) return !namesSecret(name) || /tokens|max|limit|count|size/i.test(name);
  if (namesSecret(name)) return false;
  if (v.length > 200 || holdsToken(v)) return false;
  if (/^[a-z][\w+.-]*:\/\//i.test(v)) return !addressHoldsSecret(v);
  // Words, and lists of them: eu-west-1, my-database, repos,issues, application/json.
  if (v.split(/\s*,\s*/).every((p) => (WORD.test(p) && p.length <= 40) || /^[a-z]+\/[a-z.+*-]+$/i.test(p))) return true;
  // A version or a day, and a path.
  return /^v?\d{1,4}(?:[.-]\d{1,3}){1,3}$/.test(v) || /^(?:\.{1,2}|~|[A-Za-z]:)?(?:[\\/][\w .@+-]*)+$/.test(v) || /^\.{1,2}$/.test(v);
}

const NAME_VALUE = /([A-Za-z][\w-]*)["']?\s*[=:]\s*("[^"]*"|'[^']*'|[^\s;&|,]+)/g;
/**
 * Whether a program or one of its arguments may hold a secret: `before` is the argument before it,
 * for an option whose value it is. A plain word can't be told from a password typed as one, so the
 * preview shows every argument that is kept.
 */
export function argumentHoldsSecret(arg: string, before = ''): boolean {
  if (holdsToken(arg) || /\b(?:bearer|basic)\s+\S/i.test(arg)) return true;
  const option = /^--?([A-Za-z][\w-]*)$/.exec(before);
  if (option && !arg.startsWith('-') && namesSecret(option[1]!) && !harmless(option[1]!, arg)) return true;
  if ((arg.match(/[a-z][\w+.-]*:\/\/[^\s"']+/gi) ?? []).some(addressHoldsSecret)) return true;
  // `--api_key=x`, `DB_PASS=x`, `Password=x;` and `"Authorization": "x"`, wherever they are.
  return [...arg.replace(/[a-z][\w+.-]*:\/\/[^\s"']+/gi, ' ').matchAll(NAME_VALUE)].some(([, name, value]) => namesSecret(name!) && !harmless(name!, value!.replace(/^["']|["']$/g, '')));
}

/** Whether something given as a variable's name is one, and not a token put in its place. */
export const isVariable = (name: string): boolean => /^[A-Za-z_]\w{0,63}$/.test(name) && !holdsToken(name);
