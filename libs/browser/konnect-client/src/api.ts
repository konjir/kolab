/**
 * konnect's tools as the apps call them, typed: every operation is a `tools/call`, and its result is
 * the call's structuredContent; a refused call (isError) throws a KonnectRefused with konnect's words.
 * Ported from the Expo app's src/team/api.ts (since deleted), the part the prototype needs. Nothing here
 * makes a request: an app that only needs these types and calls pays for no client.
 */
import {
  SEARCH_PAGE_DEFAULT,
  type ActivityRow, type AgentConfig, type AgentNote, type AgentStatus, type AgentNoteLine, type AgentProfile, type AgentProfileLine, type Channel, type ChannelMessage, type ConfigVersion, type Conversation,
  type InvitationView, type Member, type Message, type MyTeams, type NotificationPrefs, type SearchResult, type TeamGuidance,
  type ProfileSchedule, type ChannelDeletion, type ChannelNameCheck, type ClearMark, type DeletedChannel,
  type AccountDeleted, type AccountDeletionBlocker,
} from '@konjir/types';
import type { Item, ItemRead } from '@konjir/items';

/** The part of an MCP client the calls need, so a test can stand in for one. */
export interface ToolCaller {
  callTool(req: { name: string; arguments?: Record<string, unknown> }): Promise<{ isError?: boolean; content?: { type: string; text?: string }[]; structuredContent?: unknown }>;
  /** Any other request (resources/read, for the answers resource): mcp.ts's client has it. */
  request?<T>(method: string, params?: Record<string, unknown>): Promise<T>;
}

export class KonnectRefused extends Error { override name = 'KonnectRefused'; }

/**
 * konjir_delete_my_account refused while something of the person's must be dealt with first: a
 * team of theirs with other members, or an organization they alone own. `blockers` names each, for
 * a screen to list in its own words; nothing was changed.
 */
export class AccountDeletionBlocked extends KonnectRefused {
  override name = 'AccountDeletionBlocked';
  constructor(message: string, readonly blockers: AccountDeletionBlocker[]) { super(message); }
}

export async function call<T>(client: ToolCaller, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) {
    const text = (r.content ?? []).map((c) => (c.type === 'text' ? c.text ?? '' : '')).join(' ').trim();
    // What the refusal carried besides its words (an account deletion's blockers) is its cause.
    throw new KonnectRefused(text || `konnect refused ${name}`, r.structuredContent === undefined ? undefined : { cause: r.structuredContent });
  }
  return r.structuredContent as T;
}

/**
 * Who the session is: `subscribe`, the resources to listen to (the person's answers), and for a
 * person `subscribe_agents`, their agents' resource (docs/plans/konnect-streamline.md, 1.4).
 */
export interface Me { actor: string; team: string; kind?: string; owner?: string | null; subscribe: string[]; subscribe_agents?: string[] }
export type Page<K extends string, T> = { [k in K]: T[] } & { next?: string | null };
/**
 * A conversation's page: `newer` toward its newer messages, there once it was opened at one
 * (`around`); a DM's `cleared` says where the person cleared it (konjir_clear_conversation), when they have.
 */
export type ConversationPage<T> = Page<'messages', T> & { newer?: string | null; cleared?: ClearMark | null };
/**
 * Where a conversation's page starts: the newest (nothing), a cursor (a `next` toward older
 * messages, or a `newer` toward newer ones), `around` a message, centred on it, or `after` one, the
 * messages newer than it; with `cleared`, a DM's pages hold what the person cleared from it too.
 */
export interface PageAt { cursor?: string; around?: string; after?: string; cleared?: boolean }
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

/** What konjir_invite says of the names it was given. */
export interface Invited { team: string; invited: InvitationView[]; already_invited: InvitationView[]; already_members: string[]; declined_recently: string[] }

/** What a profile's write may change: only what is named changes (konjir_set_profile). */
export type ProfileChanges = Partial<Pick<AgentProfile, 'purpose' | 'instructions' | 'reminder' | 'act_for' | 'directed_by' | 'wake_on' | 'permissions' | 'mcp' | 'models'>
  /** The whole list; when each last ran is the service's to say. */
  & { schedules: Omit<ProfileSchedule, 'last_run'>[] }>;

/**
 * A profile or a note, as the history tools name one: `profile` '' is the person's own
 * instructions (or, with `note`, their own memory).
 */
export interface ConfigTarget { profile: string; note?: string }

const scoped = (profile: string) => (profile ? { profile } : {});
const targetArgs = (t: ConfigTarget) => ({ profile: t.profile, ...(t.note ? { note: t.note } : {}) });

const pageArgs = (at?: PageAt) => ({ ...(at?.cursor ? { cursor: at.cursor } : {}), ...(at?.around ? { around: at.around } : {}), ...(at?.after ? { after: at.after } : {}) });

/** How many rows a page of Activity holds, and the messages each row's window holds on either side of its mention. */
export const ACTIVITY_PAGE = 20;
export const ACTIVITY_CONTEXT = { newer: 6, older: 6 } as const;

/** How many messages a conversation's page holds. */
export const CONVERSATION_PAGE = 50;

export const konnectApi = (client: ToolCaller) => ({
  whoami: () => call<Me>(client, 'konjir_whoami'),
  channels: () => call<Page<'channels', Channel>>(client, 'konjir_list_channels', { limit: 200 }),
  members: () => call<Page<'members', Member>>(client, 'konjir_list_members', { limit: 200 }),
  channelMessages: (channel: string, at?: PageAt) => call<ConversationPage<ChannelMessage>>(client, 'konjir_list_channel_messages', { channel, limit: CONVERSATION_PAGE, ...pageArgs(at) }),
  directMessages: (other: string, at?: PageAt) => call<ConversationPage<Message>>(client, 'konjir_list_messages', { with: other, limit: CONVERSATION_PAGE, ...pageArgs(at), ...(at?.cleared ? { cleared: true } : {}) }),
  /** The person's own agent `agent`'s direct conversation with the member `other`, as directMessages pages theirs (konjir_list_agent_messages). */
  agentMessages: (agent: string, other: string, at?: PageAt) => call<ConversationPage<Message> & { agent: string; with: string }>(client, 'konjir_list_agent_messages', { agent, with: other, limit: CONVERSATION_PAGE, ...pageArgs(at) }),
  /** The direct conversations of the person's own agent `agent`, newest first, as conversations gives the person theirs; `unread` is the agent's own (konjir_list_agent_conversations). It marks nothing. */
  agentConversations: (agent: string) => call<Page<'conversations', Conversation> & { agent: string }>(client, 'konjir_list_agent_conversations', { agent, limit: 200 }),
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
  /** The messages that answer `message`, oldest first, a page from `cursor`; `cleared`, of one the person cleared from a DM too. */
  replies: async (message: string, at: { cursor?: string; cleared?: boolean } = {}): Promise<{ messages: Msg[]; next?: string }> => {
    const p = await call<Page<'replies', ChannelMessage | Message>>(client, 'konjir_list_replies', { message, limit: CONVERSATION_PAGE, ...(at.cursor ? { cursor: at.cursor } : {}), ...(at.cleared ? { cleared: true } : {}) });
    return { messages: p.replies.map(toMsg), next: p.next ?? undefined };
  },
  /** The messages the person can read whose words match `query`, newest first; `where` (`#channel` or `@member`) narrows it. */
  search: (query: string, where?: string, cursor?: string) => call<SearchPage>(client, 'konjir_search_messages', {
    query, limit: SEARCH_PAGE_DEFAULT, ...(where ? { in: where } : {}), ...(cursor ? { cursor } : {}),
  }),
  /**
   * The person's Activity, newest first: a row for each moment they were addressed (a mention, a
   * reply, a direct conversation's turn), each with `context` messages around it; ACTIVITY_PAGE rows a page. Marks nothing read.
   */
  activity: (cursor?: string, context: { newer: number; older: number } = ACTIVITY_CONTEXT) =>
    call<{ rows: ActivityRow[]; next: string | null }>(client, 'konjir_list_activity', { limit: ACTIVITY_PAGE, context, ...(cursor ? { cursor } : {}) }),
  /** "Read up to here": a channel's read position, or a DM's messages to the person, up to `upTo` (never back). */
  markChannelRead: (channel: string, upTo: string) => call<{ channel: string; read_to: string; moved: boolean }>(client, 'konjir_mark_channel_read', { channel, up_to: upTo }),
  markMessagesRead: (other: string, upTo: string) => call<{ with: string; up_to: string; marked: number }>(client, 'konjir_mark_messages_read', { with: other, up_to: upTo }),
  makeChannel: (channel: string) => call<unknown>(client, 'konjir_make_channel', { channel }),
  follow: (channel: string) => call<unknown>(client, 'konjir_follow_channel', { channel }),
  unfollow: (channel: string) => call<unknown>(client, 'konjir_unfollow_channel', { channel }),
  /** Whether a channel's name is free to make, or taken by a channel or a deleted one (and until when). */
  checkChannelName: (channel: string) => call<ChannelNameCheck>(client, 'konjir_check_channel_name', { channel }),
  /** Without `confirm`, what deleting a channel would take; with its name as `confirm`, deletes it. */
  deleteChannel: (channel: string, confirm?: string) => call<ChannelDeletion>(client, 'konjir_delete_channel', { channel, ...(confirm !== undefined ? { confirm } : {}) }),
  restoreChannel: (channel: string) => call<{ channel: string; restored: boolean }>(client, 'konjir_restore_channel', { channel }),
  /** For the team's owners: its deleted channels, until they are purged. */
  deletedChannels: async () => (await call<{ channels: DeletedChannel[] }>(client, 'konjir_list_deleted_channels')).channels,
  purgeChannel: (channel: string) => call<{ channel: string; purged: boolean }>(client, 'konjir_purge_channel', { channel }),
  /** Hides the person's conversation with an agent up to now, for them; `agentToo`, for their own agent too. */
  clearConversation: (other: string, agentToo = false) =>
    call<{ with: string; cleared: ClearMark | null; agent_too: boolean }>(client, 'konjir_clear_conversation', { with: other, ...(agentToo ? { agent_too: true } : {}) }),
  /** What this team pushes to the person (konnect's own sign-in only, in a browser: another is refused). */
  notificationPrefs: () => call<NotificationPrefs>(client, 'konjir_get_notification_prefs'),
  /** Each choice left out stays as it was. `agents`: what the person is pushed of each of their own agents here, by name; those left out keep theirs. */
  setNotificationPrefs: (p: { level?: NotificationPrefs['level']; muted_channels?: string[]; hide_preview?: boolean; agents?: NotificationPrefs['agents'] }) => call<NotificationPrefs>(client, 'konjir_set_notification_prefs', p),
  /** Every team the person is a member of, with their unread there, and their invitations (one sign-in covers them all). */
  myTeams: () => call<MyTeams>(client, 'konjir_list_my_teams'),
  /** The invitation waiting for the person to `team`: accepted (they become a member) or declined. */
  acceptInvitation: (team: string) => call<{ team: string }>(client, 'konjir_accept_invitation', { team }),
  declineInvitation: (team: string) => call<{ declined: true }>(client, 'konjir_decline_invitation', { team }),
  /** A new team named `name`, private and the person's (konnect's own sign-in only; only someone myTeams' `makes_teams` says may). A name that is taken or reserved is refused, in konnect's words. */
  makeTeam: (name: string) => call<{ team: string }>(client, 'konjir_make_team', { name }),
  /**
   * Deletes the person's own account, for good, `account` their own name as they typed it
   * (konnect's own sign-in only). Refused with AccountDeletionBlocked while something of theirs
   * must be dealt with first; any other refusal is a KonnectRefused, as every call's.
   */
  deleteMyAccount: async (account: string): Promise<AccountDeleted> => {
    try {
      return await call<AccountDeleted>(client, 'konjir_delete_my_account', { account });
    } catch (e) {
      if (!(e instanceof KonnectRefused)) throw e;
      // A refusal's result names what blocks it (structuredContent.blocked), which `call` leaves behind: asked for here.
      const blocked = (e.cause as { blocked?: unknown } | undefined)?.blocked;
      throw Array.isArray(blocked) && blocked.length ? new AccountDeletionBlocked(e.message, blocked as AccountDeletionBlocker[]) : e;
    }
  },
  // Who belongs to the team (member-tools.ts): the owner invites people by their GitHub usernames, lists and withdraws those invitations, and removes members.
  /** For the team's owner: invites GitHub accounts, by username. */
  invite: (accounts: string[]) => call<Invited>(client, 'konjir_invite', { accounts }),
  /** For the team's owner: the invitations waiting for an answer, newest first. */
  invitations: () => call<Page<'invitations', InvitationView> & { team: string }>(client, 'konjir_list_invitations', { limit: 100 }),
  withdrawInvitation: (invitation: string) => call<{ withdrawn: InvitationView }>(client, 'konjir_withdraw_invitation', { invitation }),
  /** For the team's owner: removes a person, with their agents' grants. */
  removeMember: (member: string) => call<{ agents: string[]; ended: number }>(client, 'konjir_remove_member', { member }),
  /** The person's own agents in the team, each with its state, newest message and what it needs of them (konjir_list_my_agents_status). */
  myAgents: () => call<{ team: string; agents: AgentStatus[] }>(client, 'konjir_list_my_agents_status'),
  /** One of the person's own agents, out of the team. */
  removeAgent: (agent: string) => call<{ removed: string }>(client, 'konjir_remove_agent', { agent }),

  // A person's instructions, profiles and memory (agent-config.ts): what they keep in this team.
  /** Their own instructions, and with `profile` that profile, as an agent in the team is given them. */
  readConfig: (profile = '') => call<AgentConfig>(client, 'konjir_read_agent_config', scoped(profile)),
  profiles: async () => (await call<{ profiles: AgentProfileLine[] }>(client, 'konjir_list_profiles', {})).profiles,
  /** Writes a profile, or with the empty name the person's own instructions. `version` is the one read; none for what isn't there yet. */
  setProfile: (name: string, changes: ProfileChanges, version?: number) =>
    call<{ profile: AgentProfile; changed: boolean }>(client, 'konjir_set_profile', { name, ...changes, ...(version ? { version } : {}) }),
  removeProfile: (name: string) => call<{ removed: boolean }>(client, 'konjir_remove_profile', { name }),
  /** Chooses the profile an agent of the person's runs with in the team, by the agent's name, from its next start; the empty profile is none. */
  setAgentProfile: (agent: string, profile: string) => call<{ agent: string; profile: string | null; changed: boolean }>(client, 'konjir_set_agent_profile', { agent, profile }),
  /** Copies the person's own instructions, or with `profile` that profile, from another team of theirs into this one, as a new version; refused when this team has them already. */
  copyAgentConfig: (from: string, profile?: string) => call<{ profile: AgentProfile; copied_from: string }>(client, 'konjir_copy_agent_config', { from, ...(profile ? { profile } : {}) }),
  /**
   * Writes the team's guidance, which every agent in the team is told (konjir_set_team_guidance): the team's owner alone, the whole
   * text, empty to clear it. `version` is the one read (readConfig's `guidance.version`; 0 before it is first written): over a newer
   * one it is refused, in the words a stale profile's write is.
   */
  setTeamGuidance: (text: string, version: number) => call<{ team: string; guidance: TeamGuidance; changed: boolean }>(client, 'konjir_set_team_guidance', { text, version }),
  notes: async (profile = '') => (await call<{ notes: AgentNoteLine[] }>(client, 'konjir_list_notes', scoped(profile))).notes,
  note: async (profile: string, name: string) => (await call<{ note: AgentNote }>(client, 'konjir_read_note', { name, ...scoped(profile) })).note,
  writeNote: (profile: string, name: string, summary: string, text: string, version?: number) =>
    call<{ note: AgentNoteLine; changed: boolean }>(client, 'konjir_write_note', { name, ...scoped(profile), summary, text, ...(version ? { version } : {}) }),
  removeNote: (profile: string, name: string) => call<{ removed: boolean }>(client, 'konjir_remove_note', { name, ...scoped(profile) }),
  /** The history of one profile or note, newest first; naming nothing (`changes`), the person's latest writes across all of it. */
  versions: async (t: ConfigTarget) => (await call<{ versions: ConfigVersion[] }>(client, 'konjir_list_config_versions', targetArgs(t))).versions,
  /** One version, with what it held. */
  version: async (t: ConfigTarget, version: number) => (await call<{ versions: ConfigVersion[] }>(client, 'konjir_list_config_versions', { ...targetArgs(t), version })).versions[0] ?? null,
  changes: async () => (await call<{ versions: ConfigVersion[] }>(client, 'konjir_list_config_versions', {})).versions,
  revert: (t: ConfigTarget, version: number) => call<{ profile?: AgentProfile; note?: AgentNoteLine }>(client, 'konjir_revert_config', { ...targetArgs(t), version }),

  // References (docs/plans/konnect-references.md): what a message can point at.
  /** The channels, artifacts and files the person can open whose titles have `query`, those in `in` (`#channel`, a member) first, up to `limit` of each kind. */
  findItems: (q: { query: string; in?: string; kinds?: string[]; limit?: number }) =>
    call<{ items: Item[]; kinds: string[] }>(client, 'konjir_find_items', { query: q.query, ...(q.in ? { in: q.in } : {}), ...(q.kinds?.length ? { kinds: q.kinds } : {}), ...(q.limit ? { limit: q.limit } : {}) }),
  /** What each reference (an app link, or a channel's #name) is for the person, in the order given: up to 200. */
  readItems: async (links: string[]) => (await call<{ results: ItemRead[] }>(client, 'konjir_read_items', { links })).results,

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
  /** Whether messages answer it (konjir_list_replies). */
  has_replies?: boolean;
}

export const toMsg = (m: ChannelMessage | Message): Msg => ({
  id: m.id, from: m.from, message: m.message, reply_to: m.reply_to, sent_at: m.sent_at,
  ...('mentions' in m && m.mentions.length ? { mentions: m.mentions } : {}),
  ...('to' in m ? { to: m.to } : {}),
  ...(m.from_deleted ? { from_deleted: true } : {}),
  ...('to_deleted' in m && m.to_deleted ? { to_deleted: true } : {}),
  ...(m.has_replies ? { has_replies: true } : {}),
});

/**
 * A page of a conversation as a screen keeps it, newest first: `next` toward older messages,
 * `newer` toward newer ones (once opened at a message). `opened` says how the page a conversation
 * was opened at came to be: `around` the message, or `missing`, konnect having refused it (no such
 * message there), so the newest instead.
 */
export interface ConversationPageOf { messages: Msg[]; next?: string; newer?: string; opened?: 'around' | 'missing'; cleared?: ClearMark }

/**
 * A conversation's page at `at`, from konnect: around a message if it can be, else the newest,
 * saying why. With `agent`, one of the person's own agents, a DM is that agent's with `name`
 * (agentMessages), not the person's own.
 */
export async function conversationPage(api: KonnectApi, kind: ConversationKind, name: string, at?: PageAt, agent?: string): Promise<ConversationPageOf> {
  const read = async (where?: PageAt): Promise<ConversationPageOf> => {
    const page = kind === 'channel' ? await api.channelMessages(name, where)
      : agent ? await api.agentMessages(agent, name, where)
      : await api.directMessages(name, where);
    return { messages: (page.messages as (ChannelMessage | Message)[]).map(toMsg), next: page.next ?? undefined, newer: page.newer ?? undefined, ...(page.cleared ? { cleared: page.cleared } : {}) };
  };
  if (!at?.around) return read(at);
  try {
    return { ...(await read(at)), opened: 'around' };
  } catch (e) {
    if (!(e instanceof KonnectRefused)) throw e;
    return { ...(await read(at.cleared ? { cleared: true } : undefined)), opened: 'missing' };
  }
}
