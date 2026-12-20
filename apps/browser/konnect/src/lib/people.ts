/**
 * Who a person can message in a team, as konnect lists them (Lee, 2026-12-12): every member, people
 * and agents, whether or not a conversation with them exists yet (konjir_list_members), each with
 * their conversation's unread and last message when there is one (konjir_list_conversations); and
 * each person with their agents grouped under them (an agent is its owner's, `@owner/label`),
 * rather than one flat list. konnect's Expo app listed only the conversations that existed.
 *
 * - Your own group comes first, holding your agents (you don't message yourself); then the groups
 *   with a conversation, the most recent first; then the rest, by name.
 * - An agent whose owner isn't a member here (an organization's) is grouped under its owner all the
 *   same, a group with no person's row.
 * - A conversation with someone no longer listed (they left, or deleted their account) is kept, in
 *   `former`, so nothing said is out of reach.
 * - `query` keeps the members whose name or handle holds it, and an owner's name all their agents;
 *   a person's row stays above a matching agent of theirs, for whose it is.
 */
import type { Conversation, Member } from '@konjir/types';
import { displayOf, handleOf } from './names.ts';

/** The part of a conversation the list shows. */
export type ConversationSummary = Pick<Conversation, 'with' | 'last_at'> & Partial<Pick<Conversation, 'unread' | 'unread_more' | 'last'>>;

export interface DirectoryEntry {
  actor: string;
  member?: Member;
  conversation?: ConversationSummary;
  unread: number;
  unreadMore: boolean;
}

export interface DirectoryGroup {
  /** The person the group is, by actor: an agent's owner. */
  owner: string;
  /** Their own row: none for yourself, nor for an owner who isn't a member here. */
  person?: DirectoryEntry;
  agents: DirectoryEntry[];
  /** Your own group. */
  you: boolean;
  /** The newest conversation's time across the group. */
  lastAt?: string;
  /** The group's unread, summed. */
  unread: number;
}

export interface Directory { groups: DirectoryGroup[]; former: DirectoryEntry[] }

export interface DirectoryInput {
  me: string;
  members: readonly Member[];
  conversations: readonly ConversationSummary[];
  query?: string;
}

const newer = (a?: string, b?: string) => (!a ? b : !b ? a : a > b ? a : b);

export function directoryOf(i: DirectoryInput): Directory {
  const q = (i.query ?? '').trim().toLowerCase().replace(/^[@#]/, '');
  const matches = (m: Member | undefined, actor: string) =>
    !q || [actor, m ? handleOf(m) : '', m ? displayOf(m) : ''].some((s) => s.toLowerCase().includes(q));
  const convo = new Map(i.conversations.map((c) => [c.with, c]));
  const entry = (actor: string, member?: Member): DirectoryEntry => {
    const c = convo.get(actor);
    return { actor, member, conversation: c, unread: c?.unread ?? 0, unreadMore: !!c?.unread_more };
  };
  const listed = new Set(i.members.map((m) => m.actor));

  const groups = new Map<string, DirectoryGroup>();
  const groupOf = (owner: string) => {
    let g = groups.get(owner);
    if (!g) { g = { owner, agents: [], you: owner === i.me, unread: 0 }; groups.set(owner, g); }
    return g;
  };
  for (const m of i.members) {
    if (m.kind === 'agent') continue;
    const g = groupOf(m.actor);
    if (m.actor !== i.me) g.person = entry(m.actor, m);
  }
  for (const m of i.members) {
    if (m.kind !== 'agent' || m.actor === i.me) continue;
    groupOf(m.owner ?? m.actor).agents.push(entry(m.actor, m));
  }

  const out: DirectoryGroup[] = [];
  for (const g of groups.values()) {
    const personMatches = !!g.person && matches(g.person.member, g.person.actor);
    // An owner's name finds their agents too: `bo` lists Bo and Bo's agents.
    const ownerMatches = !q || g.owner.toLowerCase().includes(q);
    g.agents = g.agents.filter((a) => ownerMatches || matches(a.member, a.actor));
    if (g.person && !personMatches && !g.agents.length) g.person = undefined;
    if (!g.person && !g.agents.length) continue;
    g.agents.sort((a, b) => byRecency(a, b) || (a.member ? handleOf(a.member) : a.actor).localeCompare(b.member ? handleOf(b.member) : b.actor));
    for (const e of [g.person, ...g.agents]) {
      if (!e) continue;
      g.lastAt = newer(g.lastAt, e.conversation?.last_at);
      g.unread += e.unread;
    }
    out.push(g);
  }
  out.sort((a, b) => Number(b.you) - Number(a.you) || (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || a.owner.localeCompare(b.owner));

  const former = i.conversations
    .filter((c) => !listed.has(c.with) && c.with !== i.me && matches(undefined, c.with))
    .map((c) => entry(c.with));
  return { groups: out, former };
}

function byRecency(a: DirectoryEntry, b: DirectoryEntry): number {
  return (b.conversation?.last_at ?? '').localeCompare(a.conversation?.last_at ?? '');
}

/** Every entry of a directory, in the order it lists them: each group's person, then their agents; then the former. */
export const entriesOf = (d: Directory): DirectoryEntry[] =>
  [...d.groups.flatMap((g) => [...(g.person ? [g.person] : []), ...g.agents]), ...d.former];
