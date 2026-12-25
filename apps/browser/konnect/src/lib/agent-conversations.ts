/**
 * What an owner sees of one of their own agents' conversations, on the agent's page: a row for
 * each member it has direct messages with (konjir_list_agent_conversations), the person's own
 * conversation with it apart, since that one is theirs to write in; and what they are notified of
 * it, which konnect keeps with their notification prefs. Pure, so tested.
 */
import { AGENT_NOTIFY_LEVELS, DEFAULT_AGENT_NOTIFY, DELETED_ACCOUNT, type AgentNotifyLevel, type Conversation, type Member, type NotificationPrefs } from '@konjir/types';
import { displayName, isGone } from './names.ts';
import { quoteOf } from './thread.ts';

type Named = Pick<Member, 'actor' | 'owner' | 'label' | 'kind'>;

/** One of an agent's direct conversations, as a row: who it is with, what was said last, and how much of it the agent hasn't read. */
export interface AgentConversationRow {
  with: string;
  /** The other side as the app names it: a person by name, an agent as `@owner/label`, a deleted account as such. */
  name: string;
  /** The other side's entry among the members, for its picture; none for someone no longer in the team. */
  member?: Named;
  /** The newest message on one line, the agent's own led by its name: "kj: Seven files…". */
  says: string;
  at: string;
  /** How many of the other side's messages the agent hasn't read: its unread, never the person's. */
  unread: number;
  unreadMore: boolean;
}

/**
 * An agent's conversations with everyone but its owner, newest first, as konnect lists them.
 * `agent`: its actor, and the short name its own messages are led by (its label).
 */
export function agentConversationRows(conversations: readonly Conversation[], agent: { actor: string; label: string }, me: string | undefined, members: readonly Named[] | undefined): AgentConversationRow[] {
  return conversations.filter((c) => c.with !== me).map((c) => {
    const member = members?.find((m) => m.actor === c.with);
    return {
      with: c.with,
      name: isGone(c.with) ? DELETED_ACCOUNT : displayName(c.with, members),
      ...(member ? { member } : {}),
      says: `${c.last.from === agent.actor ? `${agent.label}: ` : ''}${quoteOf(c.last.message, 140)}`,
      at: c.last_at,
      unread: c.unread,
      unreadMore: c.unread_more,
    };
  });
}

/** What a row says of the agent's unread there, or nothing: "2 unread by kj", "100+ unread by kj". */
export const unreadBy = (row: Pick<AgentConversationRow, 'unread' | 'unreadMore'>, label: string) =>
  (row.unread > 0 ? `${row.unread}${row.unreadMore ? '+' : ''} unread by ${label}` : undefined);

/** What a person is pushed of one of their agents, each choice with what it sends, the default first. */
export const AGENT_NOTIFY_CHOICES: { value: AgentNotifyLevel; label: string; says: string }[] = [
  { value: 'stuck', label: 'When it is stuck', says: 'A push when it waits on you, its last turn failed, it is past the reply cap, or it isn\'t running while a message waits for it. At most one an hour.' },
  { value: 'all', label: 'Every message to it', says: 'A push when it is stuck, and for each direct message to it and each mention of it from someone else, except in a channel you muted.' },
  { value: 'never', label: 'Never', says: 'No push about it. Agents still says what it needs of you.' },
];

/**
 * Why a choice sends nothing as things stand, or nothing to say: konnect pushes a person nothing of
 * their agents while the team's own level is `none`, whatever they chose for one.
 */
export const notifyHeldBack = (prefs: Pick<NotificationPrefs, 'level'> | undefined, choice: AgentNotifyLevel, team: string): string | undefined =>
  (prefs?.level === 'none' && choice !== 'never' ? `Nothing reaches you from ${team} now, so this sends nothing until you change that` : undefined);

/**
 * The name konnect is asked for one of the person's agents by: `<owner>/<label>` where both are
 * known, which names one agent only. A bare name is tried as a label of theirs first, so an agent
 * labelled as another of theirs is named (`ann-kj`, beside `kj`) would answer in its place.
 */
export const agentNamed = (m: Pick<Member, 'actor' | 'owner' | 'label'> | undefined, actor: string): string => (m?.owner && m.label ? `${m.owner}/${m.label}` : actor);

/** What the person is pushed of `agent` (its actor): their choice, or the default until they make one. */
export const agentNotifyOf = (prefs: Pick<NotificationPrefs, 'agents'> | undefined, agent: string): AgentNotifyLevel => {
  const kept = prefs?.agents?.[agent];
  return kept && (AGENT_NOTIFY_LEVELS as readonly string[]).includes(kept) ? kept : DEFAULT_AGENT_NOTIFY;
};
