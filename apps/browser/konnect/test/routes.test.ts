import { describe, expect, test } from 'vitest';
import { agentConversationHref, conversationHref, isTeamName, memberHref, tabOf, teamHome, teamHref } from '#lib/routes.ts';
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
