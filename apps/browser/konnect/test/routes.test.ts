import { describe, expect, test } from 'vitest';
import { conversationHref, isTeamName, memberHref, teamHome, teamHref } from '#lib/routes.ts';
import { params } from '../src/params.ts';

const match = (name: keyof typeof params, value: string) => params[name]['~standard'].validate(value);

describe('konnect\'s addresses', () => {
  test('are the Expo app\'s: /<team>/…, a conversation at a message by ?message=', () => {
    expect(teamHome('hub')).toBe('/hub');
    expect(teamHref('hub', 'search', { q: 'deploy plan' })).toBe('/hub/search?q=deploy+plan');
    expect(conversationHref('hub', 'channel', 'general', { message: 'm42' })).toBe('/hub/c/channel/general?message=m42');
    expect(conversationHref('hub', 'dm', 'bob-builder', { as: 'ann-ops', message: 'm1' })).toBe('/hub/c/dm/bob-builder?as=ann-ops&message=m1');
    expect(memberHref('hub', 'bob-builder', 'agent')).toBe('/hub/agent/bob-builder');
    expect(memberHref('hub', 'bob', 'person')).toBe('/hub/profile/bob');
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
