/**
 * A request finds its session once (docs/plans/konnect-streamline.md, 1.2). The server runs each
 * request to /mcp and /api inside `Requests.run`, which keeps a note of the sessions found so far,
 * for that request alone (AsyncLocalStorage): the cookie's check, the team's session, the
 * transport's check of the token and the tool's own lookup then share one query each token, where
 * each read the session, and most of them its access too.
 *
 * Nothing is kept between requests, so a session ended, an access narrowed or an admin removed
 * counts at the next request, as before. A session ended inside a request is dropped from its note
 * as it ends (`forget`). Outside a request, every lookup reads, as before. A transaction that
 * checks access under the access lock still reads it inside: the note serves the checks before a
 * write, never the write's own.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Db } from '@konjir/db';
import type { ActorKind } from '@konjir/types';

/**
 * The open session a bearer token reaches now, as the database's kj_session_id finds it (0018),
 * on `session s`, with the token's sessionKey as `$1`. A grant's session (D55) is reached by its
 * current access token, only until that token expires; a hand-issued session by its id, which is
 * its token's key (P1), until it expires (`sessions.handIssuedTtlS` after it opened, W2.22).
 */
export const LIVE_SESSION = `s.ended_at is null and (s.token_key = $1 or (s.token_key is null and s.id = $1))
       and (s.expires_at is null or s.expires_at > now())`;

/**
 * A session, as the one query finds it: what `session`, `liveSession` and `webSession` each read
 * of it before, together.
 */
export interface FoundSession {
  /** The session's id: its key, which whoami and events name it by. */
  id: string;
  actor_id: string;
  team: string;
  kind: ActorKind;
  owner: string | null;
  /** The actor's name. */
  name: string;
  grant_id: string | null;
  expires_at: Date | null;
  machine_key: string;
  place: string | null;
  /** The web session a team session is of (teamSession), or null. */
  team_of: string | null;
  /** Its grant's client, or null for a hand-issued session. */
  client_id: string | null;
  /** Whether its grant is neither revoked nor lapsed; null for a hand-issued session. */
  grant_live: boolean | null;
  /** Whether its actor is a Konjir admin (konjir_admin), whatever kind of session this is. */
  konjir_admin: boolean;
  /** Its actor's access to its team now, as kj_access ranks it: 0 for none. */
  rank: number;
  /**
   * Whether its grant has a refresh's successor sealed (oauth_refresh_token.successor, 0059), which
   * this session's token being presented clears (accessUsed): through 0059's partial index, false
   * on almost every request.
   */
  sealed: boolean;
}

/** The one query: the session `$1` (a token's sessionKey) reaches now, with all FoundSession says of it. */
const FIND_SESSION = `select s.id, s.actor_id, s.team_id as team, a.kind, a.owner_id as owner, a.name, s.grant_id, s.expires_at,
       s.machine_key, s.place, s.team_of, g.client_id, (g.revoked_at is null and g.expires_at > now()) as grant_live,
       exists (select 1 from konjir_admin k where k.actor_id = s.actor_id) as konjir_admin,
       coalesce((select x.rank from kj_access(s.actor_id, s.team_id) x), 0) as rank,
       (s.grant_id is not null and exists (select 1 from oauth_refresh_token t where t.grant_id = s.grant_id and t.successor is not null)) as sealed
  from session s join actor a on a.id = s.actor_id left join oauth_grant g on g.id = s.grant_id
 where ${LIVE_SESSION}`;

/** The session the sessionKey `key` reaches now, in one statement; undefined if none. */
export async function findSession(db: Pick<Db, 'query'>, key: string): Promise<FoundSession | undefined> {
  const row = (await db.query<FoundSession>(FIND_SESSION, [key])).rows[0];
  return row && { ...row, expires_at: row.expires_at === null ? null : new Date(row.expires_at), rank: Number(row.rank) };
}

/**
 * How long a request's note serves, at most, from when the request began. A request is answered
 * in far less; this bounds what runs in a request's context after it (a timer it started, the
 * live stream a GET holds open), which would otherwise read through its note for as long as it runs.
 */
const NOTE_MS = 10_000;

/** One request's note: the sessions it has found, by their tokens' keys. */
class Note {
  readonly found = new Map<string, Promise<FoundSession | undefined>>();
  /** What each of `found` came to, once it has. */
  readonly settled = new Map<string, FoundSession | undefined>();
  readonly started = Date.now();
  ended = false;
  get serving() { return !this.ended && Date.now() - this.started < NOTE_MS; }
}

/** The requests in progress, each with its note (Konnect.request). */
export class Requests {
  private readonly notes = new AsyncLocalStorage<Note>();

  /**
   * Runs `fn` as one request, with a note of its own. The note stops serving once `end` is called,
   * or, when `fn` returns a promise, once that settles: a caller whose request outlives `fn` (an
   * Express middleware's `next`) calls `end` itself when its answer is done.
   */
  run<T>(fn: (end: () => void) => T): T {
    const note = new Note();
    const end = () => { note.ended = true; };
    const out = this.notes.run(note, () => fn(end));
    if (out instanceof Promise) return out.finally(end) as T;
    return out;
  }

  /** Whether a request's note is serving here. */
  get inRequest(): boolean { return this.notes.getStore()?.serving ?? false; }

  /**
   * The session `key` reaches: from the request's note when this request has looked it up already,
   * otherwise by `read`, which the note then keeps (a failed read is not kept). Outside a request,
   * always by `read`.
   */
  find(key: string, read: (key: string) => Promise<FoundSession | undefined>): Promise<FoundSession | undefined> {
    const note = this.notes.getStore();
    if (!note?.serving) return read(key);
    const had = note.found.get(key);
    if (had) return had;
    const p = read(key);
    note.found.set(key, p);
    p.then((s) => { if (note.found.get(key) === p) note.settled.set(key, s); },
      () => { if (note.found.get(key) === p) note.found.delete(key); });
    return p;
  }

  /**
   * Drops from this request's note the sessions with these ids (ended), or of these actors, so the
   * next lookup reads; and any lookup still on its way, whichever session it finds.
   */
  forget(which: { ids?: string[]; actors?: string[] }) {
    const note = this.notes.getStore();
    if (!note) return;
    for (const key of [...note.found.keys()]) {
      if (!note.settled.has(key)) { note.found.delete(key); continue; }
      const s = note.settled.get(key);
      if (s && (which.ids?.includes(s.id) || which.actors?.includes(s.actor_id))) {
        note.found.delete(key);
        note.settled.delete(key);
      }
    }
  }
}
