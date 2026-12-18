// What the app does for adding and deleting channels (docs/plans/konnect-channel-and-chat-removal.md):
// a name made valid as it is typed, what a deletion takes said in words, and who is offered Delete channel….
import { describe, expect, test } from 'vitest';
import type { Channel, Member } from '@konjir/types';
import { CHANNEL_NAME, channelFieldOf, channelNameOf, deletionCounts, shortDay } from '#lib/channel-name.ts';
import { mayOfferDelete } from '#lib/channel-removal.ts';

describe('channelNameOf', () => {
  test.each([
    ['Deploy', 'deploy'],
    ['#deploy', 'deploy'],
    ['release notes', 'release-notes'],
    ['snake_case name', 'snake-case-name'],
    ['  q4 · plans! ', 'q4-plans'],
    ['--lead', 'lead'],
    ['a  -- b', 'a-b'],
    ['ünïcode', 'ncode'],
    ['x'.repeat(50), 'x'.repeat(40)],
  ])('%j is %j', (typed, name) => {
    expect(channelNameOf(typed)).toBe(name);
    expect(CHANNEL_NAME.test(name)).toBe(true);
  });
  test('the field keeps a dash at its end while the next word is typed; the name leaves it off', () => {
    expect(channelFieldOf('launch ')).toBe('launch-');
    expect(channelFieldOf('Launch P')).toBe('launch-p');
    expect(channelNameOf('launch ')).toBe('launch');
    expect(channelFieldOf('#  Deploy')).toBe('deploy');
  });
  test('nothing valid is nothing', () => {
    expect(channelNameOf('!!!')).toBe('');
    expect(CHANNEL_NAME.test('')).toBe(false);
  });
});

test('deletionCounts says the messages always, and each module\'s things only when there are some', () => {
  expect(deletionCounts(312, { files: 4, artifacts: 2 })).toBe('312 messages, 4 files and 2 artifacts');
  expect(deletionCounts(1, { files: 0, artifacts: 1 })).toBe('1 message and 1 artifact');
  expect(deletionCounts(0, {})).toBe('0 messages');
  expect(deletionCounts(3, { artifacts: 0, files: 0, pins: 2 })).toBe('3 messages and 2 pins');
});

test('shortDay gives the year only for another year', () => {
  const now = new Date('2026-12-17T12:00:00Z');
  expect(shortDay('2026-12-24T12:00:00Z', now)).not.toMatch(/2026/);
  expect(shortDay('2027-01-02T12:00:00Z', now)).toMatch(/2027/);
});

describe('mayOfferDelete', () => {
  const ch = (channel: string, made_by: string | null): Channel => ({ channel, following: true, unread: 0, unread_more: false, mentions: 0, mentions_more: false, made_by, made_at: '2026-12-01T00:00:00Z' });
  const members = [{ actor: 'ann', owner: null }, { actor: 'bo', owner: null }, { actor: 'bo-kj', owner: 'bo' }] as unknown as Member[];
  test('an owner, for any channel but #general', () => {
    expect(mayOfferDelete(ch('deploy', 'bo'), 'ann', true, members)).toBe(true);
    expect(mayOfferDelete(ch('general', null), 'ann', true, members)).toBe(false);
  });
  test('its maker, or the owner of the agent that made it; nobody else', () => {
    expect(mayOfferDelete(ch('deploy', 'bo'), 'bo', false, members)).toBe(true);
    expect(mayOfferDelete(ch('builds', 'bo-kj'), 'bo', false, members)).toBe(true);
    expect(mayOfferDelete(ch('deploy', 'bo'), 'cy', false, members)).toBe(false);
    expect(mayOfferDelete(ch('general', null), 'bo', false, members)).toBe(false);
  });
});
