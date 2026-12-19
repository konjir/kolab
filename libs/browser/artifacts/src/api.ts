/**
 * The calls konnect's app makes about artifacts (docs/plans/konnect-artifacts.md), over the
 * server's HTTP routes (apps/server/src/artifacts/http.ts), with the person's session cookie: the
 * same origin's fetch sends it, and the team is named by the path. Plain TypeScript, with no
 * framework, so a test (or another app) can use it as it is.
 *
 * An upload is the raw bytes, `application/octet-stream`, what they are in URI-encoded
 * `konnect-*` headers. A version never changes, so the addresses of one (`?v=<n>`) are kept by the
 * browser and the app's service worker (offline.ts).
 */
import type { ArtifactKind } from '@konjir/artifacts/kinds';
import type { TableConflict, TableOp } from '@konjir/artifacts/table';

export type { ArtifactKind, TableConflict, TableOp };
export type Edit = 'maker' | 'members';

/** One version of an artifact. */
export interface ArtifactVersion {
  n: number;
  bytes: number;
  content_type: string;
  file_name: string | null;
  sha256: string;
  made_by: string;
  made_at: string;
}

/** An artifact as the server shows it to the person asking (libs/artifacts' ArtifactView, as JSON). */
export interface Artifact {
  id: string;
  /** Its team's name. */
  team: string;
  title: string;
  kind: ArtifactKind;
  language: string | null;
  edit: Edit;
  /** Its conversation, as the person names it: `#general`, or the other member of a DM. */
  conversation: string;
  made_by: string;
  made_at: string;
  latest_version: number;
  /** The version asked for, else the latest. */
  version: ArtifactVersion;
  /** Every version, oldest first, when one artifact is asked for. */
  versions?: ArtifactVersion[];
  /** Where it opens in konnect's app. */
  link: string;
  /** Its public link, and the version that shows there. */
  public: { url: string; version: number } | null;
  /** Whether the person may add a version; and change its settings, publish and delete it. */
  can_edit: boolean;
  can_manage: boolean;
  /** The version's text, for a text kind, when asked for. */
  text?: string;
}

/** What a public link shows, to anyone (GET /api/public/artifacts/:token). */
export interface PublicArtifact {
  id: string;
  team: string;
  title: string;
  kind: ArtifactKind;
  language: string | null;
  made_by: string;
  version: ArtifactVersion;
  text?: string;
}

/** What publishing takes, besides the bytes. */
export interface PublishOptions {
  /** Where: `#channel`, or a member's name. */
  to: string;
  title?: string;
  kind?: ArtifactKind;
  language?: string;
  fileName?: string;
  contentType?: string;
  /** Words to go with the card. */
  message?: string;
  replyTo?: string;
  edit?: Edit;
}

export interface VersionOptions { fileName?: string; contentType?: string; message?: string }

/** A refusal or failure from the server: its status, its code (`not_found`, `forbidden`, …) and its words. */
export class ArtifactHttpError extends Error {
  override name = 'ArtifactHttpError';
  /** A table's edit refused as a conflict (409): which operation, where, and what is there now. */
  conflict?: TableConflict;
  constructor(readonly status: number, readonly code: string, message: string, conflict?: TableConflict) { super(message); if (conflict) this.conflict = conflict; }
  /** Gone, or never there for this person: a deleted artifact, or one in a conversation they can't read. */
  get missing() { return this.status === 404 || this.status === 403; }
}

export type Fetch = typeof fetch;
export type Bytes = Blob | Uint8Array | ArrayBuffer | string;
export interface ApiOptions {
  /** The server's origin; by default the page's own ('' makes addresses relative). */
  origin?: string;
  fetch?: Fetch;
}

const enc = encodeURIComponent;
const query = (q: Record<string, string | number | boolean | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== false && v !== '') s.set(k, v === true ? '1' : String(v));
  const t = s.toString();
  return t ? `?${t}` : '';
};

async function answer<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let code = 'error';
  let message = `the server answered ${res.status}`;
  let conflict: TableConflict | undefined;
  try {
    const b = (await res.json()) as { error?: string; message?: string; conflict?: TableConflict };
    if (b.error) code = b.error;
    if (b.message) message = b.message;
    if (b.conflict) conflict = b.conflict;
  } catch { /* not JSON */ }
  if (res.status === 401) message = 'you are signed out: sign in again';
  throw new ArtifactHttpError(res.status, code, message, conflict);
}

/** The `konnect-*` headers of an upload: each set one URI-encoded, so any words survive a header. */
export function uploadHeaders(o: Partial<PublishOptions> & VersionOptions): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/octet-stream' };
  const put = (name: string, v: string | undefined) => { if (v !== undefined && v !== '') h[`konnect-${name}`] = enc(v); };
  put('to', o.to);
  put('title', o.title);
  put('kind', o.kind);
  put('language', o.language);
  put('file-name', o.fileName);
  put('content-type', o.contentType);
  put('message', o.message);
  put('reply-to', o.replyTo);
  put('edit', o.edit);
  return h;
}

const body = (b: Bytes): BodyInit => (b instanceof Uint8Array ? new Blob([b as Uint8Array<ArrayBuffer>]) : b);

/** A team's artifacts, as the signed-in person. */
export function artifactsApi(team: string, o: ApiOptions = {}) {
  const f: Fetch = o.fetch ?? ((...a) => fetch(...a));
  const base = `${o.origin ?? ''}/api/teams/${enc(team)}/artifacts`;
  const one = (id: string) => `${base}/${enc(id)}`;
  const json = (method: string, url: string, b: unknown) => f(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  return {
    team,
    /** The team's artifacts the person can see, newest first: `in` one conversation (`#name`, a member), `madeBy` one member's, `query` those whose titles have it. */
    list: async (q: { in?: string; madeBy?: string; query?: string; limit?: number; before?: string } = {}) =>
      answer<{ artifacts: Artifact[]; next: string | null }>(await f(`${base}${query({ in: q.in, made_by: q.madeBy, q: q.query || undefined, limit: q.limit, before: q.before })}`)),
    /** One, with all its versions, at `version` (else the latest); `text`, with its text, for a text kind. */
    get: async (id: string, q: { version?: number | null; text?: boolean } = {}) =>
      answer<Artifact>(await f(`${one(id)}${query({ v: q.version, text: q.text })}`)),
    /** Its bytes' address: images and SVG inline (for an <img>), anything else, or `download`, an attachment. */
    contentUrl: (id: string, version?: number | null, download = false) => `${one(id)}/content${query({ v: version, download })}`,
    /** A live one's (HTML, a diagram) sandboxed page, for an <iframe sandbox> without allow-same-origin. */
    frameUrl: (id: string, version?: number | null) => `${one(id)}/frame${query({ v: version })}`,
    /** A version's text. */
    text: async (id: string, version?: number | null) => {
      const res = await f(`${one(id)}/content${query({ v: version })}`);
      if (!res.ok) await answer(res);
      return res.text();
    },
    /** A version's bytes, as a Blob. */
    blob: async (id: string, version?: number | null) => {
      const res = await f(`${one(id)}/content${query({ v: version })}`);
      if (!res.ok) await answer(res);
      return res.blob();
    },
    /** Publishes `bytes` where `to` says, with a message carrying its card. */
    publish: async (bytes: Bytes, p: PublishOptions) =>
      answer<{ artifact: Artifact; message: string | null }>(await f(base, { method: 'POST', headers: uploadHeaders(p), body: body(bytes) })),
    /** Adds a version, said in a reply to its first message. */
    addVersion: async (id: string, bytes: Bytes, v: VersionOptions = {}) =>
      answer<{ artifact: Artifact; message: string | null }>(await f(`${one(id)}/versions`, { method: 'POST', headers: uploadHeaders(v), body: body(bytes) })),
    /** Publishes it at a public link (`version`, else the latest), publishes again, or takes the link down. */
    share: async (id: string, s: { public: boolean; version?: number }) => answer<Artifact>(await json('POST', `${one(id)}/share`, s)),
    /** Who may add versions: its maker (and their owner, and the team's), or anyone who can send in its conversation. */
    setEdit: async (id: string, edit: Edit) => answer<Artifact>(await json('POST', `${one(id)}/edit`, { edit })),
    /**
     * A table's edit (konjir_edit_table): `ops` applied in order to its latest version, all or none,
     * as one new version. One whose `was` is no longer so throws an ArtifactHttpError with `conflict`.
     */
    editTable: async (id: string, ops: TableOp[], message?: string) =>
      answer<{ artifact: Artifact; message: string | null; rows: number; columns: string[] }>(await json('POST', `${one(id)}/table`, { ops, ...(message ? { message } : {}) })),
    remove: async (id: string) => answer<{ deleted: string; title: string }>(await f(one(id), { method: 'DELETE' })),
  };
}
export type ArtifactsApi = ReturnType<typeof artifactsApi>;

/** A public link's artifact, for anyone, signed in or not. */
export function publicArtifactApi(token: string, o: ApiOptions = {}) {
  const f: Fetch = o.fetch ?? ((...a) => fetch(...a));
  const base = `${o.origin ?? ''}/api/public/artifacts/${enc(token)}`;
  return {
    get: async () => answer<PublicArtifact>(await f(base, { credentials: 'omit' })),
    contentUrl: (download = false) => `${base}/content${query({ download })}`,
    frameUrl: () => `${base}/frame`,
  };
}
export type PublicArtifactApi = ReturnType<typeof publicArtifactApi>;
