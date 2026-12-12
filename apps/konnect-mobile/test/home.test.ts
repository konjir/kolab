import { describe, expect, test } from '@jest/globals';
import type { AgentStatus, Member } from '@konjir/types';
import { homeOf, type HomeInput } from '../src/kolab/home';
import { KONNECT_ROOT_ADDRESSES } from '@konjir/types';
import { conversationHref, conversationPath, isOldAddress, isTeamScreen, memberHref, queryOf, shortWhen, TEAM_SCREENS, teamHome, teamHref, teamOf, withTeam } from '../src/routes';

const members: Member[] = [
  { actor: 'ann', kind: 'person', owner: null, here: true, you: true } as Member,
  { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper', here: false } as Member,
  { actor: 'bo', kind: 'person', owner: null, here: true } as Member,
  { actor: 'bo-builder', kind: 'agent', owner: 'bo', label: 'builder', here: false } as Member,
  { actor: 'cy', kind: 'person', owner: null, here: false } as Member,
];
const base = (over: Partial<HomeInput> = {}): HomeInput => ({
  me: 'ann',
  channels: [{ channel: 'general', following: true }, { channel: 'design', following: true }, { channel: 'releases', following: false }],
  members,
  conversations: [
    { with: 'bo', last_at: '2026-11-22T10:00:00Z' },
    { with: 'bo-builder', last_at: '2026-11-22T09:00:00Z' },
    { with: 'ann-helper', last_at: '2026-11-22T08:00:00Z' },
  ],
  unread: {
    dms: new Map([['bo', { count: 2, mentions: 2 }], ['ann-helper', { count: 1, mentions: 1 }]]),
    channels: new Map([['general', { count: 3, mentions: 1 }]]),
  },
  statuses: [{ agent: 'ann-helper', state: 'idle' } as AgentStatus],
  showUnreads: false,
  ...over,
});
/** Every place a thing is listed, as kind:name. */
const listed = (h: ReturnType<typeof homeOf>) => [
  ...h.unreads.map((r) => (r.kind === 'channel' ? `c:${r.name}` : `d:${r.with}`)),
  ...h.channels.map((r) => `c:${r.name}`),
  ...h.dms.map((r) => `d:${r.with}`),
  ...h.agents.filter((a) => a.unread?.count).map((a) => `d:${a.member.actor}`),
];

describe('Home', () => {
  test('without Unreads, each thing is listed once: followed channels, DMs with people and others\' agents, your agents with their DM\'s unread', () => {
    const h = homeOf(base());
    expect(h.unreads).toEqual([]);
    expect(h.channels.map((c) => c.name)).toEqual(['general', 'design']);
    expect(h.channels[0]!.unread).toEqual({ count: 3, mentions: 1 });
    expect(h.dms.map((d) => d.with)).toEqual(['bo', 'bo-builder']);
    expect(h.agents.map((a) => a.member.actor)).toEqual(['ann-helper']);
    expect(h.agents[0]!.unread).toEqual({ count: 1, mentions: 1 });
    expect(h.agents[0]!.status?.state).toBe('idle');
    const all = listed(h);
    expect(new Set(all).size).toBe(all.length);
  });

  test('with Unreads, what is unread moves up out of its section, your agents keep their row without the badge, and nothing is listed twice', () => {
    const h = homeOf(base({ showUnreads: true }));
    expect(h.unreads.map((r) => (r.kind === 'channel' ? `#${r.name}` : r.with))).toEqual(['#general', 'bo', 'ann-helper']);
    expect(h.channels.map((c) => c.name)).toEqual(['design']);
    expect(h.dms.map((d) => d.with)).toEqual(['bo-builder']);
    expect(h.agents.map((a) => [a.member.actor, a.unread])).toEqual([['ann-helper', undefined]]);
    const all = listed(h);
    expect(new Set(all).size).toBe(all.length);
  });

  test('a channel unread that you don\'t follow, and a DM Kolab hasn\'t listed yet, still show', () => {
    const h = homeOf(base({ unread: { dms: new Map([['cy', { count: 1, mentions: 1 }]]), channels: new Map([['releases', { count: 1, mentions: 1 }]]) } }));
    expect(h.channels.map((c) => c.name)).toEqual(['general', 'design', 'releases']);
    expect(h.dms.map((d) => d.with)).toEqual(['cy', 'bo', 'bo-builder']);
  });

  test('Jump to… filters every section, by name or @handle, with or without its @ or #', () => {
    expect(listed(homeOf(base({ query: 'b' })))).toEqual(['d:bo', 'd:bo-builder']);
    expect(homeOf(base({ query: '@bo/builder' })).dms.map((d) => d.with)).toEqual(['bo-builder']);
    expect(homeOf(base({ query: '#gen' })).channels.map((c) => c.name)).toEqual(['general']);
    expect(homeOf(base({ query: 'helper' })).agents.map((a) => a.member.actor)).toEqual(['ann-helper']);
  });

  test('a DM\'s unread is its conversation\'s whole count, beyond the first unread messages the answers list', () => {
    const h = homeOf(base({
      conversations: [{ with: 'cy', last_at: '2026-11-22T11:00:00Z', unread: 1 }, { with: 'bo', last_at: '2026-11-22T10:00:00Z', unread: 25 }, { with: 'ann-helper', last_at: '2026-11-22T08:00:00Z', unread: 2 }],
      unread: { dms: new Map([['bo', { count: 20, mentions: 20 }]]), channels: new Map() },
    }));
    expect(h.dms.map((d) => [d.with, d.unread?.count])).toEqual([['cy', 1], ['bo', 25]]);
    expect(h.agents[0]!.unread).toEqual({ count: 2, mentions: 2 });
    expect(homeOf(base({ showUnreads: true, conversations: [{ with: 'cy', last_at: '2026-11-22T11:00:00Z', unread: 1 }], unread: { dms: new Map(), channels: new Map() } })).unreads.map((u) => (u.kind === 'dm' ? u.with : u.name))).toEqual(['cy']);
  });

  test('someone else\'s agent is never under Your agents', () => {
    expect(homeOf(base({ me: 'bo' })).agents.map((a) => a.member.actor)).toEqual(['bo-builder']);
  });
});

describe('routes', () => {
  test('every agent opens the agent screen, and a person their profile, in the team named', () => {
    expect(memberHref('hub', 'bo-builder', 'agent')).toEqual({ pathname: '/[team]/agent/[actor]', params: { team: 'hub', actor: 'bo-builder' } });
    expect(memberHref('hub', 'bo', 'person')).toEqual({ pathname: '/[team]/profile/[actor]', params: { team: 'hub', actor: 'bo' } });
  });

  test('every screen of a team is under its name: Home, the tabs, a conversation at a message', () => {
    expect(teamHome('hub')).toEqual({ pathname: '/[team]', params: { team: 'hub' } });
    expect(teamHref('hub', 'instructions')).toEqual({ pathname: '/[team]/instructions', params: { team: 'hub' } });
    expect(teamHref('hub', 'forward', { text: 'hi' })).toEqual({ pathname: '/[team]/forward', params: { team: 'hub', text: 'hi' } });
    expect(conversationHref('hub', 'channel', 'general', { message: '01M1' })).toEqual({ pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'channel', name: 'general', message: '01M1' } });
    expect(conversationHref('hub', 'dm', 'bo', { as: 'ann-helper' })).toEqual({ pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'dm', name: 'bo', as: 'ann-helper' } });
    expect(conversationPath('hub', 'dm', 'bo')).toBe('/hub/c/dm/bo');
  });

  test('an address\'s team: its first part, unless that is a screen\'s or the root\'s own', () => {
    expect(teamOf('/hub/c/channel/general')).toBe('hub');
    expect(teamOf('/hub')).toBe('hub');
    expect(teamOf('hub?x=1')).toBe('hub');
    for (const none of ['/', '', undefined, '/c/channel/general', '/instructions', '/about', '/sign-in', '/notifications', '/dev/brand', '/+not-found', '/_sitemap']) expect([none, teamOf(none)]).toEqual([none, undefined]);
    // A team named like a screen is that team, for a person in it.
    expect(teamOf('/note/c/channel/general', ['hub', 'note'])).toBe('note');
    expect(teamOf('/team', ['team'])).toBe('team');
    expect(teamOf('/note', ['hub'])).toBeUndefined();
  });

  test('an address from before teams were named in it opens the same screen in the team, its query kept; any other is left alone', () => {
    expect(withTeam('/c/channel/general', 'hub')).toBe('/hub/c/channel/general');
    expect(withTeam('/c/channel/general?only=ann-helper&message=01M1', 'hub')).toBe('/hub/c/channel/general?only=ann-helper&message=01M1');
    expect(withTeam('/instructions', 'hub')).toBe('/hub/instructions');
    expect(withTeam('note?name=deploy', 'hub')).toBe('/hub/note?name=deploy');
    expect(withTeam('/agent/ann-helper?question=abc', 'hub')).toBe('/hub/agent/ann-helper?question=abc');
    for (const other of ['/', '/hub/c/channel/general', '/about', '/sign-in', '/cats/c/channel/x', '/instructionsx']) expect([other, withTeam(other, 'hub')]).toEqual([other, undefined]);
    // A team named like a screen, the sign-in's or another of the person's, is never an old address:
    // no loop from `/team` to `/team/team`.
    expect(withTeam('/team', 'team')).toBeUndefined();
    expect(withTeam('/note?name=deploy', 'hub', ['hub', 'note'])).toBeUndefined();
    expect(withTeam('/new', 'hub', ['new'])).toBeUndefined();
    expect(withTeam('/team', 'hub', ['new'])).toBe('/hub/team');
    expect([isOldAddress('note', ['hub']), isOldAddress('note', ['note']), isOldAddress('hub', [])]).toEqual([true, false, false]);
    // Every screen of a team's is one the redirect knows, and none is a team, nor is a root address.
    for (const s of TEAM_SCREENS) expect([s, isTeamScreen(s), teamOf(`/${s}`)]).toEqual([s, true, undefined]);
    for (const s of KONNECT_ROOT_ADDRESSES) expect([s, isTeamScreen(s), teamOf(`/${s}`)]).toEqual([s, false, undefined]);
  });

  test('search params become a query, the route\'s own left out', () => {
    expect(queryOf({ team: 'note', name: 'deploy', profile: 'reviewer' }, ['team'])).toBe('?name=deploy&profile=reviewer');
    expect(queryOf({ 'not-found': ['c', 'channel'], only: 'a b', tags: ['x', 'y'] }, ['not-found'])).toBe('?only=a+b&tags=x&tags=y');
    expect(queryOf({ team: 'hub' }, ['team'])).toBe('');
  });

  test('a list\'s time is the time today, else the day', () => {
    const now = new Date('2026-11-22T15:00:00');
    expect(shortWhen(new Date('2026-11-22T09:05:00').toISOString(), now)).toMatch(/9:05/);
    expect(shortWhen(new Date('2026-11-20T09:05:00').toISOString(), now)).toMatch(/20/);
    expect(shortWhen(undefined, now)).toBeUndefined();
    expect(shortWhen('not a date', now)).toBeUndefined();
  });
});
