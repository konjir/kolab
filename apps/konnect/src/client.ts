/**
 * konnect's client of konnect: one team's sign-in, and one method per server tool it calls. Each
 * command is built from these, so a new server tool is a new method here and nothing else changes
 * below the command.
 *
 * A tool an older service may not have (leases, hosts, direct-message history, removing an agent,
 * archiving or deleting a team, saying state) is called through `newer`, which refuses with NotYet,
 * said plainly, where konnect's own refusal would mislead.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StoredLogin, safeUrl } from '@konjir/login';
import type { AgentConfig, ConfigVersion, Note, NoteLine, Profile, ProfileChanges, ProfileLine } from './config.js';
import type { AgentState, Channel, ChannelDeletion, ChannelMessage, DeletedChannel, Found, Member, Message } from './names.js';

/** What a server that can't do something yet answers, said plainly. */
/** What a running agent started with (konjir_say_state's runs, docs/plans/konnect-agent-config.md, 9.2): each null when unknown. */
export interface Runs { profile: string | null; profile_version: number | null; harness: string | null; harness_version: string | null; level: string | null; machine: string | null; konnect: string | null }

export class NotYet extends Error {}

/** konnect's own refusal of a call (a tool error), told apart from a call that never reached it. */
export class Refused extends Error {}

/**
 * A sign-in that can't be used: none kept, ended or revoked, or someone else's. Trying again
 * changes nothing until it is renewed, so `konnect mcp` doesn't retry it.
 */
export class SignInError extends Error {}

/** What a drain of a read tool read: oldest first, how many are still unread, and what stopped it, if anything did. */
export interface Drained<T> { messages: T[]; more: number; error?: Error }

/** How long the unread line may wait for konnect: a command that has done its work never stalls on it. */
export const UNREAD_WAIT_MS = 2_000;

/** Who a session is, as konjir_whoami says. */
/** A question one of the person's agents has waiting, as the service keeps it: sealed between the machine it asks on and a device paired with it. */
export interface AgentQuestion { agent: string; host: string; ref: string; sealed: string; asked_at: string; expires_at: string }

export interface Me { actor: string; kind: string; owner: string | null; team: string; subscribe?: string[] }

/** What is unread for the session, from its answers: direct messages, and each channel with any. */
export interface Unread {
  direct: number; directMore: boolean;
  channels: { channel: string; following: boolean; unread: number; unread_more: boolean; mentions: number; mentions_more: boolean }[];
}

/**
 * Who a sign-in must be: the person themselves (konnect's commands), or an agent of theirs by its
 * label (`konnect mcp`, run for an agent).
 */
export type As = { kind: 'person' } | { kind: 'agent'; label: string; owner?: string };

/** The service's tools for direct-message history and for removing one's own agent. */
export const DIRECT_HISTORY_TOOL = 'konjir_list_messages';
export const REMOVE_AGENT_TOOL = 'konjir_remove_agent';

/** The client's name on konnect's sign-in page. */
export const CLIENT_NAME = 'konnect';

// The published build (scripts/bundle.mjs) defines this as the package's version.
declare const KONNECT_VERSION: string | undefined;

/**
 * Who konnect says it is as it connects (MCP's clientInfo), which konnect logs (event mcp_client):
 * its own version, so how many still run each one can be counted. Up to 0.8.0 it always said
 * 0.1.0. Its name stays `konnect`.
 */
export const CLIENT_INFO = { name: CLIENT_NAME, version: typeof KONNECT_VERSION === 'string' ? KONNECT_VERSION : '0.0.0-source' };

/** At most this many pages, or rounds of unread messages, in one command. */
const MAX_ROUNDS = 50;
/** konnect's read tools read at most this many at a time (MESSAGES_AT_ONCE). */
const AT_ONCE = 20;
/** The most messages one drain reads, when no limit is given. */
export const DRAIN_MAX = MAX_ROUNDS * AT_ONCE;

/** What to tell whoever runs into a sign-in that has to be renewed: a person, or an agent's owner. */
export function renewAdvice(team: string, as: As): string {
  return as.kind === 'person'
    ? `run konnect login ${team}`
    : `its owner should run konnect agent add ${as.label} again to renew it`;
}

export class TeamClient {
  /** Who the sign-in is (checked as it opens). */
  me!: Me;

  private constructor(readonly team: string, readonly url: string, private readonly mcp: Client, private readonly login: StoredLogin, readonly as: As) {}

  /**
   * Connects with the team's kept sign-in (`file`), and checks, before anything else is called,
   * that it is `as` in the team (konjir_whoami): the person's own by default, or with `as`
   * an agent's, by its label. A file holding anyone else's sign-in is refused. Throws when there is
   * none, or it has ended.
   */
  static async open(team: string, url: string, file: string, as: As = { kind: 'person' }): Promise<TeamClient> {
    const c = await TeamClient.connect(team, url, file, as);
    try {
      const me = await c.whoami();
      const ok = !!me && typeof me === 'object' && me.team === team && (as.kind === 'person'
        ? me.kind === 'person'
        : me.kind === 'agent' && !!me.owner && me.actor === `${me.owner}-${as.label}` && (as.owner === undefined || me.owner === as.owner));
      if (!ok) {
        throw new SignInError(as.kind === 'person'
          ? `the login kept for team ${team} isn't yours in team ${team}, so konnect won't use it: run konnect login ${team}`
          : `the login kept for agent ${as.label} isn't that agent's in team ${team}, so konnect won't use it: ${renewAdvice(team, as)}`);
      }
      c.me = me;
      return c;
    } catch (e) {
      await c.close();
      throw e;
    }
  }

  private static async connect(team: string, url: string, file: string, as: As): Promise<TeamClient> {
    const login = new StoredLogin(url, { path: file, clientName: CLIENT_NAME });
    if (!login.signedIn) {
      throw new SignInError(as.kind === 'person' ? `you aren't logged in to team ${team}: run konnect login ${team}` : `agent ${as.label} has no login to team ${team} on this machine: ${renewAdvice(team, as)}`);
    }
    const mcp = new Client(CLIENT_INFO, { versionNegotiation: { mode: 'auto' } });
    try {
      await mcp.connect(new StreamableHTTPClientTransport(new URL(url), { authProvider: login, fetch: login.fetch, onInsufficientScope: 'throw' }));
    } catch (e) {
      login.releaseLock();
      throw said(e, team, url, as);
    }
    mcp.onerror = () => login.releaseIdleLock();
    return new TeamClient(team, url, mcp, login, as);
  }

  async close() {
    this.login.releaseLock();
    await this.mcp.close().catch(() => undefined);
  }

  /**
   * The MCP client itself, for what outlives one call. Nothing uses it: `konnect mcp` wakes an
   * agent through the channel bridge's own subscription (KonnectBridge, in mcp.ts).
   */
  get session(): Client { return this.mcp; }

  /** One tool call: its structured result, or Refused with konnect's words. */
  private async call<T>(tool: string, args: Record<string, unknown> = {}): Promise<T> {
    let r: Awaited<ReturnType<Client['callTool']>>;
    try {
      r = await this.mcp.callTool({ name: tool, arguments: args });
    } catch (e) {
      throw said(e, this.team, this.url, this.as);
    } finally {
      this.login.releaseIdleLock();
    }
    const text = (r.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    if (r.isError) throw new Refused(text);
    return (r.structuredContent ?? text) as T;
  }

  /** Every page of a paged list tool, `key` its items. */
  private async all<T>(tool: string, key: string, args: Record<string, unknown> = {}): Promise<T[]> {
    const all: T[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < MAX_ROUNDS; i++) {
      const page: Record<string, unknown> & { next: string | null } = await this.call<Record<string, unknown> & { next: string | null }>(tool, { ...args, limit: 200, ...(cursor ? { cursor } : {}) });
      all.push(...((page[key] as T[]) ?? []));
      if (!page.next) break;
      cursor = page.next;
    }
    return all;
  }

  /**
   * Reads a read tool until nothing more is unread, or `max` are read (DRAIN_MAX by default):
   * oldest first, each marked read as it is read. A failure partway is returned with what was read
   * before it, never thrown, so the caller still shows what is now marked read. `more` is how many
   * konnect says are still unread after the last round.
   */
  private async drain<T>(tool: string, args: Record<string, unknown>, max = DRAIN_MAX): Promise<Drained<T>> {
    const messages: T[] = [];
    let more = 0;
    for (let i = 0; i < MAX_ROUNDS && messages.length < max; i++) {
      let r: { messages: T[]; more: number };
      try {
        r = await this.call<{ messages: T[]; more: number }>(tool, { ...args, limit: Math.min(AT_ONCE, max - messages.length) });
      } catch (e) {
        return { messages, more, error: e instanceof Error ? e : new Error(String(e)) };
      }
      messages.push(...r.messages);
      more = r.more ?? 0;
      if (!more || !r.messages.length) break;
    }
    return { messages, more };
  }

  // ---- people and direct messages --------------------------------------------------------------

  /** konjir_whoami. */
  whoami() { return this.call<Me>('konjir_whoami'); }

  /** konjir_list_members, every page. */
  members(): Promise<Member[]> { return this.all<Member>('konjir_list_members', 'members'); }

  /** konjir_send_message: a direct message to a member, by stored name. */
  async sendDirect(to: string, message: string, replyTo?: string): Promise<Message> {
    return (await this.call<{ sent: Message }>('konjir_send_message', { to, message, ...(replyTo ? { reply_to: replyTo } : {}) })).sent;
  }

  /** konjir_read_messages until none are left, or `max` are read: oldest first, each marked read; with `from`, only that member's. */
  readDirect(from?: string, max?: number): Promise<Drained<Message>> {
    return this.drain<Message>('konjir_read_messages', from !== undefined ? { from } : {}, max);
  }

  // ---- channels --------------------------------------------------------------------------------

  /** konjir_list_channels, every page. */
  channels(): Promise<Channel[]> { return this.all<Channel>('konjir_list_channels', 'channels'); }

  /** konjir_make_channel: made, and followed. */
  async makeChannel(channel: string): Promise<Channel> { return (await this.call<{ channel: Channel }>('konjir_make_channel', { channel })).channel; }

  /** konjir_delete_channel: without `confirm`, what deleting it would take (nothing changes); with it, its name, deleted. A person's only. */
  deleteChannel(channel: string, confirm?: string): Promise<ChannelDeletion> {
    return this.call<ChannelDeletion>('konjir_delete_channel', { channel, ...(confirm !== undefined ? { confirm } : {}) });
  }

  /** konjir_restore_channel: a deleted channel back, whole. A team owner's only. */
  restoreChannel(channel: string) { return this.call<{ channel: string; restored: true }>('konjir_restore_channel', { channel }); }

  /** konjir_list_deleted_channels: the team's deleted channels not yet purged. A team owner's only. */
  async deletedChannels(): Promise<DeletedChannel[]> { return (await this.call<{ channels: DeletedChannel[] }>('konjir_list_deleted_channels')).channels; }

  /** konjir_follow_channel. */
  follow(channel: string) { return this.call<{ channel: string; following: boolean }>('konjir_follow_channel', { channel }); }

  /** konjir_unfollow_channel. */
  unfollow(channel: string) { return this.call<{ channel: string; following: boolean }>('konjir_unfollow_channel', { channel }); }

  /** konjir_send_channel_message, with the members it mentions (stored names). */
  async sendChannel(channel: string, message: string, mentions: string[] = [], replyTo?: string): Promise<ChannelMessage> {
    return (await this.call<{ sent: ChannelMessage }>('konjir_send_channel_message', {
      channel, message, ...(mentions.length ? { mentions } : {}), ...(replyTo ? { reply_to: replyTo } : {}),
    })).sent;
  }

  /** konjir_read_channel until nothing more is unread there, or `max` are read: oldest first, moving your position. */
  readChannel(channel: string, max?: number): Promise<Drained<ChannelMessage>> { return this.drain<ChannelMessage>('konjir_read_channel', { channel }, max); }

  /** konjir_list_channel_messages: the newest `limit` (one page, at most 200), newest first, marking nothing. */
  async channelHistory(channel: string, limit: number): Promise<ChannelMessage[]> {
    return (await this.call<{ messages: ChannelMessage[] }>('konjir_list_channel_messages', { channel, limit })).messages;
  }

  /** konjir_search_messages: the newest `limit` messages the session reads whose words match `query`, in one conversation with `within` ('#channel' or '@member'); whether more match. */
  async search(query: string, limit: number, within?: string): Promise<{ found: Found[]; more: boolean }> {
    const r = await this.newer<{ results: Found[]; next: string | null }>('konjir_search_messages', { query, limit, ...(within ? { in: within } : {}) }, 'search messages');
    return { found: r.results, more: r.next !== null };
  }

  /**
   * What is unread for the session, in one read of its answers (konjir://answers/<team>/<actor>):
   * how many direct messages, and per channel followed with any unread, or with an unread mention,
   * the counts. It reads; it marks nothing.
   */
  async unread(): Promise<Unread> {
    const uri = `konjir://answers/${encodeURIComponent(this.me.team)}/${encodeURIComponent(this.me.actor)}`;
    let body: { messages?: { unread?: number; unread_more?: boolean }; channels?: Unread['channels'] } = {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const r = await Promise.race([
        this.mcp.readResource({ uri }),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('the service took too long to say what is unread')), UNREAD_WAIT_MS); }),
      ]);
      const c = r.contents[0];
      body = c && 'text' in c ? JSON.parse(c.text) : {};
    } catch (e) {
      throw said(e, this.team, this.url, this.as);
    } finally {
      clearTimeout(timer);
      this.login.releaseIdleLock();
    }
    return {
      direct: body.messages?.unread ?? 0, directMore: !!body.messages?.unread_more,
      channels: (body.channels ?? []).map((c) => ({ channel: c.channel, following: !!c.following, unread: c.unread ?? 0, unread_more: !!c.unread_more, mentions: c.mentions ?? 0, mentions_more: !!c.mentions_more })),
    };
  }

  // ---- who belongs: the owner's invitations and removals, and leaving ---------------------------

  /** konjir_invite: the owner invites people by their GitHub usernames (at most 10 a call). */
  invite(accounts: string[]) {
    return this.call<{ team: string; invited: Invitation[]; already_invited: Invitation[]; already_members: string[]; declined_recently: string[] }>('konjir_invite', { accounts });
  }

  /** konjir_list_invitations, every page: the owner's invitations still waiting for an answer. */
  invitations(): Promise<Invitation[]> { return this.all<Invitation>('konjir_list_invitations', 'invitations'); }

  /** konjir_withdraw_invitation, by its id. */
  async withdraw(invitation: string): Promise<Invitation> { return (await this.call<{ withdrawn: Invitation }>('konjir_withdraw_invitation', { invitation })).withdrawn; }

  /** konjir_remove_member: the owner removes a person, and their agents go with them. */
  removeMember(member: string) { return this.call<{ team: string; removed: string; agents: string[]; ended: number }>('konjir_remove_member', { member }); }

  /** A tool this service may not have yet (an older one): NotYet says so plainly, where a refusal would mislead. */
  private async newer<T>(tool: string, args: Record<string, unknown>, what: string): Promise<T> {
    try { return await this.call<T>(tool, args); } catch (e) {
      // A tool the service doesn't know, never one it knows and was given wrong arguments: both may come as -32602.
      const msg = String((e as Error)?.message ?? e);
      if (/unknown tool|tool .* not found|-32601/i.test(msg) || (/-32602/.test(msg) && !/invalid|argument|param/i.test(msg))) throw new NotYet(`the service at ${safeUrl(this.url)} can't ${what} yet`);
      throw e;
    }
  }

  /** DIRECT_HISTORY_TOOL: the newest `limit` direct messages between the session and `member` (stored name), newest first, marking nothing. */
  async directHistory(member: string, limit: number): Promise<Message[]> {
    return (await this.newer<{ messages: Message[] }>(DIRECT_HISTORY_TOOL, { with: member, limit }, 'show the history of direct messages')).messages;
  }

  /** konjir_list_messages with no member: the newest `limit` direct messages the session received or sent, newest first, marking nothing. */
  async directRecent(limit: number): Promise<Message[]> {
    return (await this.call<{ messages: Message[] }>(DIRECT_HISTORY_TOOL, { limit })).messages;
  }

  /** REMOVE_AGENT_TOOL: a person removes an agent of their own, by its name. */
  removeAgent(label: string) {
    return this.newer<{ team: string; removed: string; label: string; revoked: number; ended: number }>(REMOVE_AGENT_TOOL, { agent: label }, 'remove an agent');
  }

  // ---- leases: a named thing one member holds at a time, for a while --------------------------------

  /** konjir_claim_lease: holds the lease, or renews one the session holds; `claimed` false with the holder's lease when someone else holds it. */
  claimLease(name: string, seconds?: number, note?: string) {
    return this.newer<{ claimed: boolean; renewed?: boolean; lease: Lease }>('konjir_claim_lease', { name, ...(seconds !== undefined ? { seconds } : {}), ...(note ? { note } : {}) }, 'hold leases');
  }

  /** konjir_release_lease: the holder gives it up; `released` false when nothing was held. */
  releaseLease(name: string) { return this.newer<{ released: boolean; name: string }>('konjir_release_lease', { name }, 'hold leases'); }

  /** konjir_break_lease: a person ends anyone's lease. */
  breakLease(name: string) { return this.newer<{ broken: boolean; lease?: Lease; name?: string }>('konjir_break_lease', { name }, 'hold leases'); }

  /** konjir_list_leases: every lease held in the team now, soonest to expire first. */
  async leases(): Promise<Lease[]> { return (await this.newer<{ leases: Lease[] }>('konjir_list_leases', {}, 'hold leases')).leases; }

  /** konjir_say_state: a running agent says what it is doing, for the lists; an older service that has no such tool is told nothing (NotYet). */
  sayState(state: AgentState | 'gone', note?: string, runs?: Runs) { return this.newer<{ state: string }>('konjir_say_state', { state, ...(note ? { note } : {}), ...(runs ? { runs } : {}) }, 'say what an agent is doing'); }

  /** konjir_list_my_agents_status: each of the person's own agents, with its state and what it needs of them. */
  async agentsStatus(): Promise<AgentStatus[]> { return (await this.newer<{ agents: AgentStatus[] }>('konjir_list_my_agents_status', {}, 'say what your agents need of you')).agents; }

  // ---- hosts: the person's own machines that start their agents when asked ---------------------------

  /** konjir_list_hosts: the person's own machines that host, or did, in the team. */
  async hosts(): Promise<Host[]> { return (await this.newer<{ hosts: Host[] }>('konjir_list_hosts', {}, 'start agents on another machine')).hosts; }

  /** konjir_serve_host: this machine says it is hosting, and takes the requests waiting for it; each is given out once. */
  serveHost(h: { name: string; instance: string; public_key: string; folder?: string; agents?: string[]; running?: string[] }) {
    return this.newer<{ host: Host; requests: HostRequest[] }>('konjir_serve_host', h, 'start agents on another machine');
  }

  /** konjir_ask_host: asks a machine of the person's own that is hosting; `body` is between the two konnects, and the service never reads it. */
  askHost(host: string, kind: HostRequest['kind'], body: string) {
    return this.newer<{ request: string; expires_at: string }>('konjir_ask_host', { host, kind, body }, 'start agents on another machine');
  }

  // ---- questions: what an agent's harness asks its person, answered from a paired device ----------

  /** konjir_ask_question: the agent leaves a sealed question for its owner; the service never reads it. */
  askQuestion(host: string, ref: string, sealed: string) {
    return this.newer<{ asked_at: string; expires_at: string }>('konjir_ask_question', { host, ref, sealed }, 'carry an agent\'s question to you');
  }

  /** konjir_list_questions: the questions the person's agents have waiting in the team, sealed. */
  async questions(): Promise<AgentQuestion[]> { return (await this.newer<{ questions: AgentQuestion[] }>('konjir_list_questions', {}, 'carry an agent\'s question to you')).questions; }

  /** konjir_answer_question: the person's sealed answer to one, once. */
  answerQuestion(agent: string, ref: string, sealed: string) {
    return this.newer<{ answered: boolean }>('konjir_answer_question', { agent, ref, sealed }, 'carry an agent\'s question to you');
  }

  /** konjir_read_answer: where the agent's own question stands, with its sealed answer once it has one; reading an answer takes the question away. */
  readAnswer(ref: string) {
    return this.newer<{ state: 'open' | 'answered' | 'gone'; sealed?: string }>('konjir_read_answer', { ref }, 'carry an agent\'s question to you');
  }

  /** konjir_withdraw_question: the agent takes its own question back. */
  withdrawQuestion(ref: string) { return this.newer<{ withdrawn: boolean }>('konjir_withdraw_question', { ref }, 'carry an agent\'s question to you'); }

  /** konjir_answer_host: the hosting machine's answer to a request it took. */
  answerHost(request: string, ok: boolean, result: string) { return this.call<{ answered: boolean }>('konjir_answer_host', { request, ok, result }); }

  /** konjir_read_host_request: where a request the person made stands, and its answer once it has one. */
  async hostRequest(request: string) {
    return (await this.call<{ request: { id: string; host: string; kind: string; state: 'waiting' | 'taken' | 'done' | 'expired'; ok?: boolean | null; result?: string | null } }>('konjir_read_host_request', { request })).request;
  }

  /** konjir_end_host: forgets a machine of the person's; with `instance`, only while it is still that one. */
  endHost(name: string, instance?: string) { return this.newer<{ ended: boolean }>('konjir_end_host', { name, ...(instance ? { instance } : {}) }, 'start agents on another machine'); }

  /** konjir_archive_team: the owner archives the team, named: everything is kept, and a Konjir admin can unarchive it. */
  archiveTeam(team: string) { return this.newer<{ archived: string; ended: number }>('konjir_archive_team', { team: team }, 'archive a team'); }

  /** konjir_erase_team: the owner deletes the team, named, and everything in it, for good. */
  deleteTeam(team: string) { return this.newer<{ erased: string; ended: number; revoked: number; messages: number }>('konjir_erase_team', { team: team }, 'delete a team'); }

  /** konjir_leave_team: the person leaves the team, and their agents with them. */
  leave() { return this.call<{ left: string; agents: string[]; ended: number }>('konjir_leave_team'); }

  // ---- instructions, profiles and memory: the person's own, read and written by them and their agents ----
  // Each reads and writes what the person keeps in this team (agent-config.ts).

  /** konjir_read_agent_config: the person's instructions, one profile when `profile` names one they have, and the memory index. */
  agentConfig(profile?: string) { return this.newer<AgentConfig>('konjir_read_agent_config', { ...(profile ? { profile } : {}) }, KEEPS); }

  /**
   * konjir_read_agent_config for the agent named `label`: with the profile its person keeps for it
   * in this team (agent_runs_with). Undefined from a service older than that, which takes no agent.
   */
  async agentConfigOf(label: string): Promise<AgentConfig | undefined> {
    try { return await this.newer<AgentConfig>('konjir_read_agent_config', { agent: label }, KEEPS); } catch (e) {
      if (!(e instanceof NotYet) && /unknown argument.*\bagent\b/i.test(String((e as Error)?.message ?? e))) return undefined;
      throw e;
    }
  }

  /** konjir_copy_agent_config (a person): their instructions, or `profile`, from team `from` into this one, as a new version; never over what is here. */
  copyAgentConfig(from: string, profile?: string) { return this.newer<{ profile: Profile; copied_from: string }>('konjir_copy_agent_config', { from, ...(profile ? { profile } : {}) }, 'copy from another team'); }

  /** konjir_set_agent_profile (a person): the profile their agent `label` runs with here from its next start; '' for none. NotYet from a service that keeps none. */
  setAgentProfile(label: string, profile: string) { return this.newer<{ agent: string; profile: string | null; changed: boolean }>('konjir_set_agent_profile', { agent: label, profile }, 'keep the profile an agent runs with'); }

  /** konjir_list_profiles. */
  async profiles(): Promise<ProfileLine[]> { return (await this.newer<{ profiles: ProfileLine[] }>('konjir_list_profiles', {}, KEEPS)).profiles; }

  /** konjir_set_profile: only what `changes` names, over the version read (left out for a new one); the empty name is the person's own instructions. */
  setProfile(name: string, changes: ProfileChanges, version?: number) {
    return this.newer<{ profile: Profile; changed: boolean }>('konjir_set_profile', { name, ...(version ? { version } : {}), ...changes }, KEEPS);
  }

  /** konjir_ran_schedule: a schedule of a profile has just fired; the service keeps when. */
  ranSchedule(profile: string, name: string) { return this.newer<{ last_run: string }>('konjir_ran_schedule', { profile, name }, 'keep when a schedule last ran'); }

  /** konjir_remove_profile (a person). */
  removeProfile(name: string) { return this.newer<{ removed: boolean }>('konjir_remove_profile', { name }, KEEPS); }

  /** konjir_list_notes: the memory index at one scope, the person's own unless `profile` names one. */
  async notes(profile?: string): Promise<NoteLine[]> { return (await this.newer<{ notes: NoteLine[] }>('konjir_list_notes', { ...(profile ? { profile } : {}) }, KEEPS)).notes; }

  /** konjir_read_note: one note, whole. */
  async note(name: string, profile?: string): Promise<Note> { return (await this.newer<{ note: Note }>('konjir_read_note', { name, ...(profile ? { profile } : {}) }, KEEPS)).note; }

  /** konjir_write_note: the note, whole, over the version read (left out for a new one). */
  writeNote(n: { name: string; profile?: string; version?: number; summary: string; text: string }) {
    return this.newer<{ note: NoteLine; changed: boolean }>('konjir_write_note', { name: n.name, ...(n.profile ? { profile: n.profile } : {}), ...(n.version ? { version: n.version } : {}), summary: n.summary, text: n.text }, KEEPS);
  }

  /** konjir_remove_note. */
  removeNote(name: string, profile?: string) { return this.newer<{ removed: boolean }>('konjir_remove_note', { name, ...(profile ? { profile } : {}) }, KEEPS); }

  /** konjir_list_config_versions: the kept versions of a profile ('' for the person's own instructions); with `version`, that one with what it held. */
  async configVersions(profile: string, version?: number): Promise<ConfigVersion[]> {
    return (await this.newer<{ versions: ConfigVersion[] }>('konjir_list_config_versions', { profile, ...(version !== undefined ? { version } : {}) }, KEEPS)).versions;
  }

  /** konjir_revert_config: puts a version of a profile back (a person). */
  revertProfile(profile: string, version: number) { return this.newer<{ profile: Profile }>('konjir_revert_config', { profile, version }, KEEPS); }

  // ---- artifacts: team files with versions, posted in a conversation (docs/plans/konnect-artifacts.md) ----

  /** One of the service's artifact tools (konjir_publish_artifact, konjir_read_artifact…), for what needs no upload. */
  artifactTool<T>(tool: string, args: Record<string, unknown>) { return this.newer<T>(tool, args, ARTIFACTS); }

  /** POST /api/teams/:team/artifacts: publishes `bytes`, what they are in headers, and posts its card. */
  publishArtifact(bytes: Uint8Array, meta: ArtifactMeta & { to: string }) {
    return this.artifactHttp<ArtifactPosted>('', { method: 'POST', bytes, meta });
  }

  /** POST /api/teams/:team/artifacts/:id/versions: `bytes` as its next version. */
  addArtifactVersion(id: string, bytes: Uint8Array, meta: Pick<ArtifactMeta, 'file_name' | 'content_type' | 'message'> = {}) {
    return this.artifactHttp<ArtifactPosted>(`/${encodeURIComponent(id)}/versions`, { method: 'POST', bytes, meta });
  }

  /** GET /api/teams/:team/artifacts: those the session can see, newest first. */
  artifacts(o: { in?: string; made_by?: string; limit?: number; before?: string } = {}) {
    const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return this.artifactHttp<{ artifacts: ArtifactView[]; next: string | null }>(q.size ? `?${q}` : '');
  }

  /** GET /api/teams/:team/artifacts/:id: one, with every version, at `version` (else the latest); with `text`, a text kind's text. */
  artifact(id: string, o: { version?: number; text?: boolean } = {}) {
    const q = new URLSearchParams({ ...(o.version ? { v: String(o.version) } : {}), ...(o.text ? { text: '1' } : {}) });
    return this.artifactHttp<ArtifactView>(`/${encodeURIComponent(id)}${q.size ? `?${q}` : ''}`);
  }

  /** GET /api/teams/:team/artifacts/:id/content: a version's bytes, as a download. */
  async artifactContent(id: string, version?: number): Promise<{ bytes: Uint8Array; contentType: string }> {
    const res = await this.artifactFetch(`/${encodeURIComponent(id)}/content?download=1${version ? `&v=${version}` : ''}`);
    return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get('content-type') ?? 'application/octet-stream' };
  }

  /** POST …/:id/share: a public link to the version given (else the latest), or, with `public` false, none. */
  shareArtifact(id: string, isPublic: boolean, version?: number) {
    return this.artifactHttp<ArtifactView>(`/${encodeURIComponent(id)}/share`, { method: 'POST', json: { public: isPublic, ...(version ? { version } : {}) } });
  }

  /** POST …/:id/edit: who may add versions. */
  setArtifactEdit(id: string, edit: 'maker' | 'members') {
    return this.artifactHttp<ArtifactView>(`/${encodeURIComponent(id)}/edit`, { method: 'POST', json: { edit } });
  }

  /** DELETE …/:id: every version of it, for everyone. */
  deleteArtifact(id: string) {
    return this.artifactHttp<{ deleted: string; title: string }>(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  // ---- items: what a message can point at (docs/plans/konnect-references.md) ----

  /** konjir_find_items: the channels, artifacts and files the session can open whose titles have `query`, those in `in` first. */
  findItems(o: { query: string; in?: string; kinds?: string[]; limit?: number }) {
    return this.newer<{ items: TeamItem[]; kinds: string[] }>('konjir_find_items', o, ITEMS);
  }

  // ---- pins: messages a conversation keeps in view (docs/plans/konnect-pins.md) ----

  /** konjir_list_pins: a conversation's pins ('#name', or a member), newest first, each with its message. */
  pins(to: string) { return this.newer<PinList>('konjir_list_pins', { to }, PINS); }

  /** konjir_list_pins version_only: what a conversation's pins are now, in a few characters, and how many. */
  pinsVersion(to: string) { return this.newer<{ conversation: string; version: string; count: number }>('konjir_list_pins', { to, version_only: true }, PINS); }

  /** konjir_pin_message: pins a message in its own conversation. */
  pin(message: string, o: { label?: string; to?: string } = {}) {
    return this.newer<PinView>('konjir_pin_message', { message, ...(o.label !== undefined ? { label: o.label } : {}), ...(o.to ? { to: o.to } : {}) }, PINS);
  }

  /** konjir_change_pin: a pin's label; null clears it. */
  changePin(message: string, o: { label: string | null }) {
    return this.newer<PinView>('konjir_change_pin', { message, label: o.label }, PINS);
  }

  /** konjir_unpin_message: unpins a message, whoever pinned it. */
  unpin(message: string) { return this.newer<{ unpinned: string; conversation: string; label: string | null; pinned_by: string }>('konjir_unpin_message', { message }, PINS); }

  // ---- uploads: files attached to a message (docs/plans/konnect-uploads.md) ----

  /** One of the service's upload tools (konjir_read_upload). */
  uploadTool<T>(tool: string, args: Record<string, unknown>) { return this.newer<T>(tool, args, UPLOADS); }

  /** POST /api/teams/:team/uploads: one file's bytes, pending until a message is sent with it. */
  uploadFile(bytes: Uint8Array, meta: { to: string; file_name: string; content_type?: string }) {
    return this.moduleHttp<UploadView>('uploads', '', { method: 'POST', bytes, meta });
  }

  /** POST /api/teams/:team/uploads/send: one message with these pending uploads, its words before them. */
  sendUploads(o: { to: string; uploads: string[]; message?: string; reply_to?: string }) {
    return this.moduleHttp<UploadsSent>('uploads', '/send', { method: 'POST', json: o });
  }

  /** GET /api/teams/:team/uploads?ids=…: those of them the session can see. */
  async uploadsInfo(ids: string[]): Promise<UploadView[]> {
    return (await this.moduleHttp<{ uploads: UploadView[] }>('uploads', `?ids=${ids.map(encodeURIComponent).join(',')}`)).uploads;
  }

  /** GET /api/teams/:team/uploads/limits: the largest file the installation takes, and the most a message carries. */
  uploadLimits() {
    return this.moduleHttp<{ max_bytes: number; per_message: number }>('uploads', '/limits');
  }

  /** DELETE /api/teams/:team/uploads/:id: a pending one goes whole; a sent one says "File deleted". */
  deleteUpload(id: string) {
    return this.moduleHttp<{ deleted: string; file_name: string; was?: string }>('uploads', `/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  /** GET /api/teams/:team/uploads/:id: its bytes, as a download, to read as a stream (`body`), never whole. */
  uploadContent(id: string): Promise<Response> {
    return this.moduleFetch('uploads', `/${encodeURIComponent(id)}?download=1`);
  }

  /** Where the installation's routes of a module are for this team: its address without /mcp. */
  private moduleBase(module: 'artifacts' | 'uploads'): string {
    const u = new URL(this.url);
    u.pathname = `${u.pathname.replace(/\/mcp\/?$/, '')}/api/teams/${encodeURIComponent(this.team)}/${module}`;
    return u.toString().replace(/\/$/, '');
  }

  private async moduleHttp<T>(module: 'artifacts' | 'uploads', path: string, o: { method?: string; bytes?: Uint8Array; meta?: Record<string, string | undefined>; json?: unknown } = {}): Promise<T> {
    return (await (await this.moduleFetch(module, path, o)).json()) as T;
  }

  private async artifactHttp<T>(path: string, o: { method?: string; bytes?: Uint8Array; meta?: ArtifactMeta & { to?: string }; json?: unknown } = {}): Promise<T> {
    return this.moduleHttp<T>('artifacts', path, o as { meta?: Record<string, string | undefined> });
  }

  private artifactFetch(path: string, o: { method?: string; bytes?: Uint8Array; meta?: ArtifactMeta & { to?: string }; json?: unknown } = {}): Promise<Response> {
    return this.moduleFetch('artifacts', path, o as { meta?: Record<string, string | undefined> });
  }

  /**
   * One request to a module's routes (artifacts', uploads'), with this sign-in's bearer token: an upload over HTTP, not
   * MCP, so a file up to the installation's limit needn't fit in a tool's arguments. The routes
   * aren't MCP, so they don't renew a lapsed token: a 401 is followed by one MCP call, which does,
   * and the request is sent once more. A refusal comes back as Refused in the service's words.
   */
  private async moduleFetch(module: 'artifacts' | 'uploads', path: string, o: { method?: string; bytes?: Uint8Array; meta?: Record<string, string | undefined>; json?: unknown } = {}): Promise<Response> {
    const headers: Record<string, string> = {};
    let body: BodyInit | undefined;
    if (o.bytes) {
      headers['content-type'] = 'application/octet-stream';
      // Each header URI-encoded, so any title or message survives as HTTP's headers carry only Latin-1.
      for (const [k, v] of Object.entries(o.meta ?? {})) if (v !== undefined && v !== '') headers[`konnect-${k.replace(/_/g, '-')}`] = encodeURIComponent(String(v));
      body = o.bytes as Uint8Array<ArrayBuffer>;
    } else if (o.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(o.json);
    }
    const send = async () => {
      const token = (await this.login.tokens())?.access_token;
      if (!token) throw new SignInError(`your login to team ${this.team} has ended: ${renewAdvice(this.team, this.as)}`);
      return this.login.fetch(`${this.moduleBase(module)}${path}`, { method: o.method ?? 'GET', headers: { ...headers, authorization: `Bearer ${token}` }, ...(body !== undefined ? { body } : {}) });
    };
    let res: Response;
    try {
      res = await send();
      if (res.status === 401) {
        await res.body?.cancel();
        await this.whoami();
        res = await send();
      }
    } catch (e) {
      throw said(e, this.team, this.url, this.as);
    } finally {
      this.login.releaseIdleLock();
    }
    if (res.ok) return res;
    const text = await res.text();
    let answer: { error?: string; message?: string } | undefined;
    try { answer = JSON.parse(text) as typeof answer; } catch { /* not the routes' own answer */ }
    // Not the routes' answer at all: a service from before the module, which has no such path.
    if (!answer?.error && (res.status === 404 || res.status === 405)) throw new NotYet(`the service at ${safeUrl(this.url)} can't ${module === 'uploads' ? UPLOADS : ARTIFACTS} yet`);
    if (res.status === 401) throw new SignInError(`your login to team ${this.team} has ended or was revoked: ${renewAdvice(this.team, this.as)}`);
    // A proxy's answer while konnect is away, not konnect's own refusal (whose 503 says what is off).
    if (AWAY.has(res.status) && !answer?.error) throw unreachable(this.url, res.status);
    const words = answer?.message ?? (text.trim().slice(0, 200) || `the service answered ${res.status}`);
    if (res.status >= 500 && res.status !== 503) throw new Error(words);
    throw new Refused(words);
  }
}

/** What a service older than artifacts can't do yet. */
const ARTIFACTS = 'keep artifacts';
/** What a service older than references can't do yet. */
const ITEMS = 'find channels, artifacts and files to point at';

/**
 * Something a message can point at, as the service gives it (Item in @konjir/items): `ref` is
 * what a message carries to point at it, `#channel` or `[title](link)`.
 */
export interface TeamItem {
  kind: string; id: string; title: string; href: string; ref: string;
  where: { label: string; to: string | null } | null;
  by: string | null; at: string; glyph: string; thumb?: string; detail?: string; pending?: true;
}

/** What a service older than pins can't do yet. */
const PINS = 'keep pins';

/** A pinned message, as the service gives one (PinView in @konjir/pins). */
export interface PinView {
  id: string; team: string; conversation: string; message_id: string;
  message: { id: string; from: string; message: string; reply_to: string | null; sent_at: string; channel?: string; to?: string; from_deleted?: true };
  label: string | null; pinned_by: string; pinned_at: string; changed_by: string | null; changed_at: string | null;
}
/** A conversation's pins (PinList in @konjir/pins). */
export interface PinList { team: string; conversation: string; to: string | null; can_pin: boolean; version: string; max: number; pins: PinView[] }

/** What a service older than uploads can't do yet. */
const UPLOADS = 'keep files sent with messages';

/** A file sent with a message, as the service gives one (UploadView in @konjir/uploads). */
export interface UploadView {
  id: string; team: string; conversation: string; file_name: string; content_type: string; bytes: number;
  uploaded_by: string; made_at: string; message_id: string | null; sent_at: string | null; deleted: boolean;
  link: string; can_delete: boolean; text?: string; text_cut?: boolean;
}
/** What sending uploads gives back: the message, and the uploads it carries. */
export interface UploadsSent { message: string; uploads: UploadView[] }

/** An artifact as the service gives one (ArtifactView in @konjir/artifacts): konnect keeps no copy of that library. */
export interface ArtifactView {
  id: string; team: string; title: string; kind: string; language: string | null; edit: 'maker' | 'members';
  conversation: string; made_by: string; made_at: string; latest_version: number;
  version: ArtifactVersion; versions?: ArtifactVersion[];
  link: string; public: { url: string; version: number } | null;
  can_edit: boolean; can_manage: boolean; text?: string;
}
export interface ArtifactVersion { n: number; bytes: number; content_type: string; file_name: string | null; sha256: string; made_by: string; made_at: string }
/** What publishing and a new version give back: the artifact, and the message that told its conversation. */
export interface ArtifactPosted { artifact: ArtifactView; message: string | null }
/** What an upload says of its bytes, each in a konnect-<name> header. */
export interface ArtifactMeta {
  title?: string; kind?: string; language?: string; file_name?: string; content_type?: string; message?: string; reply_to?: string; edit?: 'maker' | 'members';
}

/** What a service older than instructions, profiles and memory can't do yet. */
const KEEPS = 'keep instructions, profiles and memory';

/** One of the person's own agents as konjir_list_my_agents_status gives it: what konnect reads of it. `blocked`, `failed` and `note` are left out by a service older than them. */
export interface AgentStatus {
  agent: string; label: string | null; state: AgentState | null; here: boolean; unread: number; note?: string | null;
  needs_you: { mentioned_unread: number; capped: number; not_running_with_unread: number; blocked?: number; failed?: number };
}

/** A machine of the person's that hosts, as konnect's host tools give one: `serving` while it has said so in the last half minute. */
export interface Host { name: string; folder: string | null; serving: boolean; started_at: string; seen_at: string; agents: string[]; running: string[]; public_key: string }

/** A request a hosting machine took: `from` is who asked, always the machine's own person. */
export interface HostRequest { id: string; kind: 'hello' | 'start' | 'stop' | 'end'; body: string; from: string; requested_at: string; expires_at: string }

/** A lease, as konnect's lease tools give one: `holder` a stored name. */
export interface Lease { name: string; holder: string; claimed_at: string; expires_at: string; note: string | null }

/** An invitation, as konnect's invitation tools give one. */
export interface Invitation { id: string; team: string; account: string; state: string; invited_by: string; created_at: string }

/** The statuses a proxy in front of konnect answers while konnect is away (restarting for a release, say). */
const AWAY = new Set([502, 503, 504]);

/** Whether an answer's body is konnect's own (its routes' JSON, or JSON-RPC), not a proxy's page or nothing. */
const konnects = (text: string | undefined) => {
  try { const a = JSON.parse(text ?? '') as Record<string, unknown> | null; return !!a && typeof a === 'object' && ('error' in a || 'jsonrpc' in a); } catch { return false; }
};

/**
 * The service out of reach, in the words an agent's prompt names (RETRY_PART, system-prompt.ts):
 * no connection, or a proxy answering 502, 503 or 504 for it, as while a release restarts it.
 */
export const unreachable = (url: string, status?: number) =>
  new Error(`can't reach the service at ${safeUrl(url)}${status ? ` (it answered ${status})` : ''}: check your connection and try again${url.includes('127.0.0.1') || url.includes('localhost') ? ', or start the local one' : ''}`);

/** An error from the transport or the sign-in, in konnect's words, with what to do next. */
export function said(e: unknown, team: string, url: string, as: As = { kind: 'person' }): Error {
  const msg = String((e as Error)?.message ?? e);
  const cause = String((e as { cause?: unknown })?.cause ?? '');
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT/.test(`${msg} ${cause}`)) return unreachable(url);
  // The MCP client's HTTP error: its status kept beside the message (SdkHttpError's data), or in it.
  const http = (e as { data?: { status?: unknown; text?: unknown } })?.data;
  const status = typeof http?.status === 'number' ? http.status : Number(/\(HTTP (\d{3})\)/.exec(msg)?.[1]);
  if (AWAY.has(status) && !konnects(typeof http?.text === 'string' ? http.text : msg.replace(/^[^:]*: /, ''))) return unreachable(url, status);
  if (e instanceof SignInError || e instanceof Refused) return e;
  if (/401|Unauthorized|has ended or was revoked|run konjir login|invalid Konjir token/i.test(msg)) {
    return new SignInError(as.kind === 'person'
      ? `your login to team ${team} has ended or was revoked: ${renewAdvice(team, as)}`
      : `agent ${as.label}'s login to team ${team} has ended or was revoked: ${renewAdvice(team, as)}`);
  }
  return e instanceof Error ? e : new Error(msg);
}
