import { Inject, Injectable } from '@nestjs/common';
import { McpGuard, McpScopeGuard, McpTool, type McpCanActivate, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { args } from './args.js';
import { AccessError, Konnect, NameTakenError, SESSION_KEY, TenancyError, sessionKey } from '@konjir/engine';
import { ACCESS_LEVELS, ADMIN_DOER, ORG_ROLES, OUTBOX_STATES, VISIBILITIES, type ArchiveTarget, type Doer } from '@konjir/types';
import { OLDER_ARGUMENT } from './older-names.js';
import { PAGED, paging } from './paging.js';
import { OLDER_NAME, fail as toolError, ok } from './results.js';

/**
 * A tool error for the admin token. A name an archived team, account or actor holds is refused
 * everywhere in the words a live one is, so no one else learns it exists; the admin token, which
 * can list archived ones anyway, is also told which archived one holds it and how to restore it
 * (D52).
 */
function fail(e: unknown) {
  if (e instanceof NameTakenError && e.archived) {
    const { kind, id } = e.archived;
    const told = new NameTakenError(`${e.message}. The archived ${kind} ${id} holds it, and an archived name stays reserved: `
      + `konjir_admin_unarchive ${kind}=${id} restores it, or choose another name`);
    told.name = e.name;
    return toolError(told);
  }
  return toolError(e);
}
import { KONNECT, SERVER_OPTIONS, type ServerOptions } from './tokens.js';

/**
 * Who an admin verb records as having made its write (W2.20, D70; W2.22, D69): the Konjir admin
 * whose own session called it (KonjirAuth puts its actor in the auth's `extra`), or, for the
 * break-glass token, ADMIN_DOER. Every verb below passes it, so none records a write as no one's,
 * and none falls back to the token for a caller it can't name.
 */
export function admin(context: McpToolContext | undefined): { by: Doer } {
  const auth = context?.authInfo;
  if (auth?.scopes.includes('break-glass')) return { by: ADMIN_DOER };
  const actor = auth?.extra?.actor;
  if (auth?.scopes.includes('admin') && typeof actor === 'string' && actor.trim()) return { by: actor };
  throw new AccessError('admin verbs need a Konjir admin\'s own session or the break-glass token');
}

/**
 * Records each admin verb the break-glass token runs (W2.22): in the audit log, as
 * break_glass.used, before the verb runs, whether it then succeeds or not. It refuses nothing:
 * the scope guard beside it decides who may call the verb.
 */
@Injectable()
export class BreakGlassAudit implements McpCanActivate {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}
  async canActivate(context: McpToolContext): Promise<boolean> {
    if (context.authInfo?.scopes.includes('break-glass')) await this.konnect.recordBreakGlass(context.toolName);
    return true;
  }
}

/**
 * An admin verb: for a Konjir admin's own session or the break-glass token, which both carry
 * the `admin` scope (KonjirAuth); hidden from, and refused to, every other session. Each use of the
 * break-glass token is recorded.
 */
const AdminOnly = () => (target: object, key: string, descriptor: PropertyDescriptor) => {
  McpGuard(McpScopeGuard, { scopes: ['admin'] })(target, key, descriptor);
  McpGuard(BreakGlassAudit)(target, key, descriptor);
};

const addActor = args({
  id: z.string(),
  name: z.string().optional(),
  owner: z.string().optional().describe('For an agent: the account that owns it, a person or an organization. Omit to register a person, who is also a user account.'),
});
const linkIdentity = args({
  actor: z.string().describe('The person to link'),
  provider: z.enum(['github']).describe('The identity provider'),
  subject: z.string().regex(/^[0-9]{1,20}$/).describe("The provider's id for the person: GitHub's numeric user id (gh api users/<login> --jq .id), never the login, which can change hands"),
  login: z.string().optional().describe('Their login there, for display'),
});
const listActors = args({
  owner: z.string().optional().describe("Only this account's agents"),
  archived: z.boolean().optional().describe('Also list archived actors, and agents of an archived account, each with archived: true or false'),
  ...paging,
});
const openSession = args({
  actor: z.string(),
  role: z.string().optional().describe(OLDER_ARGUMENT('a session\'s role, which konnect no longer has')),
  team: z.string().optional().describe('The team the session works in. Defaults to the one team the actor can reach.'),
});
const endSession = args({
  token: z.string().optional().describe('The bearer token the session opened with'),
  session: z.string().optional().describe("The session's key, as whoami gives it: the sha256 of its token, base64url"),
  actor: z.string().optional().describe('The actor whose open sessions to end: an agent\'s one, or every one a person holds, one on each machine'),
});
const addOrganization = args({ id: z.string(), name: z.string().optional() });
const addMember = args({ org: z.string(), user: z.string(), role: z.enum(ORG_ROLES).optional().describe('owner administers every team the organization owns. Defaults to member.') });
const removeMember = args({ org: z.string(), user: z.string() });
const removeOrgTeamMember = args({ org_team: z.string().describe('The org team: <org>/<name>'), user: z.string() });
const addOrgTeam = args({ org: z.string(), name: z.string(), parent: z.string().optional().describe('An org team of the same organization to nest this one under; its members inherit the parent\'s access') });
const addOrgTeamMember = args({ org_team: z.string().describe('The org team: <org>/<name>'), user: z.string() });
const addTeam = args({
  name: z.string().describe('The short name, unique across all of Konjir: lowercase letters, digits and -'),
  owner: z.string().describe('The account that owns it: a person or an organization'),
  title: z.string().optional(),
  visibility: z.enum(VISIBILITIES).optional().describe('Defaults to private'),
  base: z.enum(ACCESS_LEVELS).optional().describe('An organization\'s team: what every member of the organization holds'),
});
const listTeams = args({
  owner: z.string().optional(),
  archived: z.boolean().optional().describe('Also list archived teams, and those of an archived account, each with archived: true or false'),
  ...paging,
});
const archiveTarget = args({
  team: z.string().optional().describe('A team, by its name'),
  organization: z.string().optional().describe('An organization: its teams and its agents go with it'),
  actor: z.string().optional().describe("A person or an agent: a person's agents go with them; the teams a person owns stay live"),
});
const grant = args({
  team: z.string(),
  to: z.string().describe('A person, an agent, or an org team as <org>/<team>'),
  level: z.enum(ACCESS_LEVELS),
  layers: z.array(z.string()).optional().describe(OLDER_ARGUMENT('the layers a write grant covered, which konnect no longer has')),
});
const revoke = args({ team: z.string(), to: z.string() });
const access = args({ actor: z.string(), team: z.string() });
const auditLog = args({
  team: z.string().optional().describe("Only this team's changes: its grants and its outbox jobs"),
  subject: z.string().optional().describe('Only changes to this grantee, person or job'),
  limit: z.number().int().min(1).max(500).optional().describe('At most this many, newest first; 100 by default'),
  before: z.number().int().min(1).optional().describe('Only events older than this one: the id of the last event of the previous page, to page back'),
});
const adminPerson = args({ actor: z.string().describe('The person, by their actor id (a GitHub sign-up is named after their login, e.g. icedlee337)') });
const outbox = args({
  state: z.enum(OUTBOX_STATES).optional().describe('Only jobs in this state: dead ones wait for an admin to retry them'),
  team: z.string().optional().describe('Only jobs of this team'),
  retry: z.string().optional().describe('The id of a dead job, or one waiting out its backoff, to run again now'),
  ...paging,
});

/** What archive and unarchive name: exactly one of a team, an organization or an actor. */
function oneTarget(a: { team?: string; organization?: string; actor?: string }): ArchiveTarget {
  const given = (['team', 'organization', 'actor'] as const).filter((k) => a[k] !== undefined);
  if (given.length !== 1) throw new Error('name exactly one of team, organization or actor');
  const k = given[0];
  return { [k]: a[k]! } as ArchiveTarget;
}

/** Whether this server's break-glass admin token is enabled: without it, the last live Konjir admin stays one (W2.22). */
const breakGlassOn = (options: ServerOptions) => !!options.adminToken;

/** Admin verbs: for a Konjir admin's own session or the break-glass token; the scope guard refuses every other session. */
const setSetting = args({
  key: z.string().describe('The setting, as konjir_admin_settings names it'),
  value: z.unknown().describe('Its new value, as JSON (a number, a list of strings…); null restores its default'),
});

@Injectable()
export class AdminTools {
  constructor(
    @Inject(KONNECT) private readonly konnect: Konnect,
    @Inject(SERVER_OPTIONS) private readonly options: ServerOptions,
  ) {}

  @McpTool({
    name: 'konjir_admin_make_admin',
    description: "Admin: make a person a Konjir admin (D69), who then runs the admin verbs from their own GitHub sign-in instead of the break-glass token. Never an agent. Recorded in the audit log as admin.granted, by you.",
    schema: adminPerson,
  })
  @AdminOnly()
  async makeAdmin({ actor }: z.infer<typeof adminPerson>, context?: McpToolContext) {
    try {
      const made = await this.konnect.makeAdmin(actor, admin(context));
      return ok({ actor, admin: true, ...(made ? {} : { already: true }) });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_remove_admin',
    description: "Admin: a person is no longer a Konjir admin; any session of theirs stops running admin verbs at once. Refused for the last live admin while this server's break-glass token is disabled. Recorded in the audit log as admin.revoked, by you.",
    schema: adminPerson,
  })
  @AdminOnly()
  async removeAdmin({ actor }: z.infer<typeof adminPerson>, context?: McpToolContext) {
    try {
      if (!(await this.konnect.removeAdmin(actor, { ...admin(context), breakGlass: breakGlassOn(this.options) }))) throw new Error(`${actor} is not a Konjir admin`);
      return ok({ actor, admin: false });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_settings',
    description: "Admin: this installation's settings, which its modules define (artifacts.max_version_bytes, artifacts.script_sources…): each with what it is, its value, its default, and when it was set (who set it is in the audit log, setting.changed).",
    schema: args({}),
  })
  @AdminOnly()
  async settings(_a: object, context?: McpToolContext) {
    try {
      admin(context);
      return ok({ settings: await this.konnect.settings.list() });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_set_setting',
    description: "Admin: set one of this installation's settings (konjir_admin_settings lists them) to a JSON value, checked as its key says; null restores its default. It applies on every server within seconds. Recorded in the audit log as setting.changed, by you, with the value before and after.",
    schema: setSetting,
  })
  @AdminOnly()
  async setSetting({ key, value }: z.infer<typeof setSetting>, context?: McpToolContext) {
    try {
      const { by } = admin(context);
      const out = await this.konnect.settings.set(key, value ?? null);
      await this.konnect.recordAudit(by, 'setting.changed', { subject: key, detail: { value: out.value, was: out.was } });
      return ok(out);
    } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_list_admins', description: "Admin: Konjir's admins, each with who made them one and when, whether they are archived, and whether they can sign in (signs_in: a linked GitHub identity, without which they can never open a session that runs the admin verbs); and whether this server's break-glass token is enabled.", schema: args({}) })
  @AdminOnly()
  async listAdmins() {
    try { return ok({ admins: await this.konnect.admins(), break_glass: breakGlassOn(this.options) }); } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_add_actor',
    description: 'Admin: register a person, or with owner=<account> an agent that a person or an organization owns. Each agent is an actor of its own, with its own sessions and authorship.',
    schema: addActor,
  })
  @AdminOnly()
  async addActor({ id, name, owner }: z.infer<typeof addActor>, context?: McpToolContext) {
    try {
      await this.konnect.addActor(id, { name, owner, ...admin(context) });
      return ok({ actor: id, kind: owner === undefined ? 'person' : 'agent', owner: owner ?? null });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_link_identity',
    description: "Admin: link an existing person to their identity at an identity provider (D55), so that signing in with it reaches them instead of signing up someone new. konnect never matches a person by name. Refused if the identity is linked to someone else, or the person already has one there.",
    schema: linkIdentity,
  })
  @AdminOnly()
  async linkIdentity({ actor, provider, subject, login }: z.infer<typeof linkIdentity>, context?: McpToolContext) {
    try {
      await this.konnect.linkIdentity(actor, { provider, subject, login }, admin(context));
      return ok({ actor, identities: await this.konnect.identities(actor) });
    } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_list_actors', description: `Admin: list actors, each with its kind and owner; owner=<account> lists that account's agents. By id.${PAGED}`, schema: listActors })
  @AdminOnly()
  async listActors({ owner, archived, cursor, limit }: z.infer<typeof listActors>) {
    try {
      const { items, next } = await this.konnect.actorsPage({ owner, archived }, { cursor, limit });
      return ok({ actors: items, next });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_open_session',
    description: 'Admin: open a session for an actor in one team. Returns the bearer token the agent connects with, and when it expires: 30 days after it opens, by default (W2.22); an expired token is refused like an ended one. The actor must have access to the team; an agent holds its own grant there, never more than its owner.',
    schema: openSession,
  })
  @AdminOnly()
  async openSession({ actor, team }: z.infer<typeof openSession>, context?: McpToolContext) {
    try {
      const token = await this.konnect.openSession(actor, { team, ...admin(context) });
      // The only time the token is shown: konnect stores only its hash (P1). It expires (W2.22).
      const expires = (await this.konnect.liveSession(token))?.expiresAt;
      return ok({ token, session: sessionKey(token), actor, team: await this.konnect.sessionTeam(token), expires_at: expires ? expires.toISOString() : null });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_end_session',
    description: "Admin: end a session, revoking its token. Name it by exactly one of token (kjs_…), session (its 43-character key, as whoami and admin_open_session give it) or actor (every open session it holds: an agent holds one, a person one on each machine they sign in through, D103). Returns the ended session's key (by actor, the first, with all of them in sessions); an error if no open session matched, so a mistyped revoke never passes for one that worked.",
    schema: endSession,
  })
  @AdminOnly()
  async endSession({ token, session, actor }: z.infer<typeof endSession>, context?: McpToolContext) {
    try {
      if ([token, session, actor].filter((x) => x !== undefined).length !== 1) throw new Error('name the session by exactly one of token, session or actor');
      // Each argument in its own form, so a token passed as a key (or the reverse) is refused, not looked up and missed.
      if (token !== undefined && !token.startsWith('kjs_')) {
        throw new Error(SESSION_KEY.test(token) ? "that is a session's key, not a token; pass it as session=" : 'that is not a session token, which starts kjs_');
      }
      if (session !== undefined && !SESSION_KEY.test(session)) {
        throw new Error(session.startsWith('kjs_') ? 'that is a token, not a session key; pass it as token=' : "that is not a session key, which is 43 base64url characters (whoami's session)");
      }
      const ended = await this.konnect.endSessions(token ?? (session !== undefined ? { key: session } : { actor: actor! }), admin(context));
      if (!ended.length) {
        throw new Error(actor !== undefined ? `${actor} has no open session` : 'no open session matched; it has already ended, or never existed');
      }
      return ok({ ended: ended[0], ...(actor !== undefined ? { sessions: ended } : {}) });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_outbox',
    description: `Admin: the outbox (REV3): the work commits and verdicts still owe, each job with its subject, attempts and last error; team=<name> for one team\'s. A rebase job (D43) is a variant to rebase onto its parent\'s latest version, queued by the parent version named in after; it rebases whatever the variant has live when it runs. A job that fails ten times is dead, and it, and any later cascade of its node, waits until retry=<id> runs it again. Oldest first.${PAGED}`,
    schema: outbox,
  })
  @AdminOnly()
  async outbox({ state, team, retry, cursor, limit }: z.infer<typeof outbox>, context?: McpToolContext) {
    try {
      if (retry !== undefined && !(await this.konnect.retryOutboxJob(retry, admin(context)))) throw new TenancyError(`no job ${retry} to retry: it is done, or a live process is running it`);
      const { items, next } = await this.konnect.outboxPage({ state, team }, { cursor, limit });
      return ok({ ...(retry !== undefined ? { retried: retry } : {}), jobs: items, next });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_audit',
    description: "Admin: the audit log (W2.20), newest first, a page at a time (next_before, when given, is the before for the next page): each change that leaves no row of its own to say who made it, with who made it and when. A grant made, changed or removed (grant.set, grant.removed), a person added to or removed from an organization or a team (member.set, member.removed, team_member.added, team_member.removed), an outbox job retried (outbox.retried), a person made or no longer a Konjir admin (admin.granted, admin.revoked), and each admin verb the break-glass token ran (break_glass.used, its subject the verb). Past rows may also say admin.elevated or admin.lowered, which nothing writes now. by is an actor, or admin for the break-glass token. Everything else konnect writes names who made it on its own row: a node's created_by, a session's opened_by and ended_by, a version's actor and submitted_by, an archive's done_by.",
    schema: auditLog,
  })
  @AdminOnly()
  async audit({ team, subject, limit, before }: z.infer<typeof auditLog>) {
    try {
      const events = await this.konnect.auditLog({ team, subject, limit, before });
      // A full page may have more behind it: pass its last id as before.
      return ok({ events, ...(events.length === (limit ?? 100) ? { next_before: events[events.length - 1].id } : {}) });
    } catch (e) { return fail(e); }
  }

}

/** Admin verbs for accounts, teams, org teams and grants (W1.3; TEN1–TEN11): for a Konjir admin's own session or the break-glass token. */
@Injectable()
export class TenancyTools {
  constructor(
    @Inject(KONNECT) private readonly konnect: Konnect,
    @Inject(SERVER_OPTIONS) private readonly options: ServerOptions,
  ) {}

  @McpTool({ name: 'konjir_admin_add_organization', description: 'Admin: register an organization, an account that owns teams and agents and has members and org teams.', schema: addOrganization })
  @AdminOnly()
  async addOrganization({ id, name }: z.infer<typeof addOrganization>, context?: McpToolContext) {
    try { await this.konnect.addOrganization(id, { name, ...admin(context) }); return ok({ organization: id }); } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_add_member', description: "Admin: add a person to an organization, or change their role in it (member or owner).", schema: addMember })
  @AdminOnly()
  async addMember({ org, user, role }: z.infer<typeof addMember>, context?: McpToolContext) {
    try { const { ended } = await this.konnect.addMember(org, user, role, admin(context)); return ok({ org, user, role: role ?? 'member', ended_sessions: ended }); } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_remove_member', description: "Admin: remove a person from an organization and its org teams. Their sessions, and their agents', narrow, and any that can no longer reach their team end.", schema: removeMember })
  @AdminOnly()
  async removeMember({ org, user }: z.infer<typeof removeMember>, context?: McpToolContext) {
    try { const { ended } = await this.konnect.removeMember(org, user, admin(context)); return ok({ org, removed: user, ended_sessions: ended }); } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_add_org_team', description: "Admin: create an org team, a group of an organization's members that a grant can name, optionally under a parent org team. An org team holds nothing itself; it is granted access to the organization's teams.", schema: addOrgTeam })
  @AdminOnly()
  async addOrgTeam({ org, name, parent }: z.infer<typeof addOrgTeam>, context?: McpToolContext) {
    try { return ok({ org_team: await this.konnect.addOrgTeam(org, name, { parent, ...admin(context) }) }); } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_add_org_team_member', description: "Admin: add a member of the org team's organization to the org team.", schema: addOrgTeamMember })
  @AdminOnly()
  async addOrgTeamMember({ org_team, user }: z.infer<typeof addOrgTeamMember>, context?: McpToolContext) {
    try { await this.konnect.addOrgTeamMember(org_team, user, admin(context)); return ok({ org_team, user }); } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_remove_org_team_member', description: "Admin: remove a person from an org team. Their sessions, and their agents', narrow, and any that can no longer reach their team end.", schema: removeOrgTeamMember })
  @AdminOnly()
  async removeOrgTeamMember({ org_team, user }: z.infer<typeof removeOrgTeamMember>, context?: McpToolContext) {
    try { const { ended } = await this.konnect.removeOrgTeamMember(org_team, user, admin(context)); return ok({ org_team, removed: user, ended_sessions: ended }); } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_add_team', description: 'Admin: create a team owned by a person or an organization. Its name is unique across all of Konjir.', schema: addTeam })
  @AdminOnly()
  async addTeam({ name, owner, title, visibility, base }: z.infer<typeof addTeam>, context?: McpToolContext) {
    try {
      await this.konnect.createTeam(name, { owner, title, visibility, base, ...admin(context) });
      return ok({ team: name, owner, visibility: visibility ?? 'private', base: base ?? null });
    } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_list_teams', description: `Admin: list teams, or with owner=<account> that account's. Archived teams are left out unless archived=true. By name.${PAGED}`, schema: listTeams })
  @AdminOnly()
  async listTeams({ owner, archived, cursor, limit }: z.infer<typeof listTeams>) {
    try {
      const { items, next } = await this.konnect.teamsPage({ owner, archived }, { cursor, limit });
      return ok({ teams: items, next });
    } catch (e) { return fail(e); }
  }

  /** konjir_admin_add_team and konjir_admin_list_teams by their names before 0070, for an admin's older client: the list as `kolabs` too. */
  @McpTool({ name: 'konjir_admin_add_kolab', description: OLDER_NAME('konjir_admin_add_team'), schema: addTeam })
  @AdminOnly()
  async addKolab(a: z.infer<typeof addTeam>, context?: McpToolContext) {
    return this.addTeam(a, context);
  }

  @McpTool({ name: 'konjir_admin_list_kolabs', description: OLDER_NAME('konjir_admin_list_teams'), schema: listTeams })
  @AdminOnly()
  async listKolabs(a: z.infer<typeof listTeams>) {
    try {
      const { items, next } = await this.konnect.teamsPage({ owner: a.owner, archived: a.archived }, { cursor: a.cursor, limit: a.limit });
      return ok({ teams: items, kolabs: items, next });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_archive',
    description: "Admin: archive a team, an organization or an actor, named by exactly one of team, organization or actor (D52). It disappears from listings and can't be used: its sessions end and their streams close, no session opens, and nothing in an archived team can change. Its data is kept, and its name stays reserved. An organization's teams and agents, and a person's agents, are archived with it; a person's own teams stay live for their other members. Nothing is deleted; admin_unarchive restores it.",
    schema: archiveTarget,
  })
  @AdminOnly()
  async archive(a: z.infer<typeof archiveTarget>, context?: McpToolContext) {
    try {
      const { archived, teams, agents, ended } = await this.konnect.archive(oneTarget(a), { ...admin(context), breakGlass: breakGlassOn(this.options) });
      return ok({ archived, with_teams: teams, with_kolabs: teams, with_agents: agents, ended_sessions: ended });   // with_kolabs: its name before 0070
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_unarchive',
    description: "Admin: unarchive a team, an organization or an actor, named by exactly one of team, organization or actor (D52). It is restored as it was, with its grants and memberships, and so is what was archived with it; sessions that ended stay ended. A team or agent archived with its owner comes back by unarchiving the owner.",
    schema: archiveTarget,
  })
  @AdminOnly()
  async unarchive(a: z.infer<typeof archiveTarget>, context?: McpToolContext) {
    try {
      const { unarchived, teams, agents } = await this.konnect.unarchive(oneTarget(a), admin(context));
      return ok({ unarchived, with_teams: teams, with_kolabs: teams, with_agents: agents });
    } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_admin_grant',
    description: "Admin: grant a person, an agent or an org team (<org>/<team>) access to a team: read, triage, write, maintain or admin, replacing any grant it had there. An agent can't be granted more than its owner holds. A lower grant narrows the grantee's sessions, and ends any that can no longer reach the team.",
    schema: grant,
  })
  @AdminOnly()
  async grant({ team, to, level }: z.infer<typeof grant>, context?: McpToolContext) {
    try {
      const { ended } = await this.konnect.grant(team, to, level, admin(context));
      return ok({ team, to, level, ended_sessions: ended });
    } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_revoke', description: "Admin: remove a grant. Sessions it covered narrow, and any that can no longer reach the team end.", schema: revoke })
  @AdminOnly()
  async revoke({ team, to }: z.infer<typeof revoke>, context?: McpToolContext) {
    try { const { ended } = await this.konnect.revoke(team, to, admin(context)); return ok({ team, revoked: to, ended_sessions: ended }); } catch (e) { return fail(e); }
  }

  @McpTool({ name: 'konjir_admin_access', description: "Admin: an actor's access to a team: its level. An agent's is its own grant, cut down to its owner's.", schema: access })
  @AdminOnly()
  async access({ actor, team }: z.infer<typeof access>) {
    try { await this.konnect.actor(actor); return ok({ actor, team, ...(await this.konnect.access(actor, team)) }); } catch (e) { return fail(e); }
  }
}
