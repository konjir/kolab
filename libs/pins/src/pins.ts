/**
 * konnect's pins (docs/plans/konnect-pins.md): messages a conversation keeps in view. A pin is one
 * message, pinned in its own conversation (a channel, or a direct conversation), at most once, with
 * an optional label and an optional end date, after which it is gone (the sweep deletes it; a read
 * never shows it). Pinning posts nothing: the people reading the conversation are told, and their
 * app shows it; the audit log keeps who pinned, changed and unpinned what (its actor column).
 *
 * Every verb takes the caller's session token, as the engine's do, and asks the host who that is,
 * what it may read and send to, and what the message is (PinHost). The rows are this module's own
 * (migration 0075). Who may do what:
 *
 *   list                   whoever can read the conversation
 *   pin, change, unpin     whoever can send in it, person or agent: anyone's pin, as in a shared list
 *
 * A message or a pin the caller can't see is answered as one that isn't there, so nothing says it exists.
 */
import { createHash } from 'node:crypto';
import type { Db } from '@konjir/db';
import { ulid } from 'ulid';
import type { Access, ConversationRef, PinHost, PinnedMessage, Who } from './host.js';
import type { PinSettings } from './settings.js';
import { PinWordsError, labelOf, untilOf } from './words.js';

/** missing (no such message or pin the caller can see), refused (not the caller's to do, or the team is archived), limit (a request to change), pinned (pinned already). */
export type PinRefusal = 'missing' | 'refused' | 'limit' | 'pinned';

export class PinError extends Error {
  override name = 'PinError';
  constructor(readonly why: PinRefusal, message: string) { super(message); }
}

/** A pin, as the caller sees it. */
export interface PinView {
  id: string; team: string;
  /** Its conversation, as the caller names it: `#general`, `@bob`. */
  conversation: string;
  /** The message pinned, and the message itself. */
  message_id: string;
  message: PinnedMessage;
  label: string | null;
  pinned_by: string; pinned_at: string;
  /** When its label or end date was last changed, and by whom; null if never. */
  changed_by: string | null; changed_at: string | null;
  /** When it ends; null: when someone unpins it. */
  until: string | null;
}

/** A conversation's pins, newest first. */
export interface PinList {
  team: string;
  conversation: string;
  /** Where the caller sends to it ('#general', or the other member), or null where they can't. */
  to: string | null;
  /** Whether the caller may pin, change and unpin here. */
  can_pin: boolean;
  /** Changes whenever its pins do (one added, changed, unpinned or ended): `konnect mcp` tells an agent by it. */
  version: string;
  /** The most it holds (pins.per_conversation). */
  max: number;
  pins: PinView[];
}

interface Row {
  id: string; team_id: string; channel_id: string | null; dm_a: string | null; dm_b: string | null;
  channel_message_id: string | null; dm_message_id: string | null; label: string | null;
  pinned_by: string; pinned_at: Date | string; changed_at: Date | string | null; changed_by: string | null; until: Date | string | null;
}

/** A message's id (a ULID), as every message of konnect's has. */
const ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());
const messageOf = (r: Row) => (r.channel_message_id ?? r.dm_message_id)!;
/**
 * Where a pin is, for its audit rows: a channel by its id, a direct conversation only as one. No
 * one's name or id goes in them, so an account's deletion leaves none behind (the actor columns,
 * which it scrubs, say who did it).
 */
const placeOf = (c: ConversationRef): { channel: string } | { dm: true } => ('channel_id' in c ? { channel: c.channel_id } : { dm: true });
const conversationOf = (r: Row): ConversationRef => (r.channel_id ? { channel_id: r.channel_id } : { dm: [r.dm_a!, r.dm_b!].sort() as [string, string] });
const same = (a: ConversationRef, b: ConversationRef) => ('channel_id' in a ? 'channel_id' in b && a.channel_id === b.channel_id
  : 'dm' in b && [...a.dm].sort().join('\n') === [...b.dm].sort().join('\n'));
/** The rows of one conversation, its parameters from `$n`: a DM's either way round (a deleted account's re-key may leave them out of order). */
const where = (c: ConversationRef, n: number) => ('channel_id' in c
  ? { sql: `channel_id = $${n}`, args: [c.channel_id] }
  : { sql: `((dm_a = $${n} and dm_b = $${n + 1}) or (dm_a = $${n + 1} and dm_b = $${n}))`, args: [c.dm[0], c.dm[1]] });
/** Still pinned at `now`: no end date, or one after it. */
const LIVE = (n: number) => `(until is null or until > $${n})`;

export class Pins {
  private readonly db: Db;
  private readonly host: PinHost;
  private readonly settings: { registry: { get<T>(d: { key: string; default: T; check(v: unknown): T; about: string }): Promise<T> }; keys: PinSettings };
  private readonly now: () => number;

  constructor(o: { db: Db; host: PinHost; settings: { registry: { get<T>(d: { key: string; default: T; check(v: unknown): T; about: string }): Promise<T> }; keys: PinSettings }; now?: () => number }) {
    this.db = o.db; this.host = o.host; this.settings = o.settings;
    this.now = o.now ?? Date.now;
  }

  private max(): Promise<number> { return this.settings.registry.get(this.settings.keys.perConversation); }

  /** A write the database refused because the team is archived (its triggers), as a refusal. */
  private async archived<T>(team: string, fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (/\bteam \S+ is archived\b/.test(String((e as Error)?.message ?? ''))) throw new PinError('refused', `team ${team} is archived, so its pins can be read but not changed`);
      throw e;
    }
  }

  private words<T>(fn: () => T): T {
    try { return fn(); } catch (e) { if (e instanceof PinWordsError) throw new PinError('limit', e.message); throw e; }
  }

  /** The message `id` names, with its conversation and what the caller may do there, if the caller can read it. */
  private async message(who: Who, token: string, id: unknown): Promise<{ message: PinnedMessage; conversation: ConversationRef; access: Access }> {
    const none = () => new PinError('missing', `team ${who.team} has no message ${String(id).slice(0, 40)} you can read`);
    if (typeof id !== 'string' || !ID.test(id.trim())) throw none();
    const found = (await this.host.messagesIn(token, [id.trim()])).get(id.trim());
    if (!found) throw none();
    const access = await this.host.conversationAccess(token, found.conversation, who.team);
    if (!access.read) throw none();
    return { ...found, access };
  }

  /** The live pin of a message, with what the caller may do in its conversation, if the caller can read it. */
  private async pinOf(who: Who, token: string, id: unknown): Promise<{ row: Row; access: Access }> {
    const none = () => new PinError('missing', `message ${String(id).slice(0, 40)} isn't pinned in a conversation you can read`);
    if (typeof id !== 'string' || !ID.test(id.trim())) throw none();
    const row = (await this.db.query<Row>(
      `select * from pin where team_id = $1 and (channel_message_id = $2 or dm_message_id = $2) and ${LIVE(3)}`, [who.team, id.trim(), new Date(this.now())])).rows[0];
    if (!row) throw none();
    const access = await this.host.conversationAccess(token, conversationOf(row), who.team);
    if (!access.read) throw none();
    return { row, access };
  }

  private view(row: Row, access: Access, message: PinnedMessage): PinView {
    return {
      id: row.id, team: row.team_id, conversation: access.label, message_id: messageOf(row), message, label: row.label,
      pinned_by: row.pinned_by, pinned_at: iso(row.pinned_at)!, changed_by: row.changed_by, changed_at: iso(row.changed_at), until: iso(row.until),
    };
  }

  /** Audits pins that ended, found as a pin was added, as the sweep does: removed by konnect. */
  private async ended(rows: Row[]) {
    for (const r of rows) await this.host.audit({ actor: 'system', action: 'pin.removed', team: r.team_id, subject: messageOf(r), detail: { ...placeOf(conversationOf(r)), label: r.label, ended: iso(r.until) } });
  }

  // ---- The verbs

  /**
   * Pins a message in its own conversation, with an optional label and end date. `to`, when given,
   * is the conversation the caller means: a message from another is refused. A message pinned
   * already is refused (change it instead), and so is a pin past the conversation's most.
   */
  async pin(token: string, input: { message: string; to?: string | null; label?: string | null; until?: string | null }): Promise<PinView> {
    const who = await this.host.whoIs(token);
    const { message, conversation, access } = await this.message(who, token, input.message);
    if (input.to) {
      const meant = await this.host.conversationTo(token, input.to);
      if (!same(meant, conversation)) throw new PinError('refused', `message ${message.id} is in ${access.label}, not ${input.to}: a message is pinned in its own conversation`);
    }
    if (!access.send) throw new PinError('refused', `you can't send in ${access.label}, so you can't pin there`);
    const label = this.words(() => labelOf(input.label));
    const until = this.words(() => untilOf(input.until, this.now()));
    const max = await this.max();
    const now = new Date(this.now());
    const id = ulid();
    const w = where(conversation, 2);
    let ended: Row[] = [];
    try {
      ended = await this.archived(who.team, () => this.db.transaction(async (tx) => {
        // Pins at once in one team are counted one after another, under a lock of the team's own.
        await tx.query(`select pg_advisory_xact_lock(hashtextextended('konnect.pins:' || $1, 0))`, [who.team]);
        const gone = (await tx.query<Row>(`delete from pin where team_id = $1 and ${w.sql} and until <= $${2 + w.args.length} returning *`, [who.team, ...w.args, now])).rows;
        const already = (await tx.query<{ id: string }>(`select id from pin where channel_message_id = $1 or dm_message_id = $1`, [message.id])).rows[0];
        if (already) throw new PinError('pinned', `message ${message.id} is pinned already in ${access.label}: change its label or end date instead`);
        const n = Number((await tx.query<{ n: string | number }>(`select count(*) as n from pin where team_id = $1 and ${w.sql}`, [who.team, ...w.args])).rows[0]!.n);
        if (n >= max) throw new PinError('limit', `${access.label} holds at most ${max} pins on this installation, and has ${n}: unpin one first`);
        await tx.query(
          `insert into pin(id, team_id, channel_id, dm_a, dm_b, channel_message_id, dm_message_id, label, pinned_by, pinned_at, until) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [id, who.team, 'channel_id' in conversation ? conversation.channel_id : null, 'dm' in conversation ? conversation.dm[0] : null, 'dm' in conversation ? conversation.dm[1] : null,
            'channel_id' in conversation ? message.id : null, 'dm' in conversation ? message.id : null, label, who.actor, now, until]);
        return gone;
      }));
    } catch (e) {
      // Two pins of one message at once: the later finds the first, or, past the lock in another team's order, its key.
      if ((e as { code?: string })?.code === '23505') throw new PinError('pinned', `message ${message.id} is pinned already in ${access.label}: change its label or end date instead`);
      throw e;
    }
    await this.ended(ended);
    await this.host.audit({ actor: who.actor, action: 'pin.added', team: who.team, subject: message.id, detail: { ...placeOf(conversation), label, until: iso(until) } });
    await this.host.signal(token, conversation);
    const row = (await this.db.query<Row>(`select * from pin where id = $1`, [id])).rows[0]!;
    return this.view(row, access, message);
  }

  /**
   * Changes a pin's label or end date: what is given changes (null, or '' clears a label; null or
   * 'never' clears an end date), what is left out stays.
   */
  async change(token: string, input: { message: string; label?: string | null; until?: string | null }): Promise<PinView> {
    const who = await this.host.whoIs(token);
    const { row, access } = await this.pinOf(who, token, input.message);
    if (!access.send) throw new PinError('refused', `you can't send in ${access.label}, so you can't change its pins`);
    if (input.label === undefined && input.until === undefined) throw new PinError('limit', 'give label, until or both: what the pin changes to');
    const label = input.label === undefined ? row.label : this.words(() => labelOf(input.label));
    const until = input.until === undefined ? (row.until === null ? null : new Date(row.until)) : this.words(() => untilOf(input.until, this.now()));
    const changed = (await this.archived(who.team, () => this.db.query<Row>(
      `update pin set label = $2, until = $3, changed_at = $4, changed_by = $5 where id = $1 returning *`, [row.id, label, until, new Date(this.now()), who.actor]))).rows[0];
    if (!changed) throw new PinError('missing', `message ${messageOf(row)} isn't pinned any more`);
    await this.host.audit({ actor: who.actor, action: 'pin.changed', team: who.team, subject: messageOf(row), detail: { ...placeOf(conversationOf(row)), label, until: iso(until), was: { label: row.label, until: iso(row.until) } } });
    await this.host.signal(token, conversationOf(row));
    const message = (await this.host.messagesIn(token, [messageOf(row)])).get(messageOf(row));
    if (!message) throw new PinError('missing', `message ${messageOf(row)} isn't pinned in a conversation you can read`);
    return this.view(changed, access, message.message);
  }

  /** Unpins a message, whoever pinned it: the message stays, as messages always do. */
  async unpin(token: string, input: { message: string }): Promise<{ unpinned: string; conversation: string; label: string | null; pinned_by: string }> {
    const who = await this.host.whoIs(token);
    const { row, access } = await this.pinOf(who, token, input.message);
    if (!access.send) throw new PinError('refused', `you can't send in ${access.label}, so you can't unpin there`);
    const gone = (await this.archived(who.team, () => this.db.query<{ id: string }>(`delete from pin where id = $1 returning id`, [row.id]))).rows[0];
    if (!gone) throw new PinError('missing', `message ${messageOf(row)} isn't pinned any more`);
    await this.host.audit({ actor: who.actor, action: 'pin.removed', team: who.team, subject: messageOf(row), detail: { ...placeOf(conversationOf(row)), label: row.label } });
    await this.host.signal(token, conversationOf(row));
    return { unpinned: messageOf(row), conversation: access.label, label: row.label, pinned_by: row.pinned_by };
  }

  /** A conversation's pins, newest first, each with its message: '#name', or a member for the caller's DM with them. */
  async list(token: string, input: { to: string }): Promise<PinList> {
    const who = await this.host.whoIs(token);
    if (typeof input.to !== 'string' || !input.to.trim()) throw new PinError('limit', 'name the conversation: #channel, or a member');
    const conversation = await this.host.conversationTo(token, input.to.trim());
    const access = await this.host.conversationAccess(token, conversation, who.team);
    if (!access.read) throw new PinError('missing', `you can't read ${input.to}`);
    const w = where(conversation, 2);
    const rows = (await this.db.query<Row>(
      `select * from pin where team_id = $1 and ${w.sql} and ${LIVE(2 + w.args.length)} order by pinned_at desc, id desc`, [who.team, ...w.args, new Date(this.now())])).rows;
    const messages = await this.host.messagesIn(token, rows.map(messageOf));
    const pins = rows.flatMap((r) => { const m = messages.get(messageOf(r)); return m ? [this.view(r, access, m.message)] : []; });
    return {
      team: who.team, conversation: access.label, to: access.send ? access.to : null, can_pin: access.send,
      version: versionOf(rows), max: await this.max(), pins,
    };
  }

  /** How many pins channel `channelId` of `team` holds, still live: for a channel's deletion to say (the server's channel-purge hook). */
  async inChannel(q: Pick<Db, 'query'>, team: string, channelId: string): Promise<number> {
    return (await q.query<{ n: number }>(`select count(*)::int as n from pin where team_id = $1 and channel_id = $2 and ${LIVE(3)}`, [team, channelId, new Date(this.now())])).rows[0]!.n;
  }

  /**
   * In `tx`, a channel's purge (migration 0076; the server's channel-purge hook): every pin of
   * channel `channelId` of `team` goes, ended or not, audited with the channel's purge (its count),
   * not one by one. Its foreign keys cascade too, so a purge without this hook leaves none either.
   * Returns how many went.
   */
  async purgeChannel(tx: Pick<Db, 'query'>, team: string, channelId: string): Promise<number> {
    return (await tx.query(`delete from pin where team_id = $1 and channel_id = $2 returning id`, [team, channelId])).rows.length;
  }

  /**
   * Deletes pins whose end date has passed, at most `batch` at a time, each audited as removed by
   * konnect; says how many. A pin in an archived team waits, as its team's writes do. Run now and then.
   */
  async sweep(batch = 500): Promise<number> {
    const gone = (await this.db.query<Row>(
      `delete from pin where id in (select id from pin p where until <= $1 and not kj_team_archived(p.team_id) order by until limit $2) returning *`,
      [new Date(this.now()), batch])).rows;
    await this.ended(gone);
    return gone.length;
  }
}

/** What a conversation's live pins are, in a few characters: it changes when any is added, changed, unpinned or ends. */
export function versionOf(rows: { id: string; label: string | null; until: Date | string | null; changed_at: Date | string | null }[]): string {
  const key = JSON.stringify([...rows].sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => [r.id, r.label, iso(r.until), iso(r.changed_at)]));
  return createHash('sha256').update(key).digest('base64url').slice(0, 16);
}

export type { ConversationRef, Who };
