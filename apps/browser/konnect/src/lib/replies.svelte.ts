/**
 * Which message's replies are shown (Replies.svelte, in the team's layout): `replies.open(…)` from a
 * message with some, in a conversation, an Activity card or a context; and from one of the replies,
 * `into(…)` its own, a level down, with a way back.
 */
import type { Msg } from '@konjir/konnect-client';
import type { GridConversation } from './activity-grid.ts';

export interface RepliesOf {
  conversation: GridConversation;
  /** The message answered. */
  m: Msg;
  /** Whether it is one the person cleared from a DM, shown again (Show earlier messages). */
  cleared?: boolean;
}

class RepliesShown {
  /** From the message first opened down to the one shown, the last. */
  private trail = $state.raw<RepliesOf[]>([]);
  get of(): RepliesOf | undefined { return this.trail.at(-1); }
  get deeper() { return this.trail.length > 1; }
  open(of: RepliesOf) { this.trail = [of]; }
  into(of: RepliesOf) { this.trail = [...this.trail, of]; }
  back() { this.trail = this.trail.slice(0, -1); }
  close() { if (this.trail.length) this.trail = []; }
}
export const replies = new RepliesShown();
