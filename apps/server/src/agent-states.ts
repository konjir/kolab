import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Konnect, LimitError } from '@konjir/engine';
import { AGENT_STATE_FRESH_SECONDS, AGENT_STATES, MAX_AGENT_STATE_NOTE, MAX_AGENT_STATES, isSessionEnded, type AgentRuns, type AgentState, type SaidState } from '@konjir/types';
import { KONNECT, SERVER_OPTIONS, type ServerOptions } from './tokens.js';

/** What one session of an agent last said (konjir_say_state), and when, by this process's clock. */
type Entry = { actor: string; team: string; state: AgentState; at: number; note?: string; runs?: AgentRuns };

/**
 * Which state wins when several sessions of one agent say different ones: the one that answers
 * soonest. One that is blocked or failed answers nothing until its owner acts, so any other wins
 * over it; `needing` counts those whatever wins.
 */
const RANK: Record<AgentState, number> = { idle: 0, working: 1, running: 2, blocked: 3, failed: 4 };

/** What of an agent needs its owner: how many of its sessions are blocked, how many failed, and the first note one of them said. */
export interface Needing { blocked: number; failed: number; note: string | null }

/** How often entries past AGENT_STATE_FRESH_SECONDS are swept away, besides when the store is full. */
export const AGENT_STATE_SWEEP_MS = 30_000;

/**
 * What running agents say they are doing (konjir_say_state), for konjir_list_members' `state`.
 *
 * Kept in memory, in this server process, never in the database: it is said twice a minute by
 * every running agent, and is worth nothing once it is old. It is per process: with more than one
 * server process, a list knows only the agents that told the process serving it.
 *
 * - By session id (its key): `{ actor, team, state, at, note }`. A session's next call replaces its
 *   entry, note and all; `gone` removes it; so does the session ending (a SessionEndedEvent, from
 *   this process or another, as ListenStreams closes streams on).
 * - A note is kept only with blocked or failed, which it explains; it is for the agent's owner
 *   alone (konjir_list_my_agents_status), never for konjir_list_members. So is `runs`, what the
 *   session started with (docs/plans/konnect-agent-config.md, 9.2): said once, with its first
 *   state, and kept through the states it says after, for as long as the session lasts.
 * - An entry older than AGENT_STATE_FRESH_SECONDS is ignored, and swept every AGENT_STATE_SWEEP_MS.
 * - At most MAX_AGENT_STATES entries: past that, a new session's entry is refused (after sweeping
 *   the stale ones), never someone else's fresh one evicted.
 * - Read by (team, actor), so no team's list ever shows another team's states.
 */
@Injectable()
export class AgentStates implements OnModuleInit, OnModuleDestroy {
  private readonly bySession = new Map<string, Entry>();
  /** The sessions with an entry, by team and actor (`<team>\n<actor>`). */
  private readonly byMember = new Map<string, Set<string>>();
  private readonly now: () => number;
  private unsubscribe?: () => void;
  private sweeper?: ReturnType<typeof setInterval>;

  constructor(
    @Inject(KONNECT) private readonly konnect: Konnect,
    @Inject(SERVER_OPTIONS) options: ServerOptions,
  ) {
    this.now = options.agentStateClock ?? Date.now;
  }

  onModuleInit() {
    this.unsubscribe = this.konnect.onEvent((e) => { if (isSessionEnded(e)) this.forget(e.id); });
    this.sweeper = setInterval(() => this.sweep(), AGENT_STATE_SWEEP_MS);
    this.sweeper.unref();
  }

  onModuleDestroy() {
    this.unsubscribe?.();
    clearInterval(this.sweeper);
  }

  /** How many sessions have an entry, stale or not. */
  get size() { return this.bySession.size; }

  /** Records what the session `session` of `actor` in `team` says, with its note when the state is one a note explains, and what it started with; `gone` forgets it. */
  say(session: string, actor: string, team: string, state: SaidState, note?: string, runs?: Partial<AgentRuns>) {
    if (state === 'gone') return this.forget(session);
    if (!(AGENT_STATES as readonly string[]).includes(state)) throw new LimitError(`state is one of ${[...AGENT_STATES, 'gone'].join(', ')}`);
    // Counted as message text is, by code point; control characters would break a list's line.
    // eslint-disable-next-line no-control-regex
    const words = note?.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    // With any other state a note is dropped, whatever its length.
    const kept = words && (state === 'blocked' || state === 'failed') ? words : undefined;
    if (kept && [...kept].length > MAX_AGENT_STATE_NOTE) throw new LimitError(`note is at most ${MAX_AGENT_STATE_NOTE} characters`);
    if (!this.bySession.has(session) && this.bySession.size >= MAX_AGENT_STATES) {
      this.sweep();
      if (this.bySession.size >= MAX_AGENT_STATES) {
        throw new LimitError(`this server keeps what ${MAX_AGENT_STATES} sessions say at once, and is full: say it again in a minute`);
      }
    }
    const started = runs ? runsOf(runs) : this.bySession.get(session)?.runs;
    this.forget(session);
    this.bySession.set(session, { actor, team, state, at: this.now(), ...(kept ? { note: kept } : {}), ...(started ? { runs: started } : {}) });
    const key = memberKey(team, actor);
    const set = this.byMember.get(key) ?? new Set<string>();
    set.add(session);
    this.byMember.set(key, set);
  }

  /** What the session `session` last said, while it is fresh, or null: so a state said again is told from one just begun. */
  saidBy(session: string): AgentState | null {
    const e = this.bySession.get(session);
    return e && e.at >= this.now() - AGENT_STATE_FRESH_SECONDS * 1000 ? e.state : null;
  }

  /** The best fresh state any session of `actor` in `team` said, or null. */
  stateOf(team: string, actor: string): AgentState | null {
    const sessions = this.byMember.get(memberKey(team, actor));
    if (!sessions) return null;
    const since = this.now() - AGENT_STATE_FRESH_SECONDS * 1000;
    let best: AgentState | null = null;
    for (const id of sessions) {
      const e = this.bySession.get(id);
      if (e && e.at >= since && (best === null || RANK[e.state] < RANK[best])) best = e.state;
    }
    return best;
  }

  /** What of `actor` in `team` needs its owner now: its fresh sessions that said blocked, and failed, and the note of the first that gave one (a blocked one's before a failed one's). */
  needing(team: string, actor: string): Needing {
    const out: Needing = { blocked: 0, failed: 0, note: null };
    const sessions = this.byMember.get(memberKey(team, actor));
    if (!sessions) return out;
    const since = this.now() - AGENT_STATE_FRESH_SECONDS * 1000;
    let failedNote: string | null = null;
    for (const id of sessions) {
      const e = this.bySession.get(id);
      if (!e || e.at < since) continue;
      if (e.state === 'blocked') { out.blocked++; out.note ??= e.note ?? null; }
      if (e.state === 'failed') { out.failed++; failedNote ??= e.note ?? null; }
    }
    out.note ??= failedNote;
    return out;
  }

  /** What the freshest session of `actor` in `team` that said it started with, or null: for its owner alone. */
  runsOf(team: string, actor: string): AgentRuns | null {
    const sessions = this.byMember.get(memberKey(team, actor));
    if (!sessions) return null;
    const since = this.now() - AGENT_STATE_FRESH_SECONDS * 1000;
    let best: Entry | undefined;
    for (const id of sessions) {
      const e = this.bySession.get(id);
      if (e?.runs && e.at >= since && (!best || e.at > best.at)) best = e;
    }
    return best?.runs ?? null;
  }

  /** Forgets what the session said, if it said anything. */
  forget(session: string) {
    const e = this.bySession.get(session);
    if (!e) return;
    this.bySession.delete(session);
    const key = memberKey(e.team, e.actor);
    const set = this.byMember.get(key);
    set?.delete(session);
    if (set && !set.size) this.byMember.delete(key);
  }

  /** Forgets every entry past AGENT_STATE_FRESH_SECONDS. */
  sweep() {
    const since = this.now() - AGENT_STATE_FRESH_SECONDS * 1000;
    for (const [id, e] of this.bySession) if (e.at < since) this.forget(id);
  }
}

const memberKey = (team: string, actor: string) => `${team}\n${actor}`;
/** A word an agent said of what it started with, on one line, or null. */
// eslint-disable-next-line no-control-regex
const word = (w: string | null | undefined) => (typeof w === 'string' && w.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()) || null;
/** What a session said it started with, each part that is missing null. */
const runsOf = (r: Partial<AgentRuns>): AgentRuns => ({
  profile: word(r.profile), profile_version: typeof r.profile_version === 'number' ? r.profile_version : null, harness: word(r.harness), harness_version: word(r.harness_version),
  level: r.level ?? null, machine: word(r.machine), konnect: word(r.konnect),
});
