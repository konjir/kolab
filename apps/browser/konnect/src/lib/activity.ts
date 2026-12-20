/**
 * What waits for the person (the answers resource), as konnect's Expo app listed it
 * (src/team/unread.ts): mentions of you in channels, replies to you (a message answering one of
 * `mine`, the ids of messages you sent), and channel messages past an agent's reply cap, which woke
 * no one; newest first. Activity's grid reads its rows from konjir_list_activity instead
 * (docs/plans/konnect-activity-grid.md); what it takes from here is the capped messages, a line
 * under its header and their own list (activity/capped).
 */
import type { AnswerChannelItem, AnswerMessage, Answers } from '@konjir/konnect-client';
import { isGone } from './names.ts';

export type ActivityItem =
  | { kind: 'mention'; item: AnswerChannelItem }
  | { kind: 'reply'; item: AnswerMessage | AnswerChannelItem }
  | { kind: 'capped'; item: AnswerChannelItem };

export function activityOf(a: Answers | undefined, mine: ReadonlySet<string> = new Set()): ActivityItem[] {
  const out: ActivityItem[] = [];
  for (const c of a?.channels ?? []) {
    for (const i of c.items ?? []) {
      if (i.reply_to && mine.has(i.reply_to)) out.push({ kind: 'reply', item: i });
      else if (i.mentions_you) out.push({ kind: 'mention', item: i });
      else if (i.capped) out.push({ kind: 'capped', item: i });
    }
  }
  for (const m of a?.messages?.items ?? []) if (m.reply_to && mine.has(m.reply_to)) out.push({ kind: 'reply', item: m });
  return out.sort((x, y) => (x.item.id < y.item.id ? 1 : x.item.id > y.item.id ? -1 : 0));
}

/** Where an Activity row opens: a channel message's channel, or a DM's conversation; nothing for a DM from a deleted account. */
export const opensTo = (item: AnswerMessage | AnswerChannelItem): { kind: 'channel' | 'dm'; name: string } | undefined =>
  ('channel' in item ? { kind: 'channel', name: item.channel } : isGone(item.from, item.from_deleted) ? undefined : { kind: 'dm', name: item.from });
