/**
 * The calls konnect's app makes about uploads (docs/plans/konnect-uploads.md), over the server's
 * HTTP routes (apps/server/src/uploads/http.ts), with the person's session cookie: the same
 * origin's requests send it, and the team is named by the path. Plain TypeScript, with no
 * framework, so a test (or another app) can use it as it is.
 *
 * A file goes up as its raw bytes, `application/octet-stream`, what it is in URI-encoded
 * `konnect-*` headers, through XMLHttpRequest, whose upload progress fetch doesn't report. It is
 * pending until a message is sent with it (`send`).
 */
import { uploadPath } from '@konjir/uploads/links';

/** Whether the person may make an artifact of it: sent, not deleted, in a conversation they can send in (the server refuses any other). */
export const canMakeArtifact = (u: { to?: string | null; message_id: string | null; deleted?: boolean }) => u.to !== null && u.message_id !== null && !u.deleted;

/** An upload as the server shows it to the person asking (libs/uploads' UploadView, as JSON). */
export interface Upload {
  id: string;
  team: string;
  /** Its conversation, as the person names it: `#general`, or the other member of a DM. */
  conversation: string;
  /** Where the person sends to its conversation (`#general`, a member), or null where they can't. */
  to?: string | null;
  file_name: string;
  content_type: string;
  bytes: number;
  uploaded_by: string;
  made_at: string;
  /** The message it went with; null while pending. */
  message_id: string | null;
  sent_at: string | null;
  /** Deleted: its bytes are gone. */
  deleted: boolean;
  /** Its link, as its message carries it. */
  link: string;
  can_delete: boolean;
}

/** What sending gives back: the message, and the uploads it carries. */
export interface Sent { message: string; uploads: Upload[] }

/** A refusal or failure from the server: its status, its code (`not_found`, `too_large`, …) and its words. */
export class UploadHttpError extends Error {
  override name = 'UploadHttpError';
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

/**
 * Sends one request's body, saying how much has gone (`progress`), and gives back the answer.
 * The default is XMLHttpRequest's; a test gives its own.
 */
export type Sender = (url: string, init: { method: string; headers: Record<string, string>; body: Blob; signal?: AbortSignal; progress?: (sent: number, total: number) => void }) => Promise<Response>;

export type Fetch = typeof fetch;
export interface ApiOptions {
  /** The server's origin; by default the page's own ('' makes addresses relative). */
  origin?: string;
  fetch?: Fetch;
  sender?: Sender;
}

const enc = encodeURIComponent;

async function answer<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let code = 'error';
  let message = `the server answered ${res.status}`;
  try {
    const b = (await res.json()) as { error?: string; message?: string };
    if (b.error) code = b.error;
    if (b.message) message = b.message;
  } catch { /* not JSON */ }
  if (res.status === 401) message = 'you are signed out: sign in again';
  throw new UploadHttpError(res.status, code, message);
}

/** XMLHttpRequest, for its upload progress, as a Sender. */
export const xhrSender: Sender = (url, init) => new Promise((resolve, reject) => {
  const x = new XMLHttpRequest();
  x.open(init.method, url);
  for (const [k, v] of Object.entries(init.headers)) x.setRequestHeader(k, v);
  if (init.progress) x.upload.onprogress = (e) => init.progress!(e.loaded, e.lengthComputable ? e.total : init.body.size);
  x.onload = () => resolve(new Response(x.responseText, { status: x.status, headers: { 'content-type': x.getResponseHeader('content-type') ?? 'application/json' } }));
  x.onerror = () => reject(new UploadHttpError(0, 'network', 'the upload stopped: check the connection and try again'));
  x.onabort = () => reject(new DOMException('the upload was stopped', 'AbortError'));
  init.signal?.addEventListener('abort', () => x.abort(), { once: true });
  if (init.signal?.aborted) { x.abort(); return; }
  x.send(init.body);
});

/** The `konnect-*` headers of a file's upload: each URI-encoded, so any name survives a header. */
export function uploadHeaders(o: { to: string; fileName: string; contentType?: string }): Record<string, string> {
  return {
    'content-type': 'application/octet-stream',
    'konnect-to': enc(o.to),
    'konnect-file-name': enc(o.fileName),
    ...(o.contentType ? { 'konnect-content-type': enc(o.contentType) } : {}),
  };
}

/** A team's uploads, as the signed-in person. */
export function uploadsApi(team: string, o: ApiOptions = {}) {
  const f: Fetch = o.fetch ?? ((...a) => fetch(...a));
  const sender = o.sender ?? xhrSender;
  const base = `${o.origin ?? ''}/api/teams/${enc(team)}/uploads`;
  return {
    team,
    /** Uploads a file for a message to `to` (`#channel`, or a member): pending until `send`. */
    upload: async (file: Blob & { name?: string }, u: { to: string; name?: string; signal?: AbortSignal; progress?: (sent: number, total: number) => void }) =>
      answer<Upload>(await sender(base, {
        method: 'POST', headers: uploadHeaders({ to: u.to, fileName: u.name ?? file.name ?? 'file', contentType: file.type || undefined }), body: file, signal: u.signal, progress: u.progress,
      })),
    /** Sends one message to `to` with these pending uploads, its words before them. */
    send: async (s: { to: string; uploads: string[]; message?: string; replyTo?: string; mentions?: string[]; nonce?: string }) =>
      answer<Sent>(await f(`${base}/send`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ to: s.to, uploads: s.uploads, ...(s.message ? { message: s.message } : {}), ...(s.replyTo ? { reply_to: s.replyTo } : {}), ...(s.mentions?.length ? { mentions: s.mentions } : {}), ...(s.nonce ? { nonce: s.nonce } : {}) }),
      })),
    /** Those of `ids` the person can see: one gone, or never there for them, is left out. */
    many: async (ids: string[]) => (await answer<{ uploads: Upload[] }>(await f(`${base}?ids=${ids.map(enc).join(',')}`))).uploads,
    /**
     * The sent uploads the person can see, newest first (a Library's Files): `in` one conversation
     * (`#channel`, a member), whose file names have `q`; `next` is the `before` of the page after.
     */
    list: async (o: { in?: string; q?: string; limit?: number; before?: string } = {}) => {
      const p = new URLSearchParams({ list: '1' });
      if (o.in) p.set('in', o.in);
      if (o.q) p.set('q', o.q);
      if (o.limit) p.set('limit', String(o.limit));
      if (o.before) p.set('before', o.before);
      return answer<{ uploads: Upload[]; next: string | null }>(await f(`${base}?${p}`));
    },
    /**
     * Copies it into a new artifact in its conversation, posted there in reply to its message
     * (docs/plans/konnect-references.md, "Make an artifact from a file"): the upload stays as it was.
     */
    makeArtifact: async (id: string, title?: string) =>
      answer<{ artifact: { id: string; title: string; kind: string }; message: unknown }>(await f(`${base}/${enc(id)}/artifact`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(title ? { title } : {}),
      })),
    /** Its bytes' address, by its name: images, video and sound inline, anything else (or `download`) an attachment. */
    contentUrl: (id: string, name?: string, download = false) => `${base}/${enc(id)}${name ? `/${enc(name)}` : ''}${download ? '?download=1' : ''}`,
    /** Deletes it, for everyone: its message says "File deleted". A pending one goes whole. */
    remove: async (id: string) => answer<{ deleted: string; file_name: string }>(await f(`${base}/${enc(id)}`, { method: 'DELETE' })),
    /** Its page in the app, as its message links to it. */
    href: (id: string, name: string) => uploadPath(team, id, name),
  };
}
export type UploadsApi = ReturnType<typeof uploadsApi>;
