import { describe, expect, test } from 'vitest';
import { blockerLine, deletedSummary, refusalOf, teamRefusal } from '../src/lib/account.ts';

describe('a refusal, for a person to read', () => {
  // As the server's fail() words a tool's error: its kind first, and what an agent should do next last.
  const taken = 'TenancyError: the team name jos is taken, by a team you are a member of: join it instead of creating it. This sign-in only creates a new team, and names are unique across Konjir. The name jos-jo is free. Read the message and adjust the request.';

  test('the error\'s kind and what konnect adds for an agent are left out', () => {
    expect(refusalOf(new Error('TenancyError: you are a Konjir admin: another admin must revoke that first, so Konjir is never left without the admins it needs. Read the message and adjust the request.')))
      .toBe('You are a Konjir admin: another admin must revoke that first, so Konjir is never left without the admins it needs.');
    expect(refusalOf(new Error('TenancyError: you made 3 teams in the last 10 minutes; wait a while before making another. Read the message and adjust the request.')))
      .toBe('You made 3 teams in the last 10 minutes; wait a while before making another.');
    // The hints the server adds after a limit's refusal and an access one's go the same way.
    expect(refusalOf(new Error('LimitError: that is too long. Nothing was written. Read the message and adjust the request; do not retry unchanged.'))).toBe('That is too long.');
    expect(refusalOf(new Error('AccessError: ida is archived, so its account can\'t be deleted here. Your access to this team does not allow it. Access is granted by an admin of the team; do not retry unchanged.')))
      .toBe('Ida is archived, so its account can\'t be deleted here.');
    expect(refusalOf(new Error('Failed to fetch'))).toBe('Failed to fetch');
  });

  test('a team name that is taken is said plainly, with the free name konnect suggests; any other refusal is konnect\'s own', () => {
    expect(teamRefusal(new Error(taken))).toStrictEqual({ text: 'jos is taken, by a team you are already in: no two teams here share a name.', suggest: 'jos-jo' });
    // Someone else's team, as the engine's teamPlan words it for a sign-in that only creates: with a free name, and with none left to suggest.
    expect(teamRefusal(new Error('TenancyError: the team name hub is taken. This sign-in only creates a new team, and names are unique across Konjir. The name hub-jo is free. Read the message and adjust the request.')))
      .toStrictEqual({ text: 'hub is taken: no two teams here share a name.', suggest: 'hub-jo' });
    expect(teamRefusal(new Error('TenancyError: the team name hub is taken. This sign-in only creates a new team, and names are unique across Konjir. Choose another name. Read the message and adjust the request.')))
      .toStrictEqual({ text: 'hub is taken: no two teams here share a name.' });
    expect(teamRefusal(new Error('TenancyError: the team name konjir-x is reserved for Konjir\'s own teams: choose another. Read the message and adjust the request.')))
      .toStrictEqual({ text: 'The team name konjir-x is reserved for Konjir\'s own teams: choose another.' });
    // At the most teams a person may own, konnect advises a sign-in, which could choose one of them: not this screen.
    expect(teamRefusal(new Error('TenancyError: you own 20 teams, the most a person may own here (20), so a new team design can\'t be made: choose one you have. Read the message and adjust the request.')))
      .toStrictEqual({ text: 'You own 20 teams, the most a person may own here (20), so a new team design can\'t be made.' });
  });
});

describe('Delete account\'s words', () => {
  test('a team with other people in it leads to its people, and names the command that archives it; an organization is a Konjir admin\'s to change', () => {
    // Each `why` as the engine's blockerWhy words it.
    expect(blockerLine({ name: 'nook', kind: 'team', reason: 'members', why: 'team nook is yours and has 1 other member: archive it (konjir_archive_team), which you can do with them in it, or remove them (konjir_remove_member)' })).toStrictEqual({
      text: 'nook is your team, and other people are in it. Remove them first, or archive the team from a terminal: konnect team archive nook',
      link: { href: '/nook/members', label: 'People in nook' },
    });
    // A team of an organization they alone own says whose it is: who else is in it may be there through the organization, whom People can't remove.
    expect(blockerLine({ name: 'lab', kind: 'team', reason: 'members', why: 'team lab, of organization acme, which you alone own, has 2 other members: archive it (konjir_archive_team), which you can do with them in it, or remove them (konjir_remove_member)' })).toStrictEqual({
      text: 'lab is a team of the organization acme, which you alone own, and other people are in it. Remove them first, or archive the team from a terminal: konnect team archive lab',
      link: { href: '/lab/members', label: 'People in lab' },
    });
    expect(blockerLine({ name: 'acme', kind: 'organization', reason: 'organization', why: '' })).toStrictEqual({
      text: 'You are the only owner of the organization acme, which has other members. Ask a Konjir admin to make one of them an owner, or to remove them.',
    });
    expect(blockerLine({ name: 'acme', kind: 'organization', reason: 'agents', why: '' })).toStrictEqual({
      text: 'The organization acme, which you alone own, still owns agents. Ask a Konjir admin to archive them.',
    });
  });

  test('what a deletion did is said in whole sentences, each only when there was some', () => {
    expect(deletedSummary({ left: ['hub', 'ops'], erased: ['nook'], agents: 3 })).toBe('You left 2 teams. 1 team only you were in was erased. 3 agents were removed.');
    expect(deletedSummary({ left: ['hub'], erased: ['a', 'b'], agents: 1 })).toBe('You left 1 team. 2 teams only you were in were erased. 1 agent was removed.');
    expect(deletedSummary({ left: [], erased: [], agents: 0 })).toBe('');
  });
});
