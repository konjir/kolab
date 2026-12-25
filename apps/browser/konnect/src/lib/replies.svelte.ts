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
  /** For one the person cleared from a DM, shown again (Show earlier messages): the newest message they cleared, by id. */
  cleared?: string;
}

class RepliesShown {
  /** From the message first opened down to the one shown, the last. */
  private trail = $state.raw<RepliesOf[]>([]);
  get of(): RepliesOf | undefined { return this.trail.at(-1); }
  get deeper() { return this.trail.length > 1; }
  open(of: RepliesOf) { this.trail = [of]; }
  /** One on the way down already is gone back to, so a level is never under itself. */
  into(of: RepliesOf) {
    const i = this.trail.findIndex((x) => x.m.id === of.m.id);
    this.trail = i < 0 ? [...this.trail, of] : this.trail.slice(0, i + 1);
  }
  back() { this.trail = this.trail.slice(0, -1); }
  close() { if (this.trail.length) this.trail = []; }
}
export const replies = new RepliesShown();
