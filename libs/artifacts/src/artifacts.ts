/**
 * konnect's artifacts (docs/plans/konnect-artifacts.md): a team's files with versions, each posted in
 * a conversation, where a message carries its card, and seen by whoever reads that conversation.
 *
 * Every verb takes the caller's session token, as the engine's do, and asks the host who that is and
 * what it may read and send to (ArtifactHost). The rows are this module's own (migration 0073); the
 * bytes are the store's (ArtifactStore). Who may do what:
 *
 *   see                          whoever can read its conversation
 *   make one                     whoever can send there
 *   add a version                with edit 'maker' (the default): its maker, the maker's owner (for
 *                                an agent's) and the team's owner; with 'members': whoever can send
 *                                in its conversation too
 *   set edit, publish, delete    its maker, the maker's owner and the team's owner; a Konjir admin
 *                                deletes too
 *
 * One the caller can't see is answered as one that isn't there, so nothing says it exists.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '@konjir/db';
import { ulid } from 'ulid';
import { FRAMED, contentTypeOf, detect, isText, looksLike, sizeOf, titleFrom, type ArtifactKind } from './kinds.js';
import { framePolicy, framedHtml, mermaidHtml, MERMAID_MODULE } from './frame.js';
import type { ArtifactHost, ConversationRef, Who } from './host.js';
import type { ArtifactSettings } from './settings.js';
import { artifactKey, keyOf, type ArtifactStore } from './store.js';
import { TableError, applyOps, readTable, tableFromCsv, tableToCsv, type CellInput, type Table, type TableConflict, type TableOp, type TableRead } from './table.js';

/** Why a verb refused: the server answers each as its own (404, 403, 413, 503). */
/**
 * missing, refused, limit (a request to change), too_large (more bytes than a version or the team's
 * quota takes), off, conflict (a table's edit whose `was` is no longer so: `conflict` says what is).
 */
export type ArtifactRefusal = 'missing' | 'refused' | 'limit' | 'too_large' | 'off' | 'conflict';

export class ArtifactError extends Error {
  override name = 'ArtifactError';
  constructor(readonly why: ArtifactRefusal, message: string, readonly conflict?: TableConflict) { super(message); }
}

/** A table's edit refused (table.ts' TableError) as the module's refusal: a conflict, or a request to change. */
const tableRefusal = (e: unknown) => (e instanceof TableError ? new ArtifactError(e.conflict ? 'conflict' : 'limit', e.message, e.conflict) : e);

/** How long after a table's version was said in its conversation its edits are quiet: the next said is the first edit after this. */
export const TABLE_QUIET_MS = 10 * 60_000;

/** What reading a table gives (konjir_read_table): its rows that match, and which version they are of. */
export interface TableView extends TableRead { artifact: string; title: string; version: number; latest_version: number; can_edit: boolean }

export type Edit = 'maker' | 'members';
export const EDITS: readonly Edit[] = ['maker', 'members'];

export interface ArtifactVersionView {
  n: number; bytes: number; content_type: string; file_name: string | null; sha256: string; made_by: string; made_at: string;
}

export interface ArtifactView {
  id: string; team: string; title: string; kind: ArtifactKind; language: string | null; edit: Edit;
  /** Its conversation, as the caller names it: `#general`, `@bob`. */
  conversation: string;
  made_by: string; made_at: string; latest_version: number;
  /** The version asked for, else the latest. */
  version: ArtifactVersionView;
  /** Every version, oldest first, when asked for one artifact. */
  versions?: ArtifactVersionView[];
  /** Where it opens in konnect's app, at this version. */
  link: string;
  /** Its public link and the version it shows, when it has one. */
  public: { url: string; version: number } | null;
  /** Whether the caller may add a version, and change its settings, publish and delete it. */
  can_edit: boolean; can_manage: boolean;
  /** The version's text, for a text kind, when asked for. */
  text?: string;
}

/** What publishing takes: the bytes, and what they are. */
export interface PublishInput {
  to: string;
  bytes: Uint8Array;
  title?: string | null;
  kind?: string | null;
  language?: string | null;
  fileName?: string | null;
  contentType?: string | null;
  /** Words of the message the card goes with. */
  message?: string | null;
  replyTo?: string | null;
  edit?: Edit | null;
  /** What it was made from, for its line in the audit log: an upload's id (konjir_artifact_from_upload). */
  from?: { upload: string } | null;
}

export interface VersionInput {
  bytes: Uint8Array; fileName?: string | null; contentType?: string | null; message?: string | null;
}

interface Row {
  id: string; team_id: string; channel_id: string | null; dm_a: string | null; dm_b: string | null; title: string; kind: ArtifactKind;
  language: string | null; edit: Edit; made_by: string; made_at: Date | string; latest_version: number; deleted_at: Date | string | null;
  deleted_by: string | null; public_token: string | null; public_version: number | null;
}
interface VersionRow {
  artifact_id: string; n: number; bytes: string | number; sha256: string; content_type: string; file_name: string | null; storage_key: string;
  made_by: string; made_at: Date | string; message_id: string | null;
}

const iso = (d: Date | string) => new Date(d).toISOString();
const conversationOf = (r: Row): ConversationRef => (r.channel_id ? { channel_id: r.channel_id } : { dm: [r.dm_a!, r.dm_b!] });
const versionView = (v: VersionRow): ArtifactVersionView => ({
  n: v.n, bytes: Number(v.bytes), content_type: v.content_type, file_name: v.file_name, sha256: v.sha256, made_by: v.made_by, made_at: iso(v.made_at),
});
const KIND_WORDS: Record<ArtifactKind, string> = { markdown: 'document', code: 'code', html: 'page', svg: 'SVG', mermaid: 'diagram', table: 'table', image: 'image', pdf: 'PDF', file: 'file' };

/** Up to this many artifacts in one list. */
export const LIST_MAX = 200;
/** A search looks at up to this many artifacts, past those the caller can't see. */
export const SEARCH_SCAN = 2000;

/**
 * An artifact in brief, as a search or a message's reference reads it: what it is, where, by whom,
 * and its latest version's size and type, without every version's details.
 */
export interface ArtifactBrief {
  id: string; team: string; title: string; kind: ArtifactKind; language: string | null;
  /** Its conversation, as the caller names it (`#general`, `@bob`), and where the caller would send to it (null where they can't). */
  conversation: string; to: string | null;
  made_by: string; made_at: string; latest_version: number;
  /** The latest version's size and type (null once its bytes are swept). */
  bytes: number | null; content_type: string | null;
  /** Where it opens in konnect's app, at its latest version. */
  link: string;
}

interface BriefRow extends Row { v_bytes: string | number | null; v_type: string | null }
const BRIEF_SQL = `select a.*, v.bytes as v_bytes, v.content_type as v_type from artifact a left join artifact_version v on v.artifact_id = a.id and v.n = a.latest_version`;

export class Artifacts {
  private readonly db: Db;
  private readonly store: ArtifactStore | null;
  private readonly host: ArtifactHost;
  private readonly settings: { registry: { get<T>(d: { key: string; default: T; check(v: unknown): T; about: string }): Promise<T> }; keys: ArtifactSettings };

  /**
   * `store` null: artifacts are off on this installation (a public host with no bucket), and every
   * verb says so, but what is kept can still be listed and deleted.
   */
  constructor(o: { db: Db; store: ArtifactStore | null; host: ArtifactHost; settings: { registry: { get<T>(d: { key: string; default: T; check(v: unknown): T; about: string }): Promise<T> }; keys: ArtifactSettings }; offWhy?: string }) {
    this.db = o.db; this.store = o.store; this.host = o.host; this.settings = o.settings;
    this.offWhy = o.offWhy ?? 'artifacts are off on this installation: it has no store for them (KONJIR_ARTIFACT_BUCKET)';
  }
  private readonly offWhy: string;

  /** Whether this installation keeps artifacts. */
  get on() { return this.store !== null; }

  /** The team a session works in: a route checks it is the one its path names. */
  async sessionTeam(token: string): Promise<string> { return (await this.host.whoIs(token)).team; }

  /** The most bytes one version may hold (artifacts.max_version_bytes): an upload stops reading past it. */
  maxVersionBytes(): Promise<number> { return this.setting<number>('maxVersionBytes'); }

  private setting<T>(k: keyof ArtifactSettings) { return this.settings.registry.get(this.settings.keys[k] as never) as Promise<T>; }

  private needStore(): ArtifactStore {
    if (!this.store) throw new ArtifactError('off', this.offWhy);
    return this.store;
  }

  // ---- What a caller may do

  private async row(who: Who, token: string, id: string): Promise<{ row: Row; access: { read: boolean; send: boolean; label: string; to: string | null } }> {
    const none = () => new ArtifactError('missing', `team ${who.team} has no artifact ${String(id).slice(0, 40)} you can see: konjir_list_artifacts lists them`);
    if (typeof id !== 'string' || !/^[0-9A-Z]{26}$/.test(id)) throw none();
    const row = (await this.db.query<Row>(`select * from artifact where id = $1`, [id])).rows[0];
    if (!row || row.team_id !== who.team || row.deleted_at) throw none();
    const access = await this.host.conversationAccess(token, conversationOf(row), row.team_id);
    if (!access.read) throw none();
    return { row, access };
  }

  private async manages(who: Who, row: Row): Promise<boolean> {
    if (row.made_by === who.actor || who.owns_team) return true;
    return (await this.host.ownerOf(row.made_by)) === who.actor;
  }

  private async edits(who: Who, row: Row, access: { send: boolean }): Promise<boolean> {
    if (row.edit === 'members' && access.send) return true;
    return this.manages(who, row);
  }

  // ---- Checking what is published

  private async checked(bytes: Uint8Array, kind: ArtifactKind, team: string): Promise<{ sha256: string }> {
    if (!(bytes instanceof Uint8Array)) throw new ArtifactError('limit', 'give the artifact\'s content');
    if (!bytes.length) throw new ArtifactError('limit', 'an artifact needs some content: this is empty');
    const max = await this.setting<number>('maxVersionBytes');
    if (bytes.length > max) throw new ArtifactError('too_large', `a version of an artifact is at most ${sizeOf(max)} on this installation, and this is ${sizeOf(bytes.length)}`);
    if (isText(kind)) {
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new ArtifactError('limit', `a ${kind} artifact is UTF-8 text, and this isn't: publish it as a file`); }
      if (kind === 'table') Artifacts.tableOf(text);
    }
    if (!looksLike(kind, bytes)) throw new ArtifactError('limit', `this isn't a ${kind === 'image' ? 'PNG, JPEG, GIF or WebP image' : 'PDF'}: publish it as a file`);
    return { sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  /**
   * Refuses bytes past the team's quota (artifacts.team_quota_bytes), inside the transaction that
   * adds them, under a lock of the team's own, so uploads at once are counted one after another.
   */
  private async withinQuota(tx: Db, team: string, adding: number): Promise<void> {
    const quota = await this.setting<number | null>('teamQuotaBytes');
    if (quota === null) return;
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('konnect.artifact_quota:' || $1, 0))`, [team]);
    const used = Number((await tx.query<{ n: string | number }>(
      `select coalesce(sum(v.bytes), 0) as n from artifact_version v join artifact a on a.id = v.artifact_id where a.team_id = $1 and a.purged_at is null`, [team])).rows[0].n);
    if (used + adding > quota) throw new ArtifactError('too_large', `team ${team}'s artifacts may take ${sizeOf(quota)} on this installation, and ${sizeOf(used)} is used: delete some, or ask an admin to raise artifacts.team_quota_bytes`);
  }

  /** A table's text as its table, or refused as the module refuses: CSV with a header row, within the limits (table.ts). */
  private static tableOf(text: string): Table {
    let t: Table;
    try { t = tableFromCsv(text); } catch (e) { throw new ArtifactError('limit', `this isn't a table konnect keeps: ${(e as Error).message}. Publish it as code (kind code) or a file`); }
    if (!t.columns.length) throw new ArtifactError('limit', 'a table has a header row naming its columns');
    return t;
  }

  private static title(given: string | null | undefined, fileName: string | null | undefined, kind: ArtifactKind): string {
    const t = (typeof given === 'string' ? given : titleFrom(fileName) ?? `Untitled ${KIND_WORDS[kind]}`).replace(/\s+/g, ' ').trim();
    if (!t) throw new ArtifactError('limit', 'an artifact\'s title has some words');
    if (t.length > 200) throw new ArtifactError('limit', 'an artifact\'s title is at most 200 characters');
    return t;
  }

  private body(o: { title: string; kind: ArtifactKind; n: number; link: string; message?: string | null; updated?: boolean }): string {
    const card = o.updated ? `📎 Updated ${o.title} to v${o.n}` : `📎 ${o.title} · ${KIND_WORDS[o.kind]}${o.n > 1 ? ` · v${o.n}` : ''}`;
    const words = typeof o.message === 'string' && o.message.trim() ? `${o.message.trim()}\n\n` : '';
    return `${words}${card}\n${o.link}`;
  }

  // ---- The verbs

  /** Publishes an artifact in the conversation `to` names, with a message carrying its card. */
  async publish(token: string, input: PublishInput): Promise<{ artifact: ArtifactView; message: string | null }> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const conv = await this.host.conversationTo(token, input.to);
    const access = await this.host.conversationAccess(token, conv, who.team);
    if (!access.send || !access.to) throw new ArtifactError('refused', `you can't send in ${access.label || input.to}, so you can't publish there`);
    let found;
    try { found = detect({ kind: input.kind, fileName: input.fileName, contentType: input.contentType, language: input.language, bytes: input.bytes }); } catch (e) { throw new ArtifactError('limit', (e as Error).message); }
    let { kind, language } = found;
    // CSV nobody called a table, that isn't one konnect keeps (past its limits, a quote never closed): code, as CSV was before tables.
    if (kind === 'table' && !input.kind) {
      try { Artifacts.tableOf(new TextDecoder('utf-8', { fatal: true }).decode(input.bytes)); } catch { kind = 'code'; language = 'csv'; }
    }
    const edit = input.edit ?? 'maker';
    if (!EDITS.includes(edit)) throw new ArtifactError('limit', 'edit is maker or members');
    const title = Artifacts.title(input.title, input.fileName, kind);
    const { sha256 } = await this.checked(input.bytes, kind, who.team);
    const id = ulid();
    const key = keyOf(who.team, id, ulid());
    const contentType = contentTypeOf(kind, input.contentType, input.fileName);
    const fileName = input.fileName ? String(input.fileName).split(/[\\/]/).pop()!.slice(0, 200) : null;
    await store.put(artifactKey(key), input.bytes, contentType);
    try {
      await this.db.transaction(async (tx) => {
        await this.withinQuota(tx, who.team, input.bytes.length);
        await tx.query(
          `insert into artifact(id, team_id, channel_id, dm_a, dm_b, title, kind, language, edit, made_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [id, who.team, 'channel_id' in conv ? conv.channel_id : null, 'dm' in conv ? conv.dm[0] : null, 'dm' in conv ? conv.dm[1] : null, title, kind, language, edit, who.actor]);
        await tx.query(
          `insert into artifact_version(artifact_id, n, bytes, sha256, content_type, file_name, storage_key, made_by) values ($1, 1, $2, $3, $4, $5, $6, $7)`,
          [id, input.bytes.length, sha256, contentType, fileName, key, who.actor]);
      });
    } catch (e) { await store.delete([key]).catch(() => undefined); throw e; }
    let message: string | null = null;
    try {
      message = (await this.host.send(token, access.to, this.body({ title, kind, n: 1, link: this.host.appLink(who.team, id), message: input.message }), input.replyTo ? { replyTo: input.replyTo } : {})).id;
    } catch (e) {
      // Nothing half-made: without its message, the artifact goes too.
      await this.db.query(`delete from artifact where id = $1`, [id]);
      await store.delete([key]).catch(() => undefined);
      throw e;
    }
    await this.db.query(`update artifact_version set message_id = $2 where artifact_id = $1 and n = 1`, [id, message]);
    await this.host.audit({ actor: who.actor, action: 'artifact.made', team: who.team, subject: id, detail: { title, kind, bytes: input.bytes.length, ...('channel_id' in conv ? { channel: conv.channel_id } : { dm: true }), ...(input.from?.upload ? { from_upload: input.from.upload } : {}) } });
    return { artifact: await this.view(who, token, id), message };
  }

  /** Adds a version, and says so in a reply to the artifact's first message, where the caller can send. */
  async addVersion(token: string, id: string, input: VersionInput): Promise<{ artifact: ArtifactView; message: string | null }> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const { row, access } = await this.row(who, token, id);
    if (!(await this.edits(who, row, access))) {
      throw new ArtifactError('refused', `only ${row.made_by}${row.edit === 'maker' ? ', its owner and the team\'s owner' : ' and whoever can send in its conversation'} add versions of ${row.title}: copy it as a new artifact of yours instead`);
    }
    const { sha256 } = await this.checked(input.bytes, row.kind, row.team_id);
    const contentType = contentTypeOf(row.kind, input.contentType, input.fileName);
    const fileName = input.fileName ? String(input.fileName).split(/[\\/]/).pop()!.slice(0, 200) : null;
    const key = keyOf(row.team_id, row.id, ulid());
    await store.put(artifactKey(key), input.bytes, contentType);
    let n: number;
    try {
      // Numbered under the artifact's row lock, so two versions added at once are two numbers.
      n = await this.db.transaction(async (tx) => {
        const now = (await tx.query<{ latest_version: number }>(`select latest_version from artifact where id = $1 and deleted_at is null for update`, [row.id])).rows[0];
        if (!now) throw new ArtifactError('missing', `${row.title} was deleted`);
        await this.withinQuota(tx, row.team_id, input.bytes.length);
        const next = now.latest_version + 1;
        await tx.query(`insert into artifact_version(artifact_id, n, bytes, sha256, content_type, file_name, storage_key, made_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [row.id, next, input.bytes.length, sha256, contentType, fileName, key, who.actor]);
        await tx.query(`update artifact set latest_version = $2 where id = $1`, [row.id, next]);
        return next;
      });
    } catch (e) { await store.delete([key]).catch(() => undefined); throw e; }
    const message = await this.announce(token, row, access, n, input.message);
    await this.host.audit({ actor: who.actor, action: 'artifact.version_added', team: row.team_id, subject: row.id, detail: { version: n, bytes: input.bytes.length } });
    return { artifact: await this.view(who, token, row.id, n), message };
  }

  /** Says version `n` in a reply to the artifact's first message, where the caller can send; gives the message's id. */
  private async announce(token: string, row: Row, access: { send: boolean; to: string | null }, n: number, words?: string | null): Promise<string | null> {
    if (!access.send || !access.to) return null;
    const first = (await this.db.query<{ message_id: string | null }>(`select message_id from artifact_version where artifact_id = $1 and n = 1`, [row.id])).rows[0]?.message_id ?? null;
    const body = this.body({ title: row.title, kind: row.kind, n, link: this.host.appLink(row.team_id, row.id, n), message: words, updated: true });
    let message: string | null;
    try {
      message = (await this.host.send(token, access.to, body, first ? { replyTo: first } : {})).id;
    } catch {
      // The first message may be gone (its sender's account deleted): then said without the reply.
      message = (await this.host.send(token, access.to, body, {}).catch(() => undefined))?.id ?? null;
    }
    if (message) await this.db.query(`update artifact_version set message_id = $3 where artifact_id = $1 and n = $2`, [row.id, n, message]);
    return message;
  }

  /**
   * A table's edit (docs/plans/konnect-artifacts.md, "Tables"): `ops` applied in order to its latest
   * version, under the artifact's row lock, so edits at once apply one after another, each to what
   * the one before made. All or none: an op whose `was` is no longer so is refused as a conflict
   * naming what is there now, and nothing of the call is applied. One call, one new version.
   *
   * Quietly said: the new version is said in its conversation (a reply to the artifact's first
   * message, as addVersion says one) only when none of its versions was said in the last
   * TABLE_QUIET_MS, or when `message` gives words to say; a burst of edits is one note, not one each.
   */
  async editTable(token: string, id: string, ops: TableOp[], o: { message?: string | null } = {}): Promise<{ artifact: ArtifactView; message: string | null; rows: number; columns: string[] }> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const { row, access } = await this.row(who, token, id);
    if (row.kind !== 'table') throw new ArtifactError('limit', `${row.title} is a ${KIND_WORDS[row.kind]}, not a table: konjir_update_artifact changes it`);
    if (!(await this.edits(who, row, access))) {
      throw new ArtifactError('refused', `only ${row.made_by}${row.edit === 'maker' ? ', its owner and the team\'s owner' : ' and whoever can send in its conversation'} edit ${row.title}: copy it as a new artifact of yours instead`);
    }
    const max = await this.setting<number>('maxVersionBytes');
    let made: { n: number; key: string; bytes: number; table: Table };
    // The object written for the version, if the transaction gets that far: deleted again if it doesn't commit.
    let written: string | undefined;
    try {
      made = await this.db.transaction(async (tx) => {
        const now = (await tx.query<{ latest_version: number }>(`select latest_version from artifact where id = $1 and deleted_at is null for update`, [row.id])).rows[0];
        if (!now) throw new ArtifactError('missing', `${row.title} was deleted`);
        const latest = (await tx.query<VersionRow>(`select * from artifact_version where artifact_id = $1 and n = $2`, [row.id, now.latest_version])).rows[0];
        if (!latest) throw new ArtifactError('missing', `${row.title} has no version ${now.latest_version}`);
        const was = Artifacts.tableOf(new TextDecoder().decode(await store.get(artifactKey(latest.storage_key))));
        let table: Table;
        try { table = applyOps(was, ops); } catch (e) { throw tableRefusal(e); }
        if (!table.columns.length) throw new ArtifactError('limit', 'a table keeps at least one column');
        const bytes = new TextEncoder().encode(tableToCsv(table));
        if (bytes.length > max) throw new ArtifactError('too_large', `a version of an artifact is at most ${sizeOf(max)} on this installation, and this edit makes ${sizeOf(bytes.length)}`);
        await this.withinQuota(tx, row.team_id, bytes.length);
        const next = now.latest_version + 1;
        const key = keyOf(row.team_id, row.id, ulid());
        await store.put(artifactKey(key), bytes, contentTypeOf('table'));
        written = key;
        await tx.query(`insert into artifact_version(artifact_id, n, bytes, sha256, content_type, file_name, storage_key, made_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [row.id, next, bytes.length, createHash('sha256').update(bytes).digest('hex'), contentTypeOf('table'), latest.file_name, key, who.actor]);
        await tx.query(`update artifact set latest_version = $2 where id = $1`, [row.id, next]);
        return { n: next, key, bytes: bytes.length, table };
      });
    } catch (e) {
      if (written) await store.delete([written]).catch(() => undefined);
      throw tableRefusal(e);
    }
    const words = typeof o.message === 'string' && o.message.trim() ? o.message : null;
    const said = (await this.db.query<{ recent: boolean | null }>(
      `select bool_or(message_id is not null and made_at > now() - make_interval(secs => $3)) as recent from artifact_version where artifact_id = $1 and n < $2`,
      [row.id, made.n, TABLE_QUIET_MS / 1000])).rows[0]?.recent ?? false;
    const message = words || !said ? await this.announce(token, row, access, made.n, words) : null;
    await this.host.audit({ actor: who.actor, action: 'artifact.version_added', team: row.team_id, subject: row.id, detail: { version: made.n, bytes: made.bytes, table_ops: ops.length } });
    return { artifact: await this.view(who, token, row.id, made.n), message, rows: made.table.rows.length, columns: made.table.columns };
  }

  /**
   * A table's rows (konjir_read_table), at its latest version or `version`: those whose cells equal
   * `where`'s (as text), with `columns` alone if given, from `offset`, `limit` of them (table.ts'
   * readTable), each with its index, which an edit names it by.
   */
  async readTable(token: string, id: string, q: { version?: number | null; where?: Record<string, CellInput> | null; columns?: string[] | null; offset?: number | null; limit?: number | null } = {}): Promise<TableView> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const { row, access } = await this.row(who, token, id);
    if (row.kind !== 'table') throw new ArtifactError('limit', `${row.title} is a ${KIND_WORDS[row.kind]}, not a table: konjir_read_artifact reads it`);
    const c = await this.bytesOf(store, row, q.version ?? row.latest_version);
    let read: TableRead;
    try { read = readTable(Artifacts.tableOf(new TextDecoder().decode(c.bytes)), q); } catch (e) { throw tableRefusal(e); }
    return { artifact: row.id, title: row.title, version: c.n, latest_version: row.latest_version, can_edit: await this.edits(who, row, access), ...read };
  }

  /** One artifact, with every version, at `version` (else the latest); with `text`, its text, for a text kind. */
  async get(token: string, id: string, opts: { version?: number | null; text?: boolean } = {}): Promise<ArtifactView> {
    const who = await this.host.whoIs(token);
    const v = await this.view(who, token, id, opts.version ?? undefined, true);
    if (opts.text && isText(v.kind)) {
      const { bytes } = await this.content(token, id, v.version.n);
      v.text = new TextDecoder().decode(bytes);
    }
    return v;
  }

  private async view(who: Who, token: string, id: string, version?: number, all = false): Promise<ArtifactView> {
    const { row, access } = await this.row(who, token, id);
    return this.viewOf(who, row, access, version, all);
  }

  private async viewOf(who: Who, row: Row, access: { send: boolean; label: string }, version?: number, all = false): Promise<ArtifactView> {
    const versions = (await this.db.query<VersionRow>(`select * from artifact_version where artifact_id = $1 order by n`, [row.id])).rows;
    const n = version ?? row.latest_version;
    const at = versions.find((x) => x.n === n);
    if (!at) throw new ArtifactError('missing', `${row.title} has no version ${n}: it has ${row.latest_version}`);
    const manage = await this.manages(who, row);
    return {
      id: row.id, team: row.team_id, title: row.title, kind: row.kind, language: row.language, edit: row.edit,
      conversation: access.label, made_by: row.made_by, made_at: iso(row.made_at), latest_version: row.latest_version,
      version: versionView(at), ...(all ? { versions: versions.map(versionView) } : {}),
      link: this.host.appLink(row.team_id, row.id, version ?? undefined),
      public: row.public_token ? { url: this.host.publicLink(row.public_token), version: row.public_version! } : null,
      can_edit: manage || (row.edit === 'members' && access.send), can_manage: manage,
    };
  }

  /** A version's bytes, and what they are, for whoever may see it. */
  async content(token: string, id: string, version?: number | null): Promise<{ bytes: Uint8Array; kind: ArtifactKind; content_type: string; file_name: string | null; title: string; n: number }> {
    const store = this.needStore();
    const who = await this.host.whoIs(token);
    const { row } = await this.row(who, token, id);
    return this.bytesOf(store, row, version ?? row.latest_version);
  }

  private async bytesOf(store: ArtifactStore, row: Row, n: number) {
    const v = (await this.db.query<VersionRow>(`select * from artifact_version where artifact_id = $1 and n = $2`, [row.id, n])).rows[0];
    if (!v) throw new ArtifactError('missing', `${row.title} has no version ${n}`);
    return { bytes: await store.get(artifactKey(v.storage_key)), kind: row.kind, content_type: v.content_type, file_name: v.file_name, title: row.title, n };
  }

  /** The page a live artifact (HTML, a diagram) is drawn in, and the policy it is served with (frame.ts). */
  async frame(token: string, id: string, version?: number | null): Promise<{ html: string; policy: string }> {
    const c = await this.content(token, id, version);
    return this.framed(c);
  }

  private async framed(c: { bytes: Uint8Array; kind: ArtifactKind; title: string }): Promise<{ html: string; policy: string }> {
    if (!FRAMED.includes(c.kind)) throw new ArtifactError('missing', `a ${c.kind} artifact has no frame: download it`);
    const sources = await this.setting<string[]>('scriptSources');
    const text = new TextDecoder().decode(c.bytes);
    if (c.kind === 'mermaid') {
      const policy = framePolicy(sources, [MERMAID_MODULE]);
      return { html: framedHtml(mermaidHtml(text, c.title), policy), policy };
    }
    const policy = framePolicy(sources);
    return { html: framedHtml(text, policy), policy };
  }

  /**
   * The team's artifacts the caller can see, newest first: with `in`, one conversation's ('#name',
   * or a member); with `madeBy`, one member's; with `query`, those whose titles have it (any
   * case). `before` is the last id of the page before.
   */
  async list(token: string, opts: { in?: string | null; madeBy?: string | null; query?: string | null; limit?: number | null; before?: string | null } = {}): Promise<{ artifacts: ArtifactView[]; next: string | null }> {
    const who = await this.host.whoIs(token);
    const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 50)) || 50, 1), LIST_MAX);
    const conv = opts.in ? await this.host.conversationTo(token, opts.in) : undefined;
    const words = typeof opts.query === 'string' ? opts.query.trim().toLowerCase().slice(0, 200) : '';
    const out: ArtifactView[] = [];
    const seen = new Map<string, { read: boolean; send: boolean; label: string; to: string | null }>();
    let before = typeof opts.before === 'string' && /^[0-9A-Z]{26}$/.test(opts.before) ? opts.before : null;
    for (;;) {
      const rows = (await this.db.query<Row>(
        `select * from artifact where team_id = $1 and deleted_at is null and ($2::text is null or id < $2)
           and ($3::text is null or channel_id = $3) and ($4::text is null or (dm_a = $4 and dm_b = $5)) and ($6::text is null or made_by = $6)
           and ($8 = '' or strpos(lower(title), $8) > 0)
         order by id desc limit $7`,
        [who.team, before, conv && 'channel_id' in conv ? conv.channel_id : null, conv && 'dm' in conv ? conv.dm[0] : null, conv && 'dm' in conv ? conv.dm[1] : null,
          opts.madeBy ? String(opts.madeBy).replace(/^@/, '') : null, limit + 1, words])).rows;
      for (const r of rows.slice(0, limit)) {
        const k = r.channel_id ?? `${r.dm_a}|${r.dm_b}`;
        let access = seen.get(k);
        if (!access) { access = await this.host.conversationAccess(token, conversationOf(r), r.team_id); seen.set(k, access); }
        if (access.read) out.push(await this.viewOf(who, r, access));
        before = r.id;
        if (out.length === limit) return { artifacts: out, next: rows.length > limit || r !== rows[rows.length - 1] ? r.id : null };
      }
      if (rows.length <= limit) return { artifacts: out, next: null };
    }
  }

  /**
   * Up to `limit` (20) of the team's artifacts the caller can see whose titles have `query` (any
   * case; none: every one), those of the conversation `in` names first, then the rest, each newest
   * first (docs/plans/konnect-references.md). At most SEARCH_SCAN artifacts are looked at past
   * those the caller can't see.
   */
  async search(token: string, opts: { query?: string | null; in?: string | null; limit?: number | null } = {}): Promise<ArtifactBrief[]> {
    const who = await this.host.whoIs(token);
    const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 20)) || 20, 1), LIST_MAX);
    const words = typeof opts.query === 'string' ? opts.query.trim().toLowerCase().slice(0, 200) : '';
    const conv = opts.in ? await this.host.conversationTo(token, opts.in) : undefined;
    const access = this.accessCache(token);
    const out: ArtifactBrief[] = [];
    let scanned = 0;
    // The conversation's own first, then everywhere else; with no conversation, everywhere.
    for (const inside of conv ? [true, false] : [null]) {
      let before: string | null = null;
      while (out.length < limit && scanned < SEARCH_SCAN) {
        const rows: BriefRow[] = (await this.db.query<BriefRow>(
          `${BRIEF_SQL} where a.team_id = $1 and a.deleted_at is null and ($2 = '' or strpos(lower(a.title), $2) > 0) and ($3::text is null or a.id < $3)
             and ($7::boolean is null or (coalesce(a.channel_id = $4::text, false) or coalesce(a.dm_a = $5::text and a.dm_b = $6::text, false)) = $7::boolean)
           order by a.id desc limit 100`,
          [who.team, words, before, conv && 'channel_id' in conv ? conv.channel_id : null, conv && 'dm' in conv ? conv.dm[0] : null, conv && 'dm' in conv ? conv.dm[1] : null, inside])).rows;
        for (const r of rows) {
          scanned++;
          const a = await access(r);
          if (a.read) out.push(this.brief(r, a));
          if (out.length === limit) break;
        }
        if (rows.length < 100) break;
        before = rows[rows.length - 1]!.id;
      }
    }
    return out;
  }

  /**
   * What each of `ids` is for the caller, as a message's reference reads it: the artifact, or
   * `forbidden` (in a conversation the caller can't read: nothing more is said of it) or `gone`
   * (deleted). An id that isn't one of the team's artifacts is left out.
   */
  async resolve(token: string, ids: string[]): Promise<Map<string, ArtifactBrief | 'forbidden' | 'gone'>> {
    const who = await this.host.whoIs(token);
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((i) => typeof i === 'string' && /^[0-9A-Z]{26}$/.test(i)))].slice(0, 500);
    const out = new Map<string, ArtifactBrief | 'forbidden' | 'gone'>();
    if (!wanted.length) return out;
    const rows = (await this.db.query<BriefRow>(`${BRIEF_SQL} where a.id = any($1::text[]) and a.team_id = $2`, [wanted, who.team])).rows;
    const access = this.accessCache(token);
    for (const r of rows) {
      const a = await access(r);
      out.set(r.id, a.gone ? 'gone' : !a.read ? 'forbidden' : r.deleted_at ? 'gone' : this.brief(r, a));
    }
    return out;
  }

  /** What the caller may do in each artifact's conversation, asked once for each conversation. */
  private accessCache(token: string) {
    const seen = new Map<string, Promise<{ read: boolean; send: boolean; label: string; to: string | null; gone?: boolean }>>();
    return (r: Row) => {
      const k = r.channel_id ?? `${r.dm_a}|${r.dm_b}`;
      let a = seen.get(k);
      if (!a) { a = this.host.conversationAccess(token, conversationOf(r), r.team_id); seen.set(k, a); }
      return a;
    };
  }

  private brief(r: BriefRow, a: { label: string; to: string | null }): ArtifactBrief {
    return {
      id: r.id, team: r.team_id, title: r.title, kind: r.kind, language: r.language, conversation: a.label, to: a.to,
      made_by: r.made_by, made_at: iso(r.made_at), latest_version: r.latest_version, bytes: r.v_bytes === null ? null : Number(r.v_bytes),
      content_type: r.v_type, link: this.host.appLink(r.team_id, r.id),
    };
  }

  /** Who may add a version: its maker (and their owner, and the team's owner), or whoever can send in its conversation. */
  async setEdit(token: string, id: string, edit: Edit): Promise<ArtifactView> {
    if (!EDITS.includes(edit)) throw new ArtifactError('limit', 'edit is maker or members');
    const who = await this.host.whoIs(token);
    const { row, access } = await this.row(who, token, id);
    if (!(await this.manages(who, row))) throw new ArtifactError('refused', `only ${row.made_by}, its owner and the team's owner change who edits ${row.title}`);
    await this.db.query(`update artifact set edit = $2 where id = $1`, [row.id, edit]);
    await this.host.audit({ actor: who.actor, action: 'artifact.edit_changed', team: row.team_id, subject: row.id, detail: { edit } });
    return this.viewOf(who, { ...row, edit }, access);
  }

  /**
   * Publishes it at a public link, as Claude's artifacts are: the link shows the version published
   * (the latest, or `version`) until it is published again, at the same address. `public: false`
   * takes the link down; publishing after that makes a new one.
   */
  async share(token: string, id: string, opts: { public: boolean; version?: number | null }): Promise<ArtifactView> {
    const who = await this.host.whoIs(token);
    const { row, access } = await this.row(who, token, id);
    if (!(await this.manages(who, row))) throw new ArtifactError('refused', `only ${row.made_by}, its owner and the team's owner publish ${row.title}`);
    if (!opts.public) {
      if (row.public_token) {
        await this.db.query(`update artifact set public_token = null, public_version = null, public_by = null, public_at = null where id = $1`, [row.id]);
        await this.host.audit({ actor: who.actor, action: 'artifact.unpublished', team: row.team_id, subject: row.id });
      }
      return this.viewOf(who, { ...row, public_token: null, public_version: null }, access);
    }
    this.needStore();
    const kinds = await this.setting<ArtifactKind[]>('publicKinds');
    if (!kinds.includes(row.kind)) throw new ArtifactError('refused', `a ${row.kind} artifact can't have a public link on this installation (artifacts.public_kinds)`);
    const n = opts.version ?? row.latest_version;
    if (!Number.isInteger(n) || n < 1 || n > row.latest_version) throw new ArtifactError('limit', `${row.title} has versions 1 to ${row.latest_version}`);
    const publicToken = row.public_token ?? randomBytes(16).toString('base64url');
    await this.db.query(`update artifact set public_token = $2, public_version = $3, public_by = $4, public_at = now() where id = $1`, [row.id, publicToken, n, who.actor]);
    await this.host.audit({ actor: who.actor, action: 'artifact.published', team: row.team_id, subject: row.id, detail: { version: n } });
    return this.viewOf(who, { ...row, public_token: publicToken, public_version: n }, access);
  }

  /** Deletes it: hidden at once; its bytes go with the next sweep. Its cards say it was deleted. */
  async remove(token: string, id: string): Promise<{ deleted: string; title: string }> {
    const who = await this.host.whoIs(token);
    const { row } = await this.row(who, token, id);
    if (!who.admin && !(await this.manages(who, row))) throw new ArtifactError('refused', `only ${row.made_by}, its owner, the team's owner and a Konjir admin delete ${row.title}`);
    await this.db.query(`update artifact set deleted_at = now(), deleted_by = $2, public_token = null, public_version = null where id = $1`, [row.id, who.actor]);
    await this.host.audit({ actor: who.actor, action: 'artifact.deleted', team: row.team_id, subject: row.id, detail: { title: row.title } });
    return { deleted: row.id, title: row.title };
  }

  /**
   * What a public link shows, for anyone: the artifact as published, who made it and in which
   * team, and its bytes. A link taken down, an artifact deleted, its channel deleted (till a restore) or a team archived or gone: missing.
   */
  async published(publicToken: string): Promise<{ id: string; team: string; title: string; kind: ArtifactKind; language: string | null; made_by: string; version: ArtifactVersionView; load(): Promise<Uint8Array>; frame(): Promise<{ html: string; policy: string }> }> {
    const store = this.needStore();
    const none = new ArtifactError('missing', 'there is nothing at this link');
    if (typeof publicToken !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(publicToken)) throw none;
    const row = (await this.db.query<Row>(`select a.* from artifact a left join channel c on c.id = a.channel_id
      where a.public_token = $1 and a.deleted_at is null and c.deleted_at is null`, [publicToken])).rows[0];
    if (!row || !(await this.host.teamLive(row.team_id))) throw none;
    const kinds = await this.setting<ArtifactKind[]>('publicKinds');
    if (!kinds.includes(row.kind)) throw none;
    const v = (await this.db.query<VersionRow>(`select * from artifact_version where artifact_id = $1 and n = $2`, [row.id, row.public_version])).rows[0];
    if (!v) throw none;
    const load = () => store.get(artifactKey(v.storage_key));
    return {
      id: row.id, team: row.team_id, title: row.title, kind: row.kind, language: row.language, made_by: v.made_by, version: versionView(v), load,
      frame: async () => this.framed({ bytes: await load(), kind: row.kind, title: row.title }),
    };
  }

  /** How many artifacts channel `channelId` of `team` holds, deleted or not: for a channel's deletion to say (the server's channel-purge hook). */
  async inChannel(q: Pick<Db, 'query'>, team: string, channelId: string): Promise<number> {
    return (await q.query<{ n: number }>(`select count(*)::int as n from artifact where team_id = $1 and channel_id = $2 and deleted_at is null`, [team, channelId])).rows[0].n;
  }

  /**
   * In `tx`, a channel's purge (migration 0076; the server's channel-purge hook): every artifact of
   * channel `channelId` of `team` goes, row and versions, each version's stored object queued in
   * artifact_purge for the sweep. Returns how many artifacts went.
   */
  async purgeChannel(tx: Pick<Db, 'query'>, team: string, channelId: string): Promise<number> {
    return (await tx.query(`delete from artifact where team_id = $1 and channel_id = $2 returning id`, [team, channelId])).rows.length;
  }

  /**
   * Removes stored bytes that nothing may show any more. A deleted artifact's versions go (its row
   * stays, so its cards say so; one in an archived team waits until the team is unarchived or
   * erased). Every version row gone, by this or by its team being erased, has queued its object
   * (artifact_purge), which goes from the store here. Run now and then; it does at most `batch` of
   * each at a time, and says how many objects it removed.
   */
  async sweep(batch = 100): Promise<number> {
    if (!this.store) return 0;
    const deleted = (await this.db.query<{ id: string }>(
      `select id from artifact a where deleted_at is not null and purged_at is null
          and not kj_team_archived(a.team_id)
        order by deleted_at limit $1`, [batch])).rows;
    for (const { id } of deleted) {
      await this.db.transaction(async (tx) => {
        await tx.query(`delete from artifact_version where artifact_id = $1`, [id]);
        await tx.query(`update artifact set purged_at = now() where id = $1`, [id]);
      });
    }
    const queued = (await this.db.query<{ storage_key: string }>(`select storage_key from artifact_purge order by queued_at limit $1`, [batch * 10])).rows.map((r) => r.storage_key);
    if (!queued.length) return 0;
    // Only artifacts' own keys go to the store, which other modules share: any other leaves the
    // queue having deleted nothing. What the store couldn't delete waits at the back of the queue,
    // so it never holds up the rest.
    const ours = queued.filter((k) => { try { return artifactKey(k) === k; } catch { return false; } });
    const failed = new Set(ours.length ? await this.store.delete(ours).catch(() => ours) : []);
    const gone = queued.filter((k) => !failed.has(k));
    if (gone.length) await this.db.query(`delete from artifact_purge where storage_key = any($1::text[])`, [gone]);
    if (failed.size) await this.db.query(`update artifact_purge set queued_at = now() where storage_key = any($1::text[])`, [[...failed]]);
    return ours.length - failed.size;
  }
}


export type { ConversationRef, Who };
