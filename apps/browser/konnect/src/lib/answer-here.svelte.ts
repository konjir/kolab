/**
 * Answering a message in its conversation's own composer, from what is drawn beside or over that
 * conversation, or leads to it (the Pins panel's Reply). The conversation's page offers its way of
 * answering while it is on screen and can be written in; a message asked of a conversation that
 * isn't there waits for its page, which whoever asked then opens, and lets go of (`forget`) once
 * that navigation is over, wherever it ended.
 */
import type { Msg } from '@konjir/konnect-client';

/** A conversation as sending names it, `#general` or a member, whether or not that came with its `@`. */
const named = (to: string) => to.replace(/^@/, '');

class AnswerHere {
  private taker = $state.raw<{ to: string; reply: (m: Msg) => void }>();
  private wanted: { to: string; m: Msg } | undefined;

  /**
   * A conversation's page, while it is on screen and can be answered in: `reply` puts a message in
   * its composer as the one answered. One asked of it just before it opened is answered now.
   * Returns what withdraws the offer.
   */
  offer(to: string, reply: (m: Msg) => void): () => void {
    const mine = { to: named(to), reply };
    this.taker = mine;
    const w = this.wanted;
    this.wanted = undefined;
    if (w && w.to === mine.to) reply(w.m);
    return () => { if (this.taker === mine) this.taker = undefined; };
  }

  /** Whether `to` is on screen and can be answered in. */
  has(to: string): boolean { return this.taker?.to === named(to); }

  /** Answers `m` in `to`'s composer if its page is on screen (true); else keeps it for that page, to be opened by whoever asked (false). */
  ask(to: string, m: Msg): boolean {
    if (this.taker?.to === named(to)) { this.wanted = undefined; this.taker.reply(m); return true; }
    this.wanted = { to: named(to), m };
    return false;
  }

  /** `m` waits no longer: its conversation's page didn't come (the way there ended elsewhere), so one opened later answers nothing by itself. */
  forget(m: Msg) { if (this.wanted?.m === m) this.wanted = undefined; }
}
export const answerHere = new AnswerHere();
