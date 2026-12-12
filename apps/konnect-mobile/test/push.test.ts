import { describe, expect, jest, test } from '@jest/globals';
import { tapHandler, type Tap } from '../src/notification-taps';

// The native parts load on a phone; only the pure ones are tested here.
jest.mock('expo-notifications', () => ({}));
jest.mock('expo-device', () => ({}));
const { cachedPrefs, prefsArgs, routeOf, DEFAULT_PREFS } = jest.requireActual<typeof import('../src/push')>('../src/push');

describe('push', () => {
  test('prefs become konjir_set_notification_prefs\' arguments: channels once each, sorted, none when nothing notifies', () => {
    expect(prefsArgs({ level: 'all', muted: ['#Design', 'releases', 'design', ''], hidePreview: true, agents: {} })).toEqual({ level: 'all', muted_channels: ['design', 'releases'], hide_preview: true });
    expect(prefsArgs({ level: 'none', muted: ['design'], hidePreview: false, agents: {} })).toEqual({ level: 'none', muted_channels: [], hide_preview: false });
    expect(DEFAULT_PREFS.level).toBe('mentions_and_dms');
    // Only the agent just changed goes to Kolab, which merges per agent: one since removed, still in
    // the prefs on screen, is never resent (Kolab would refuse the save).
    const prefs = { ...DEFAULT_PREFS, agents: { 'ann-helper': 'all' as const, 'ann-gone': 'never' as const } };
    expect(prefsArgs(prefs, { 'ann-helper': 'all' })).toMatchObject({ agents: { 'ann-helper': 'all' } });
    expect(prefsArgs(prefs, { 'ann-helper': 'all' }).agents).not.toHaveProperty('ann-gone');
    expect(prefsArgs(prefs)).not.toHaveProperty('agents');
  });

  test('a notification opens its conversation under its team\'s name, at its message, as Kolab\'s push data names them', () => {
    expect(routeOf({ team: 'hub', kind: 'channel', channel: 'general', message_id: '01M1' })).toEqual({ team: 'hub', path: '/hub/c/channel/general?message=01M1' });
    expect(routeOf({ team: 'hub', kind: 'dm', with: 'ann/reviewer', message_id: '01M2' })).toEqual({ team: 'hub', path: '/hub/c/dm/ann%2Freviewer?message=01M2' });
    expect(routeOf({ team: 'hub', kind: 'channel', channel: 'general' })).toEqual({ team: 'hub', path: '/hub/c/channel/general' });
    // An id that isn't one opens the conversation alone.
    expect(routeOf({ team: 'hub', kind: 'channel', channel: 'general', message_id: '../you?x=1' })).toEqual({ team: 'hub', path: '/hub/c/channel/general' });
    expect(routeOf({ team: 'hub' })).toEqual({ team: 'hub', path: '/hub' });
    expect(routeOf({ team: 'a b' })).toEqual({ team: 'a b', path: '/a%20b' });
    expect(routeOf({ channel: 'general' })).toBeUndefined();
    expect(routeOf({ team: 3, channel: 'general' })).toBeUndefined();
    expect(routeOf(undefined)).toBeUndefined();
  });

  test('one about your agent opens its DM read-only, the channel on its messages, or its screen', () => {
    expect(routeOf({ team: 'hub', kind: 'agent', agent: 'ann-helper', reason: 'message', message_id: 'm', with: 'bo' })).toEqual({ team: 'hub', path: '/hub/c/dm/bo?as=ann-helper&message=m' });
    expect(routeOf({ team: 'hub', kind: 'agent', agent: 'ann-helper', reason: 'mention', message_id: 'm', channel: 'general' })).toEqual({ team: 'hub', path: '/hub/c/channel/general?only=ann-helper&message=m' });
    expect(routeOf({ team: 'hub', kind: 'agent', agent: 'ann-helper', reason: 'not_running', message_id: 'm' })).toEqual({ team: 'hub', path: '/hub/agent/ann-helper' });
  });

  test('each tap opens once, however often the app is shown it (the listener, the launch, a re-render)', () => {
    const opened: unknown[] = [];
    const handle = tapHandler((d) => opened.push(d));
    const tap = (id: string, date = 1): Tap => ({ notification: { request: { identifier: id, content: { data: { team: 'hub', with: id } } }, date } });
    expect(handle(tap('a'))).toBe(true);
    expect(handle(tap('a'))).toBe(false);
    expect(handle(tap('a'))).toBe(false);
    expect(handle(null)).toBe(false);
    expect(handle(tap('b'))).toBe(true);
    expect(handle(tap('a', 2))).toBe(true);
    expect(opened).toHaveLength(3);
  });

  test('the prefs the phone kept read back safely, agents included', () => {
    expect(cachedPrefs('{"level":"all"}')).toEqual({ ...DEFAULT_PREFS, level: 'all', agents: {} });
    expect(cachedPrefs('nope')).toEqual(DEFAULT_PREFS);
    expect(cachedPrefs(null)).toEqual(DEFAULT_PREFS);
  });
});
