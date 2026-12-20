import { describe, expect, it } from 'vitest';
import type { Channel, Member } from '@konjir/types';
import { directoryOf, entriesOf } from '../src/lib/people.ts';
import { GO_TO_MAX, Match, matchOf, rank, readQuery, targetsOf } from '../src/lib/finder/rank.ts';
import { RECENT_KEPT, conversationKeyOf, pushRecent, readRecent, recentKey, recentTargets, writeRecent } from '../src/lib/finder/finder.svelte.ts';

const person = (actor: string): Member => ({ actor, kind: 'person', owner: null, login: null, github_id: null, here: false });
const agent = (owner: string, label: string): Member => ({ actor: `${owner}-${label}`, kind: 'agent', owner, label, login: null, github_id: null, here: false });
const channel = (name: string, following = true, mentions = 0): Channel => ({ channel: name, following, unread: 0, unread_more: false, mentions, mentions_more: false, made_by: null, made_at: '2026-12-01T00:00:00.000Z' });

const members = [person('ann'), agent('ann', 'kj'), person('bo'), agent('bo', 'builder'), agent('bo', 'reviewer'), person('cy'), person('genevieve')];
const channels = [channel('general'), channel('deploy-gen'), channel('regen'), channel('gen'), channel('random', false), channel('generators')];
const targets = (me = 'ann', conversations: { with: string; last_at: string }[] = []) =>
  targetsOf(channels, entriesOf(directoryOf({ me, members, conversations })));
const keys = (typed: string, o: Parameters<typeof rank>[2] = {}) => rank(targets(), typed, { me: 'ann', ...o }).map((t) => t.key);

describe('rank: Go to', () => {
  it('matches the whole name, then its start, then a word in it, then anywhere', () => {
    expect(matchOf('gen', 'gen')).toBe(Match.Whole);
    expect(matchOf('General', 'gen')).toBe(Match.Start);
    expect(matchOf('deploy-gen', 'gen')).toBe(Match.Word);
    expect(matchOf('a.gen', 'gen')).toBe(Match.Word);
    expect(matchOf('a_gen', 'gen')).toBe(Match.Word);
    expect(matchOf('a/gen', 'gen')).toBe(Match.Word);
    expect(matchOf('a gen', 'gen')).toBe(Match.Word);
    expect(matchOf('regen', 'gen')).toBe(Match.Anywhere);
    expect(matchOf('random', 'gen')).toBeUndefined();
    expect(keys('gen')).toStrictEqual(['channel:gen', 'channel:general', 'channel:generators', 'dm:genevieve', 'channel:deploy-gen', 'channel:regen']);
  });

  it('puts those opened lately first within a way of matching, the latest first, then by name', () => {
    expect(keys('gen', { recent: ['channel:generators', 'dm:genevieve'] })).toStrictEqual(['channel:gen', 'channel:generators', 'dm:genevieve', 'channel:general', 'channel:deploy-gen', 'channel:regen']);
    // Opened lately never lifts a row over a better match.
    expect(keys('gen', { recent: ['channel:regen'] })[0]).toBe('channel:gen');
  });

  it('keeps channels for `#` and people and agents for `@`', () => {
    expect(keys('#gen').every((k) => k.startsWith('channel:'))).toBe(true);
    expect(keys('@gen')).toStrictEqual(['dm:genevieve']);
    expect(keys('@bo')).toStrictEqual(['dm:bo', 'dm:bo-builder', 'dm:bo-reviewer']);
    expect(readQuery(' #Gen ')).toStrictEqual({ q: 'gen', only: 'channels' });
  });

  it('finds an agent by its owner\'s name, after what matches by its own', () => {
    const found = rank(targets(), 'bo', { me: 'ann' });
    expect(found.map((t) => t.key)).toStrictEqual(['dm:bo', 'dm:bo-builder', 'dm:bo-reviewer']);
    // `bo/rev` is the reviewer's handle; `reviewer` a word of it; neither is Bo's name.
    expect(keys('reviewer')).toStrictEqual(['dm:bo-reviewer']);
    // Named by its owner alone, it counts as anywhere: below a channel that starts with the words.
    const byOwnerOnly = rank(targetsOf([channel('bob')], entriesOf(directoryOf({ me: 'ann', members: [person('ann'), { ...agent('bo', 'kj'), actor: 'kj7', label: null }], conversations: [] }))), 'bo', { me: 'ann' });
    expect(byOwnerOnly.map((t) => t.key)).toStrictEqual(['channel:bob', 'dm:kj7']);
  });

  it('has the channels not followed, and never the person themselves', () => {
    expect(keys('random')).toStrictEqual(['channel:random']);
    expect(keys('ann')).toStrictEqual(['dm:ann-kj']);
    expect(keys('@ann')).toStrictEqual(['dm:ann-kj']);
  });

  it('gives at most seven, and none for nothing typed', () => {
    const many = targetsOf(Array.from({ length: 20 }, (_, i) => channel(`c${i}`)), []);
    expect(rank(many, 'c')).toHaveLength(GO_TO_MAX);
    expect(GO_TO_MAX).toBe(7);
    expect(rank(many, '  ')).toStrictEqual([]);
  });

  it('names someone who left but has a conversation, as left', () => {
    const t = targets('ann', [{ with: 'zed', last_at: '2026-12-12T10:00:00.000Z' }]).find((x) => x.key === 'dm:zed');
    expect(t).toMatchObject({ kind: 'person', left: true });
  });
});

describe('recents', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
  };

  it('keeps the latest first, each once, at most twenty', () => {
    let list: string[] = [];
    for (let i = 0; i < 25; i++) list = pushRecent(list, `channel:c${i}`);
    list = pushRecent(list, 'channel:c10');
    expect(list).toHaveLength(RECENT_KEPT);
    expect(list.slice(0, 3)).toStrictEqual(['channel:c10', 'channel:c24', 'channel:c23']);
    expect(new Set(list).size).toBe(list.length);
  });

  it('writes and reads them for a team, under konnect.recent.<team>', () => {
    const s = memory();
    expect(readRecent(s, 'hub')).toStrictEqual([]);
    expect(writeRecent(s, 'hub', ['dm:bo', 'channel:general'])).toBe(true);
    expect([...s.m.keys()]).toStrictEqual([recentKey('hub')]);
    expect(recentKey('hub')).toBe('konnect.recent.hub');
    expect(readRecent(s, 'hub')).toStrictEqual(['dm:bo', 'channel:general']);
    expect(readRecent(s, 'ops')).toStrictEqual([]);
    s.m.set(recentKey('hub'), '{nonsense');
    expect(readRecent(s, 'hub')).toBeUndefined();
  });

  it('survives a browser that refuses storage', () => {
    const refusing = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(readRecent(refusing, 'hub')).toBeUndefined();
    expect(writeRecent(refusing, 'hub', ['dm:bo'])).toBe(false);
    expect(readRecent(undefined, 'hub')).toStrictEqual([]);
    expect(writeRecent(undefined, 'hub', ['dm:bo'])).toBe(false);
  });

  it('shows the latest first, without the one open now, and not a key that names nothing', () => {
    const all = targets();
    const shown = recentTargets(['channel:general', 'dm:bo', 'channel:gone', 'dm:left-long-ago', 'channel:random'], all, 'channel:general');
    expect(shown.map((t) => t.key)).toStrictEqual(['dm:bo', 'channel:random']);
    const many = Array.from({ length: 12 }, (_, i) => `channel:c${i}`);
    expect(recentTargets(many, targetsOf(many.map((k) => channel(k.slice(8))), []))).toHaveLength(8);
  });

  it('records only the person\'s own conversations of the team', () => {
    const u = (s: string) => new URL(`http://x${s}`);
    expect(conversationKeyOf('hub', u('/hub/c/channel/general?message=m3'))).toBe('channel:general');
    expect(conversationKeyOf('hub', u('/hub/c/dm/bo'))).toBe('dm:bo');
    expect(conversationKeyOf('hub', u('/hub/c/dm/bo?as=ann-kj'))).toBeUndefined();
    expect(conversationKeyOf('hub', u('/ops/c/dm/bo'))).toBeUndefined();
    expect(conversationKeyOf('hub', u('/hub/activity'))).toBeUndefined();
    expect(conversationKeyOf('hub', u('/hub/c/channel/a%20b'))).toBe('channel:a b');
  });
});
