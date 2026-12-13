/**
 * konnect's tools as the apps call them, typed: every operation is a `tools/call`, and its result is
 * the call's structuredContent; a refused call (isError) throws a KonnectRefused with konnect's words.
 * Ported from the Expo app's src/team/api.ts (since deleted), the part the prototype needs. Nothing here
 * makes a request: an app that only needs these types and calls pays for no client.
 */
import { SEARCH_PAGE_DEFAULT, type Channel, type ChannelMessage, type Conversation, type Member, type Message, type MyTeams, type NotificationPrefs, type SearchResult } from '@konjir/types';

/** The part of an MCP client the calls need, so a test can stand in for one. */
export interface ToolCaller {
  callTool(req: { name: string; arguments?: Record<string, unknown> }): Promise<{ isError?: boolean; content?: { type: string; text?: string }[]; structuredContent?: unknown }>;
  /** Any other request (resources/read, for the answers resource): mcp.ts's client has it. */
  request?<T>(method: string, params?: Record<string, unknown>): Promise<T>;
}

export class KonnectRefused extends Error { override name = 'KonnectRefused'; }

export async function call<T>(client: ToolCaller, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) {
    const text = (r.content ?? []).map((c) => (c.type === 'text' ? c.text ?? '' : '')).join(' ').trim();
    throw new KonnectRefused(text || `konnect refused ${name}`);
  }
  return r.structuredContent as T;
}

export interface Me { actor: string; team: string; role: string; kind?: string; owner?: string | null; subscribe: string[] }
export type Page<K extends string, T> = { [k in K]: T[] } & { next?: string | null };
/** A conversation's page: `newer` toward its newer messages, there once it was opened at one (`around`). */
export type ConversationPage<T> = Page<'messages', T> & { newer?: string | null };
/**
 * Where a conversation's page starts: the newest (nothing), a cursor (a `next` toward older
 * messages, or a `newer` toward newer ones), or `around` a message, centred on it.
 */
export interface PageAt { cursor?: string; around?: string }
/** One page of a search's results (konjir_search_messages), newest first. */
export interface SearchPage { query: string; results: SearchResult[]; next?: string | null }

/** What the answers resource (konjir://answers/<team>/<actor>) says waits for the person: unread direct messages and channel messages. */
export interface Answers {
  actor: string;
  messages?: { unread?: number; items?: AnswerMessage[] };
  channels?: { channel: string; unread?: number; items?: AnswerChannelItem[] }[];
}
export interface AnswerMessage { id: string; from: string; message: string; reply_to?: string | null; capped?: boolean; sent_at?: string; from_deleted?: boolean }
export interface AnswerChannelItem { id: string; channel: string; from: string; message: string; reply_to?: string | null; mentions_you?: boolean; capped?: boolean; sent_at?: string; from_deleted?: boolean }

const pageArgs = (at?: PageAt) => ({ ...(at?.cursor ? { cursor: at.cursor } : {}), ...(at?.around ? { around: at.around } : {}) });

/** How many messages a conversation's page holds. */
export const CONVERSATION_PAGE = 50;

export const konnectApi = (client: ToolCaller) => ({
  whoami: () => call<Me>(client, 'konjir_whoami'),
  channels: () => call<Page<'channels', Channel>>(client, 'konjir_list_channels', { limit: 200 }),
  members: () => call<Page<'members', Member>>(client, 'konjir_list_members', { limit: 200 }),
  channelMessages: (channel: string, at?: PageAt) => call<ConversationPage<ChannelMessage>>(client, 'konjir_list_channel_messages', { channel, limit: CONVERSATION_PAGE, ...pageArgs(at) }),
  directMessages: (other: string, at?: PageAt) => call<ConversationPage<Message>>(client, 'konjir_list_messages', { with: other, limit: CONVERSATION_PAGE, ...pageArgs(at) }),
  sendChannelMessage: (channel: string, message: string, opts: { mentions?: string[]; replyTo?: string; nonce?: string } = {}) =>
    call<{ sent: ChannelMessage }>(client, 'konjir_send_channel_message', {
      channel, message, ...(opts.mentions?.length ? { mentions: opts.mentions } : {}), ...(opts.replyTo ? { reply_to: opts.replyTo } : {}), ...(opts.nonce ? { nonce: opts.nonce } : {}),
    }),
  sendMessage: (to: string, message: string, opts: { replyTo?: string; nonce?: string } = {}) =>
    call<{ sent: Message }>(client, 'konjir_send_message', { to, message, ...(opts.replyTo ? { reply_to: opts.replyTo } : {}), ...(opts.nonce ? { nonce: opts.nonce } : {}) }),
  /** Each DM partner's conversation, newest first, with its last message and unread count. */
  conversations: () => call<Page<'conversations', Conversation>>(client, 'konjir_list_conversations', { limit: 200 }),
  /** What waits for the person (the answers resource, `uri` from whoami's `subscribe`). */
  answers: async (uri: string): Promise<Answers> => {
    if (!client.request) throw new Error('this client reads no resources');
    const r = await client.request<{ contents: { text?: string }[] }>('resources/read', { uri });
    return JSON.parse(r.contents[0]?.text ?? '{}') as Answers;
  },
  /** The messages the person can read whose words match `query`, newest first; `where` (`#channel` or `@member`) narrows it. */
  search: (query: string, where?: string, cursor?: string) => call<SearchPage>(client, 'konjir_search_messages', {
    query, limit: SEARCH_PAGE_DEFAULT, ...(where ? { in: where } : {}), ...(cursor ? { cursor } : {}),
  }),
  /** "Read up to here": a channel's read position, or a DM's messages to the person, up to `upTo` (never back). */
  markChannelRead: (channel: string, upTo: string) => call<{ channel: string; read_to: string; moved: boolean }>(client, 'konjir_mark_channel_read', { channel, up_to: upTo }),
  markMessagesRead: (other: string, upTo: string) => call<{ with: string; up_to: string; marked: number }>(client, 'konjir_mark_messages_read', { with: other, up_to: upTo }),
  makeChannel: (channel: string) => call<unknown>(client, 'konjir_make_channel', { channel }),
  follow: (channel: string) => call<unknown>(client, 'konjir_follow_channel', { channel }),
  unfollow: (channel: string) => call<unknown>(client, 'konjir_unfollow_channel', { channel }),
  /** What this team pushes to the person (konnect's app's sessions only: another is refused). */
  notificationPrefs: () => call<NotificationPrefs>(client, 'konjir_get_notification_prefs'),
  setNotificationPrefs: (p: { level?: NotificationPrefs['level']; muted_channels?: string[]; hide_preview?: boolean }) => call<NotificationPrefs>(client, 'konjir_set_notification_prefs', p),
  /** Every team the person is a member of, with their unread there, and their invitations (one sign-in covers them all). */
  myTeams: () => call<MyTeams>(client, 'konjir_list_my_teams'),
  /** The invitation waiting for the person to `team`: accepted (they become a member) or declined. */
  acceptInvitation: (team: string) => call<{ team: string }>(client, 'konjir_accept_invitation', { team }),
  declineInvitation: (team: string) => call<{ declined: true }>(client, 'konjir_decline_invitation', { team }),
  // Web push (PROTOTYPE, the plan's part 4).
  webPushKey: () => call<{ public_key: string }>(client, 'konjir_get_web_push_key'),
  registerWebPush: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    call<{ subscription: { endpoint: string; created_at: string; last_seen_at: string } }>(client, 'konjir_register_web_push', { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }),
  unregisterWebPush: (endpoint: string) => call<{ unregistered: boolean }>(client, 'konjir_unregister_web_push', { endpoint }),
});
export type KonnectApi = ReturnType<typeof konnectApi>;

export type ConversationKind = 'channel' | 'dm';

/** One message on a conversation's screen, a DM or a channel message alike (konnect-mobile's Msg). */
export interface Msg {
  id: string; from: string; message: string; reply_to?: string | null; sent_at: string; mentions?: string[];
  to?: string; from_deleted?: boolean; to_deleted?: boolean;
}

export const toMsg = (m: ChannelMessage | Message): Msg => ({
  id: m.id, from: m.from, message: m.message, reply_to: m.reply_to, sent_at: m.sent_at,
  ...('mentions' in m && m.mentions.length ? { mentions: m.mentions } : {}),
  ...('to' in m ? { to: m.to } : {}),
  ...(m.from_deleted ? { from_deleted: true } : {}),
  ...('to_deleted' in m && m.to_deleted ? { to_deleted: true } : {}),
});

/**
 * A page of a conversation as a screen keeps it, newest first: `next` toward older messages,
 * `newer` toward newer ones (once opened at a message). `opened` says how the page a conversation
 * was opened at came to be: `around` the message, or `missing`, konnect having refused it (no such
 * message there), so the newest instead.
 */
export interface ConversationPageOf { messages: Msg[]; next?: string; newer?: string; opened?: 'around' | 'missing' }

/** A conversation's page at `at`, from konnect: around a message if it can be, else the newest, saying why. */
export async function conversationPage(api: KonnectApi, kind: ConversationKind, name: string, at?: PageAt): Promise<ConversationPageOf> {
  const read = async (where?: PageAt): Promise<ConversationPageOf> => {
    const page = kind === 'channel' ? await api.channelMessages(name, where) : await api.directMessages(name, where);
    return { messages: (page.messages as (ChannelMessage | Message)[]).map(toMsg), next: page.next ?? undefined, newer: page.newer ?? undefined };
  };
  if (!at?.around) return read(at);
  try {
    return { ...(await read(at)), opened: 'around' };
  } catch (e) {
    if (!(e instanceof KonnectRefused)) throw e;
    return { ...(await read()), opened: 'missing' };
  }
}
