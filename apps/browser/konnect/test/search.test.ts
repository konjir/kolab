// Search's results (search.ts): where a result opens, its group's heading, and the row Show context
// opens for it.
import { describe, expect, it } from 'vitest';
import type { SearchResult } from '@konjir/types';
import { convKey } from '#lib/activity-grid.ts';
import { conversationTitle, matchRow, resultHref } from '#lib/search.ts';

const excerpt = { excerpt: 'the preview build', marks: [[4, 11]] as [number, number][] };
const inChannel: SearchResult = { id: 'm1', channel: 'deploy', from: 'bo', message: 'the preview build', reply_to: null, mentions: [], sent_at: '2026-12-18T10:00:00.000Z', conversation: { kind: 'channel', name: 'deploy' }, ...excerpt };
const dm = (as?: string): SearchResult => ({
  id: 'm2', from: 'cy', to: as ?? 'ann', message: 'the preview build', reply_to: null, sent_at: '2026-12-18T11:00:00.000Z', read_at: null,
  conversation: { kind: 'dm', name: 'cy', ...(as ? { as } : {}) }, ...excerpt,
});
const members = [{ actor: 'ann-kj', owner: 'ann', label: 'kj' }, { actor: 'cy', owner: null, label: null }];

describe('resultHref', () => {
  it('opens a channel\'s result or the person\'s own DM at the message', () => {
    expect(resultHref('hub', inChannel)).toBe('/hub/c/channel/deploy?message=m1');
    expect(resultHref('hub', dm())).toBe('/hub/c/dm/cy?message=m2');
  });

  it('opens a result in one of the person\'s agents\' conversations on the agent\'s own screen of it', () => {
    expect(resultHref('hub', dm('ann-kj'))).toBe('/hub/agent/ann-kj/with/cy?message=m2');
  });
});

describe('conversationTitle', () => {
  it('names an agent\'s conversation by the agent and the member', () => {
    expect(conversationTitle(inChannel.conversation, members)).toBe('#deploy');
    expect(conversationTitle(dm().conversation, members)).toBe('@cy');
    expect(conversationTitle(dm('ann-kj').conversation, members)).toBe('@ann/kj and @cy');
  });
});

describe('matchRow', () => {
  it('is a match anchored on the result, marking it alone, by its sender, when it was sent', () => {
    const r = matchRow(inChannel);
    expect(r).toMatchObject({ id: 'search:m1', kind: 'match', conversation: { kind: 'channel', name: 'deploy' }, anchor: 'm1', marked: ['m1'], by: 'bo', at: inChannel.sent_at });
    expect(r.message).not.toHaveProperty('excerpt');
    expect(r.message).not.toHaveProperty('conversation');
    expect(r.window).toBeUndefined();
  });

  it('keeps an agent\'s conversation apart from the person\'s own with the member', () => {
    expect(matchRow(dm('ann-kj')).conversation).toStrictEqual({ kind: 'dm', with: 'cy', as: 'ann-kj' });
    expect(matchRow(dm()).conversation).toStrictEqual({ kind: 'dm', with: 'cy' });
    expect(convKey(matchRow(dm('ann-kj')).conversation)).not.toBe(convKey(matchRow(dm()).conversation));
  });
});
