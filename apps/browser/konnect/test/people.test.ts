import { describe, expect, it } from 'vitest';
import type { Member } from '@konjir/types';
import { directoryOf, entriesOf } from '../src/lib/people.ts';

const person = (actor: string): Member => ({ actor, kind: 'person', owner: null, login: null, github_id: null, here: false });
const agent = (owner: string, label: string): Member => ({ actor: `${owner}-${label}`, kind: 'agent', owner, label, login: null, github_id: null, here: false });
const members = [person('ann'), agent('ann', 'kj'), person('bo'), agent('bo', 'builder'), agent('bo', 'reviewer'), person('cy'), person('di'), agent('acme', 'bot')];
const at = (n: number) => `2026-12-12T10:0${n}:00.000Z`;

describe('directoryOf: everyone you can message, each person with their agents', () => {
  it('lists every member, with or without a conversation, grouped by owner, your own group first with your agents only', () => {
    const d = directoryOf({ me: 'ann', members, conversations: [] });
    expect(d.groups.map((g) => [g.owner, g.person?.actor ?? null, g.agents.map((a) => a.actor)])).toStrictEqual([
      ['ann', null, ['ann-kj']],
      ['acme', null, ['acme-bot']],
      ['bo', 'bo', ['bo-builder', 'bo-reviewer']],
      ['cy', 'cy', []],
      ['di', 'di', []],
    ]);
    expect(d.groups[0]!.you).toBe(true);
    expect(entriesOf(d)).toHaveLength(members.length - 1);
  });

  it('has no group of your own when you have no agents, and keeps it first whatever is newer when you do', () => {
    const none = directoryOf({ me: 'cy', members, conversations: [{ with: 'di', last_at: at(5) }] });
    expect(none.groups.some((g) => g.you)).toBe(false);
    const mine = directoryOf({ me: 'ann', members, conversations: [{ with: 'di', last_at: at(5) }] });
    expect(mine.groups.map((g) => g.owner).slice(0, 2)).toStrictEqual(['ann', 'di']);
  });

  it('orders the groups by their newest conversation, an agent\'s counting for its owner, and carries unread', () => {
    const d = directoryOf({
      me: 'ann', members,
      conversations: [
        { with: 'cy', last_at: at(1), unread: 0, unread_more: false },
        { with: 'bo-reviewer', last_at: at(3), unread: 2, unread_more: false },
        { with: 'di', last_at: at(2), unread: 50, unread_more: true },
      ],
    });
    expect(d.groups.map((g) => g.owner)).toStrictEqual(['ann', 'bo', 'di', 'cy', 'acme']);
    const bo = d.groups[1]!;
    expect(bo.agents.map((a) => a.actor)).toStrictEqual(['bo-reviewer', 'bo-builder']);
    expect([bo.unread, bo.lastAt]).toStrictEqual([2, at(3)]);
    expect(d.groups[2]!.person).toMatchObject({ unread: 50, unreadMore: true });
  });

  it('keeps a conversation with someone no longer a member, apart', () => {
    const d = directoryOf({ me: 'ann', members, conversations: [{ with: 'deleted-x1', last_at: at(1), unread: 1 }, { with: 'bo', last_at: at(2) }] });
    expect(d.former.map((e) => e.actor)).toStrictEqual(['deleted-x1']);
  });

  it('filters by name or handle: an owner\'s name finds their agents, an agent\'s keeps its owner\'s row above it', () => {
    const names = (q: string) => directoryOf({ me: 'ann', members, conversations: [], query: q }).groups.map((g) => [g.person?.actor ?? null, g.agents.map((a) => a.actor)]);
    // (acme-bot holds "bo" too.)
    expect(names('bo')).toStrictEqual([[null, ['acme-bot']], ['bo', ['bo-builder', 'bo-reviewer']]]);
    expect(names('@bo/rev')).toStrictEqual([['bo', ['bo-reviewer']]]);
    expect(names('reviewer')).toStrictEqual([['bo', ['bo-reviewer']]]);
    expect(names('kj')).toStrictEqual([[null, ['ann-kj']]]);
    expect(names('zz')).toStrictEqual([]);
  });
});
