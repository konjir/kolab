import type { AuditAction } from '@konjir/types';

/**
 * Where a write records who made it (W2.20, D70): the columns of its own rows, `table.column`, and
 * the audit log's actions, `audit_event:<action>`, for a change that leaves no row of its own.
 */
export type ActorRecord = `${string}.${string}` | `audit_event:${AuditAction}`;

/**
 * Why a write records no one of its own (W2.20): a closed list, so a new reason is a change here,
 * reviewed like any other.
 * - `system`: konnect's own work, which no one asked for when it runs; what it writes is recorded as
 *   by `team`, or belongs to a message or an agent whose sender is recorded.
 * - `unsigned`: a write before anyone signs in, on a row that names no one yet (OAuth's client
 *   registration and authorization in progress, RFC 7591 and 6749).
 */
export const NO_ACTOR_REASONS = {
  system: {
    migrations: 'applies migrations, and frees the outbox claims of a process that stopped',
    outbox: 'runs outbox jobs: pushes owed by messages and agents whose senders are recorded',
  },
  unsigned: {
    client_registration: 'a client registers itself before anyone signs in (RFC 7591); its row is the record, and one no one uses is pruned',
    client_pruning: 'deletes clients no one used, as registration does before each one',
    authorization_pending: 'an authorization before anyone has signed in: it names its person once the identity provider answers (identifyAuthorization)',
    authorization_dropped: 'drops an authorization that was refused or declined before it made any grant, code or session; nothing of it is kept',
  },
} as const;
export type SystemReason = keyof typeof NO_ACTOR_REASONS.system;
export type UnsignedReason = keyof typeof NO_ACTOR_REASONS.unsigned;

/**
 * How each of konnect's public methods that writes records who made the write (W2.20, D70):
 * - `recorded`: where it is recorded (ActorRecord): from the session's actor, the person signing
 *   in, or the `by` its caller must pass (an admin's, the break-glass token's, W2.22, or konnect's own)
 * - `system` or `unsigned`: why it records no one, one of NO_ACTOR_REASONS
 *
 * What write-actors.test.ts checks, and nothing more:
 * - the methods listed are exactly the public methods of konnect, in konnect.ts, that write: whose own
 *   SQL inserts, updates (of a table named plainly, schema-qualified, quoted or by a template),
 *   deletes, merges or truncates, or that reach something that does: a method called or passed by
 *   reference (`this.<method>`), or a function or arrow function of the module, called or passed as
 *   an argument; other than SYSTEM_WRITES. A test adds a probe of each of those shapes to a copy of
 *   konnect.ts and checks the scan finds it
 * - each `table.column` place is a column of the schema, and the SQL reachable from the method
 *   that way names the column in an insert of a row of that table, or sets it in an update of
 *   that table; each `audit_event:<action>` place is an action of the audit log, and that SQL
 *   includes a call of audit() with that action
 * - the methods with `system` or `unsigned` are exactly the ones the test lists, so adding one is
 *   a change to the test as well
 * - no other production source file of the engine or the apps writes SQL, imports
 *   @konjir/engine/testing (whose TestKonnect acts as the admin token) or subclasses konnect, and konnect
 *   has no method written as an arrow-function property
 * What it can't see, being a reading of the source's shape and not its meaning: SQL assembled from
 *   pieces it doesn't spell out, a unit reached through a variable, a computed name or another
 *   module, and writes a database function makes when konnect calls it. The database's own triggers
 *   back up the actor columns and the access tables (migration 0024); review covers the rest.
 * Whether the right person is recorded is checked by its scenario tests, and the database refuses
 * a row that names no one (migration 0024).
 */
export const WRITE_ACTORS: Record<string, { recorded: ActorRecord[] } | { system: SystemReason } | { unsigned: UnsignedReason }> = {
  // ---- the outbox and konnect's own processes ----
  open: { system: 'migrations' },
  listen: { system: 'outbox' },
  startWorker: { system: 'outbox' },
  drainOutbox: { system: 'outbox' },
  retryOutboxJob: { recorded: ['audit_event:outbox.retried'] },

  // ---- Konjir's admins (W2.22, D69) ----
  makeAdmin: { recorded: ['audit_event:admin.granted'] },
  removeAdmin: { recorded: ['audit_event:admin.revoked'] },
  recordBreakGlass: { recorded: ['audit_event:break_glass.used'] },

  // ---- modules beside the engine (0073): what they did, by whom, in the audit log; their own tables
  // record their writers themselves (write-actors.test.ts, MODULE_TABLES) ----
  recordAudit: { recorded: [
    'audit_event:artifact.made', 'audit_event:artifact.version_added', 'audit_event:artifact.edit_changed', 'audit_event:artifact.deleted',
    'audit_event:artifact.published', 'audit_event:artifact.unpublished', 'audit_event:setting.changed',
    'audit_event:upload.sent', 'audit_event:upload.deleted',
    'audit_event:pin.added', 'audit_event:pin.changed', 'audit_event:pin.removed',
  ] },

  // ---- actors, sessions and sign-in ----
  addActor: { recorded: ['actor.created_by', 'account.created_by'] },
  openSession: { recorded: ['session.opened_by', 'session.ended_by'] },
  endSession: { recorded: ['session.ended_by'] },
  endSessions: { recorded: ['session.ended_by'] },
  // A person ends a session of their own (D103): its grant revoked as theirs, and it ended by them.
  endOwnSession: { recorded: ['oauth_grant.revoked_by', 'session.ended_by'] },
  switchSession: { recorded: ['session.ended_by', 'session.opened_by'] },
  // konnect's app moves its grant to another of the person's teams (konjir_switch_team): the session ended, and the new one opened, by the person.
  switchTeam: { recorded: ['session.ended_by', 'session.opened_by'] },
  // A person's web session works in another of their teams through a team session it opens there, by them (migration 0068).
  teamSession: { recorded: ['session.opened_by'] },
  // From konnect's app's sign-in, as the sign-in page's Accept, Decline and team:<name> intent:create do it.
  acceptTeamInvitation: { recorded: ['team_invitation.accepted_by', 'audit_event:grant.set'] },
  declineTeamInvitation: { recorded: ['team_invitation.declined_by'] },
  makeTeam: { recorded: ['team.created_by'] },
  signInWith: { recorded: ['actor.created_by', 'account.created_by', 'identity.linked_by'] },
  linkIdentity: { recorded: ['identity.linked_by'] },
  registerClient: { unsigned: 'client_registration' },
  pruneClients: { unsigned: 'client_pruning' },
  oauthClient: { unsigned: 'authorization_pending' },
  beginAuthorization: { unsigned: 'authorization_pending' },
  identifyAuthorization: { recorded: ['oauth_request.actor_id'] },
  restartIdentification: { unsigned: 'authorization_pending' },
  abandonAuthorization: { unsigned: 'authorization_dropped' },
  declineAuthorization: { unsigned: 'authorization_dropped' },
  consent: { recorded: ['oauth_code.person_id', 'team.created_by', 'actor.created_by', 'audit_event:grant.set'] },
  exchangeCode: { recorded: ['oauth_grant.person_id', 'session.opened_by', 'session.ended_by'] },
  // A setup (konjir connect, Lee's instruction of 2026-11-01): the person allows it, its code is
  // exchanged for them, and its token has each agent's sign-in issued, opened by them.
  consentSetup: { recorded: ['oauth_setup.person_id', 'team.created_by', 'actor.created_by', 'audit_event:grant.set'] },
  exchangeSetupCode: { recorded: ['oauth_setup.exchanged_by'] },
  useSetup: { recorded: ['oauth_grant.person_id', 'session.opened_by', 'session.ended_by'] },
  // A rotation is the grant's person's: each refresh token names its grant, which names them.
  refreshGrant: { recorded: ['oauth_refresh_token.grant_id', 'session.ended_by', 'oauth_grant.revoked_by'] },
  revokeToken: { recorded: ['oauth_grant.revoked_by', 'session.ended_by'] },
  addOwnAgent: { recorded: ['actor.created_by'] },
  createOwnAgent: { recorded: ['actor.created_by'] },
  archiveOwnAgent: { recorded: ['archive_event.done_by', 'session.ended_by'] },
  archiveOwnTeam: { recorded: ['archive_event.done_by', 'session.ended_by'] },

  // ---- invites and access ----
  // Invitations by account (migration 0053): each names who made, withdrew, declined or accepted it.
  inviteAccounts: { recorded: ['team_invitation.invited_by', 'team_invitation.withdrawn_by'] },
  withdrawInvitation: { recorded: ['team_invitation.withdrawn_by'] },
  declineInvitation: { recorded: ['team_invitation.declined_by'] },
  // A person's own sign-in that leaves its team to the page: the person consents, makes their team, or accepts an invitation.
  consentPerson: { recorded: ['oauth_code.person_id', 'team.created_by', 'team_invitation.accepted_by', 'audit_event:grant.set'] },
  // A member removed by the team's owner, or leaving: their grant and their agents' go, each audited, and sessions end.
  removeTeamMember: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },
  leaveTeam: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },
  eraseOwnTeam: { recorded: ['audit_event:grant.removed', 'audit_event:team.erased', 'oauth_grant.revoked_by', 'session.ended_by'] },
  removeOwnAgent: { recorded: ['audit_event:grant.removed', 'oauth_grant.revoked_by', 'session.ended_by'] },
  // A person deleting their own account (migration 0060): the event itself, each grant and membership that went, every sign-in revoked and session ended, and the archive.
  deleteOwnAccount: { recorded: ['audit_event:account.deleted', 'audit_event:grant.removed', 'audit_event:member.removed', 'audit_event:team_member.removed', 'audit_event:team.erased', 'oauth_grant.revoked_by', 'session.ended_by', 'archive_event.done_by'] },
  changeGrant: { recorded: ['audit_event:grant.set', 'session.ended_by'] },
  removeGrant: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },

  // ---- accounts, teams, teams and grants (the admin's) ----
  addOrganization: { recorded: ['account.created_by'] },
  archive: { recorded: ['archive_event.done_by', 'session.ended_by'] },
  unarchive: { recorded: ['archive_event.done_by'] },
  createOwnTeam: { recorded: ['team.created_by'] },
  makeOwnTeam: { recorded: ['team.created_by'] },
  createTeam: { recorded: ['team.created_by'] },
  addMember: { recorded: ['audit_event:member.set', 'session.ended_by'] },
  removeMember: { recorded: ['audit_event:member.removed', 'session.ended_by'] },
  addOrgTeam: { recorded: ['org_team.created_by'] },
  addOrgTeamMember: { recorded: ['audit_event:team_member.added', 'session.ended_by'] },
  removeOrgTeamMember: { recorded: ['audit_event:team_member.removed', 'session.ended_by'] },
  grant: { recorded: ['audit_event:grant.set', 'session.ended_by'] },
  revoke: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },


  // ---- messages, channels, leases, hosts, push and agents ----
  sendMessage: { recorded: ['message.sent_by'] },
  readMessages: { recorded: ['message_receipt.actor_id'] },
  // "Read up to here" (konnect's app): a receipt names its recipient, a read position its member.
  markMessagesRead: { recorded: ['message_receipt.actor_id'] },
  // Channels (migration 0052): a channel names its maker, a message its sender, a follow or a read
  // position the member it is theirs, and the team's agent_reply_cap who set it. A message's count
  // for the loop cap (team_chat, team_chat_agent, message_run) is the message's, which names its
  // sender. Reading an agent's answers starts its read positions, as that agent's.
  makeChannel: { recorded: ['channel.made_by', 'channel_follow.actor_id', 'channel_read.actor_id'] },
  followChannel: { recorded: ['channel_follow.actor_id', 'channel_read.actor_id'] },
  // Deleting a channel (migration 0076): who deleted it is on its row until it is purged; the audit log keeps each step.
  deleteChannel: { recorded: ['channel.deleted_by', 'audit_event:channel.deleted', 'audit_event:channel.purged'] },
  restoreChannel: { recorded: ['audit_event:channel.restored'] },
  purgeChannel: { recorded: ['audit_event:channel.purged'] },
  purgeDeletedChannels: { recorded: ['audit_event:channel.purged'] },
  clearConversation: { recorded: ['dm_clear.actor_id', 'audit_event:conversation.cleared'] },
  sendChannelMessage: { recorded: ['channel_message.sent_by', 'channel_read.actor_id'] },
  readChannel: { recorded: ['channel_read.actor_id'] },
  markChannelRead: { recorded: ['channel_read.actor_id'] },
  unreadChannels: { recorded: ['channel_read.actor_id'] },
  setAgentReplyCap: { recorded: ['team_chat.cap_set_by'] },
  // A team's guidance (migration 0082): who wrote it last is on its row; it keeps no history.
  setTeamGuidance: { recorded: ['team_chat.guidance_set_by'] },
  setAgentProfile: { recorded: ['agent_runs_with.set_by'] },
  // Leases (migration 0054): a lease names its holder, and who ended it, by a release or a break.
  claimLease: { recorded: ['team_lease.holder'] },
  releaseLease: { recorded: ['team_lease.ended_by'] },
  breakLease: { recorded: ['team_lease.ended_by'] },
  // Hosts (migration 0055): a host and a request name their owner, the person whose session made
  // them; an answer names who answered; ending a host leaves no row, so it is audited.
  serveHost: { recorded: ['team_host.owner'] },
  askHost: { recorded: ['team_host_request.owner'] },
  answerHost: { recorded: ['team_host_request.answered_by'] },
  endHost: { recorded: ['audit_event:host.ended'] },
  // Push (migration 0058): a device and prefs name the person whose session set them; unregistering
  // leaves no row, so it is audited. A message's push job is queued in its send's own transaction, by its sender's send.
  registerPushDevice: { recorded: ['push_device.actor_id'] },
  unregisterPushDevice: { recorded: ['audit_event:push_device.unregistered'] },
  setNotificationPrefs: { recorded: ['notification_pref.actor_id'] },
  // Web push (migration 0067, prototype): a subscription names the person whose session made it.
  // Unregistering leaves no row, so it is audited.
  registerWebPush: { recorded: ['web_push_subscription.actor_id'] },
  unregisterWebPush: { recorded: ['audit_event:web_push.unregistered'] },
  // The VAPID key pair is konnect's own, made as it starts.
  webPushVapid: { system: 'migrations' },
  // An agent that says it is stuck queues a push job for its owner: the job's payload names the agent
  // (`said.agent`, the session's actor), and the job is gone once it has run.
  agentSaidStuck: { recorded: ['outbox.payload'] },
  // Instructions, profiles and memory (migration 0062): each write is a version naming who wrote
  // it, the person or an agent of theirs, and the row names its last writer; a removal is a version too.
  setProfile: { recorded: ['agent_profile.updated_by', 'agent_profile_version.written_by'] },
  copyAgentConfig: { recorded: ['agent_profile.updated_by', 'agent_profile_version.written_by'] },
  removeProfile: { recorded: ['agent_profile.updated_by', 'agent_profile_version.written_by'] },
  // That a schedule fired is no version: who said so is kept beside when, in the schedule's own entry (`last_run_by`).
  ranSchedule: { recorded: ['agent_profile.schedules'] },
  writeNote: { recorded: ['agent_note.updated_by', 'agent_note_version.written_by'] },
  removeNote: { recorded: ['agent_note.updated_by', 'agent_note_version.written_by'] },
  revertConfig: { recorded: ['agent_profile.updated_by', 'agent_profile_version.written_by', 'agent_note.updated_by', 'agent_note_version.written_by'] },
  // A question an agent asks its owner (migration 0063): the row names the agent that asked, who
  // answered (its owner), and who closed it (the agent, reading its answer or withdrawing it).
  askQuestion: { recorded: ['agent_question.agent'] },
  answerQuestion: { recorded: ['agent_question.answered_by'] },
  readAnswer: { recorded: ['agent_question.closed_by'] },
  withdrawQuestion: { recorded: ['agent_question.closed_by'] },

};

/**
 * konnect's private helpers whose writes are its own, wherever they are called from: ending the
 * sessions that can no longer reach their team, recorded as by `team` (session.ended_by),
 * freeing this process's outbox claims as it closes, and clearing a grant's sealed refresh answers
 * once its access token is used (accessUsed, 0059), which changes no state anyone made. A method
 * that writes only through these needs no entry in WRITE_ACTORS.
 */
export const SYSTEM_WRITES = ['endUnreachable', 'freeClaims', 'accessUsed'] as const;
