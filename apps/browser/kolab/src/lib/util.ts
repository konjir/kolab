/** How long ago, in words. */
export function ago(at: string, now = Date.now()): string {
  const m = Math.round((now - new Date(at).getTime()) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export type DiffPart = { kind: 'same' | 'del' | 'ins'; text: string };

/** A word-level diff of `a` into `b`, longest common subsequence first. */
export function wordDiff(a: string, b: string): DiffPart[] {
  const x = a.split(/(\s+)/), y = b.split(/(\s+)/);
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (kind: DiffPart['kind'], text: string) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text; else out.push({ kind, text });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { push('same', x[i]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push('del', x[i++]);
    else push('ins', y[j++]);
  }
  while (i < n) push('del', x[i++]);
  while (j < m) push('ins', y[j++]);
  return out.filter((p) => p.text);
}

/** The next free element ID: the prefix most IDs share, and one past the highest number. */
export function nextElementId(ids: string[], fallback: string): string {
  const parsed = ids.map((id) => /^([A-Za-z]+)(\d+)$/.exec(id)).filter((m): m is RegExpExecArray => !!m);
  const counts = new Map<string, number>();
  for (const m of parsed) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  const prefix = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
  const max = Math.max(0, ...parsed.filter((m) => m[1] === prefix).map((m) => Number(m[2])));
  let next = max + 1;
  while (ids.includes(`${prefix}${next}`)) next++;
  return `${prefix}${next}`;
}

export const addr = (node: string, seq?: number | null, element?: string | null) =>
  `kj:${node}${seq ? `@${seq}` : ''}${element ? `#${element}` : ''}`;

/**
 * A `kj:` address as the go-to box takes it: `kj:[<kolab>/]<node>[@<version>][#<element>]`, a
 * quote selector ignored. This is the grammar's shape only; Kolab decides what the address names,
 * and whether the session may read it.
 */
export function parseKj(text: string): { kolab?: string; node: string; version?: number; element?: string } | undefined {
  const m = /^(?:kj:)?(?:([a-z0-9][a-z0-9-]*)\/)?([^/@#~\s]+)(?:@(\d+))?(?:#([^~\s]+))?(?:~q\(.*\))?$/.exec(text.trim());
  if (!m) return undefined;
  return { ...(m[1] ? { kolab: m[1] } : {}), node: m[2], ...(m[3] ? { version: Number(m[3]) } : {}), ...(m[4] ? { element: m[4] } : {}) };
}

/** Where the page shows an address: in the session's kolab, the node's page; in another, read in place. */
export function routeOf(a: { kolab?: string; node: string; version?: number; element?: string }, here: string): string {
  const tail = `${a.node}${a.version ? `@${a.version}` : ''}${a.element ? `#${a.element}` : ''}`;
  return !a.kolab || a.kolab === here ? `node/${tail}` : `read/${a.kolab}/${tail}`;
}

/**
 * The place an address names, with its kolab if it names one: `/k/<kolab>/<place>`, or `/<place>`
 * in the session's kolab. A place is apps/web's fragment without its `#/`: `node/orders@3#R1`,
 * `rulings/D104`, `inbox`. Its last `#…` is the URL's fragment, the element.
 */
export function parsePlace(pathname: string, hash = ''): { kolab?: string; place: string } {
  const h = pathname.replace(/^\/+/, '') + hash;
  const m = /^k\/([a-z0-9][a-z0-9-]*)(?:\/(.*))?$/.exec(h);
  return m ? { kolab: m[1], place: m[2] ?? '' } : { place: h };
}

/**
 * A place's address, as a link writes it. With a kolab, a copied one opens there, whichever kolab
 * the reader's session is in; the page's own links name none, and mean the session's.
 */
export function placeLink(place: string, kolab?: string): string {
  const hash = place.indexOf('#');
  const [path, frag] = hash < 0 ? [place, ''] : [place.slice(0, hash), place.slice(hash)];
  const enc = path.split('/').map((s) => encodeURIComponent(s).replace(/%40/g, '@')).join('/');
  return `/${kolab ? `k/${kolab}${enc ? '/' : ''}` : ''}${enc}${frag}`;
}

/**
 * An address in apps/web's form, its place in the fragment (`#/node/orders`, `#/k/hub/people`),
 * as a bookmark or an invite's link may still carry it: the path it is now, or undefined.
 */
export function fromLegacyHash(hash: string): string | undefined {
  if (!/^#\//.test(hash)) return undefined;
  return `/${hash.slice(2)}`;
}

/** A side of a case file, in words. */
export const sideWord = (seeks: string | null) => (seeks === 'change_intent' ? 'change the intent' : seeks === 'keep_intent' ? 'keep the intent' : 'no side recorded');
