/**
 * New team's and Delete account's words (NewTeam.svelte, routes/delete-account): a refusal as a
 * person reads it, what keeps an account from being deleted, said as the app can act on it, and
 * what a deletion did. konnect words its refusals, and a blocker's own sentence (`why`), for
 * whoever calls its tools, an agent as a rule, so the screens say their own.
 */
import type { AccountDeleted, AccountDeletionBlocker } from '@konjir/types';
import { saidOf } from './agent-config.ts';
import { teamHref } from './routes.ts';

/** A refusal for a person to read (saidOf), without what konnect adds for an agent to do next. */
export function refusalOf(e: unknown): string {
  return saidOf(e)
    .replace(/\s*(?:Nothing was written\. )?Read the message and adjust the request(?:; do not retry unchanged)?\.$/, '')
    .replace(/\s*Your access to this team does not allow it\. Access is granted by an admin of the team; do not retry unchanged\.$/, '');
}

/**
 * Why a new team wasn't made. A name that is taken is said in the screen's own words, with the
 * free name konnect suggests, if it names one, for the screen to offer; anything else is
 * konnect's own refusal (refusalOf), less the advice it gives a sign-in that could choose a team.
 */
export function teamRefusal(e: unknown): { text: string; suggest?: string } {
  const said = refusalOf(e);
  const taken = /^The team name (\S+) is taken\b/.exec(said)?.[1];
  if (!taken) return { text: said.replace(/: choose one you have\.$/, '.') };
  const suggest = /\bThe name (\S+) is free\./.exec(said)?.[1];
  // Their own team's name, as after a Create whose answer was lost: said so, since it may be the one they just made.
  const theirs = /\bby a team you are a member of\b/.test(said);
  return { text: theirs ? `${taken} is taken, by a team you are already in: no two teams here share a name.` : `${taken} is taken: no two teams here share a name.`, ...(suggest ? { suggest } : {}) };
}

/**
 * One blocker as the screen lists it: what it is, and, where the app can deal with it, where. A
 * team's people are removed on its People screen; archiving it, which unblocks too and is the only
 * way when who else is in it came through an organization's team, is the CLI's to do, so its
 * command is named. Whose team it is (theirs, or an organization's they alone own) is read from
 * konnect's own sentence, which alone says.
 */
export interface BlockerLine { text: string; link?: { href: string; label: string } }

export function blockerLine(b: AccountDeletionBlocker): BlockerLine {
  if (b.kind === 'team') {
    const org = /^team \S+, of organization (\S+), which you alone own,/.exec(b.why)?.[1];
    const whose = org ? `${b.name} is a team of the organization ${org}, which you alone own` : `${b.name} is your team`;
    return {
      text: `${whose}, and other people are in it. Remove them first, or archive the team from a terminal: konnect team archive ${b.name}`,
      link: { href: teamHref(b.name, 'members'), label: `People in ${b.name}` },
    };
  }
  if (b.reason === 'agents') return { text: `The organization ${b.name}, which you alone own, still owns agents. Ask a Konjir admin to archive them.` };
  return { text: `You are the only owner of the organization ${b.name}, which has other members. Ask a Konjir admin to make one of them an owner, or to remove them.` };
}

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

/** "You left 2 teams. 1 team only you were in was erased. 3 agents were removed.": what a deletion did, each part only when there was some. */
export function deletedSummary(d: Pick<AccountDeleted, 'left' | 'erased' | 'agents'>): string {
  return [
    d.left.length ? `You left ${count(d.left.length, 'team')}.` : '',
    d.erased.length ? `${count(d.erased.length, 'team')} only you were in ${d.erased.length === 1 ? 'was' : 'were'} erased.` : '',
    d.agents ? `${count(d.agents, 'agent')} ${d.agents === 1 ? 'was' : 'were'} removed.` : '',
  ].filter(Boolean).join(' ');
}
