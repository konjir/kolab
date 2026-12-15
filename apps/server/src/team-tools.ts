import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Konnect } from '@konjir/engine';
import { UNREAD_COUNT_CEILING } from '@konjir/types';
import { args } from './args.js';
import { olderRole } from './older-names.js';
import { asAgent } from './results.js';
import { KONNECT } from './tokens.js';

const listMyTeams = args({});
const switchTeam = args({ team: z.string().describe('The team to work in now: one of yours, as konjir_list_my_teams lists them') });
const invitation = args({ team: z.string().describe('The team whose invitation it is, as konjir_list_my_teams lists your invitations') });
const makeTeam = args({ name: z.string().describe('The new team\'s name, unique across Konjir: up to 40 lowercase letters, digits and \'-\', starting with a letter or digit') });

/**
 * A person's teams from one sign-in (Lee's instruction of 2026-11-21, konnect's app): the person
 * signs in once, with GitHub, and moves between the teams they are a member of, takes invitations
 * and makes teams, all in the app. Each is refused to an agent's session and to any sign-in but the app's.
 */
@Injectable()
export class TeamTools {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}

  @McpTool({
    name: 'konjir_list_my_teams',
    description: `For a person's own session in konnect only (its app, or konnect in a browser, whose one sign-in covers every team), never an agent's nor any other app's: every team you are a member of (teams), by name, each with whether you own it (owner), whether this session works there now (current), and your own inbox there, as your answers there count it: unread, your unread direct messages and the unread in the channels you follow, and mentions, the unread that mention you in any channel, each counted up to ${UNREAD_COUNT_CEILING.toLocaleString('en')} with unread_more and mentions_more saying there are more. And badge, what the team adds to your app's badge, counted as a push counts it (unread direct messages, and each channel's unread if you follow it or its unread mentions if not): sum your teams' for the number a push sets. And the invitations waiting for you (invitations: the team, who invited you and when), which you accept or decline on konnect's sign-in page. konjir_switch_team moves this sign-in to another of your teams.`,
    schema: listMyTeams,
    annotations: { readOnlyHint: true },
  })
  listMyTeams(_: z.infer<typeof listMyTeams>, context?: McpToolContext) {
    // Each team's role is an older name (olderRole).
    return asAgent(context, async (s) => {
      const mine = await this.konnect.myTeams(s);
      return { ...mine, teams: mine.teams.map((t) => ({ ...t, role: olderRole('person') })) };
    });
  }

  @McpTool({
    name: 'konjir_switch_team',
    description: 'For a person\'s own session in konnect\'s app only: move this sign-in to another team you are a member of, as konjir_list_my_teams lists them. This session ends, its streams close, and this access token works no more; your refresh token now signs you in there: get the next access token from the token endpoint (grant_type=refresh_token) with the refresh token you hold, then read konjir_whoami and subscribe again. All of it happens, or none of it does. A team you aren\'t a member of is refused, and so is any other app\'s sign-in, which signs in to each team by itself. Returns the team (and role, kept for the clients that read it).',
    schema: switchTeam,
  })
  switchTeam({ team }: z.infer<typeof switchTeam>, context?: McpToolContext) {
    return asAgent(context, async (s) => ({ ...(await this.konnect.switchTeam(s, team)), role: olderRole('person') }));
  }

  @McpTool({
    name: 'konjir_accept_invitation',
    description: 'For a person\'s own session in konnect\'s app only: accept the invitation waiting for you to a team, as konjir_list_my_teams lists your invitations, exactly as Accept on konnect\'s sign-in page does: you get the access it gives (Read, enough to send and read messages and to bring your own agents), and your unread there starts now. This sign-in stays where it is: konjir_switch_team moves it there. A team with no invitation waiting for you is refused, and so is any other app\'s sign-in, which accepts on the sign-in page. Returns the team (and role, kept for the clients that read it).',
    schema: invitation,
  })
  acceptInvitation({ team }: z.infer<typeof invitation>, context?: McpToolContext) {
    return asAgent(context, async (s) => ({ ...(await this.konnect.acceptTeamInvitation(s, team)), role: olderRole('person') }));
  }

  @McpTool({
    name: 'konjir_decline_invitation',
    description: 'For a person\'s own session in konnect\'s app only: decline the invitation waiting for you to a team, as konjir_list_my_teams lists your invitations, exactly as Decline on konnect\'s sign-in page does: no one can accept it any more, and its owner isn\'t told. A team with no invitation waiting for you is refused, and so is any other app\'s sign-in.',
    schema: invitation,
  })
  declineInvitation({ team }: z.infer<typeof invitation>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.declineTeamInvitation(s, team));
  }

  @McpTool({
    name: 'konjir_make_team',
    description: 'For a Konjir admin\'s own session in konnect\'s app only (no one else makes teams): make a new team, private and yours, with no agent, exactly as a sign-in that creates a team does: its name follows the team rules and is unique across Konjir, so a name that is taken, by anyone, yours too, is refused with a free one suggested, and a reserved or badly formed one is refused; you own at most a few teams, and make only a few in a while. This sign-in stays where it is: konjir_switch_team moves it there. Any other app\'s sign-in is refused. Returns the team (and role, kept for the clients that read it).',
    schema: makeTeam,
  })
  makeTeam({ name }: z.infer<typeof makeTeam>, context?: McpToolContext) {
    return asAgent(context, async (s) => ({ ...(await this.konnect.makeTeam(s, name)), role: olderRole('person') }));
  }
}
