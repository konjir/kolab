/**
 * What a conversation says of the agents it waits on, above its composer: konnect knows whether
 * each agent is working, stopped at a question for its owner, failed, or not running at all
 * (konjir_list_members' `state`), and whoever just wrote to one wants to know which. Pure.
 *
 * - **A direct conversation with an agent** says it is working, waits on its owner, or failed its
 *   last turn, whenever that is so; and that it isn't running once the newest message is one it
 *   hasn't answered, since that message waits.
 * - **A channel** says the same of each agent it waits on: one a message mentions (so it wakes;
 *   never a message past the reply cap, which wakes no one) that hasn't written there since, for
 *   WAITS_MS after the mention. At most MAX_NOTES of them.
 *
 * An agent that is idle, or runs in a harness that can't say more, is about to answer or has
 * chosen not to: nothing is said of it. `watch` is whether the page should ask again soon, since
 * an agent's state changes without a message: while anything is said, or an answer is awaited.
 */
import type { Member } from '@konjir/types';

export type Waiting = 'working' | 'blocked' | 'failed' | 'stopped';
export interface AgentNote { actor: string; what: Waiting; /** The reader's own agent. */ yours: boolean }

/** How long after a channel's mention the channel still speaks of the agent it mentioned. */
export const WAITS_MS = 60 * 60_000;
export const MAX_NOTES = 3;

interface Said { from: string; sent_at: string; mentions?: string[]; capped?: boolean; pending?: 'sending' | 'failed' }

const whatOf = (state: Member['state'], awaited: boolean): Waiting | undefined =>
  (state === 'working' || state === 'blocked' || state === 'failed' ? state : !state && awaited ? 'stopped' : undefined);

export function agentNotes(o: { kind: 'channel' | 'dm'; name: string; messages: readonly Said[]; members: readonly Member[] | undefined; me: string; now?: number }): { notes: AgentNote[]; watch: boolean } {
  const agents = (o.members ?? []).filter((m) => m.kind === 'agent' && m.actor !== o.me);
  const sent = o.messages.filter((m) => m.pending !== 'failed');
  const notes: AgentNote[] = [];
  let watch = false;
  const note = (a: Member, awaited: boolean) => {
    const what = whatOf(a.state, awaited);
    if (what && notes.length < MAX_NOTES) notes.push({ actor: a.actor, what, yours: a.owner === o.me });
    if (what || awaited) watch = true;
  };
  if (o.kind === 'dm') {
    const a = agents.find((m) => m.actor === o.name);
    const newest = sent.at(-1);
    if (a) note(a, !!newest && newest.from !== a.actor);
    return { notes, watch };
  }
  const since = (o.now ?? Date.now()) - WAITS_MS;
  for (const a of agents) {
    let awaited = false;
    for (let i = sent.length - 1; i >= 0; i--) {
      const m = sent[i]!;
      if (m.from === a.actor || Date.parse(m.sent_at) < since) break;
      if (!m.capped && m.mentions?.includes(a.actor)) { awaited = true; break; }
    }
    if (awaited) note(a, true);
  }
  return { notes, watch };
}

/** A note in words, after the agent's name: `is working`, `isn't running: your message waits until it starts`. */
export const noteWords = (n: AgentNote, kind: 'channel' | 'dm'): string => ({
  working: 'is working',
  blocked: n.yours ? 'is waiting on you' : 'is waiting on its owner',
  failed: 'failed its last turn',
  stopped: kind === 'dm' ? 'isn\'t running: your message waits until it starts' : 'isn\'t running: the mention waits until it starts',
})[n.what];
