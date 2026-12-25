/**
 * The reply being written under a list of messages that isn't their conversation (ReplyDock.svelte):
 * Activity's grid, Search, a message's replies, the list past the reply cap. Kept by the person's
 * Activity store, one for each of those (its `reply`, the grid's, and `replyAt`), so it is there
 * still when the list is left and come back to, and goes with the store when they sign out. One is
 * open at a time; each conversation keeps its own words, so what was written for one is never sent
 * to another.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Msg } from '@konjir/konnect-client';
import { convKey, type ConvKey, type GridConversation } from './activity-grid.ts';
import { nonce } from './thread.ts';

/** What is being answered: the message, its conversation, and where in the list it was answered from (the grid's row, a result, a reply's line), for the way back to it. */
export interface ReplyTo { row: string; conversation: GridConversation; m: Msg }

/** How a send went: konnect's message, or why not. */
export type ReplySent = { sent: Msg } | { problem: string };

export class DockedReplies {
  /** What is being answered, if anything. */
  to = $state.raw<ReplyTo>();
  /** The messages whose answers are on their way to konnect. */
  private readonly going = new SvelteSet<string>();
  /** Each conversation's answer konnect didn't take: the message it answers, and why. Over once its words are sent or dropped. */
  private readonly failed = new SvelteMap<ConvKey, { id: string; problem: string }>();
  /** Each conversation's words, not yet sent. */
  private readonly drafts = new SvelteMap<ConvKey, string>();
  /** The nonce each failed reply went with, by the message it answers: sent again as it was, konnect keeps it once. */
  private readonly tried = new Map<string, { words: string; nonce: string }>();

  get text(): string { return this.to ? this.drafts.get(convKey(this.to.conversation)) ?? '' : ''; }
  set text(words: string) { if (this.to) this.keep(this.to, words); }
  get sending(): boolean { return !!this.to && this.going.has(this.to.m.id); }
  get problem(): string | undefined {
    const f = this.to && this.failed.get(convKey(this.to.conversation));
    return f?.id === this.to?.m.id ? f?.problem : undefined;
  }

  private keep(to: ReplyTo, words: string) {
    const key = convKey(to.conversation);
    if (words) this.drafts.set(key, words); else this.drafts.delete(key);
  }

  /** Whether `to` is the message being answered. */
  isOpen(to: ReplyTo): boolean { return this.to?.m.id === to.m.id; }

  /** Opens `to`, as it stands: one opened before may be on its way, or have failed. */
  open(to: ReplyTo) { this.to = to; }

  /** Put away with the list it is under (a dialog closed): its words stay its conversation's, for when one of it is next answered there. */
  close() { this.to = undefined; }

  /** Closed by the person: what was written goes too. */
  drop() {
    if (this.to) this.failed.delete(convKey(this.to.conversation));
    this.text = '';
    this.to = undefined;
  }

  /**
   * Sends `words` as the reply open, through `post`. Sent, it closes, unless another was opened
   * meanwhile. Failed, its words are its conversation's again, before any written there since.
   */
  async send(words: string, post: (to: ReplyTo, words: string, nonce: string) => Promise<Msg>): Promise<ReplySent | undefined> {
    const to = this.to;
    if (!to || this.going.has(to.m.id)) return undefined;
    const before = this.tried.get(to.m.id);
    const id = before?.words === words ? before.nonce : nonce();
    this.tried.set(to.m.id, { words, nonce: id });
    this.failed.delete(convKey(to.conversation));
    this.going.add(to.m.id);
    this.keep(to, '');
    try {
      const sent = await post(to, words, id);
      this.tried.delete(to.m.id);
      if (this.isOpen(to)) this.to = undefined;
      return { sent };
    } catch (e) {
      const problem = e instanceof Error ? e.message : String(e);
      const since = this.drafts.get(convKey(to.conversation));
      this.keep(to, since ? `${words}\n\n${since}` : words);
      this.failed.set(convKey(to.conversation), { id: to.m.id, problem });
      return { problem };
    } finally {
      this.going.delete(to.m.id);
    }
  }
}
