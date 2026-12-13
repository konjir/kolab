import type { AuditAction } from '@konjir/types';

/**
 * Where a write records who made it (W2.20, D70): the columns of its own rows, `table.column`, and
 * the audit log's actions, `audit_event:<action>`, for a change that leaves no row of its own.
 */
export type ActorRecord = `${string}.${string}` | `audit_event:${AuditAction}`;

/**
 * Why a write records no one of its own (W2.20): a closed list, so a new reason is a change here,
 * reviewed like any other.
 * - `system`: Kolab's own work, which no one asked for when it runs; what it writes is recorded as
 *   by `kolab`, or belongs to a version whose author and submitter are recorded.
 * - `unsigned`: a write before anyone signs in, on a row that names no one yet (OAuth's client
 *   registration and authorization in progress, RFC 7591 and 6749).
 */
export const NO_ACTOR_REASONS = {
  system: {
    migrations: 'applies migrations, and frees the outbox claims of a process that stopped',
    outbox: 'runs outbox jobs: cascades, settles and rebases owed by versions whose authors and submitters are recorded; a rebase Kolab writes is by kolab',
    policy_resync: 'gives the review requests on versions in review again under each kolab\'s policy as Kolab opens (W6.2, REV6): each request names its reviewer, and it commits nothing',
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
 * How each of Kolab's public methods that writes records who made the write (W2.20, D70):
 * - `recorded`: where it is recorded (ActorRecord): from the session's actor, the person signing
 *   in, or the `by` its caller must pass (an admin's, the break-glass token's, W2.22, or Kolab's own)
 * - `system` or `unsigned`: why it records no one, one of NO_ACTOR_REASONS
 *
 * What write-actors.test.ts checks, and nothing more:
 * - the methods listed are exactly the public methods of Kolab, in kolab.ts, that write: whose own
 *   SQL inserts, updates (of a table named plainly, schema-qualified, quoted or by a template),
 *   deletes, merges or truncates, or that reach something that does: a method called or passed by
 *   reference (`this.<method>`), or a function or arrow function of the module, called or passed as
 *   an argument; other than SYSTEM_WRITES. A test adds a probe of each of those shapes to a copy of
 *   kolab.ts and checks the scan finds it
 * - each `table.column` place is a column of the schema, and the SQL reachable from the method
 *   that way names the column in an insert of a row of that table, or sets it in an update of
 *   that table; each `audit_event:<action>` place is an action of the audit log, and that SQL
 *   includes a call of audit() with that action
 * - the methods with `system` or `unsigned` are exactly the ones the test lists, so adding one is
 *   a change to the test as well
 * - no other production source file of the engine or the apps writes SQL, imports
 *   @konjir/engine/testing (whose TestKolab acts as the admin token) or subclasses Kolab, and Kolab
 *   has no method written as an arrow-function property
 * What it can't see, being a reading of the source's shape and not its meaning: SQL assembled from
 *   pieces it doesn't spell out, a unit reached through a variable, a computed name or another
 *   module, and writes a database function makes when Kolab calls it. The database's own triggers
 *   back up the actor columns and the access tables (migration 0024); review covers the rest.
 * Whether the right person is recorded is checked by its scenario tests, and the database refuses
 * a row that names no one (migration 0024).
 */
export const WRITE_ACTORS: Record<string, { recorded: ActorRecord[] } | { system: SystemReason } | { unsigned: UnsignedReason }> = {
  // ---- the outbox and Kolab's own processes ----
  open: { system: 'migrations' },
  resyncReviewRequests: { system: 'policy_resync' },
  listen: { system: 'outbox' },
  startWorker: { system: 'outbox' },
  drainOutbox: { system: 'outbox' },
  retryOutboxJob: { recorded: ['audit_event:outbox.retried'] },

  // ---- Konjir's admins (W2.22, D69) ----
  makeAdmin: { recorded: ['audit_event:admin.granted'] },
  removeAdmin: { recorded: ['audit_event:admin.revoked'] },
  recordBreakGlass: { recorded: ['audit_event:break_glass.used'] },

  // ---- actors, sessions and sign-in ----
  addActor: { recorded: ['actor.created_by', 'account.created_by'] },
  openSession: { recorded: ['session.opened_by', 'session.ended_by'] },
  endSession: { recorded: ['session.ended_by'] },
  endSessions: { recorded: ['session.ended_by'] },
  // A person ends a session of their own (D103): its grant revoked as theirs, and it ended by them.
  endOwnSession: { recorded: ['oauth_grant.revoked_by', 'session.ended_by'] },
  switchSession: { recorded: ['session.ended_by', 'session.opened_by'] },
  // konnect's app moves its grant to another of the person's kolabs (konjir_switch_team): the session ended, and the new one opened, by the person.
  switchTeam: { recorded: ['session.ended_by', 'session.opened_by'] },
  // A person's web session works in another of their kolabs through a team session it opens there, by them (migration 0068).
  teamSession: { recorded: ['session.opened_by'] },
  // From konnect's app's sign-in, as the sign-in page's Accept, Decline and team:<name> intent:create do it.
  acceptTeamInvitation: { recorded: ['kolab_invitation.accepted_by', 'audit_event:grant.set'] },
  declineTeamInvitation: { recorded: ['kolab_invitation.declined_by'] },
  makeTeam: { recorded: ['kolab.created_by'] },
  signInWith: { recorded: ['actor.created_by', 'account.created_by', 'identity.linked_by'] },
  linkIdentity: { recorded: ['identity.linked_by'] },
  // Sign in with Apple (Lee, 2026-11-23): who an identity is, as the provider answers (it notes only
  // when it was seen); the sign-in waiting for its person's username; and the person it makes.
  signInKnown: { unsigned: 'authorization_pending' },
  awaitUsername: { unsigned: 'authorization_pending' },
  chooseUsername: { recorded: ['actor.created_by', 'account.created_by', 'identity.linked_by', 'oauth_request.actor_id'] },
  registerClient: { unsigned: 'client_registration' },
  pruneClients: { unsigned: 'client_pruning' },
  oauthClient: { unsigned: 'authorization_pending' },
  beginAuthorization: { unsigned: 'authorization_pending' },
  identifyAuthorization: { recorded: ['oauth_request.actor_id'] },
  restartIdentification: { unsigned: 'authorization_pending' },
  abandonAuthorization: { unsigned: 'authorization_dropped' },
  declineAuthorization: { unsigned: 'authorization_dropped' },
  consent: { recorded: ['oauth_code.person_id', 'kolab.created_by', 'actor.created_by', 'audit_event:grant.set', 'kolab_invite.accepted_by'] },
  exchangeCode: { recorded: ['oauth_grant.person_id', 'session.opened_by', 'session.ended_by'] },
  // A setup (kolab connect, Lee's instruction of 2026-11-01): the person allows it, its code is
  // exchanged for them, and its token has each agent's sign-in issued, opened by them.
  consentSetup: { recorded: ['oauth_setup.person_id', 'kolab.created_by', 'actor.created_by', 'audit_event:grant.set'] },
  exchangeSetupCode: { recorded: ['oauth_setup.exchanged_by'] },
  useSetup: { recorded: ['oauth_grant.person_id', 'session.opened_by', 'session.ended_by'] },
  // A rotation is the grant's person's: each refresh token names its grant, which names them.
  refreshGrant: { recorded: ['oauth_refresh_token.grant_id', 'session.ended_by', 'oauth_grant.revoked_by'] },
  revokeToken: { recorded: ['oauth_grant.revoked_by', 'session.ended_by'] },
  addOwnAgent: { recorded: ['actor.created_by'] },
  createOwnAgent: { recorded: ['actor.created_by'] },
  archiveOwnAgent: { recorded: ['archive_event.done_by', 'session.ended_by'] },
  archiveOwnKolab: { recorded: ['archive_event.done_by', 'session.ended_by'] },

  // ---- invites and access ----
  createInvite: { recorded: ['kolab_invite.created_by'] },
  revokeInvite: { recorded: ['kolab_invite.revoked_by'] },
  acceptInvite: { recorded: ['kolab_invite.accepted_by', 'audit_event:grant.set'] },
  // Invitations by account (migration 0053): each names who made, withdrew, declined or accepted it.
  inviteAccounts: { recorded: ['kolab_invitation.invited_by', 'kolab_invitation.withdrawn_by'] },
  withdrawInvitation: { recorded: ['kolab_invitation.withdrawn_by'] },
  declineInvitation: { recorded: ['kolab_invitation.declined_by'] },
  // A person's own sign-in that leaves its kolab to the page: the person consents, makes their kolab, or accepts an invitation.
  consentPerson: { recorded: ['oauth_code.person_id', 'kolab.created_by', 'kolab_invitation.accepted_by', 'audit_event:grant.set'] },
  // A member removed by the kolab's owner, or leaving: their grant and their agents' go, each audited, and sessions end.
  removeKolabMember: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },
  leaveKolab: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },
  eraseOwnKolab: { recorded: ['audit_event:grant.removed', 'audit_event:kolab.erased', 'oauth_grant.revoked_by', 'session.ended_by'] },
  removeOwnAgent: { recorded: ['audit_event:grant.removed', 'oauth_grant.revoked_by', 'session.ended_by'] },
  // A person deleting their own account (migration 0060): the event itself, each grant and membership that went, every sign-in revoked and session ended, and the archive.
  deleteOwnAccount: { recorded: ['audit_event:account.deleted', 'audit_event:grant.removed', 'audit_event:member.removed', 'audit_event:team_member.removed', 'audit_event:kolab.erased', 'oauth_grant.revoked_by', 'session.ended_by', 'archive_event.done_by'] },
  changeGrant: { recorded: ['audit_event:grant.set', 'session.ended_by'] },
  removeGrant: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },

  // ---- accounts, kolabs, teams and grants (the admin's) ----
  addOrganization: { recorded: ['account.created_by'] },
  archive: { recorded: ['archive_event.done_by', 'session.ended_by'] },
  unarchive: { recorded: ['archive_event.done_by'] },
  createOwnKolab: { recorded: ['kolab.created_by'] },
  makeOwnKolab: { recorded: ['kolab.created_by'] },
  createKolab: { recorded: ['kolab.created_by'] },
  addMember: { recorded: ['audit_event:member.set', 'session.ended_by'] },
  removeMember: { recorded: ['audit_event:member.removed', 'session.ended_by'] },
  addTeam: { recorded: ['team.created_by'] },
  addTeamMember: { recorded: ['audit_event:team_member.added', 'session.ended_by'] },
  removeTeamMember: { recorded: ['audit_event:team_member.removed', 'session.ended_by'] },
  grant: { recorded: ['audit_event:grant.set', 'session.ended_by'] },
  revoke: { recorded: ['audit_event:grant.removed', 'session.ended_by'] },

  // ---- nodes, versions and links ----
  createNode: { recorded: ['node.created_by'] },
  draft: { recorded: ['version.actor_id'] },
  applyRuling: { recorded: ['version.actor_id', 'version.submitted_by'] },
  submit: { recorded: ['version.submitted_by'] },
  review: { recorded: ['version.submitted_by'] },
  recordReview: { recorded: ['review_request.reviewer_id'] },
  // Only a version's author abandons it; its review note says so.
  abandon: { recorded: ['version.review_note'] },
  commit: { recorded: ['version.actor_id', 'version.submitted_by'] },
  link: { recorded: ['edge.held_by'] },
  // A removal belongs to its author's own draft (only the author unlinks), which names them.
  unlink: { recorded: ['link_removal.version_id'] },

  // ---- marks, questions and case files ----
  resolveOverride: { recorded: ['precedent.ruled_by', 'version.actor_id', 'version.submitted_by'] },
  // On a work package with work, clearing its mark also records `confirmed` (PLN10, D98).
  clear: { recorded: ['invalidation.cleared_by', 'work_event.actor_id'] },
  raiseQuery: { recorded: ['query.raised_by'] },
  answerQuery: { recorded: ['query.answered_by'] },
  sendMessage: { recorded: ['message.sent_by'] },
  readMessages: { recorded: ['message_receipt.actor_id'] },
  // "Read up to here" (konnect's app): a receipt names its recipient, a read position its member.
  markMessagesRead: { recorded: ['message_receipt.actor_id'] },
  // Channels (migration 0052): a channel names its maker, a message its sender, a follow or a read
  // position the member it is theirs, and the kolab's agent_reply_cap who set it. A message's count
  // for the loop cap (kolab_chat, kolab_chat_agent, message_run) is the message's, which names its
  // sender. Reading an agent's answers starts its read positions, as that agent's.
  makeChannel: { recorded: ['channel.made_by', 'channel_follow.actor_id', 'channel_read.actor_id'] },
  followChannel: { recorded: ['channel_follow.actor_id', 'channel_read.actor_id'] },
  sendChannelMessage: { recorded: ['channel_message.sent_by', 'channel_read.actor_id'] },
  readChannel: { recorded: ['channel_read.actor_id'] },
  markChannelRead: { recorded: ['channel_read.actor_id'] },
  unreadChannels: { recorded: ['channel_read.actor_id'] },
  setAgentReplyCap: { recorded: ['kolab_chat.cap_set_by'] },
  // Leases (migration 0054): a lease names its holder, and who ended it, by a release or a break.
  claimLease: { recorded: ['kolab_lease.holder'] },
  releaseLease: { recorded: ['kolab_lease.ended_by'] },
  breakLease: { recorded: ['kolab_lease.ended_by'] },
  // Docs (migration 0066): a doc names who made and who removed it, each version who wrote it, a
  // link who made it and who pinned it last, a settled mark who settled it, and a link's removal
  // who removed it.
  writeDoc: { recorded: ['doc.made_by', 'doc_version.by', 'doc_link.made_by', 'doc_link.pinned_by', 'doc_mark.settled_by', 'doc_link_removal.removed_by'] },
  removeDoc: { recorded: ['doc.removed_by', 'doc_version.by'] },
  rely: { recorded: ['doc_link.made_by', 'doc_link.pinned_by', 'doc_mark.settled_by'] },
  unrely: { recorded: ['doc_link_removal.removed_by'] },
  // Hosts (migration 0055): a host and a request name their owner, the person whose session made
  // them; an answer names who answered; ending a host leaves no row, so it is audited.
  serveHost: { recorded: ['kolab_host.owner'] },
  askHost: { recorded: ['kolab_host_request.owner'] },
  answerHost: { recorded: ['kolab_host_request.answered_by'] },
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
  // The VAPID key pair is Kolab's own, made as it starts.
  webPushVapid: { system: 'migrations' },
  // An agent that says it is stuck queues a push job for its owner: the job's payload names the agent
  // (`said.agent`, the session's actor), and the job is gone once it has run.
  agentSaidStuck: { recorded: ['outbox.payload'] },
  // Instructions, profiles and memory (migration 0062): each write is a version naming who wrote
  // it, the person or an agent of theirs, and the row names its last writer; a removal is a version too.
  setProfile: { recorded: ['agent_profile.updated_by', 'agent_profile_version.written_by'] },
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
  openCase: { recorded: ['case_file.opened_by', 'position.actor_id'] },
  addPosition: { recorded: ['position.actor_id'] },
  rule: { recorded: ['ruling.actor_id'] },

  // ---- work packages (W5.1b, D98): every change is an event naming who made it ----
  pullWork: { recorded: ['work_event.actor_id', 'work_package.assignee_id'] },
  releaseWork: { recorded: ['work_event.actor_id'] },
  reassignWork: { recorded: ['work_event.actor_id', 'work_package.assignee_id'] },
  setWorkLease: { recorded: ['audit_event:work_lease.set'] },
  // W6.2 (POL2): a kolab's policy names who changed it last, and each change is audited with its actor;
  // the review requests it gives again (REV6) are each its reviewer's.
  setPolicy: { recorded: ['kolab_policy.updated_by', 'audit_event:policy.set', 'review_request.reviewer_id'] },
  // W5.1c (PLN10, PLN16, D98): evidence names who recorded it; a verdict, its reviewer.
  addEvidence: { recorded: ['work_event.actor_id', 'evidence.recorded_by'] },
  submitWork: { recorded: ['work_event.actor_id', 'evidence.recorded_by'] },
  // An approval that confirms a repository names its reviewer there (D98 ruling 1, W5.2a).
  reviewWork: { recorded: ['work_event.actor_id', 'review_request.reviewer_id', 'repository.confirmed_by'] },
  reopenWork: { recorded: ['work_event.actor_id', 'invalidation.cleared_by'] },
  // W7.7 (PLN16): a release names who recorded it.
  recordRelease: { recorded: ['work_event.actor_id', 'evidence.recorded_by'] },
  // W5.2a (KON7, D98): a repository names the person who registered or archived it, audited.
  registerRepository: { recorded: ['repository.registered_by', 'audit_event:repository.registered'] },
  archiveRepository: { recorded: ['repository.archived_by', 'audit_event:repository.archived'] },
  // W6.3: each write of an import names the person whose session ran it, as its own verb's does; a ruling dated in the past is audited too.
  importKolab: { recorded: ['node.created_by', 'version.actor_id', 'version.submitted_by', 'ruling.actor_id', 'audit_event:ruling.backdated', 'repository.registered_by', 'audit_event:repository.registered'] },
  // A lease that lapsed goes back as Kolab's (PLN15): its event names `kolab`.
  sweepLapsedLeases: { recorded: ['work_event.actor_id'] },

  // ---- jobs (W5.4a; D103, D104, JOB1–JOB3): a job names its person; its agent, made, granted and
  // signed in by that person; what the agent pulls, as itself; and whoever ended it ----
  takeJob: { recorded: ['job.person_id', 'actor.created_by', 'audit_event:grant.set', 'session.opened_by', 'work_event.actor_id', 'review_request.reviewer_id'] },
  endJob: { recorded: ['job.ended_by', 'session.ended_by', 'work_event.actor_id'] },
  // A job whose lease lapsed ends as Kolab's: its end, its session's and its package's event name `kolab`.
  sweepLapsedJobs: { recorded: ['job.ended_by', 'session.ended_by', 'work_event.actor_id'] },
};

/**
 * Kolab's private helpers whose writes are its own, wherever they are called from: ending the
 * sessions that can no longer reach their kolab, recorded as by `kolab` (session.ended_by),
 * freeing this process's outbox claims as it closes, and renewing the lease on the work a
 * session's own actor holds as it calls Kolab (PLN15, D98), which changes no state and so records
 * no event; and so renewing a job's lease, by its agent's calls or its runner's heartbeat (JOB1);
 * and clearing a grant's sealed refresh answers once its access token is used (accessUsed, 0059),
 * which changes no state anyone made. A method that writes only through these needs no entry in WRITE_ACTORS.
 */
export const SYSTEM_WRITES = ['endUnreachable', 'freeClaims', 'renewLease', 'renewJobLease', 'accessUsed'] as const;
