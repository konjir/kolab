import { describe, expect, test } from 'vitest';
import { agentConversationHref, conversationHref, dmAddressFor, isTeamName, memberHref, tabOf, teamHome, teamHref } from '#lib/routes.ts';
import { params } from '../src/params.ts';

const match = (name: keyof typeof params, value: string) => params[name]['~standard'].validate(value);

describe('konnect\'s addresses', () => {
  test('are the Expo app\'s: /<team>/…, a conversation at a message by ?message=', () => {
    expect(teamHome('hub')).toBe('/hub');
    expect(teamHref('hub', 'search', { q: 'deploy plan' })).toBe('/hub/search?q=deploy+plan');
    expect(conversationHref('hub', 'channel', 'general', { message: 'm42' })).toBe('/hub/c/channel/general?message=m42');
    // One of the person's agents' DMs is under the agent, wherever the address is made from.
    expect(conversationHref('hub', 'dm', 'bob-builder', { as: 'ann-ops', message: 'm1' })).toBe('/hub/agent/ann-ops/with/bob-builder?message=m1');
    expect(agentConversationHref('hub', 'ann-ops', 'bob builder')).toBe('/hub/agent/ann-ops/with/bob%20builder');
    expect(conversationHref('hub', 'channel', 'general', { as: 'ann-ops' })).toBe('/hub/c/channel/general');
    expect(memberHref('hub', 'bob-builder', 'agent')).toBe('/hub/agent/bob-builder');
    expect(memberHref('hub', 'bob', 'person')).toBe('/hub/profile/bob');
  });

  test('a message\'s address to give someone: a channel\'s is everyone\'s, a DM\'s names who shares it', () => {
    expect(conversationHref('hub', 'channel', 'general', { message: 'm42', and: 'ann' })).toBe('/hub/c/channel/general?message=m42');
    expect(conversationHref('hub', 'dm', 'bo', { message: 'm42', and: 'ann' })).toBe('/hub/c/dm/bo?message=m42&and=ann');
    expect(conversationHref('hub', 'dm', 'bo b', { and: 'a&n' })).toBe('/hub/c/dm/bo%20b?and=a%26n');
    expect(conversationHref('hub', 'dm', 'bo', { message: 'm42' })).toBe('/hub/c/dm/bo?message=m42');
  });

  test('a direct conversation, as whoever opens a link to it has it: their own, their agent\'s, or none of theirs', () => {
    const members = [
      { actor: 'ann', kind: 'person', owner: null }, { actor: 'bo', kind: 'person', owner: null }, { actor: 'cy', kind: 'person', owner: null },
      { actor: 'ann-kj', kind: 'agent', owner: 'ann' }, { actor: 'bo-builder', kind: 'agent', owner: 'bo' },
    ] as const;
    const of = (a: string, b: string, me: string | undefined, known = true) => dmAddressFor('hub', [a, b], 'm1', me, known ? members : undefined);
    // Either side's own conversation is with the other, whichever way the link names them, and needs no members to tell.
    expect(of('ann', 'bo', 'ann', false)).toBe('/hub/c/dm/bo?message=m1');
    expect(of('ann', 'bo', 'bo', false)).toBe('/hub/c/dm/ann?message=m1');
    expect(of('bo', 'ann', 'bo')).toBe('/hub/c/dm/ann?message=m1');
    // An agent's owner reads it under the agent, whichever side the agent is.
    expect(of('bo', 'ann-kj', 'ann')).toBe('/hub/agent/ann-kj/with/bo?message=m1');
    expect(of('ann-kj', 'bo', 'ann')).toBe('/hub/agent/ann-kj/with/bo?message=m1');
    expect(of('ann-kj', 'bo-builder', 'bo')).toBe('/hub/agent/bo-builder/with/ann-kj?message=m1');
    // Their own conversation with their agent is their own, not the agent's.
    expect(of('ann', 'ann-kj', 'ann')).toBe('/hub/c/dm/ann-kj?message=m1');
    // Anyone else has no such conversation; someone else's agent is not theirs.
    expect(of('ann', 'bo', 'cy')).toBeNull();
    expect(of('ann', 'bo-builder', 'cy')).toBeNull();
    // Not known until who they are is, and for an agent's the team's members.
    expect(of('ann', 'bo', undefined)).toBeUndefined();
    expect(of('bo', 'ann-kj', 'ann', false)).toBeUndefined();
    expect(dmAddressFor('hub', ['ann', 'bo'], undefined, 'bo', members)).toBe('/hub/c/dm/ann');
  });

  test('the tab an address is under: a tab\'s own screen, Activity\'s capped messages under Activity, what the person\'s agents are told under Agents, their own agents\' pages too', () => {
    const own = (a: string) => a === 'ann-kj';
    for (const [path, tab] of [
      ['/hub', 'home'], ['/hub/activity', 'activity'], ['/hub/agents', 'agents'],
      ['/hub/activity/capped', 'activity'],
      ['/hub/instructions', 'agents'], ['/hub/memory', 'agents'], ['/hub/profiles', 'agents'], ['/hub/profiles/rev', 'agents'], ['/hub/note', 'agents'], ['/hub/version', 'agents'], ['/hub/changes', 'agents'],
      ['/hub/agent/ann-kj', 'agents'], ['/hub/agent/ann-kj/with/bo', 'agents'], ['/hub/agent/bo-builder', undefined],
      // People, Notifications and a person's page are under no tab; nor are You and DMs, which were tabs and now open Home.
      ['/hub/members', undefined], ['/hub/notifications', undefined], ['/hub/profile/bo', undefined], ['/hub/you', undefined], ['/hub/dms', undefined],
      ['/hub/c/channel/general', undefined], ['/hub/search', undefined], ['/ops/agents', undefined],
    ] as const) expect([path, tabOf('hub', path, own)]).toStrictEqual([path, tab]);
    expect(tabOf('hub', '/hub/agent/ann-kj')).toBeUndefined();
    expect(tabOf('a b', '/a%20b/agents')).toBe('agents');
  });

  test('a team\'s guidance is at /<team>/guidance, under Agents', () => {
    expect(teamHref('hub', 'guidance')).toBe('/hub/guidance');
    expect(teamHref('a b', 'guidance')).toBe('/a%20b/guidance');
    expect(tabOf('hub', '/hub/guidance')).toBe('agents');
    expect(tabOf('hub', '/ops/guidance')).toBeUndefined();
  });

  test('a team is never one of the root\'s own addresses', () => {
    for (const root of ['sign-in', 'oauth', 'about', 'assets', 'a', '_app', '+x']) expect(isTeamName(root)).toBe(false);
    expect(isTeamName('hub')).toBe(true);
  });

  test('the matchers: a team, and a conversation\'s kind', () => {
    expect(match('team', 'hub')).toStrictEqual({ value: 'hub' });
    expect(match('team', 'sign-in')).toHaveProperty('issues');
    expect(match('kind', 'dm')).toStrictEqual({ value: 'dm' });
    expect(match('kind', 'thread')).toHaveProperty('issues');
  });
});
