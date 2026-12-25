/**
 * The reply being written from Activity's grid (ActivityReply.svelte), kept by the person's Activity
 * store, so it is there still when the grid is left and come back to, and goes with the store when
 * they sign out. One is open at a time; each conversation keeps its own words, so what was written
 * for one is never sent to another.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { Msg } from '@konjir/konnect-client';
import { convKey, type ConvKey, type GridConversation } from './activity-grid.ts';
import { nonce } from './thread.ts';

/** What is being answered: the message, its conversation, and the row it was answered from. */
export interface ReplyTo { row: string; conversation: GridConversation; m: Msg }

/** How a send went: konnect's message, or why not. */
export type ReplySent = { sent: Msg } | { problem: string };

export class ActivityReplies {
  /** What is being answered, if anything. */
  to = $state.raw<ReplyTo>();
  /** The one on its way to konnect. */
  private going = $state.raw<ReplyTo>();
  /** The one konnect didn't take, and why. */
  private failed = $state.raw<{ to: ReplyTo; problem: string }>();
  /** Each conversation's words, not yet sent. */
  private readonly drafts = new SvelteMap<ConvKey, string>();
  /** The nonce each failed reply went with, by the message it answers: sent again as it was, konnect keeps it once. */
  private readonly tried = new Map<string, { words: string; nonce: string }>();

  get text(): string { return this.to ? this.drafts.get(convKey(this.to.conversation)) ?? '' : ''; }
  set text(words: string) { if (this.to) this.keep(this.to, words); }
  get sending(): boolean { return !!this.to && this.going === this.to; }
  get problem(): string | undefined { return this.to && this.failed?.to === this.to ? this.failed.problem : undefined; }

  private keep(to: ReplyTo, words: string) {
    const key = convKey(to.conversation);
    if (words) this.drafts.set(key, words); else this.drafts.delete(key);
  }

  open(to: ReplyTo) {
    // The same message again: as it stands (on its way, or failed).
    if (this.to?.m.id !== to.m.id) this.to = to;
  }

  /** Closed by the person: what was written goes too. */
  drop() {
    this.text = '';
    this.to = undefined;
  }

  /**
   * Sends `words` as the reply open, through `post`. Sent, it closes, unless another was opened
   * meanwhile. Failed, its words are its conversation's again, before any written there since.
   */
  async send(words: string, post: (to: ReplyTo, words: string, nonce: string) => Promise<Msg>): Promise<ReplySent | undefined> {
    const to = this.to;
    if (!to || this.going === to) return undefined;
    const before = this.tried.get(to.m.id);
    const id = before?.words === words ? before.nonce : nonce();
    this.tried.set(to.m.id, { words, nonce: id });
    this.failed = undefined;
    this.going = to;
    this.keep(to, '');
    try {
      const sent = await post(to, words, id);
      this.tried.delete(to.m.id);
      if (this.to === to) this.to = undefined;
      return { sent };
    } catch (e) {
      const problem = e instanceof Error ? e.message : String(e);
      const since = this.drafts.get(convKey(to.conversation));
      this.keep(to, since ? `${words}\n\n${since}` : words);
      this.failed = { to, problem };
      return { problem };
    } finally {
      if (this.going === to) this.going = undefined;
    }
  }
}
