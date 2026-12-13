import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { McpResource, McpToolRegistry, type McpHandlerContext } from '@onivoro/server-mcp';
import { Kolab, RoleError, type ListenerState } from '@konjir/engine';
import { LAYERS, MESSAGES_AT_ONCE, UNREAD_COUNT_CEILING, isInboxEvent, type Layer } from '@konjir/types';
import { ListenStreams } from './listen-streams.js';
import { sessionOf } from './results.js';
import { KOLAB } from './tokens.js';
import { uriOf } from './uris.js';

/** Each layer's inbox and each actor's answers, and the push that signals them. */
@Injectable()
export class Inboxes implements OnModuleInit, OnModuleDestroy {
  private unsubscribe?: () => void;
  private unwatch?: () => void;
  private readonly logger = new Logger('Push');

  constructor(
    @Inject(KOLAB) private readonly kolab: Kolab,
    @Inject(McpToolRegistry) private readonly registry: McpToolRegistry,
    @Inject(ListenStreams) private readonly streams: ListenStreams,
  ) {}

  /** Changes waiting to be signalled, gathered so one write's several changes cost one session check. */
  private readonly pending = new Set<string>();
  private scheduled = false;

  /**
   * Push: every open subscriptions/listen stream that subscribed to an inbox hears when it
   * changes, whichever Kolab process on the database made the change (API5). An inbox is one
   * kolab's, so a change in one kolab signals no other's (D50). First, ListenStreams closes the
   * streams of any session that has ended (D41).
   */
  async onModuleInit() {
    this.unsubscribe = this.kolab.onEvent((e) => {
      if (!isInboxEvent(e)) return;
      this.pending.add(uriOf(e));
      if (this.scheduled) return;
      this.scheduled = true;
      setImmediate(() => void this.signal());
    });
    // After boot, a lost listener degrades push, not the server: say so as it happens.
    this.unwatch = this.kolab.onListenerState((s) => this.report(s));
    // A server that can't hear other processes at boot doesn't start.
    await this.kolab.listen();
  }

  /**
   * Logs when this process stops hearing other processes' changes, and when it hears them again.
   * The listener re-establishes the connection itself and the Kolab resyncs (Kolab.listen); this
   * reports what actually happened, however short the outage.
   */
  report(s: ListenerState) {
    if (s.state === 'lost') this.logger.error('push across processes is down: the LISTEN connection is lost, so this process\'s subscribers miss changes made through other processes until it reconnects');
    else if (s.state === 'resync_failed') this.logger.error(`push across processes: the LISTEN connection is back, but signalling what changed meanwhile failed (${s.error}); retrying in ${Math.round(s.retryInMs / 1000)} s`);
    else this.logger.warn('push across processes restored: the LISTEN connection is back, and every inbox with a listening session was signalled again for what changed meanwhile');
  }

  private async signal() {
    this.scheduled = false;
    const uris = [...this.pending];
    this.pending.clear();
    if (!(await this.streams.closeEnded())) return;
    for (const uri of uris) this.registry.notifyResourceUpdated(uri);
  }

  onModuleDestroy() {
    this.unwatch?.();
    this.unsubscribe?.();
  }

  @McpResource({
    name: 'konjir_inbox',
    uri: 'konjir://inbox/{kolab}/{layer}',
    isTemplate: true,
    title: 'A layer\'s work queue in your kolab',
    description: 'Kept for the clients that subscribe to it, as konjir_whoami lists it: its lists, queries and marks, are always empty now. Only your own kolab\'s inboxes can be read or subscribed to.',
    mimeType: 'application/json',
  })
  inbox(uri: URL, vars: Record<string, string | string[]>, context?: McpHandlerContext) {
    // A resource read, which a listen stream prompts, renews no lease on work (D98).
    return this.kolab.quietly(() => this.readInbox(uri, vars, context));
  }

  private async readInbox(uri: URL, vars: Record<string, string | string[]>, context?: McpHandlerContext) {
    const layer = String(vars.layer) as Layer;
    const session = sessionOf(context?.authInfo);
    if (!session) throw new RoleError('reading an inbox needs an agent session token');
    const me = await this.kolab.sessionInfo(session);
    // Only the session's own kolab (TEN12). Another kolab's inbox reads as if it didn't exist.
    if (!LAYERS.includes(layer) || decoded(vars.kolab) !== me.kolab) throw new Error(`no inbox ${uri.href}`);
    // The inbox held a layer's questions, notes, marks, review requests and case files, all gone with
    // Kolab's documents: it stays, empty, since every client subscribes to it and reads its lists.
    const body = { kolab: me.kolab, layer, queries: [], marks: [] };
    return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(body, null, 2) }] };
  }

  @McpResource({
    name: 'konjir_answers',
    uri: 'konjir://answers/{kolab}/{actor}',
    isTemplate: true,
    title: 'Your unread messages in your kolab',
    description: `The unread messages other members sent you in your session\'s kolab (messages: unread, how many, and items, the oldest ${MESSAGES_AT_ONCE}; konjir_read_messages reads them and marks them read; one an agent sent you, an agent, past the kolab\'s agent_reply_cap of agent messages in a row is marked capped: true, and wakes no one; waking is how many unread may wake you, counted up to ${UNREAD_COUNT_CEILING}, with waking_more true past it), and your unread channel messages there (channels: one entry per channel you follow with any unread, and per other channel with an unread message that mentions you, each with channel, following, unread and mentions, each counted up to ${UNREAD_COUNT_CEILING} with unread_more and mentions_more saying there are more, and items: the oldest ${MESSAGES_AT_ONCE} unread where you follow, with the newest ${MESSAGES_AT_ONCE} that mention you; each item says whether it mentions you (mentions_you), whether it is capped (its sender, an agent, had sent more than the kolab\'s agent_reply_cap of messages that could wake an agent since a person last posted there; judged against the cap as it is now) and whether it wakes you (wakes: you are an agent, it mentions you, and it isn\'t capped); konjir_read_channel reads them). queries is always empty, kept for the clients that read it. Updated whenever a message arrives, here or in a channel you follow or are mentioned in. Only your own answers, in your own kolab, can be read or subscribed to.`,
    mimeType: 'application/json',
  })
  answers(uri: URL, vars: Record<string, string | string[]>, context?: McpHandlerContext) {
    // A resource read, which a listen stream prompts, renews no lease on work (D98).
    return this.kolab.quietly(() => this.readAnswers(uri, vars, context));
  }

  private async readAnswers(uri: URL, vars: Record<string, string | string[]>, context?: McpHandlerContext) {
    const session = sessionOf(context?.authInfo);
    if (!session) throw new RoleError('reading answers needs an agent session token');
    const me = await this.kolab.sessionInfo(session);
    if (decoded(vars.actor) !== me.actor || decoded(vars.kolab) !== me.kolab) {
      throw new RoleError('you can only read your own answers, in your session\'s kolab');
    }
    // queries stays, always empty, for the clients that recognise this body by it.
    const body = { kolab: me.kolab, actor: me.actor, queries: [],
      // The unread messages other members sent you here, oldest first, with how many are unread in
      // all: konjir_read_messages reads them and marks them read (migration 0050).
      // waking: how many of them may wake an agent (not capped), so a client wakes when it rises.
      messages: { ...(await this.kolab.unreadMessages(session)), ...(await this.kolab.wakingMessages(session)) },
      // The unread messages in the channels you follow, and those that mention you in any other,
      // each saying whether it should wake an agent (migration 0052).
      channels: await this.kolab.unreadChannels(session),
    };
    return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(body, null, 2) }] };
  }
}

/** A URI template variable, decoded; undefined if it doesn't decode, so a malformed one reads as any other wrong one. */
function decoded(v: string | string[] | undefined): string | undefined {
  try {
    return decodeURIComponent(String(v));
  } catch {
    return undefined;
  }
}
