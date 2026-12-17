/**
 * konnect's uploads (docs/plans/konnect-uploads.md): files attached to a message, kept as they were
 * sent, and seen by whoever reads the message's conversation.
 *
 * Sending is two steps. `upload` keeps one file's bytes, pending: only its sender sees it. `send`
 * sends one message with the session's pending uploads for that conversation, its body their
 * lines (links.ts), and attaches them to it. A pending upload not sent within a day is swept.
 *
 * Every verb takes the caller's session token, as the engine's do, and asks the host who that is
 * and what it may read and send to (UploadHost). The rows are this module's own (migration 0074);
 * the bytes are the installation's store's (@konjir/blob-store), under keys of the module's own
 * (`teams/<team>/uploads/<id>`), which it checks itself. Who may do what:
 *
 *   upload, send           whoever can send in the conversation
 *   see                    a sent one: whoever can read its conversation; a pending one: its sender
 *   delete                 its sender, the sender's owner (for an agent's) and the team's owner
 *
 * One the caller can't see is answered as one that isn't there, so nothing says it exists.
 */
import type { Readable } from 'node:stream';
import type { BlobStore, ByteRange } from '@konjir/blob-store';
import type { Db } from '@konjir/db';
import { ulid } from 'ulid';
import type { Access, ConversationRef, UploadHost, Who } from './host.js';
import { MAX_MESSAGE_TEXT, textLength } from '@konjir/types';
import { messageBody, nameLine, sizeOf, wordsRoom } from './links.js';
import type { UploadSettings } from './settings.js';
import { contentTypeFor, isTextType } from './types.js';

/**
 * missing, refused (not the caller's to do, or the team is archived), limit (a request to change),
 * too_large (more bytes than a file or the team's quota takes), rate (too many at once), off.
 */
export type UploadRefusal = 'missing' | 'refused' | 'limit' | 'too_large' | 'rate' | 'off';

export class UploadError extends Error {
  override name = 'UploadError';
  constructor(readonly why: UploadRefusal, message: string) { super(message); }
}

export interface UploadView {
  id: string; team: string;
  /** Its conversation, as the caller names it: `#general`, `@bob`. */
  conversation: string;
  /** Where the caller sends to its conversation ('#general', or the other member), or null where they can't. */
  to: string | null;
  file_name: string; content_type: string; bytes: number;
  uploaded_by: string; made_at: string;
  /** The message it was sent with, and when; null while it is pending. */
  message_id: string | null; sent_at: string | null;
  /** Deleted: its bytes are gone, and its message says "File deleted". */
  deleted: boolean;
  /** Where it opens in konnect's app, as its message links to it. */
  link: string;
  /** Whether the caller may delete it. */
  can_delete: boolean;
  /** Its text, for a text file, when asked for (at most TEXT_MAX bytes of it). */
  text?: string;
  /** Its text was longer, and was cut at TEXT_MAX bytes. */
  text_cut?: boolean;
}

export interface UploadInput { to: string; bytes: Uint8Array; fileName: string; contentType?: string | null }

export interface SendInput {
  to: string;
  /** The uploads' ids, in the order they show. */
  uploads: string[];
  message?: string | null;
  replyTo?: string | null;
  /** Members the message's words mention, in a channel. */
  mentions?: string[] | null;
  /** The sender's own id for the message, so a retry sends it once. */
  nonce?: string | null;
}

interface Row {
  id: string; team_id: string; channel_id: string | null; dm_a: string | null; dm_b: string | null; uploaded_by: string;
  file_name: string; content_type: string; bytes: string | number; storage_key: string; message_id: string | null;
  made_at: Date | string; sent_at: Date | string | null; deleted_at: Date | string | null; purged_at: Date | string | null;
}

const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** A pending upload is kept this long unsent, then swept. */
export const PENDING_MS = 24 * 60 * 60_000;
/** One session holds at most this many pending uploads in a team: more waits for these to be sent or swept. */
export const PENDING_MAX = 100;
/** konjir_read_upload gives at most this much of a text file. */
export const TEXT_MAX = 1024 * 1024;
/** One member uploads at most this many files a minute, in each server process. */
export const UPLOADS_PER_MINUTE = 60;
/** Up to this many uploads in one list. */
export const LIST_MAX = 200;
/** A list or a search looks at up to this many uploads, past those the caller can't see. */
export const SEARCH_SCAN = 2000;

/** A search's words, as file names are matched: lowercased, at most 200 characters. */
const wordsOf = (q: string | null | undefined) => (typeof q === 'string' ? q.trim().toLowerCase().slice(0, 200) : '');

const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());
const conversationOf = (r: Row): ConversationRef => (r.channel_id ? { channel_id: r.channel_id } : { dm: [r.dm_a!, r.dm_b!] });
const sameConversation = (r: Row, c: ConversationRef) => ('channel_id' in c ? r.channel_id === c.channel_id : r.dm_a === c.dm[0] && r.dm_b === c.dm[1]);
const isSent = (r: Row) => r.message_id !== null;

/** An upload's key in the store. */
export const uploadKeyOf = (team: string, id: string) => `teams/${team}/uploads/${id}`;
const KEY = /^teams\/[a-z0-9][a-z0-9-]{0,99}\/uploads\/[0-9A-Z]{26}$/;
/** `key`, when it is an upload's; else refused, so the module never reads or writes another's. */
export const uploadKey = (key: string) => { if (!KEY.test(key)) throw new Error(`not an upload's key: ${String(key).slice(0, 200)}`); return key; };

/** A file's name as kept: its last part, on one line, at most 200 characters. */
export function fileNameOf(given: unknown): string {
  const name = nameLine(String(given ?? '').split(/[\\/]/).pop() ?? '').replace(/^\.+/, '').slice(0, 200).trim();
  if (!name) throw new UploadError('limit', 'an upload needs its file\'s name (konnect-file-name)');
  return name;
}

export class Uploads {
  private readonly db: Db;
  private readonly store: BlobStore | null;
  private readonly host: UploadHost;
  private readonly settings: { registry: { get<T>(d: { key: string; default: T; check(v: unknown): T; about: string }): Promise<T> }; keys: UploadSettings };
  private readonly offWhy: string;
  private readonly now: () => number;
  private readonly perMinute: number;
  private readonly scanBudget: number;
  private window = { at: 0, counts: new Map<string, number>() };

  /**
   * `store` null: uploads are off on this installation (a public host with no bucket), and every
   * verb that needs bytes says so; what is kept can still be listed and deleted.
   */
  constructor(o: { db: Db; store: BlobStore | null; host: UploadHost; settings: { registry: { get<T>(d: { key: string; default: T; check(v: unknown): T; about: string }): Promise<T> }; keys: UploadSettings }; offWhy?: string; now?: () => number; perMinute?: number; scanBudget?: number }) {
    this.db = o.db; this.store = o.store; this.host = o.host; this.settings = o.settings;
    this.perMinute = o.perMinute ?? UPLOADS_PER_MINUTE;
    this.scanBudget = o.scanBudget ?? SEARCH_SCAN;
    this.offWhy = o.offWhy ?? 'uploads are off on this installation: it has no store for them (KONJIR_ARTIFACT_BUCKET)';
    this.now = o.now ?? Date.now;
  }

  /** Whether this installation keeps uploads. */
  get on() { return this.store !== null; }

  /** The team a session works in: a route checks it is the one its path names. */
  async sessionTeam(token: string): Promise<string> { return (await this.host.whoIs(token)).team; }

  /** What the installation takes, for a client to check before it sends anything: the largest file, and the most a message carries. */
  async limits(token: string): Promise<{ max_bytes: number; per_message: number }> {
    await this.host.whoIs(token);
    return { max_bytes: await this.setting<number>('maxBytes'), per_message: await this.setting<number>('perMessage') };
  }

  /** The largest file (uploads.max_bytes): an upload stops reading past it. */
  maxBytes(): Promise<number> { return this.setting<number>('maxBytes'); }

  private setting<T>(k: keyof UploadSettings) { return this.settings.registry.get(this.settings.keys[k] as never) as Promise<T>; }

  private needStore(): BlobStore {
    if (!this.store) throw new UploadError('off', this.offWhy);
    return this.store;
  }

  /** Counts an upload of `actor`'s in this minute, refusing past perMinute (a fixed window, in this process). */
  private rate(actor: string) {
    const now = this.now();
    if (now - this.window.at >= 60_000) this.window = { at: now, counts: new Map() };
    const n = (this.window.counts.get(actor) ?? 0) + 1;
    if (n > this.perMinute) throw new UploadError('rate', `at most ${this.perMinute} files a minute: wait a minute, then send the rest`);
    this.window.counts.set(actor, n);
  }

  /** A write the database refused because the team is archived (its triggers), as a refusal. */
  private async archived<T>(team: string, fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (/\bteam \S+ is archived\b/.test(String((e as Error)?.message ?? ''))) throw new UploadError('refused', `team ${team} is archived, so it takes no new files and none are deleted`);
      throw e;
    }
  }

  // ---- What a caller may do

  private async row(who: Who, token: string, id: string): Promise<{ row: Row; access: Access }> {
    const none = () => new UploadError('missing', `team ${who.team} has no upload ${String(id).slice(0, 40)} you can see`);
    if (typeof id !== 'string' || !ID.test(id)) throw none();
    const row = (await this.db.query<Row>(`select * from upload where id = $1`, [id])).rows[0];
    if (!row) throw none();
    const access = await this.visible(who, token, row);
    if (!access) throw none();
    return { row, access };
  }

  /** What the caller may do in the upload's conversation, when it may see the upload at all. */
  private async visible(who: Who, token: string, row: Row): Promise<Access | undefined> {
    if (row.team_id !== who.team) return undefined;
    if (!isSent(row) && row.uploaded_by !== who.actor) return undefined;
    const access = await this.host.conversationAccess(token, conversationOf(row), row.team_id);
    return access.read ? access : undefined;
  }

  private async deletes(who: Who, row: Row): Promise<boolean> {
    if (row.uploaded_by === who.actor || who.owns_team) return true;
    return (await this.host.ownerOf(row.uploaded_by)) === who.actor;
  }

  private view(who: Who, row: Row, access: Access, canDelete: boolean): UploadView {
    return {
      id: row.id, team: row.team_id, conversation: access.label, to: access.send ? access.to : null, file_name: row.file_name, content_type: row.content_type, bytes: Number(row.bytes),
      uploaded_by: row.uploaded_by, made_at: iso(row.made_at)!, message_id: isSent(row) ? row.message_id : null, sent_at: isSent(row) ? iso(row.sent_at) : null,
      deleted: row.deleted_at !== null, link: this.host.appLink(row.team_id, row.id, row.file_name), can_delete: canDelete && row.deleted_at === null,
    };
  }

  /**
   * Refuses bytes past the team's quota (uploads.team_quota_bytes), and a file past the uploader's
   * PENDING_MAX, inside the transaction that adds it, under a lock of the team's own, so uploads at
   * once are counted one after another. Pending uploads count; deleted ones, whose bytes are gone, don't.
   */
  private async withinQuota(tx: Db, team: string, actor: string, adding: number): Promise<void> {
    const quota = await this.setting<number | null>('teamQuotaBytes');
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('konnect.upload_quota:' || $1, 0))`, [team]);
    // Counted under the lock too, so uploads at once can't all pass the cap.
    const pending = Number((await tx.query<{ n: string | number }>(
      `select count(*) as n from upload where team_id = $1 and uploaded_by = $2 and message_id is null`, [team, actor])).rows[0].n);
    if (pending >= PENDING_MAX) throw new UploadError('limit', `you have ${pending} files waiting to be sent: send them, or wait for them to be cleared, before you upload more`);
    if (quota === null) return;
    const used = Number((await tx.query<{ n: string | number }>(
      `select coalesce(sum(bytes), 0) as n from upload where team_id = $1 and deleted_at is null`, [team])).rows[0].n);
    if (used + adding > quota) throw new UploadError('too_large', `team ${team}'s uploads may take ${sizeOf(quota)} on this installation, and ${sizeOf(used)} is used: delete some, or ask an admin to raise uploads.team_quota_bytes`);
  }

  // ---- The verbs

  /** Keeps a file's bytes for a message to `to`, pending: no one else sees it until it is sent (send). */
  async upload(token: string, input: UploadInput): Promise<UploadView> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const conv = await this.host.conversationTo(token, input.to);
    const access = await this.host.conversationAccess(token, conv, who.team);
    if (!access.send) throw new UploadError('refused', `you can't send in ${access.label || input.to}, so you can't upload there`);
    if (!(input.bytes instanceof Uint8Array)) throw new UploadError('limit', 'give the file\'s bytes');
    const fileName = fileNameOf(input.fileName);
    if (!input.bytes.length) throw new UploadError('limit', `${fileName} is empty: there is nothing to send`);
    const max = await this.setting<number>('maxBytes');
    if (input.bytes.length > max) throw new UploadError('too_large', `a file is at most ${sizeOf(max)} on this installation, and ${fileName} is ${sizeOf(input.bytes.length)}`);
    this.rate(who.actor);
    const contentType = contentTypeFor({ fileName, given: input.contentType, bytes: input.bytes });
    const id = ulid();
    const key = uploadKey(uploadKeyOf(who.team, id));
    await store.put(key, input.bytes, contentType);
    try {
      await this.archived(who.team, () => this.db.transaction(async (tx) => {
        await this.withinQuota(tx, who.team, who.actor, input.bytes.length);
        await tx.query(
          `insert into upload(id, team_id, channel_id, dm_a, dm_b, uploaded_by, file_name, content_type, bytes, storage_key) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [id, who.team, 'channel_id' in conv ? conv.channel_id : null, 'dm' in conv ? conv.dm[0] : null, 'dm' in conv ? conv.dm[1] : null,
            who.actor, fileName, contentType, input.bytes.length, key]);
      }));
    } catch (e) { await store.delete([key]).catch(() => undefined); throw e; }
    const row = (await this.db.query<Row>(`select * from upload where id = $1`, [id])).rows[0];
    return this.view(who, row, access, true);
  }

  /**
   * Sends one message to `to` with the session's pending uploads, its words followed by a link to
   * each, and attaches them to it. Sent again with the same uploads (a retry, after an answer that
   * didn't arrive), it gives back the message they went with.
   */
  async send(token: string, input: SendInput): Promise<{ message: string; uploads: UploadView[] }> {
    this.needStore();
    const who = await this.host.whoIs(token);
    const ids = Array.isArray(input.uploads) ? input.uploads : [];
    const per = await this.setting<number>('perMessage');
    if (!ids.length) throw new UploadError('limit', 'name the uploads to send (uploads: [id, …])');
    if (ids.length > per) throw new UploadError('limit', `a message carries at most ${per} files on this installation, and this names ${ids.length}`);
    if (ids.some((i) => typeof i !== 'string' || !ID.test(i)) || new Set(ids).size !== ids.length) throw new UploadError('limit', 'uploads is a list of distinct upload ids');
    if (input.message !== undefined && input.message !== null && typeof input.message !== 'string') throw new UploadError('limit', 'message is text');
    const conv = await this.host.conversationTo(token, input.to);
    const access = await this.host.conversationAccess(token, conv, who.team);
    if (!access.send || !access.to) throw new UploadError('refused', `you can't send in ${access.label || input.to}`);

    const rows = (await this.db.query<Row>(`select * from upload where id = any($1::text[])`, [ids])).rows;
    const byId = new Map(rows.map((r) => [r.id, r]));
    const mine = ids.map((i) => byId.get(i)).filter((r): r is Row => !!r && r.team_id === who.team && r.uploaded_by === who.actor && r.deleted_at === null);
    if (mine.length !== ids.length) throw new UploadError('missing', `${ids.length - mine.length === 1 ? 'one of these uploads isn\'t' : 'some of these uploads aren\'t'} yours to send: upload the file again`);
    if (mine.some((r) => !sameConversation(r, conv))) throw new UploadError('refused', `an upload goes only to the conversation it was uploaded for, not ${access.label}`);
    // A retry: every one already went with the same message.
    const sentWith = new Set(mine.map((r) => (isSent(r) ? r.message_id : null)));
    if (sentWith.size === 1 && !sentWith.has(null)) return { message: mine[0].message_id!, uploads: mine.map((r) => this.view(who, r, access, true)) };
    if (mine.some((r) => r.message_id !== null)) throw new UploadError('refused', 'some of these uploads were sent already, with another message');

    const lines = mine.map((r) => ({ file_name: r.file_name, bytes: Number(r.bytes), link: this.host.appLink(r.team_id, r.id, r.file_name) }));
    const words = typeof input.message === 'string' ? input.message.trim() : '';
    const room = wordsRoom(lines);
    if (textLength(words) > room) {
      throw new UploadError('limit', `a message is at most ${MAX_MESSAGE_TEXT} characters, and these files' lines take ${MAX_MESSAGE_TEXT - room} of them: its words may have ${Math.max(0, room)}, and these have ${textLength(words)}`);
    }
    const body = messageBody(words, lines);
    // The uploads are attached in the transaction that inserts the message: both commit, or neither
    // does. Two sends of the same uploads at once: the later waits on their rows, finds them taken,
    // and its message is never sent.
    const attach = async (tx: Pick<Db, 'query'>, messageId: string) => {
      const got = (await tx.query<{ id: string }>(
        `update upload set message_id = $2, sent_at = now() where id = any($1::text[]) and team_id = $3 and uploaded_by = $4 and message_id is null and deleted_at is null returning id`,
        [ids, messageId, who.team, who.actor])).rows;
      if (got.length !== ids.length) throw new UploadError('refused', 'these uploads were sent with another message, or deleted, while this one was being sent');
    };
    const message = (await this.archived(who.team, () => this.host.send(token, access.to!, body, {
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      ...(Array.isArray(input.mentions) && input.mentions.length ? { mentions: input.mentions } : {}),
      ...(input.nonce ? { nonce: input.nonce } : {}),
      attach,
    }))).id;
    const now = (await this.db.query<Row>(`select * from upload where id = any($1::text[])`, [ids])).rows;
    // A nonce that names an earlier message (sent again, with nothing inserted) didn't attach them.
    if (now.some((r) => r.message_id !== message)) throw new UploadError('refused', `nonce ${input.nonce ?? ''} names another message you sent: give a new nonce for a new message`);
    await this.host.audit({ actor: who.actor, action: 'upload.sent', team: who.team, subject: message, detail: { uploads: ids, bytes: mine.reduce((n, r) => n + Number(r.bytes), 0) } });
    const shown = new Map(now.map((r) => [r.id, r]));
    return { message, uploads: ids.map((i) => this.view(who, shown.get(i)!, access, true)) };
  }

  /** One upload, as the caller sees it; with `text`, a text file's text. */
  async get(token: string, id: string, opts: { text?: boolean } = {}): Promise<UploadView> {
    const who = await this.host.whoIs(token);
    const { row, access } = await this.row(who, token, id);
    const v = this.view(who, row, access, await this.deletes(who, row));
    if (opts.text && !v.deleted && isTextType(row.content_type)) {
      // Only what is given is read: the first TEXT_MAX bytes, never the whole file.
      const size = Number(row.bytes);
      const cut = size > TEXT_MAX;
      const stream = await this.needStore().read(uploadKey(row.storage_key), { start: 0, end: Math.min(size, TEXT_MAX) - 1 });
      const parts: Buffer[] = [];
      for await (const b of stream) parts.push(Buffer.from(b as Uint8Array));
      try {
        // Cut, it may end inside a character: that one is left out (stream), not refused.
        v.text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts), { stream: cut });
        if (cut) v.text_cut = true;
      } catch { /* not UTF-8 after all: its details alone */ }
    }
    return v;
  }

  /** Those of `ids` the caller can see, for a message's uploads: one gone, or never there for them, is left out. */
  async many(token: string, ids: string[]): Promise<UploadView[]> {
    const who = await this.host.whoIs(token);
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((i) => typeof i === 'string' && ID.test(i)))].slice(0, 100);
    if (!wanted.length) return [];
    const rows = (await this.db.query<Row>(`select * from upload where id = any($1::text[]) and team_id = $2`, [wanted, who.team])).rows;
    const seen = new Map<string, Access | undefined>();
    const out: UploadView[] = [];
    for (const id of wanted) {
      const row = rows.find((r) => r.id === id);
      if (!row) continue;
      const k = `${row.channel_id ?? `${row.dm_a}|${row.dm_b}`}|${isSent(row) ? '' : row.uploaded_by}`;
      if (!seen.has(k)) seen.set(k, await this.visible(who, token, row));
      const access = seen.get(k);
      if (access) out.push(this.view(who, row, access, await this.deletes(who, row)));
    }
    return out;
  }

  /**
   * The team's sent uploads the caller can see, newest first: with `in`, one conversation's
   * ('#name', or a member); with `query`, those whose file names have it (any case). `before` is
   * the last id of the page before. A pending upload is never listed: it is its sender's tray, not
   * yet the conversation's. Deleted ones aren't either. At most SEARCH_SCAN uploads are looked at
   * a page: when that runs out first, the page may be short, even empty, and `next` is the last one
   * looked at, for the next page to go on from. `next` is null only at the end.
   */
  async list(token: string, opts: { in?: string | null; query?: string | null; limit?: number | null; before?: string | null } = {}): Promise<{ uploads: UploadView[]; next: string | null }> {
    const who = await this.host.whoIs(token);
    const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 50)) || 50, 1), LIST_MAX);
    const conv = opts.in ? await this.host.conversationTo(token, opts.in) : undefined;
    const before = typeof opts.before === 'string' && ID.test(opts.before) ? opts.before : null;
    const got = await this.scan(who, token, { words: wordsOf(opts.query), conv, inside: conv ? true : null, before, limit, budget: { scanned: 0 } });
    return { uploads: got.views, next: got.more ? got.next : null };
  }

  /**
   * Up to `limit` (20) sent uploads the caller can see whose file names have `query` (none: every
   * one), those of the conversation `in` names first, then the rest, each newest first
   * (docs/plans/konnect-references.md).
   */
  async search(token: string, opts: { query?: string | null; in?: string | null; limit?: number | null } = {}): Promise<UploadView[]> {
    const who = await this.host.whoIs(token);
    const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 20)) || 20, 1), LIST_MAX);
    const conv = opts.in ? await this.host.conversationTo(token, opts.in) : undefined;
    const budget = { scanned: 0 };
    const words = wordsOf(opts.query);
    const first = conv ? (await this.scan(who, token, { words, conv, inside: true, before: null, limit, budget })).views : [];
    const rest = first.length < limit ? (await this.scan(who, token, { words, conv, inside: conv ? false : null, before: null, limit: limit - first.length, budget })).views : [];
    return [...first, ...rest];
  }

  /**
   * Sent uploads the caller can see, newest first, a hundred rows at a time, until `limit` or the
   * scan's budget. `more`: there may be more past `next`, where the next page starts (the last one
   * given, or, when the budget ran out first, the last one looked at).
   */
  private async scan(who: Who, token: string, o: { words: string; conv: ConversationRef | undefined; inside: boolean | null; before: string | null; limit: number; budget: { scanned: number } }): Promise<{ views: UploadView[]; more: boolean; next: string | null }> {
    const views: UploadView[] = [];
    const access = new Map<string, Access | undefined>();
    const seen = async (r: Row) => {
      const k = r.channel_id ?? `${r.dm_a}|${r.dm_b}`;
      if (!access.has(k)) access.set(k, await this.visible(who, token, r));
      return access.get(k);
    };
    let before = o.before;
    for (;;) {
      const rows = (await this.db.query<Row>(
        `select * from upload where team_id = $1 and message_id is not null and deleted_at is null and ($2 = '' or strpos(lower(file_name), $2) > 0) and ($3::text is null or id < $3)
           and ($7::boolean is null or (coalesce(channel_id = $4::text, false) or coalesce(dm_a = $5::text and dm_b = $6::text, false)) = $7::boolean)
         order by id desc limit 100`,
        [who.team, o.words, before, o.conv && 'channel_id' in o.conv ? o.conv.channel_id : null, o.conv && 'dm' in o.conv ? o.conv.dm[0] : null, o.conv && 'dm' in o.conv ? o.conv.dm[1] : null, o.inside])).rows;
      const full = rows.length === 100;
      for (const [i, r] of rows.entries()) {
        o.budget.scanned++;
        const a = await seen(r);
        if (a) views.push(this.view(who, r, a, await this.deletes(who, r)));
        if (views.length === o.limit) {
          // More: past this batch, or one the caller can see left in it.
          let more = full;
          for (const rest of rows.slice(i + 1)) { if (more) break; more = !!(await seen(rest)); }
          return { views, more, next: r.id };
        }
        const last = i === rows.length - 1 && !full;
        if (o.budget.scanned >= this.scanBudget) return { views, more: !last, next: last ? null : r.id };
      }
      if (!full) return { views, more: false, next: null };
      before = rows[rows.length - 1]!.id;
    }
  }

  /**
   * What each of `ids` is for the caller, as a message's reference reads it: the upload (a pending
   * one only to its sender), or `forbidden` (another's pending one, or one in a conversation the
   * caller can't read: nothing more is said of it) or `gone` (deleted). An id that isn't one of
   * the team's uploads is left out.
   */
  async resolve(token: string, ids: string[]): Promise<Map<string, UploadView | 'forbidden' | 'gone'>> {
    const who = await this.host.whoIs(token);
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((i) => typeof i === 'string' && ID.test(i)))].slice(0, 500);
    const out = new Map<string, UploadView | 'forbidden' | 'gone'>();
    if (!wanted.length) return out;
    const rows = (await this.db.query<Row>(`select * from upload where id = any($1::text[]) and team_id = $2`, [wanted, who.team])).rows;
    const seen = new Map<string, Access | 'gone' | undefined>();
    for (const row of rows) {
      const k = `${row.channel_id ?? `${row.dm_a}|${row.dm_b}`}|${isSent(row) ? '' : row.uploaded_by}`;
      if (!seen.has(k)) {
        // A file sent in a channel deleted since (migration 0076) is gone, as if deleted.
        const v = await this.visible(who, token, row);
        seen.set(k, v ?? (row.channel_id && isSent(row) && row.team_id === who.team && (await this.host.conversationAccess(token, conversationOf(row), row.team_id)).gone ? 'gone' : undefined));
      }
      const access = seen.get(k);
      out.set(row.id, access === 'gone' ? 'gone' : !access ? 'forbidden' : row.deleted_at ? 'gone' : this.view(who, row, access, await this.deletes(who, row)));
    }
    return out;
  }

  /**
   * An upload, for another module to copy (an artifact made from it): what it is, where the caller
   * would send to its conversation (null where they can't), and `read`, its bytes. Only for whoever
   * may see it, and never a deleted one or one not yet sent.
   */
  async forCopy(token: string, id: string): Promise<{ upload: UploadView; to: string | null; read(): Promise<Uint8Array> }> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const { row, access } = await this.row(who, token, id);
    if (row.deleted_at) throw new UploadError('missing', `${row.file_name} was deleted`);
    if (!isSent(row)) throw new UploadError('refused', `${row.file_name} isn't sent yet: send it, then make an artifact of it`);
    const key = uploadKey(row.storage_key);
    return { upload: this.view(who, row, access, await this.deletes(who, row)), to: access.send ? access.to : null, read: () => store.get(key) };
  }

  /**
   * An upload's size and what it is, for whoever may see it, and `open`, which streams its bytes
   * (all of them, or a range the caller has checked against `bytes`) from the store as they are sent.
   */
  async content(token: string, id: string): Promise<{ bytes: number; content_type: string; file_name: string; open(range?: ByteRange): Promise<Readable> }> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const { row } = await this.row(who, token, id);
    if (row.deleted_at) throw new UploadError('missing', `${row.file_name} was deleted`);
    const key = uploadKey(row.storage_key);
    return { bytes: Number(row.bytes), content_type: row.content_type, file_name: row.file_name, open: (range) => store.read(key, range) };
  }

  /**
   * Deletes it, for everyone: its bytes go with the next sweep, and its message says "File
   * deleted". A pending one goes whole.
   */
  async remove(token: string, id: string): Promise<{ deleted: string; file_name: string; was?: 'pending' | 'sent' | 'deleted already' }> {
    const who = await this.host.whoIs(token);
    const { row } = await this.row(who, token, id);
    if (!(await this.deletes(who, row))) throw new UploadError('refused', `only ${row.uploaded_by}, their owner and the team's owner delete ${row.file_name}`);
    const done = (was: 'pending' | 'sent' | 'deleted already') => ({ deleted: row.id, file_name: row.file_name, was });
    if (row.deleted_at) return done('deleted already');
    if (!isSent(row)) {
      // Its row deleted queues its bytes (upload_gone). None deleted: it was sent meanwhile, and is
      // deleted as a sent one is, below.
      const gone = (await this.archived(row.team_id, () => this.db.query<{ id: string }>(`delete from upload where id = $1 and message_id is null returning id`, [row.id]))).rows;
      if (gone.length) return done('pending');
    }
    const marked = await this.archived(row.team_id, () => this.db.transaction(async (tx) => {
      const hit = (await tx.query<{ message_id: string | null }>(
        `update upload set deleted_at = now(), deleted_by = $2, purged_at = now() where id = $1 and deleted_at is null returning message_id`, [row.id, who.actor])).rows[0];
      if (hit) await tx.query(`insert into upload_purge(storage_key) values ($1) on conflict do nothing`, [row.storage_key]);
      return hit;
    }));
    if (!marked) return done('deleted already');
    row.message_id = marked.message_id;
    await this.host.audit({ actor: who.actor, action: 'upload.deleted', team: row.team_id, subject: row.id, detail: { file_name: row.file_name, message: row.message_id } });
    return done('sent');
  }

  /** How many files were sent in channel `channelId` of `team`, not deleted: for a channel's deletion to say (the server's channel-purge hook). */
  async inChannel(q: Pick<Db, 'query'>, team: string, channelId: string): Promise<number> {
    return (await q.query<{ n: number }>(`select count(*)::int as n from upload where team_id = $1 and channel_id = $2 and message_id is not null and deleted_at is null`, [team, channelId])).rows[0].n;
  }

  /**
   * In `tx`, a channel's purge (migration 0076; the server's channel-purge hook): every upload of
   * channel `channelId` of `team` goes, sent or pending, each one's stored object queued in
   * upload_purge for the sweep. Returns how many went.
   */
  async purgeChannel(tx: Pick<Db, 'query'>, team: string, channelId: string): Promise<number> {
    return (await tx.query(`delete from upload where team_id = $1 and channel_id = $2 returning id`, [team, channelId])).rows.length;
  }

  /**
   * Removes what nothing may show any more: pending uploads older than a day (their rows go), and
   * every object queued in upload_purge, by a deletion, a sweep or a team erased, from the store.
   * Run now and then; it does at most `batch` at a time, and says how many objects it removed.
   */
  async sweep(batch = 500): Promise<number> {
    if (!this.store) return 0;
    const stale = new Date(this.now() - PENDING_MS);
    // A pending upload in an archived team waits, as its team's writes do, for it to be unarchived or
    // erased. The outer delete asks again whether each is pending, so one sent meanwhile stays.
    await this.db.query(
      `delete from upload where message_id is null and made_at < $1 and id in (select id from upload u where message_id is null and made_at < $1 and not kj_team_archived(u.team_id) order by made_at limit $2)`,
      [stale, batch]);
    const queued = (await this.db.query<{ storage_key: string }>(`select storage_key from upload_purge order by queued_at limit $1`, [batch])).rows.map((r) => r.storage_key);
    if (!queued.length) return 0;
    // What the store couldn't delete waits at the back of the queue, so it never holds up the rest.
    // Only uploads' own keys go to the store, which other modules share: any other leaves the queue having deleted nothing.
    const ours = queued.filter((k) => KEY.test(k));
    const failed = new Set(ours.length ? await this.store.delete(ours).catch(() => ours) : []);
    const gone = queued.filter((k) => !failed.has(k));
    if (gone.length) await this.db.query(`delete from upload_purge where storage_key = any($1::text[])`, [gone]);
    if (failed.size) await this.db.query(`update upload_purge set queued_at = now() where storage_key = any($1::text[])`, [[...failed]]);
    return ours.length - failed.size;
  }
}

export type { ConversationRef, Who };
