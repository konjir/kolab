/**
 * The app's side of deleting a channel (docs/plans/konnect-channel-and-chat-removal.md): who is
 * offered Delete channel…, and restoring one, as Undo and Deleted channels do it.
 */
import type { Channel, Member } from '@konjir/types';
import { GENERAL_CHANNEL } from '@konjir/types';

/**
 * Whether `me` is offered Delete channel… for `channel`: a team owner, for any channel but
 * #general; its maker (or, if an agent made it, the agent's owner) too, though konnect lets them only
 * while nobody else has written in it, and the dialog says so when they can't.
 */
export function mayOfferDelete(channel: Channel, me: string, owns: boolean, members: readonly Member[] | undefined): boolean {
  if (channel.channel === GENERAL_CHANNEL || !me) return false;
  if (owns) return true;
  if (!channel.made_by) return false;
  return channel.made_by === me || members?.find((m) => m.actor === channel.made_by)?.owner === me;
}
