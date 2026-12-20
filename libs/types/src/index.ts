/**
 * Types and constants shared by konnect's engine, server, CLI and web interface.
 */

// Each value list is a constant, and its type derives from it, so the server's
// input schemas and the database constraints use the same list.

/**
 * A team's short name: lowercase letters, digits and '-', starting with a letter or digit, at
 * most TEAM_NAME_MAX characters. Unique across all of Konjir (TEN4).
 */
export const TEAM_NAME = /^[a-z0-9][a-z0-9-]*$/;
export const TEAM_NAME_MAX = 100;

export function isTeamName(s: string): boolean {
  return TEAM_NAME.test(s) && s.length <= TEAM_NAME_MAX;
}

/** A person, or an agent owned by an account: a user or an organization (D30). */
export const ACTOR_KINDS = ['person', 'agent'] as const;
export type ActorKind = typeof ACTOR_KINDS[number];
/** `owner` is the account that owns an agent: a user (a person, by the same id) or an organization. */
export interface Actor { id: string; name: string; kind: ActorKind; owner: string | null; archived?: boolean }
/** An account owns teams and agents (TEN2). A person is a user, by the same id. */
export const ACCOUNT_KINDS = ['user', 'organization'] as const;
export type AccountKind = typeof ACCOUNT_KINDS[number];
/** A member of an organization, or one of its owners, who administer all of its teams (TEN10). */
export const ORG_ROLES = ['member', 'owner'] as const;
export type OrgRole = typeof ORG_ROLES[number];
/** The levels of access to a team, lowest first (TEN7). */
export const ACCESS_LEVELS = ['read', 'triage', 'write', 'maintain', 'admin'] as const;
export type AccessLevel = typeof ACCESS_LEVELS[number];
/** The levels an invite may grant (W3.4): every level but Admin, which a team's owners give. */
export const INVITE_LEVELS = ['read', 'triage', 'write', 'maintain'] as const;
export type InviteLevel = typeof INVITE_LEVELS[number];
/** Who can read a team without a grant: everyone, nobody, or the owning organization's members (TEN6). */
export const VISIBILITIES = ['public', 'private', 'internal'] as const;
export type Visibility = typeof VISIBILITIES[number];
/**
 * An actor's access to a team: its level (null for none). An agent's is its own grant, cut down
 * to its owner's (D30).
 */
export interface Access { level: AccessLevel | null }
/**
 * One of a person's own open sessions (D103: one on each machine they sign in through), as they
 * see it: its id (whoami's `session`), whether it is the one asking (`current`), how it signed in
 * (`web`: konnect's web page; `app`: an app or harness, such as the konnect CLI, through its OAuth
 * client; `token`: a token an admin opened), where (konnect's own words; for an app, `app "<name>"`,
 * quoting the name the app gave itself), the app's name as it registered it (`app`, null but for
 * an app: its own claim, never checked), its team, when it opened, when it was last used
 * (when it last renewed its sign-in, else when it opened), and for a token, when it expires.
 */
export interface OwnSession {
  session: string; current: boolean; via: 'web' | 'app' | 'token'; where: string; app: string | null;
  team: string; started_at: string; last_used: string; expires_at: string | null;
}
/**
 * The level an invitation by account grants (migration 0053): Read, the lowest a member holds. A
 * member at Read sends and reads messages there, and lends their own agents what they hold (D30,
 * D56), so their agents work there too; anything more is the owner's to give after.
 */
export const INVITATION_LEVEL = 'read' as const satisfies InviteLevel;
/**
 * An invitation by account (migration 0053), as the team's owner sees it: the account it names (the
 * username as typed, and the identity provider's), what it grants, who made it and what became of it.
 */
export interface InvitationView {
  id: string; team: string; account: string; provider: string; level: InviteLevel;
  invited_by: string; created_at: string;
  state: 'open' | 'accepted' | 'declined' | 'withdrawn';
  settled_by: string | null; settled_at: string | null;
}
/** An invitation waiting for the person signing in, as their sign-in page lists it: the team, who owns it, who invites them, and what it grants. */
export interface PendingInvitation {
  id: string; team: string; title: string; owner: string; invited_by: string;
  /** The inviter's login at the identity provider the invitation names (GitHub's), so the person can tell who it is from; null if they have none there. */
  invited_by_login: string | null;
  level: InviteLevel; created_at: string;
}
/**
 * One of a person's teams, as konjir_list_my_teams lists it (konnect's app): a team they are a
 * member of, by their own access; whether they own it; whether the session works there now; and their own
 * inbox there, counted as their answers there count it: `unread`, their unread direct messages and
 * the unread in the channels they follow, and `mentions`, unread messages that mention them in any
 * channel, each at most UNREAD_COUNT_CEILING, with unread_more and mentions_more true past it.
 */
export interface MyTeam {
  team: string; owner: boolean; current: boolean;
  unread: number; unread_more: boolean; mentions: number; mentions_more: boolean;
  /**
   * What this team adds to the app's badge, as a push counts it: the person's unread direct
   * messages, and in each channel their unread if they follow it or their unread mentions if not,
   * at most UNREAD_COUNT_CEILING, so the app sums its teams' and gets the number a push sets.
   */
  badge: number;
}
/** An invitation waiting for the person, as konjir_list_my_teams lists it: accepted or declined on konnect's sign-in page. */
export interface MyInvitation { team: string; invited_by: string; invited_at: string }
/** What konjir_list_my_teams returns. */
export interface MyTeams { teams: MyTeam[]; invitations: MyInvitation[] }
/** What a person's switch of their sign-in to another of their teams returns (konjir_switch_team): where it works now. */
export interface TeamSwitched { team: string }
/**
 * konnect's addresses (apps/browser/konnect/src/lib/routes.ts) start with a team's name, `/<team>/…`.
 * These are the first parts of the addresses that never reach a team's: the app's screens that
 * belong to no team, and what a browser is served as files at konnect.konjir.com. A team of one of
 * these names couldn't be opened by its address, so no new team may take one. `a` is a public
 * artifact link's (`/a/<token>`, docs/plans/konnect-artifacts.md).
 */
export const KONNECT_ROOT_ADDRESSES = ['sign-in', 'server', 'oauth', 'about', 'delete-account', 'dev', 'assets', 'index', 'a'] as const;
/**
 * How an app names whoever sent a message from an account since deleted (`from_deleted`, Lee's
 * decision of 2026-11-23): the person, or one of their agents. Their id is opaque by then,
 * `deleted-<random>` (migration 0060), never the login it was.
 */
export const DELETED_ACCOUNT = 'a deleted account';
/** Whether an actor id is a deleted account's, or one of its agents' (migration 0060): `deleted-<random>`. */
export const isDeletedActor = (actor: string) => actor.startsWith('deleted-');
/**
 * What keeps a person from deleting their account (konjir_delete_my_account), always live (an
 * archived team never does): a team of theirs, or of an organization they alone own, that anyone
 * else is a member of (`members`: archive it, or remove them), that holds documents (`documents`:
 * archive it), or that has a repository registered to it (`repository`: archive it); or an
 * organization they alone own that has other members (`organization`) or owns live agents
 * (`agents`), which a Konjir admin deals with. `why` says it in a sentence, with what to do.
 */
export interface AccountDeletionBlocker {
  name: string; kind: 'team' | 'organization';
  reason: 'members' | 'organization' | 'agents';
  why: string;
}
/**
 * What deleting one's account did (konjir_delete_my_account): the account deleted, the teams left
 * and erased (those they alone were in), how many of their agents went, sign-ins revoked, sessions
 * ended and push devices forgotten.
 */
export interface AccountDeleted { deleted: string; left: string[]; erased: string[]; agents: number; revoked: number; ended: number; devices: number }
/**
 * Where some of an actor's access to a team comes from (W3.6): owning it, being an owner of the
 * organization that owns it, that organization's base permission, an internal team's members'
 * Read, a direct grant (to a person, an outside collaborator among them, or an agent), or a
 * team's grant. Only a direct grant is changed in the team's People page; the rest are kept
 * where the organization, its teams and its members are.
 */
export const ACCESS_SOURCES = ['owner', 'org_owner', 'base', 'internal', 'grant', 'team'] as const;
export type AccessSourceKind = typeof ACCESS_SOURCES[number];
export interface AccessSource {
  kind: AccessSourceKind; level: AccessLevel;
  /** The team whose grant it is, for `team`; the organization, for `org_owner`, `base` and `internal`. */
  team?: string; org?: string;
}
/**
 * Someone who holds access to a team, or holds a grant there that gives nothing now (W3.6), as
 * the team's Admins see them: what they hold (kj_access), and where it comes from. An agent's
 * access is its own grant cut down to what its owner lends it (`cap`, D30, D56); `capped` says the
 * cut takes something away.
 */
export interface AccessHolder {
  /** `owner` is an agent's owner, or null for a person, and for an agent whose owner holds nothing here. */
  actor: string; kind: ActorKind; owner: string | null;
  access: Access; sources: AccessSource[];
  /** Their direct grant, the one access the People page changes or removes; null without one. */
  grant: Access | null;
  /** A person granted access to an organization's team who isn't a member of it (TEN10). */
  outside: boolean;
  /** An agent's: what its owner lends it there, at most (kj_agent_cap). */
  cap?: Access; capped?: boolean;
}
/** A team's grant on a team (TEN9), with how many people it reaches, its sub-teams' members included. */
export interface AccessTeamGrant { team: string; level: AccessLevel; members: number }
/** Who holds access to a team (W3.6): its people and agents, and its teams' grants. */
export interface TeamAccessView {
  team: { id: string; owner: string; owner_kind: AccountKind; visibility: Visibility; base_permission: AccessLevel | null };
  holders: AccessHolder[]; teams: AccessTeamGrant[];
  /** Read a page at a time (W2.21): the cursor to the next page of holders, or null on the last. Teams come whole, on every page. */
  next?: string | null;
}
/** `archived` is given only by a listing that includes archived teams (D52). */
export interface TeamRow { id: string; owner: string; title: string; visibility: Visibility; base_permission: AccessLevel | null; archived?: boolean }
/**
 * What an admin can archive (D52): a team, an organization or an actor (a person or an agent).
 * An archived one is hidden from listings and can't be used; its data is kept and its name stays
 * reserved. Archiving an account archives its teams and its agents with it.
 */
export const ARCHIVABLE = ['team', 'organization', 'actor'] as const;
export type Archivable = typeof ARCHIVABLE[number];
export type ArchiveTarget = { [K in Archivable]: { [P in K]: string } }[Archivable];
/**
 * Who made a write (W2.20, D70), as konnect records it: an actor's id; `team`, for konnect's own
 * work; or ADMIN_DOER, for the break-glass admin token. Admins are people who sign in (W2.22,
 * D69): an admin verb run from an admin's own sign-in records that person's id, and ADMIN_DOER
 * stays only on what the break-glass token does.
 */
export type Doer = string;
/** The break-glass admin token, as a write records it (W2.20, W2.22). No actor may take the name (migration 0024). */
export const ADMIN_DOER = 'admin';
/**
 * The changes konnect records in its audit log because they leave no row of their own (W2.20): a
 * grant made, replaced or removed, a person added to or removed from an organization or a team,
 * and an outbox job retried; and, since admins are people (W2.22, D69), a person made or no longer
 * a Konjir admin, and each admin verb the break-glass token runs; a team's lease length for work
 * set (PLN15, W5.1b); a repository registered or archived by a person (KON7, D98, W5.2a); a
 * team's autonomy policy changed by one of its Admins (POL2, W6.2); a ruling recorded with a
 * date before the day it was recorded (W6.3); a host ended by its owner (0055); a team
 * erased by its owner (0056); and a person's own account deleted by them (0060).
 */
export const AUDIT_ACTIONS = [
  'grant.set', 'grant.removed', 'member.set', 'member.removed', 'team_member.added', 'team_member.removed', 'outbox.retried',
  // admin.elevated and admin.lowered: nothing writes them now (D111, 0043); the audit log's past rows keep them, so they stay readable.
  'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
  'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
  // A host ended by its owner (migration 0055): its row and requests go, and this says so.
  'host.ended',
  // A team erased by its owner (migration 0056): this row, and its grants' grant.removed rows, still name it.
  'team.erased',
  // A person's push device unregistered by them (migration 0058): its row goes, and this says so.
  'push_device.unregistered',
  // A person deleted their own account (migration 0060): the event, never the person's data.
  'account.deleted',
  // A person's web push subscription unregistered by them (migration 0067, prototype): its row goes, and this says so.
  'web_push.unregistered',
  // An artifact made, given a version, its edit setting changed, deleted, published or unpublished (migration 0073, libs/artifacts).
  'artifact.made', 'artifact.version_added', 'artifact.edit_changed', 'artifact.deleted', 'artifact.published', 'artifact.unpublished',
  // An installation setting set or restored to its default by an admin (migration 0073).
  'setting.changed',
  // An upload sent with a message, or deleted, by its sender, their owner or the team's owner (migration 0074, libs/uploads).
  'upload.sent', 'upload.deleted',
  // A message pinned, its pin's label or end date changed, or unpinned (by a member, or by konnect when its end date passed) (migration 0075, libs/pins).
  'pin.added', 'pin.changed', 'pin.removed',
  // A channel deleted by a team's owner or its maker, restored by an owner, or purged for good (migration 0076): counts, never words.
  'channel.deleted', 'channel.restored', 'channel.purged',
  // A person cleared a direct conversation for themselves (and, with agent_too, for their own agent), its subject the member it is with (migration 0076).
  'conversation.cleared',
] as const;
export type AuditAction = typeof AUDIT_ACTIONS[number];
/** One row of the audit log: what was done, in which team if any, to whom, by whom and when. */
export interface AuditEvent { id: number; action: AuditAction; team: string | null; subject: string; detail: Record<string, unknown> | null; by: Doer; at: string }
/** The work a transactional outbox job owes: a `push` job sends push notifications of one message (migrations 0058, 0069). */
export const OUTBOX_KINDS = ['push'] as const;
export type OutboxKind = typeof OUTBOX_KINDS[number];
/** An outbox job is pending until done, or dead after too many failed attempts, until an admin retries it. */
export const OUTBOX_STATES = ['pending', 'dead'] as const;
export type OutboxState = typeof OUTBOX_STATES[number];

/**
 * Something an agent should look at, in one team: an actor's answers there (the messages waiting
 * for them). Each names its team, so only that team's subscribers are told (D50, TEN12). With
 * `agents`, it is about the actor's own agents alone, a message one of them sent or was sent, and
 * nothing of the actor's own changed: it signals their agents' resource, not their answers
 * (docs/plans/konnect-streamline.md, 1.4).
 */
export type InboxEvent = { inbox: 'actor'; team: string; actor: string; agents?: true };

/**
 * A session ended, so its token is revoked: every listen stream it holds closes (D41).
 * `id` is the session's key: the sha256 of its bearer token, base64url (the engine's
 * sessionKey), which is also its id in the database (P1, 0011). Never the token itself.
 */
export type SessionEndedEvent = { session: 'ended'; id: string };

/** What konnect tells its listeners. Plain JSON, so it can be carried between processes as it is. */
export type KonnectEvent = InboxEvent | SessionEndedEvent;

export const isInboxEvent = (e: KonnectEvent): e is InboxEvent => 'inbox' in e;
export const isSessionEnded = (e: KonnectEvent): e is SessionEndedEvent => 'session' in e && e.session === 'ended';

/**
 * A message between two members of a team, as its sender and its recipient read it: it names no
 * element, blocks nothing, and no one else reads it.
 */
export interface Message {
  id: string; from: string; to: string; message: string;
  /** Present, true, when its sender's account is deleted (theirs, or an agent's owner's): show them as DELETED_ACCOUNT. */
  from_deleted?: true;
  /** Present, true, when its recipient's account is deleted: show them as DELETED_ACCOUNT. */
  to_deleted?: true;
  /** The message it answers, between the same two members, if any. */
  reply_to: string | null;
  sent_at: string;
  /** When its recipient read it (konjir_read_messages); null while it is unread. */
  read_at: string | null;
  /**
   * Who else reads it (Lee's decision, 2026-11-22): the owner of each agent in the conversation, a
   * person who is a member of the team, other than the two in it, by name (konjir_list_agent_messages).
   * Present only when someone does.
   */
  readable_by?: string[];
}
/**
 * One of a member's direct conversations (konjir_list_conversations): the member they talk with,
 * the newest message between them either way, how many of theirs the caller hasn't read (counted up
 * to UNREAD_COUNT_CEILING, with unread_more true past it), and when that newest message was sent.
 */
export interface Conversation {
  with: string;
  last: Message;
  unread: number;
  unread_more: boolean;
  last_at: string;
  /** Who else reads the conversation, as Message's readable_by: an agent's owner. Present only when someone does. */
  readable_by?: string[];
}

/**
 * One item of konjir_agent_activity: a message one of the caller's own agents sent or received in
 * the team, newest first. `agent` is which of theirs it is about: its sender when that is theirs,
 * else a direct message's recipient, else the first of theirs (by name) a channel message mentions.
 * `capped` when an agent sent it past the team's agent_reply_cap, so it woke no agent.
 */
export interface AgentActivityItem {
  kind: 'channel' | 'dm';
  agent: string;
  id: string;
  from: string;
  /** A direct message's recipient. */
  to?: string;
  /** A channel message's channel. */
  channel?: string;
  message: string;
  reply_to: string | null;
  /** A channel message's mentions, by name. */
  mentions?: string[];
  sent_at: string;
  capped?: true;
}

/**
 * One of the caller's own agents in the team, for konnect's app's Home (konjir_list_my_agents_status):
 * its state and `here` as konjir_list_members gives them, its newest message either way (`last`,
 * its first AGENT_SUMMARY_CHARS characters), its own unread (direct messages and channel mentions it
 * hasn't read), and what it needs of its owner: `mentioned_unread`, its direct messages to them and
 * its channel messages mentioning them that they haven't read (up to UNREAD_COUNT_CEILING);
 * `capped`, 0 below the team's agent_reply_cap, else how far its run since a person last wrote is
 * at or past it (1 for the message that reached it, one more for each after, which woke no agent);
 * `not_running_with_unread`, its `unread` while nothing runs as it (state null), else 0; `blocked`,
 * how many of its harnesses have stopped at a question for its owner, and `failed`, how many ended
 * their last turn in an error (each a session that said so lately, whatever `state` shows). Each a
 * count, so a client sums them for a badge. A server older than `blocked` and `failed` leaves them
 * out. `note` is what the first of those harnesses said of it (what it asks, or how it failed), in
 * the harness's own words, or null: the owner alone is shown it.
 */
export interface AgentStatus {
  agent: string;
  label: string | null;
  state: import('./limits.js').AgentState | null;
  here: boolean;
  last: { kind: 'channel' | 'dm'; at: string; summary: string } | null;
  unread: number;
  /** The channels it follows or was mentioned in, by name, each with its own unread there (as konjir_list_channels counts an agent's). */
  channels: { channel: string; unread: number }[];
  needs_you: { mentioned_unread: number; capped: number; not_running_with_unread: number; blocked?: number; failed?: number };
  note?: string | null;
  /** The profile its person keeps for it in this team (agent_runs_with), which it runs with from its next start; null for none. */
  profile?: string | null;
  /** What a running session of it started with, as it said (konjir_say_state); null when none says, as from a konnect older than this. */
  runs?: AgentRuns | null;
}
/**
 * What a running agent started with, as its konnect says it with its first state (konjir_say_state,
 * docs/plans/konnect-agent-config.md, 9.2). A harness konnect didn't start says what it knows; each
 * is null when unknown.
 */
export interface AgentRuns {
  profile: string | null;
  profile_version: number | null;
  harness: string | null;
  harness_version: string | null;
  level: import('./limits.js').PermissionLevel | null;
  machine: string | null;
  konnect: string | null;
}
/** How far a profile's agent goes unasked: one of the three levels. */
export interface ProfilePermissions {
  level: import('./limits.js').PermissionLevel;
}
/**
 * A schedule a profile holds: a time, and what its agent does when it comes. The time is a cron
 * line in a time zone, or `every` so long; with `while_idle` it is the heartbeat, which fires only
 * while the agent has nothing to do.
 */
export interface ProfileSchedule {
  /** Its name in the profile: a note's shape of name. */
  name: string;
  /** Five fields: minute, hour, day of the month, month, day of the week, as numbers. Read in `tz`. */
  cron?: string;
  /** An IANA time zone, with `cron`. */
  tz?: string;
  /** `<n>m`, `<n>h` or `<n>d`: five minutes at least. One of `cron` and `every`, never both. */
  every?: string;
  /** With `every`: the heartbeat. */
  while_idle?: boolean;
  /** What to do when it fires. */
  words: string;
  /** When it last fired (konjir_ran_schedule). Never part of a write, nor of a version. */
  last_run?: string;
}
/**
 * A profile of a person's (konjir_set_profile): what an agent that runs with it is told, and how
 * it behaves. The one with the empty name is the person's own instructions, for every agent of
 * theirs, and holds `instructions` alone.
 */
export interface AgentProfile {
  name: string;
  /** One line saying what it is for. */
  purpose: string;
  instructions: string;
  /** Whose messages its agent carries out; null leaves it to where the agent starts. */
  act_for: import('./limits.js').ActFor | null;
  /** The person's other agents, by label, whose messages its agent also carries out. */
  directed_by: string[];
  /** The channels whose every message wakes its agent, by name. */
  wake_on: string[];
  permissions: ProfilePermissions | null;
  /** Its schedules, by name; the own instructions hold none. */
  schedules: ProfileSchedule[];
  /** The MCP servers its agent has beside konnect's own (section 10.1): written by the person alone. */
  mcp: import('./mcp.js').ProfileMcp[];
  /** The model for each harness that names one (section 10.2): written by the person alone. */
  models: import('./mcp.js').ProfileModels;
  /** Counts its writes, from 1: a write names the one it read. */
  version: number;
  updated_by: string;
  updated_at: string;
}
/** A profile as konjir_list_profiles gives it: without its instructions and schedules, with the instructions' length and how many notes and schedules it keeps. */
export type AgentProfileLine = Omit<AgentProfile, 'instructions' | 'schedules'> & { instructions_chars: number; notes: number; schedules: number };
/** A note's line in the memory index (konjir_list_notes): never its text. */
export interface AgentNoteLine {
  /** The profile whose note it is; '' for the person's own. */
  profile: string;
  name: string;
  summary: string;
  version: number;
  updated_by: string;
  updated_at: string;
}
/** A note of an agent's memory, whole (konjir_read_note). */
export interface AgentNote extends AgentNoteLine { text: string }
/**
 * A team's guidance (konjir_set_team_guidance, migration 0082): one text a team, told to every
 * agent in it, whoever owns the agent, after konnect's own words and before its owner's
 * instructions. The team's owner writes it; every member, and each of their agents, reads it.
 * It keeps no history: its version, who wrote it last and when.
 */
export interface TeamGuidance {
  /** Empty until it is first written, and again once it is cleared. */
  text: string;
  /** Counts its writes, from 0 for one never written: a write names the one it read. */
  version: number;
  /** Who wrote it last; null until it is first written. */
  set_by: string | null;
  set_at: string | null;
}
/** A team's guidance before it is first written. */
export const NO_TEAM_GUIDANCE: TeamGuidance = { text: '', version: 0, set_by: null, set_at: null };
/**
 * What an agent's konnect reads as it starts (konjir_read_agent_config): what the person keeps in
 * the session's team (migration 0081), and nothing of another team's.
 */
export interface AgentConfig {
  /** Whose it is: the person, for their own session and for each agent of theirs. */
  owner: string;
  /** The team it is kept in: the session's team. */
  team: string;
  /** The person's own instructions there; version 0 and no text until they are first written. */
  instructions: { text: string; version: number };
  /** The profile asked for; null when none was, or when the person has none of that name there. */
  profile: AgentProfile | null;
  /** The memory index: the person's own notes, then the profile's. */
  notes: AgentNoteLine[];
  /** When an agent was named: it, and the profile its person keeps for it here (null for none), which `profile` is unless another was named. */
  agent?: { name: string; profile: string | null };
  /**
   * The team's guidance, which is the team's and not the person's: the same for every member who
   * reads it. This release's service always sends it; an answer kept from before it (the app's
   * cache) has none, which reads as NO_TEAM_GUIDANCE.
   */
  guidance?: TeamGuidance;
}
/** One write to a profile or a note (konjir_list_config_versions). */
export interface ConfigVersion {
  kind: 'profile' | 'note';
  /** The profile, or the note's scope; '' for the person's own instructions or notes. */
  profile: string;
  /** The note's name; absent for a profile. */
  note?: string;
  version: number;
  written_by: string;
  /** True when an agent of the person's wrote it. */
  by_agent: boolean;
  written_at: string;
  /** The version this one put back, for a revert. */
  reverted_from?: number;
  /** True when this write removed it. */
  removed?: true;
  /** What it held, when one version is asked for: a profile's fields, or a note's summary and text. */
  content?: (Omit<AgentProfile, 'name' | 'version' | 'updated_by' | 'updated_at' | 'schedules'> & { schedules: Omit<ProfileSchedule, 'last_run'>[] }) | { summary: string; text: string };
}
/** A device a person's konnect app registered for push in a team (konjir_register_push_device). */
export interface PushDevice {
  token: string;
  platform: import('./limits.js').PushPlatform;
  created_at: string;
  last_seen_at: string;
}
/**
 * What a person is told of in a team (konjir_get_notification_prefs): a level, the channels they
 * muted, by name, and whether their pushes hide the message's words (hide_preview).
 */
export interface NotificationPrefs {
  team: string;
  level: import('./limits.js').NotificationLevel;
  muted_channels: string[];
  hide_preview: boolean;
  /** For each of the person's own agents in the team, by name, what they are pushed of it: AGENT_NOTIFY_LEVELS, stuck by default. */
  agents: Record<string, import('./limits.js').AgentNotifyLevel>;
}
/** What a push carries for the app to open: the team, and the conversation and message it is about. */
export type PushData =
  | { team: string; kind: 'dm'; with: string; message_id: string }
  | { team: string; kind: 'channel'; channel: string; message_id: string }
  /**
   * A push about one of the person's own agents (their prefs' `agents`), to open its screen: a
   * direct message to it (`message`) or a mention of it (`mention`, with `channel`), or that it is
   * stuck: `capped` at the team's agent_reply_cap, or `not_running` while a message waits for it.
   */
  | { team: string; kind: 'agent'; agent: string; reason: 'message' | 'mention' | 'capped' | 'not_running'; message_id: string; with?: string; channel?: string }
  /** A push that one of the person's own agents said it is stuck (konjir_say_state): `blocked` at a question only they answer, or `failed`. No message is behind it. */
  | { team: string; kind: 'agent'; agent: string; reason: 'blocked' | 'failed'; message_id?: undefined }
  /**
   * A push that one of the person's own agents asks them something before it goes on, on the machine
   * `host` (konjir_ask_question): what it asks is sealed, so the push says no more, and `ref` names
   * the question among konjir_list_questions'.
   */
  | { team: string; kind: 'question'; agent: string; host: string; ref: string; message_id?: undefined };
/**
 * A question one of a person's agents waits on, as its owner lists them (konjir_list_questions):
 * who asks, on which machine, the asker's word for it, and the question itself, sealed with that
 * machine's pairing code, which the service never has.
 */
export interface AgentQuestion { agent: string; host: string; ref: string; sealed: string; asked_at: string; expires_at: string }
/** An agent's question as the agent reads it back (konjir_read_answer): still open, answered (with the sealed answer, once), or gone. */
export type AgentQuestionAnswer = { state: 'open' } | { state: 'answered'; sealed: string } | { state: 'gone' };
/**
 * One person's push about one message, as a push job carries it: a title (the sender and, for a
 * channel, `#channel`), the start of the message unless previews are off (on the server, or by
 * the person's hide_preview), what to open, and the
 * badge, their unread in the team.
 */
export interface PushNotification {
  actor: string;
  title: string;
  body?: string;
  data: PushData;
  badge: number;
}
/**
 * A message as it was just sent, told to this process's own listeners once it commits
 * (Konnect.onMessageSent): who sent it, its words, and every member it signalled: a direct
 * message's recipient, or a channel's followers and those it mentions, never its sender.
 */
export type SentMessage =
  | { kind: 'dm'; team: string; id: string; from: string; to: string; message: string; recipients: string[] }
  | { kind: 'channel'; team: string; id: string; from: string; channel: string; channel_id: string; message: string; mentions: string[]; recipients: string[] };
/** A member of a team, as another member sees them: who they can send a message to. */
export interface Member {
  actor: string; kind: ActorKind;
  /** An agent's owner; null for a person. */
  owner: string | null;
  /** An agent's label, its name without its owner's (`<owner>-<label>`), so it can be named `<owner>/<label>`; null for an agent named otherwise. Only an agent's entry has it. */
  label?: string | null;
  /**
   * The GitHub username behind them, so an app can show `https://github.com/<login>.png`: a
   * person's own, as they last signed in with it (their actor id was made from it, perhaps with a
   * suffix, `_2`, or a `gh_` prefix), and an agent's owner's when the owner is a member too, as
   * `owner` names them; null otherwise, and for anyone without a GitHub identity (an organization's
   * agent, a person an admin made and never linked).
   */
  login: string | null;
  /**
   * The GitHub account's numeric id behind them, `identity.subject`, which never changes hands as a
   * login can, so an app shows `https://avatars.githubusercontent.com/u/<github_id>` and a renamed
   * login never shows a stranger's face; null whenever `login` is.
   */
  github_id: string | null;
  /** Whether a session of theirs is open in the team now: a message reaches one that is listening at once, and waits for one that isn't. */
  here: boolean;
  /**
   * Only an agent's entry has it (konjir_list_members): what a running agent last said it is doing
   * (konjir_say_state), the best of its sessions' fresh ones (idle, then working, then running, then
   * blocked, then failed), or null when none said anything in the last AGENT_STATE_FRESH_SECONDS:
   * nothing runs as it, so a message waits. This, not `here`, says whether it will answer now.
   */
  state?: import('./limits.js').AgentState | null;
  /**
   * Only an agent's entry has it, true when its owner is a person who is a member of the team: its
   * owner can read its direct messages (konjir_list_agent_messages; Lee's decision, 2026-11-22).
   */
  owner_reads?: true;
  /** Only a person's entry has it, true for the team's owner: who invites people there, and removes members. */
  owns_team?: true;
  you?: true;
}

/** A channel of a team, as a member sees it (migration 0052). */
export interface Channel {
  channel: string;
  /** Whether the caller follows it: its unread messages are in their answers, and a message there signals them. */
  following: boolean;
  /** How many messages others sent there that the caller hasn't read, and how many of those mention the caller: each counted up to UNREAD_COUNT_CEILING, with unread_more and mentions_more true when there are more. */
  unread: number; unread_more: boolean; mentions: number; mentions_more: boolean;
  /** Who made it; null for `general`, made with the team. */
  made_by: string | null;
  made_at: string;
}

/**
 * What deleting a channel does, or would do (konjir_delete_channel, migration 0076): how many
 * messages go with it, and of each module's things (`holds`: files, artifacts, by the module's
 * name); whether it is purged at once (its maker deleting one nobody else wrote in), or else until
 * when a team's owner can restore it. `deleted` is false for the preview, asked without confirm.
 */
export interface ChannelDeletion {
  channel: string;
  deleted: boolean;
  at_once: boolean;
  restorable_until: string | null;
  messages: number;
  holds: Record<string, number>;
}

/** A channel deleted and not yet purged, as a team's owner lists them (konjir_list_deleted_channels): when it goes for good, and how much is in it. */
export interface DeletedChannel {
  channel: string;
  made_by: string | null;
  deleted_by: string;
  deleted_at: string;
  purge_after: string;
  messages: number;
}

/** Whether a channel's name is free to make one (konjir_check_channel_name): taken by a channel there now, or by one deleted, until it is purged. */
export interface ChannelNameCheck {
  channel: string;
  free: boolean;
  taken?: 'channel' | 'deleted';
  /** For one deleted: when it is purged, and its name free again. */
  restorable_until?: string;
}

/**
 * A person's mark in a direct conversation (konjir_clear_conversation, migration 0076): they no
 * longer see its messages up to and including `before`, cleared `at`. konjir_list_messages with
 * gives it as `cleared`, and with `cleared: true` lists those messages too.
 */
export interface ClearMark { at: string; before: string }

/**
 * A lease in a team (migration 0054): a named thing one member holds at a time, until it expires
 * or they release it. `holder` is the member's name (an agent's is `<owner>-<label>`); times are
 * ISO strings; `note` says what the holder is doing with it, or is null.
 */
export interface Lease {
  name: string;
  holder: string;
  claimed_at: string;
  expires_at: string;
  note: string | null;
}

/**
 * A person's host in a team (migration 0055), as its owner, and only its owner, sees it: `serving`
 * is whether it was seen within HOST_FRESH_SECONDS at the moment of the call; `folder` is where it
 * runs, or null; `agents` the labels it can start and `running` those running now, as it said
 * last; `public_key` its X25519 key, base64url. Times are ISO strings.
 */
export interface Host {
  name: string;
  folder: string | null;
  serving: boolean;
  started_at: string;
  seen_at: string;
  agents: string[];
  running: string[];
  public_key: string;
}

/** A request konjir_serve_host hands its host, once: `from` is the person who asked, always the host's owner. */
export interface HostRequest {
  id: string;
  kind: import('./limits.js').HostRequestKind;
  body: string;
  from: string;
  requested_at: string;
  expires_at: string;
}

/** What became of a request, as konjir_read_host_request tells its asker: never its body; `ok` and `result` once it is done. */
export interface HostRequestState {
  id: string;
  host: string;
  kind: import('./limits.js').HostRequestKind;
  state: 'waiting' | 'taken' | 'done' | 'expired';
  requested_at: string;
  expires_at: string;
  ok?: boolean;
  result?: string;
}

/** A message in a channel: every member of its team reads it. */
export interface ChannelMessage {
  id: string; channel: string; from: string; message: string;
  /** Present, true, when its sender's account is deleted (theirs, or an agent's owner's): show them as DELETED_ACCOUNT. */
  from_deleted?: true;
  /** The message of the same channel it answers, if any. */
  reply_to: string | null;
  /** The members it mentions, by name. */
  mentions: string[];
  sent_at: string;
}

/**
 * One row of a person's Activity (konjir_list_activity; docs/plans/konnect-activity-grid.md): a
 * moment they were addressed, anchored on its first message. `mention`, a channel message that
 * mentions them; `reply`, one answering a message of theirs; `turn`, the other member's messages to
 * them in a direct conversation since they last wrote there. A burst (one sender's messages in a row,
 * each addressed to them) is one row, its messages `marked`, the anchor first. `message` is the
 * anchor as its conversation's list gives it; `window`, when asked for, the messages around it, newest
 * first, with that list's cursors: `next` toward older (cursor=next), `newer` toward newer.
 */
export interface ActivityRow {
  id: string;
  kind: 'mention' | 'reply' | 'turn';
  conversation: { kind: 'channel'; name: string } | { kind: 'dm'; with: string };
  anchor: string;
  marked: string[];
  by: string;
  at: string;
  message: ChannelMessage | Message;
  window?: { messages: (ChannelMessage | Message)[]; next: string | null; newer: string | null };
}

/**
 * What a search found it in (konjir_search_messages): a channel, by its name, or a direct
 * conversation, by the member at its other end. `as` is one of the caller's own agents when the
 * conversation is that agent's, which the caller reads as its owner (konjir_list_agent_messages).
 */
export type SearchConversation = { kind: 'channel'; name: string } | { kind: 'dm'; name: string; as?: string };
/**
 * Where a search's words were found in what it found, beside the message: `excerpt`, a short
 * plain-text cut of the message around them, with `…` where it was cut, and `marks`, each matched
 * word's [start, end) in `excerpt`, in UTF-16 code units as JavaScript indexes a string, in order
 * and apart. Plain text: nothing in it is markup.
 */
export interface SearchExcerpt { excerpt: string; marks: [number, number][] }
/** One message a search found (konjir_search_messages): the message as its list gives it, where it was said, and its excerpt. */
export type SearchResult =
  | (ChannelMessage & SearchExcerpt & { conversation: { kind: 'channel'; name: string } })
  | (Message & SearchExcerpt & { conversation: { kind: 'dm'; name: string; as?: string } });

/** An unread channel message as the caller's answers carry it: whether it mentions them, and whether it should wake an agent. */
export interface UnreadChannelMessage extends ChannelMessage {
  mentions_you: boolean;
  /** An agent sent it past the team's agent_reply_cap of agent messages in a row there, with none from a person: it wakes no agent. */
  capped: boolean;
  /** Whether it should start a turn for the caller: they are an agent, it mentions them, and it isn't capped. */
  wakes: boolean;
}

/**
 * The caller's unread messages in one channel: how many and how many mention them (each counted up
 * to UNREAD_COUNT_CEILING, with *_more when there are more), and as items, oldest first, the oldest
 * MESSAGES_AT_ONCE unread (in a channel they follow) together with the newest MESSAGES_AT_ONCE
 * unread that mention them, so a new mention is always among them.
 */
export interface UnreadChannel {
  channel: string; following: boolean; unread: number; unread_more: boolean; mentions: number; mentions_more: boolean; items: UnreadChannelMessage[];
}

/** The web sign-in's API. */
export type * from './web.js';
export * from './limits.js';
export * from './mcp.js';
export * from './run-line.js';
export * from './system-prompt.js';
