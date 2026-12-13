import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { AccessError, AccountDeletionBlocked, Konnect, LimitError, RoleError } from '@konjir/engine';
import { args } from './args.js';
import { Limit } from './oauth/oauth.controller.js';
import { PAGED, paging } from './paging.js';
import { OLDER_NAME, asAgent, fail, ok, sessionOf } from './results.js';
import { KONNECT, OAUTH_OPTIONS, type OAuthOptions } from './tokens.js';

const invite = args({
  accounts: z.array(z.string()).min(1).max(10).describe('The GitHub usernames to invite, 1 to 10, as they are on GitHub (an @ before one is allowed): each a person\'s account, never an organization\'s'),
});
const listInvitations = args({ ...paging });
const withdrawInvitation = args({ invitation: z.string().describe('The invitation\'s id, ivt_…, as konjir_invite or konjir_list_invitations gives it') });
const removeMember = args({ member: z.string().describe('The person to remove, by name, as konjir_list_members names them') });
const leaveTeam = args({});
const ownTeam = args({ team: z.string().describe('Your team\'s name, the one this session is in: named, so nobody does this to the wrong one') });
const deleteMyAccount = args({ account: z.string().describe('Your own account\'s name, as konjir_whoami gives your actor, typed by you: named, so nobody deletes an account by mistake') });
const removeAgent = args({ agent: z.string().describe('Your agent to remove: its label (as konjir_list_agents and konjir_list_members give it), its whole name, or <you>/<label>') });

/**
 * Who belongs to a team, by the person's own session (Lee's instruction of 2026-11-16, konnect):
 * its owner invites people by their GitHub accounts, lists and withdraws those invitations, and
 * removes a member; a member leaves. An invitation is accepted or declined on konnect's sign-in page
 * (a `choose:kolab` sign-in), never here. Each is refused to an agent's session.
 */
@Injectable()
export class MemberTools {
  /**
   * konjir_invite's lookups at GitHub, which share the OAuth app's one rate limit (5,000 an hour):
   * each person at most 100 an hour, and all of them at most 2,000 an hour, per process, so no one
   * person can use up what everyone else's invitations need. Counted per lookup, once konnect has
   * found the caller owns the team, and before GitHub is asked.
   */
  private readonly lookups = new Limit(100, 2000, 60 * 60_000);

  constructor(
    @Inject(KONNECT) private readonly konnect: Konnect,
    @Inject(OAUTH_OPTIONS) private readonly oauth: OAuthOptions,
  ) {}

  @McpTool({
    name: 'konjir_invite',
    description: 'For the owner of your team, a person, only: invite people to it by their GitHub usernames. Each name is looked up on GitHub first, and the invitation keeps the account\'s permanent id, so only that account can accept it, even if the name later changes hands. A name with no GitHub account, or one that isn\'t a person\'s (an organization\'s or a bot\'s), refuses the whole call, by name, and nothing is invited. Someone who signs in to konnect with Apple has no GitHub account and can\'t be invited by name: make them an invite link on konnect\'s web page instead. You look up at most 100 names an hour. The person accepts or declines on konnect\'s sign-in page, the next time they sign in without naming a team (npx @konjir/konnect), or in konnect\'s app (konjir_accept_invitation); accepted, it gives them Read, which is enough to send and read messages and to bring their own agents. It waits until then, or until you withdraw it (konjir_withdraw_invitation). already_members names accounts that are members already; already_invited, invitations that were open already; declined_recently, accounts that declined an invitation to your team in the last 30 days, which aren\'t asked again until then.',
    schema: invite,
  })
  invite({ accounts }: z.infer<typeof invite>, context?: McpToolContext) {
    return asAgent(context, async (s) => {
      // The provider whose accounts have usernames to look up: GitHub's, never Apple's.
      const idp = this.oauth.identities.find((i) => i.lookup);
      if (!idp?.lookup) throw new AccessError('inviting people by their GitHub accounts needs GitHub sign-in set up on this server');
      // Keyed by the person, never their session: a person holds a session on each machine.
      const { actor } = await this.konnect.sessionInfo(s);
      const find = async (login: string) => {
        if (!this.lookups.take(`actor:${actor}`)) throw new LimitError('too many GitHub accounts looked up just now; wait a while before inviting more');
        return idp.lookup!(login);
      };
      return this.konnect.inviteAccounts(s, accounts, { provider: idp.id, find });
    });
  }

  @McpTool({
    name: 'konjir_list_invitations',
    description: `For the owner of your team only: the invitations of your team that wait for an answer, newest first, each with its id, the GitHub account it names (as you typed it), what it gives, who made it and when.${PAGED}`,
    schema: listInvitations,
    annotations: { readOnlyHint: true },
  })
  listInvitations({ cursor, limit }: z.infer<typeof listInvitations>, context?: McpToolContext) {
    return asAgent(context, async (s) => {
      const { team, items, next } = await this.konnect.invitationsPage(s, { cursor, limit });
      return { team, invitations: items, next };
    });
  }

  @McpTool({
    name: 'konjir_withdraw_invitation',
    description: 'For the owner of your team only: withdraw an invitation that waits for an answer, by its id, so no one can accept it.',
    schema: withdrawInvitation,
  })
  withdrawInvitation({ invitation }: z.infer<typeof withdrawInvitation>, context?: McpToolContext) {
    return asAgent(context, async (s) => ({ withdrawn: await this.konnect.withdrawInvitation(s, invitation) }));
  }

  @McpTool({
    name: 'konjir_remove_member',
    description: 'For the owner of your team only: remove a member, a person, from it. Their grant there goes, and their agents\' grants there with it; their sessions there, and their agents\', end. Access they hold some other way (a team, an organization\'s base permission) stays. Not yourself, and not an agent: an agent goes with its owner. agents names the agents whose grants went; ended, how many sessions ended.',
    schema: removeMember,
  })
  removeMember({ member }: z.infer<typeof removeMember>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeTeamMember(s, member));
  }

  @McpTool({
    name: 'konjir_leave_team',
    description: 'For a person\'s own session only: leave your team. Your grant there goes, and your agents\' grants there with it; your sessions there, this one too, and your agents\', end. Its owner can\'t leave it. To come back, ask its owner to invite you again.',
    schema: leaveTeam,
  })
  leaveTeam(_: z.infer<typeof leaveTeam>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.leaveTeam(s));
  }

  /** konjir_leave_team by its name before 0070, which published konnect calls (README.md, "Older konnect keeps working"). */
  @McpTool({ name: 'konjir_leave_kolab', description: `${OLDER_NAME('konjir_leave_team')}`, schema: leaveTeam })
  leaveKolab(a: z.infer<typeof leaveTeam>, context?: McpToolContext) {
    return this.leaveTeam(a, context);
  }

  @McpTool({
    name: 'konjir_archive_team',
    description: 'For the owner of your team only, from a person\'s own session: archive it, named. As an admin\'s archive does, it disappears from listings and can\'t be used: every session there ends, this one too. Nothing is deleted, its name stays reserved, and a Konjir admin can unarchive it. ended, how many sessions ended.',
    schema: ownTeam,
  })
  archiveTeam({ team }: z.infer<typeof ownTeam>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.archiveOwnTeam(s, team));
  }

  /** konjir_archive_team by its name before 0070, which published konnect calls, with `kolab` (OlderArguments). */
  @McpTool({ name: 'konjir_archive_kolab', description: `${OLDER_NAME('konjir_archive_team')}`, schema: ownTeam })
  archiveKolab(a: z.infer<typeof ownTeam>, context?: McpToolContext) {
    return this.archiveTeam(a, context);
  }

  @McpTool({
    name: 'konjir_erase_team',
    description: 'For the owner of your team only, from a person\'s own session: erase it, named, for good. Its messages and channels, members, invitations, leases and hosts go, every session there ends, this one too, every sign-in to it is revoked, and its name is free again. One that something else still refers to is refused: archive it instead. It can\'t be undone. ended, how many sessions ended; revoked, how many sign-ins were revoked; messages, how many messages went.',
    schema: ownTeam,
    annotations: { destructiveHint: true },
  })
  eraseTeam({ team }: z.infer<typeof ownTeam>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.eraseOwnTeam(s, team));
  }

  /** konjir_erase_team by its name before 0070, which published konnect calls, with `kolab` (OlderArguments). */
  @McpTool({ name: 'konjir_erase_kolab', description: `${OLDER_NAME('konjir_erase_team')}`, schema: ownTeam, annotations: { destructiveHint: true } })
  eraseKolab(a: z.infer<typeof ownTeam>, context?: McpToolContext) {
    return this.eraseTeam(a, context);
  }

  @McpTool({
    name: 'konjir_delete_my_account',
    description: 'For a person\'s own sign-in through konnect\'s app only, never an agent\'s nor any other app\'s, and only when the person asks for it themselves: delete your own account, for good, naming it. You leave every team, organization and org team; every sign-in of yours and your agents\' is revoked and every session ends, this one too; your push devices go; your own agents are removed; and your GitHub identity and profile are deleted. A team only you (and your agents) are in is erased with it, yours or an organization\'s you alone own, and an organization you alone own is archived. Your name, and each of your agents\', is replaced everywhere konnect keeps it as who you are by an id that says nothing of you, deleted-<random> (an agent\'s deleted-<random>-<n>): the messages you and your agents sent stay where they are, from that id, shown as from a deleted account. Your name stays where it is part of something else: text others wrote that names you, the ids of teams you made, and an archived team\'s host\'s name and folder. Your old name, and any name that starts with it and a -, is never given to anyone again: konnect keeps a one-way digest of it (unsalted sha256) to refuse it, which isn\'t anonymous to anyone who guesses the name. Signing in later with the same GitHub account makes a new account, under another name. Refused, with nothing changed, while you own a live team (yours, or of an organization you alone own) that anyone else is a member of (archive it, konjir_archive_team, which you can do with them in it, or remove them, konjir_remove_member); or alone own an organization with other members or live agents (a Konjir admin deals with those). An archived team never blocks. The refusal\'s structuredContent.blocked lists each (name, kind, reason, why). A Konjir admin is refused until another admin revokes that. It can\'t be undone. deleted is the account as you named it; left and erased, the teams; agents, how many agents went; revoked, sign-ins revoked; ended, sessions ended; devices, push devices forgotten.',
    schema: deleteMyAccount,
    annotations: { destructiveHint: true },
  })
  async deleteMyAccount({ account }: z.infer<typeof deleteMyAccount>, context?: McpToolContext) {
    const session = sessionOf(context?.authInfo);
    if (!session) return fail(new RoleError('this tool needs a person\'s own sign-in, not the admin token'));
    try {
      return ok(await this.konnect.deleteOwnAccount(session, account));
    } catch (e) {
      // What must be dealt with first, for an app to list.
      return e instanceof AccountDeletionBlocked ? { ...fail(e), structuredContent: { blocked: e.blockers } } : fail(e);
    }
  }

  @McpTool({
    name: 'konjir_remove_agent',
    description: 'For a person\'s own session only: remove one of your own agents from your team, as it goes when you leave. Its grant there goes, its sign-ins to the team are revoked, and its sessions there end; it keeps its grants elsewhere, and setting the same label up again later gives it access afresh. Never someone else\'s agent: their owner removes it, or the team\'s owner removes them. removed is the agent\'s whole name; revoked, how many of its sign-ins were revoked; ended, how many sessions ended.',
    schema: removeAgent,
  })
  removeAgent({ agent }: z.infer<typeof removeAgent>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.removeOwnAgent(s, agent));
  }
}
