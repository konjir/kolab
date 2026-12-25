import { describe, expect, it } from 'vitest';
import type { Conversation, Message } from '@konjir/types';
import { AGENT_NOTIFY_CHOICES, agentConversationRows, agentNamed, agentNotifyOf, notifyHeldBack, unreadBy } from '../src/lib/agent-conversations.ts';

const members = [
  { actor: 'ann', owner: null, label: null, kind: 'person' as const },
  { actor: 'bo', owner: null, label: null, kind: 'person' as const },
  { actor: 'ann-kj', owner: 'ann', label: 'kj', kind: 'agent' as const },
  { actor: 'bo-builder', owner: 'bo', label: 'builder', kind: 'agent' as const },
];
const convo = (other: string, from: string, message: string, over: Partial<Conversation> = {}): Conversation => ({
  with: other, last: { id: `m-${other}`, from, to: from === other ? 'ann-kj' : other, message, sent_at: '2026-12-24T10:00:00.000Z' } as unknown as Message,
  unread: 0, unread_more: false, last_at: '2026-12-24T10:00:00.000Z', ...over,
});
const kj = { actor: 'ann-kj', label: 'kj' };

describe('an agent\'s conversations, on its page, for its owner to read', () => {
  it('lists each member it has direct messages with, in konnect\'s order, its own last message led by its name', () => {
    const rows = agentConversationRows([convo('bo', 'ann-kj', 'Seven files.'), convo('bo-builder', 'bo-builder', 'Which\nfiles?', { unread: 2 })], kj, 'ann', members);
    expect(rows.map((r) => [r.with, r.name, r.says, r.unread])).toStrictEqual([['bo', 'bo', 'kj: Seven files.', 0], ['bo-builder', '@bo/builder', 'Which files?', 2]]);
    expect(rows[1].member).toStrictEqual(members[3]);
  });
  it('leaves out its conversation with its owner, which is theirs to write in and listed apart', () => {
    expect(agentConversationRows([convo('ann', 'ann', 'Start.'), convo('bo', 'bo', 'Hi.')], kj, 'ann', members).map((r) => r.with)).toStrictEqual(['bo']);
  });
  it('names someone no longer in the team by what konnect calls them, with no member', () => {
    const [row] = agentConversationRows([convo('cy', 'cy', 'Bye.')], kj, 'ann', members);
    expect([row.name, row.member]).toStrictEqual(['cy', undefined]);
  });
  it('says the agent\'s unread in words, as the agent\'s and not the person\'s', () => {
    expect(unreadBy({ unread: 0, unreadMore: false }, 'kj')).toBeUndefined();
    expect(unreadBy({ unread: 2, unreadMore: false }, 'kj')).toBe('2 unread by kj');
    expect(unreadBy({ unread: 100, unreadMore: true }, 'kj')).toBe('100+ unread by kj');
  });
});

describe('what a person is notified of one of their agents', () => {
  it('is their choice for it, by its name, or when it is stuck until they make one', () => {
    expect(agentNotifyOf(undefined, 'ann-kj')).toBe('stuck');
    expect(agentNotifyOf({ agents: {} }, 'ann-kj')).toBe('stuck');
    expect(agentNotifyOf({ agents: { 'ann-kj': 'all', 'ann-scout': 'never' } }, 'ann-kj')).toBe('all');
    expect(agentNotifyOf({ agents: { 'ann-kj': 'loud' as never } }, 'ann-kj')).toBe('stuck');
  });
  it('offers the default first, then every message, then never', () => {
    expect(AGENT_NOTIFY_CHOICES.map((c) => c.value)).toStrictEqual(['stuck', 'all', 'never']);
  });
  it('says when a choice sends nothing: the team\'s own level is Nothing, which holds back an agent\'s pushes too', () => {
    expect(notifyHeldBack({ level: 'none' }, 'all', 'hub')).toBe('Nothing reaches you from hub now, so this sends nothing until you change that');
    expect(notifyHeldBack({ level: 'none' }, 'stuck', 'hub')).toBeDefined();
    expect(notifyHeldBack({ level: 'none' }, 'never', 'hub')).toBeUndefined();
    expect(notifyHeldBack({ level: 'mentions_and_dms' }, 'all', 'hub')).toBeUndefined();
    expect(notifyHeldBack(undefined, 'all', 'hub')).toBeUndefined();
  });
});

describe('the name konnect is asked for an agent by', () => {
  it('is <owner>/<label>, which names one agent, where both are known; else its actor', () => {
    expect(agentNamed({ actor: 'ann-kj', owner: 'ann', label: 'kj' }, 'ann-kj')).toBe('ann/kj');
    // An agent labelled as another is named: its own name, never the other's.
    expect(agentNamed({ actor: 'ann-ann-kj', owner: 'ann', label: 'ann-kj' }, 'ann-ann-kj')).toBe('ann/ann-kj');
    expect(agentNamed({ actor: 'ann-kj', owner: 'ann', label: null }, 'ann-kj')).toBe('ann-kj');
    expect(agentNamed(undefined, 'ann-kj')).toBe('ann-kj');
  });
});
