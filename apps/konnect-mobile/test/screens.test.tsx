import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert } from 'react-native';
import type { SecureKV } from '../src/auth/store';

/** A deleted account's id, as Kolab re-keys it (migration 0060). */
const GONE = 'deleted-0123456789ab';

// The phone's kv-store, as a Map.
const mockKept = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({
  __esModule: true,
  default: {
    // The team's cached prefs come back late, after Kolab's answer, as they may on a busy phone.
    getItem: async (k: string) => { if (k.startsWith('konnect.notify.')) await new Promise((r) => setTimeout(r, 50)); return mockKept.get(k) ?? null; },
    setItem: async (k: string, v: string) => { mockKept.set(k, v); },
    removeItem: async (k: string) => { mockKept.delete(k); },
  },
}));
jest.mock('expo-device', () => ({ isDevice: false }));
// The screens are rendered without the app's SafeAreaProvider: the library's own stand-in.
jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);
// The conversation screen's list, as React Native's own: FlashList ships as ES modules Jest doesn't load.
// Its ref is FlashList's as the screen uses it: rows 30 high in a window 600 high, scrolled
// `mockOffset` from the newest end, and each scroll it is asked for recorded.
let mockOffset = 1000;
const mockScrolledTo: number[] = [];
jest.mock('@shopify/flash-list', () => {
  const { createElement, forwardRef, useImperativeHandle } = jest.requireActual<typeof import('react')>('react');
  const { FlatList } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    FlashList: forwardRef((props: object, ref) => {
      useImperativeHandle(ref, () => ({
        getLayout: (i: number) => ({ x: 0, y: i * 30, width: 400, height: 30 }),
        getWindowSize: () => ({ width: 400, height: 600 }),
        getAbsoluteLastScrollOffset: () => mockOffset,
        scrollToOffset: ({ offset }: { offset: number }) => { mockScrolledTo.push(offset); },
        scrollToIndex: async () => undefined,
      }));
      return createElement(FlatList as unknown as (mockProps: object) => null, props);
    }),
  };
});
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), AndroidImportance: {} }));
// The screens are rendered alone: no navigator, only what they ask of expo-router.
const mockRedirects: unknown[] = [];
let mockParams: Record<string, string> = {};
let mockEarlierOk = true;
// Whether Kolab's lists open at a message (`around`); and #long's messages, oldest first, which a
// test may add to, and whether its newer pages can be read.
let mockAround = false;
let mockLong: string[] = [];
let mockNewerOk = true;
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  Redirect: ({ href }: { href: unknown }) => { mockRedirects.push(href); return null; },
}));

/** Kolab, as the app's MCP client sees it: each tool call recorded, and answered as hub's would be. */
const mockCalls: { name: string; args: Record<string, unknown> }[] = [];
let mockPrefs: { kolab: string; level: string; muted_channels: string[]; hide_preview: boolean; agents: Record<string, string> };
jest.mock('../src/auth/mcp', () => ({
  teamClient: async () => ({
    close: async () => undefined,
    listTools: async () => ({ tools: [
      ...['konjir_register_push_device', 'konjir_list_my_agents_status', 'konjir_agent_activity', 'konjir_list_agent_conversations'].map((name) => ({ name, inputSchema: { properties: {} } })),
      ...['konjir_list_channel_messages', 'konjir_list_messages', 'konjir_list_agent_messages'].map((name) => ({ name, inputSchema: { properties: { cursor: {}, limit: {}, ...(mockAround ? { around: {} } : {}) } } })),
    ] }),
    callTool: async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
      mockCalls.push({ name, args });
      const ok = (structuredContent: unknown) => ({ structuredContent });
      switch (name) {
        case 'konjir_list_members': return ok({ members: [
          { actor: 'ann', kind: 'person', owner: null, here: true, you: true },
          { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper', here: false, owner_reads: true },
          { actor: 'bo', kind: 'person', owner: null, here: true },
          { actor: 'bo-builder', kind: 'agent', owner: 'bo', label: 'builder', here: false, owner_reads: true },
        ] });
        case 'konjir_list_channels': return ok({ channels: [] });
        // A DM with an account since deleted, re-keyed (migration 0060): its words, under the new id.
        case 'konjir_list_messages': return ok({ messages: args.with === GONE ? [
          { id: '01M2', from: GONE, to: 'ann', message: 'Bye now', reply_to: null, sent_at: '2026-11-23T10:01:00Z', read_at: null, from_deleted: true },
          { id: '01M1', from: 'ann', to: GONE, message: 'Hi Bo', reply_to: null, sent_at: '2026-11-23T10:00:00Z', read_at: null, to_deleted: true },
        ] : [] });
        // #history: a page of the newest, then one with the message a link names, then the first.
        // #endless: a page after page, none with it.
        case 'konjir_list_channel_messages': {
          const said = (id: string, message: string) => ({ id, channel: args.channel, from: 'bo', message, reply_to: null, sent_at: '2026-11-23T10:00:00Z' });
          if (args.channel === 'history') {
            if (!args.cursor) return ok({ messages: [said('01N2', 'The newest')], next: 'p2' });
            if (args.cursor === 'p2') return ok({ messages: [said('01N1', 'The one linked to')], next: 'p3' });
            return ok({ messages: [said('01N0', 'The first')] });
          }
          // #flaky: the newest, then a page Kolab fails to give until mockEarlierOk.
          if (args.channel === 'flaky') {
            if (!args.cursor) return ok({ messages: [said('01F2', 'The newest')], next: 'p2' });
            if (!mockEarlierOk) throw new Error('Kolab is busy');
            return ok({ messages: [said('01F1', 'The one linked to')] });
          }
          if (args.channel === 'endless') return ok({ messages: [said(`01E${String(args.cursor ?? 'p0')}`, 'More')], next: `${String(args.cursor ?? 'p0')}x` });
          // #long: pages of three, newest first, as pageBothWays gives them: around a message, older
          // (`o:<id>`), newer (`n:<id>`), or the newest.
          if (args.channel === 'long') {
            const page = (ids: string[], older: boolean, newer?: boolean) => ok({
              messages: [...ids].reverse().map((id) => said(id, `Message ${id}`)),
              next: older ? `o:${ids[0]}` : null, ...(newer === undefined ? {} : { newer: newer ? `n:${ids[ids.length - 1]}` : null }),
            });
            const cursor = String(args.cursor ?? '');
            if (args.around) {
              const i = mockLong.indexOf(String(args.around));
              if (i < 0) return { isError: true, content: [{ type: 'text', text: `no message ${String(args.around)} in #long` }] };
              const ids = mockLong.slice(Math.max(0, i - 1), i + 2);
              return page(ids, mockLong.indexOf(ids[0]!) > 0, mockLong.indexOf(ids[ids.length - 1]!) < mockLong.length - 1);
            }
            if (cursor.startsWith('o:')) {
              const i = mockLong.indexOf(cursor.slice(2));
              return page(mockLong.slice(Math.max(0, i - 3), i), i - 3 > 0);
            }
            if (cursor.startsWith('n:')) {
              if (!mockNewerOk) throw new Error('Kolab is busy');
              const i = mockLong.indexOf(cursor.slice(2));
              const ids = mockLong.slice(i + 1, i + 4);
              return page(ids, true, i + 4 < mockLong.length);
            }
            return page(mockLong.slice(-3), mockLong.length > 3);
          }
          return ok({ messages: [] });
        }
        case 'konjir_whoami': return ok({ actor: 'ann', kolab: 'hub', role: 'product', kind: 'person', subscribe: [] });
        case 'konjir_get_notification_prefs': return ok(mockPrefs);
        case 'konjir_set_notification_prefs': {
          mockPrefs = { ...mockPrefs, level: args.level as string, agents: { ...mockPrefs.agents, ...(args.agents as Record<string, string> | undefined) } };
          return ok(mockPrefs);
        }
        default: return ok({ agents: [], items: [], conversations: [] });
      }
    },
  }),
}));

/* eslint-disable import/first */
import { AuthProvider } from '../src/auth/AuthProvider';
import NotificationSettings from '../app/[team]/notifications';
import YourAgent from '../app/[team]/agent/[actor]';
import Conversation from '../app/[team]/c/[kind]/[name]';
import TeamSettings from '../app/[team]/team';
import * as routes from '../src/routes';
import type { TeamsAdapter } from '../src/kolab/teams';
/* eslint-enable import/first */

const NS = 'konnect.kolab.konjir.com_mcp';
const signedIn = (): SecureKV => {
  const m = new Map<string, string>([[`${NS}.login`, JSON.stringify({ actor: 'ann', team: 'hub', role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 })]]);
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
};
let qc: QueryClient | undefined;
const app = (children: ReactNode, adapter?: TeamsAdapter) => (
  <QueryClientProvider client={(qc = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always', gcTime: Infinity } } }))}>
    <AuthProvider kv={signedIn()} {...(adapter ? { adapter } : {})}>{children}</AuthProvider>
  </QueryClientProvider>
);
const settle = (ms = 200) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

// Whole screens render slowly on a busy CI runner; past Jest's 5 s a timed-out test's work runs on into the next.
jest.setTimeout(30_000);

afterEach(async () => { await cleanup(); qc?.clear(); });
beforeEach(() => {
  mockKept.clear();
  mockCalls.length = 0;
  mockRedirects.length = 0;
  mockParams = {};
  mockAround = false;
  mockNewerOk = true;
  mockOffset = 1000;
  mockScrolledTo.length = 0;
  mockLong = Array.from({ length: 12 }, (_, i) => `01L${String(i + 10)}`);
  mockPrefs = { kolab: 'hub', level: 'all', muted_channels: [], hide_preview: false, agents: { 'ann-helper': 'stuck' } };
});

describe('Notifications', () => {
  test('what the phone kept never replaces Kolab\'s answer, even when it comes back later', async () => {
    // A stale copy on the phone says none; Kolab says all.
    mockKept.set('konnect.notify.hub', JSON.stringify({ level: 'none', muted: [], hidePreview: false, agents: {} }));
    await render(app(<NotificationSettings />));
    await settle();
    expect(mockCalls.some((c) => c.name === 'konjir_get_notification_prefs')).toBe(true);
    // The next save starts from Kolab's prefs, not the phone's.
    await fireEvent(screen.getByTestId('hide-preview'), 'valueChange', true);
    await settle();
    expect(mockCalls.filter((c) => c.name === 'konjir_set_notification_prefs').at(-1)?.args).toMatchObject({ level: 'all', hide_preview: true });
  });

  test('changing one agent sends that agent alone, so one since removed never fails the save', async () => {
    mockPrefs.agents = { 'ann-helper': 'stuck', 'ann-gone': 'never' };
    await render(app(<NotificationSettings />));
    await settle();
    await fireEvent.press(screen.getByTestId('agent-notify-ann-helper-all'));
    await settle();
    const set = mockCalls.filter((c) => c.name === 'konjir_set_notification_prefs');
    expect(set).toHaveLength(1);
    expect(set[0]!.args.agents).toEqual({ 'ann-helper': 'all' });
    // A change that isn't an agent's sends no agents at all.
    await fireEvent(screen.getByTestId('hide-preview'), 'valueChange', true);
    await settle();
    expect(mockCalls.filter((c) => c.name === 'konjir_set_notification_prefs').at(-1)?.args).not.toHaveProperty('agents');
  });

  test('settings an earlier build kept on the phone move to Kolab once, for the team shown, then leave the phone', async () => {
    mockKept.set('konnect.agent-notify.hub', JSON.stringify({ 'ann-helper': 'all', 'ann-gone': 'never' }));
    await render(app(<NotificationSettings />));
    await settle();
    const set = mockCalls.filter((c) => c.name === 'konjir_set_notification_prefs');
    expect(set).toHaveLength(1);
    expect(set[0]!.args.agents).toEqual({ 'ann-helper': 'all' });
    expect(mockPrefs.agents['ann-helper']).toBe('all');
    expect(mockKept.has('konnect.agent-notify.hub')).toBe(false);
  });
});

describe('the agent screen', () => {
  test('someone else\'s agent has the same screen, with its owner and a Message button, and Kolab\'s owner tools are never asked about it', async () => {
    mockParams = { actor: 'bo-builder' };
    await render(app(<YourAgent />));
    await settle();
    expect(mockRedirects).toEqual([]);
    expect(screen.getByTestId('agent-owner').props.children).toBe("bo's agent");
    expect(screen.getByTestId('message-agent')).toBeTruthy();
    expect(screen.queryByTestId('agent-tab-activity')).toBeNull();
    expect(mockCalls.filter((c) => ['konjir_agent_activity', 'konjir_list_agent_conversations'].includes(c.name))).toEqual([]);
  });

  test('a deleted account\'s agent is named so, with no one to message', async () => {
    mockParams = { actor: `${GONE}-1` };
    await render(app(<YourAgent />));
    await settle();
    expect(screen.getByTestId('agent-owner').props.children).toBe('An agent of a deleted account');
    expect(screen.getByText('a deleted account')).toBeTruthy();
    expect(screen.queryByText(new RegExp(GONE))).toBeNull();
    expect(screen.queryByTestId('message-agent')).toBeNull();
  });

  test('your own agent\'s are asked once the members list says it is yours', async () => {
    mockParams = { actor: 'ann-helper' };
    await render(app(<YourAgent />));
    await settle();
    expect(mockRedirects).toEqual([]);
    expect(mockCalls.find((c) => c.name === 'konjir_agent_activity')?.args).toMatchObject({ agent: 'ann-helper' });
    expect(screen.getByTestId('agent-owner').props.children).toBe('Your agent');
    expect(screen.getByTestId('agent-tab-activity')).toBeTruthy();
  });
});

describe('a conversation opened at a message (`?message=`)', () => {
  test('reads back until the message is loaded, no further, and marks it', async () => {
    mockParams = { kind: 'channel', name: 'history', message: '01N1' };
    await render(app(<Conversation />));
    await settle();
    expect(mockCalls.filter((c) => c.name === 'konjir_list_channel_messages').map((c) => c.args.cursor ?? null)).toEqual([null, 'p2']);
    // A Kolab whose lists don't open at a message is never asked to.
    expect(mockCalls.some((c) => 'around' in c.args)).toBe(false);
    expect(screen.getByTestId('msg-01N1').props['aria-current']).toBe('true');
    expect(screen.getByTestId('msg-01N2').props['aria-current']).toBeUndefined();
    expect(screen.queryByTestId('message-not-found')).toBeNull();
  });

  test('reads back ten pages at most, then says the message is further back', async () => {
    mockParams = { kind: 'channel', name: 'endless', message: '01ZZ' };
    await render(app(<Conversation />));
    for (let i = 0; i < 6; i++) await settle();
    expect(mockCalls.filter((c) => c.name === 'konjir_list_channel_messages')).toHaveLength(11);
    expect(screen.getByTestId('message-not-found')).toBeTruthy();
  });
});

test('a page that can\'t be read stops the reading back, says so, and Retry goes on', async () => {
  mockEarlierOk = false;
  mockParams = { kind: 'channel', name: 'flaky', message: '01F1' };
  await render(app(<Conversation />));
  for (let i = 0; i < 4; i++) await settle();
  const asked = () => mockCalls.filter((c) => c.name === 'konjir_list_channel_messages' && c.args.cursor === 'p2').length;
  expect(asked()).toBe(1);
  expect(screen.getByText('Couldn\'t load earlier messages')).toBeTruthy();
  for (let i = 0; i < 4; i++) await settle();
  expect(asked()).toBe(1); // no retrying on its own
  mockEarlierOk = true;
  await fireEvent.press(screen.getByTestId('earlier-retry'));
  await settle();
  expect(screen.getByTestId('msg-01F1').props['aria-current']).toBe('true');
  expect(screen.queryByTestId('earlier-failed')).toBeNull();
});

describe('a conversation opened at a message, by a Kolab that opens it there (`around`)', () => {
  const listed = () => mockCalls.filter((c) => c.name === 'konjir_list_channel_messages' && c.args.channel === 'long').map((c) => c.args.around ? `around ${String(c.args.around)}` : String(c.args.cursor ?? 'newest'));
  // The list's rows, as given it: a list renders only the first few of them at once.
  const shown = () => (screen.getByTestId('messages').props.data as { type: string; msg?: { id: string } }[]).flatMap((r) => (r.type === 'message' ? [r.msg!.id] : []));

  test('reads one page around it, marks it, and reads older and newer pages as the list reaches either end', async () => {
    mockAround = true;
    mockParams = { kind: 'channel', name: 'long', message: '01L15' };
    await render(app(<Conversation />));
    await settle(500); // scrolled to it, after which newer pages are read
    expect(listed()).toEqual(['around 01L15']);
    expect(shown()).toEqual(['01L16', '01L15', '01L14']);
    expect(screen.getByTestId('msg-01L15').props['aria-current']).toBe('true');
    expect(screen.queryByTestId('message-not-found')).toBeNull();
    // Older, through next.
    await fireEvent(screen.getByTestId('messages'), 'endReached');
    await settle();
    expect(listed()).toEqual(['around 01L15', 'o:01L14']);
    // Newer, through newer, until there are none.
    expect(screen.getByTestId('jump-newest')).toBeTruthy();
    await fireEvent(screen.getByTestId('messages'), 'startReached');
    await settle();
    await fireEvent(screen.getByTestId('messages'), 'startReached');
    await settle();
    await fireEvent(screen.getByTestId('messages'), 'startReached');
    await settle();
    expect(listed()).toEqual(['around 01L15', 'o:01L14', 'n:01L16', 'n:01L19']);
    expect(shown()).toEqual(['01L21', '01L20', '01L19', '01L18', '01L17', '01L16', '01L15', '01L14', '01L13', '01L12', '01L11']);
    expect(screen.queryByTestId('jump-newest')).toBeNull();
    expect(screen.getByTestId('msg-01L15').props['aria-current']).toBe('true');
  });

  test('a live update, once the newest is read, shows what is new', async () => {
    mockAround = true;
    mockParams = { kind: 'channel', name: 'long', message: '01L19' };
    await render(app(<Conversation />));
    await settle(500); // scrolled to it, after which newer pages are read
    await fireEvent(screen.getByTestId('messages'), 'startReached');
    await settle();
    expect(shown()).toEqual(['01L21', '01L20', '01L19', '01L18']);
    mockLong.push('01L22');
    await act(async () => { await qc!.invalidateQueries({ queryKey: ['hub'] }); });
    await settle();
    expect(shown()[0]).toBe('01L22');
    expect(screen.getByTestId('msg-01L19').props['aria-current']).toBe('true');
  });

  test('a newer page that can\'t be read says so, and Retry reads it', async () => {
    mockAround = true;
    mockNewerOk = false;
    mockParams = { kind: 'channel', name: 'long', message: '01L15' };
    await render(app(<Conversation />));
    await settle(500); // scrolled to it, after which newer pages are read
    await fireEvent(screen.getByTestId('messages'), 'startReached');
    await settle();
    expect(screen.getByText('Couldn\'t load newer messages')).toBeTruthy();
    await fireEvent(screen.getByTestId('messages'), 'startReached');
    await settle();
    expect(listed().filter((l) => l.startsWith('n:'))).toHaveLength(1); // no retrying on its own
    mockNewerOk = true;
    await fireEvent.press(screen.getByTestId('newer-retry'));
    await settle();
    expect(screen.queryByTestId('newer-failed')).toBeNull();
    expect(shown()[0]).toBe('01L19');
  });

  test('a message Kolab says isn\'t there opens the newest, and says so at once', async () => {
    mockAround = true;
    mockParams = { kind: 'channel', name: 'long', message: '01ZZ' };
    await render(app(<Conversation />));
    await settle(500); // scrolled to it, after which newer pages are read
    expect(listed()).toEqual(['around 01ZZ', 'newest']);
    expect(shown()).toEqual(['01L21', '01L20', '01L19']);
    expect(screen.getByTestId('message-not-found').props.children).toBe('The message this link is to isn\'t in this conversation.');
  });

  test('"Jump to the newest" leaves the message for the conversation\'s newest', async () => {
    mockAround = true;
    mockParams = { kind: 'channel', name: 'long', message: '01L12' };
    await render(app(<Conversation />));
    await settle(500); // scrolled to it, after which newer pages are read
    await fireEvent.press(screen.getByTestId('jump-newest'));
    await settle();
    expect(listed()).toEqual(['around 01L12', 'newest']);
    expect(shown()).toEqual(['01L21', '01L20', '01L19']);
    expect(screen.queryByTestId('jump-newest')).toBeNull();
    expect(screen.queryByTestId('message-not-found')).toBeNull();
  });

  test('a message near the newest: newer pages are read once the list is at it, while it stays at the newest end', async () => {
    mockAround = true;
    mockOffset = 0;
    mockParams = { kind: 'channel', name: 'long', message: '01L18' };
    await render(app(<Conversation />));
    await settle(500);
    for (let i = 0; i < 3; i++) await settle();
    expect(listed()).toEqual(['around 01L18', 'n:01L19']);
    expect(shown()[0]).toBe('01L21');
    expect(screen.queryByTestId('jump-newest')).toBeNull();
  });

  test('"Jump to the newest" scrolls there once the newest is read', async () => {
    mockAround = true;
    mockParams = { kind: 'channel', name: 'long', message: '01L12' };
    await render(app(<Conversation />));
    await settle(500);
    mockScrolledTo.length = 0;
    await fireEvent.press(screen.getByTestId('jump-newest'));
    await settle();
    expect(mockScrolledTo).toEqual([0]);
  });

  test('sending from a conversation opened at a message goes to the newest, where it shows', async () => {
    mockAround = true;
    mockParams = { kind: 'channel', name: 'long', message: '01L12' };
    await render(app(<Conversation />));
    await settle(500);
    mockScrolledTo.length = 0;
    await fireEvent.changeText(screen.getByTestId('composer'), 'Hello from back here');
    await fireEvent.press(screen.getByTestId('send'));
    await settle();
    expect(listed()).toContain('newest');
    expect(mockScrolledTo).toContain(0);
    expect(screen.queryByTestId('jump-newest')).toBeNull();
  });

  test('a message a channel\'s filter (`only`) hides is shown all the same, marked, the filter off', async () => {
    mockAround = true;
    mockParams = { kind: 'channel', name: 'long', message: '01L15', only: 'ann-helper' };
    await render(app(<Conversation />));
    await settle(500);
    expect(screen.getByTestId('msg-01L15').props['aria-current']).toBe('true');
    expect(screen.queryByTestId('filter-banner')).toBeNull();
    expect(mockScrolledTo.length).toBeGreaterThan(0);
  });

  test('one of your agents\' DMs opens at the message too, read as its owner', async () => {
    mockAround = true;
    mockParams = { kind: 'dm', name: 'bo', as: 'ann-helper', message: '01X1' };
    await render(app(<Conversation />));
    await settle(500); // scrolled to it, after which newer pages are read
    expect(mockCalls.find((c) => c.name === 'konjir_list_agent_messages')?.args).toMatchObject({ agent: 'ann-helper', with: 'bo', around: '01X1' });
  });
});

describe('a direct message with a deleted account', () => {
  test('is named "a deleted account", never by its id, opens no profile, and has a note in place of the composer', async () => {
    mockParams = { kind: 'dm', name: GONE };
    await render(app(<Conversation />));
    await settle();
    expect(screen.getByTestId('deleted-note')).toBeTruthy();
    expect(screen.getByText(/This account was deleted, so there's no one to message/)).toBeTruthy();
    expect(screen.queryByTestId('composer')).toBeNull();
    expect(screen.getAllByText('a deleted account').length).toBeGreaterThan(0);
    expect(screen.queryByText(new RegExp(GONE))).toBeNull();
    expect(screen.getByText('Bye now')).toBeTruthy();
  });

  test('anyone else\'s has its composer', async () => {
    mockParams = { kind: 'dm', name: 'bo' };
    await render(app(<Conversation />));
    await settle();
    expect(screen.getByTestId('composer')).toBeTruthy();
    expect(screen.queryByTestId('deleted-note')).toBeNull();
  });
});

describe('leaving a team', () => {
  test('goes on to another of the person\'s teams by its address, whose layout moves the sign-in there', async () => {
    const adapter: TeamsAdapter = {
      list: async () => ({ teams: [{ kolab: 'side', role: 'product', owner: 'bo', current: false, unread: 0, unread_more: false, mentions: 0, mentions_more: false }], invitations: [], switching: true }),
      switchTo: jest.fn(async () => { throw new Error('not here: the address moves the sign-in'); }),
      accept: async () => { throw new Error('not here'); },
      decline: async () => undefined,
      make: async () => { throw new Error('not here'); },
    };
    const opened = jest.spyOn(routes, 'openTeam').mockImplementation(() => undefined);
    // Leave, confirmed.
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => { buttons?.at(-1)?.onPress?.(); });
    mockParams = { team: 'hub' };
    await render(app(<TeamSettings />, adapter));
    await settle();
    await fireEvent.press(screen.getByTestId('leave'));
    await settle();
    expect(mockCalls.some((c) => c.name === 'konjir_leave_kolab')).toBe(true);
    expect(opened).toHaveBeenCalledWith('side');
    expect(adapter.switchTo).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });
});
