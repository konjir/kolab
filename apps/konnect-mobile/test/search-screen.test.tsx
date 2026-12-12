import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import type { SecureKV } from '../src/auth/store';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), AndroidImportance: {} }));

// The address's params, as a store the screen reads and router.setParams writes, as expo-router's do.
let mockParams: Record<string, string | string[]> = {};
// Whether the screen is in front: a result opened over it takes it out of focus.
let mockFocused = true;
const mockFocusListeners = new Set<() => void>();
const mockFocus = (on: boolean) => { mockFocused = on; mockFocusListeners.forEach((f) => f()); };
const mockListeners = new Set<() => void>();
const mockSetParams = jest.fn((p: Record<string, string | undefined>) => {
  const next = { ...mockParams };
  for (const [k, v] of Object.entries(p)) { if (v === undefined) delete next[k]; else next[k] = v; }
  mockParams = next;
  mockListeners.forEach((f) => f());
});
const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect, useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
  return {
    Stack: { Screen: () => null },
    useFocusEffect: (f: () => (() => void) | void) => {
      const on = useSyncExternalStore((l: () => void) => { mockFocusListeners.add(l); return () => { mockFocusListeners.delete(l); }; }, () => mockFocused);
      useEffect(() => (on ? f() : undefined), [on, f]);
    },
    useLocalSearchParams: () => useSyncExternalStore((f: () => void) => { mockListeners.add(f); return () => { mockListeners.delete(f); }; }, () => mockParams),
    useRouter: () => ({ push: mockPush, replace: jest.fn(), setParams: mockSetParams }),
  };
});

const result = (id: string, conversation: Record<string, string>, excerpt: string, marks: [number, number][], from = 'bo') => ({
  id, from, message: excerpt, reply_to: null, sent_at: '2026-12-11T10:00:00Z', conversation, excerpt, marks,
  ...(conversation.kind === 'channel' ? { channel: conversation.name, mentions: [] } : { to: 'ann', read_at: null }),
});

/** Kolab's konjir_search_messages, as hub's would answer: each call recorded. */
const mockSearches: Record<string, unknown>[] = [];
let mockSecondPageOk = true;
jest.mock('../src/auth/mcp', () => ({
  teamClient: async () => ({
    close: async () => undefined,
    listTools: async () => ({ tools: [{ name: 'konjir_search_messages', inputSchema: { properties: { query: {}, in: {}, cursor: {}, limit: {} } } }] }),
    callTool: async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
      const ok = (structuredContent: unknown) => ({ structuredContent });
      if (name === 'konjir_list_members') return ok({ members: [
        { actor: 'ann', kind: 'person', owner: null }, { actor: 'bo', kind: 'person', owner: null },
        { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper' },
      ] });
      if (name !== 'konjir_search_messages') return ok({});
      mockSearches.push(args);
      const q = String(args.query);
      if (q === '-deploy') return { isError: true, content: [{ type: 'text', text: '"-deploy" only leaves words out: give a word to find too' }] };
      if (q === 'nothing') return ok({ query: q, results: [], next: null });
      if (args.in === '#ops') return ok({ query: q, results: [result('01O1', { kind: 'channel', name: 'ops' }, 'deploy ops', [[0, 6]])], next: null });
      if (!args.cursor) {
        return ok({ query: q, results: [
          result('01G9', { kind: 'channel', name: 'general' }, 'the deploy is out', [[4, 10]]),
          result('01D8', { kind: 'dm', name: 'bo' }, 'did you deploy? 🚀 deploy', [[8, 14], [19, 25]]),
          result('01A7', { kind: 'dm', name: 'bo', as: 'ann-helper' }, 'deploying now', [[0, 9]], 'ann-helper'),
        ], next: 's2' });
      }
      if (!mockSecondPageOk) throw new Error('Kolab is busy');
      return ok({ query: q, results: [result('01G5', { kind: 'channel', name: 'general' }, 'an older deploy', [[9, 15]])], next: null });
    },
  }),
}));

/* eslint-disable import/first */
import { AuthProvider } from '../src/auth/AuthProvider';
import Search from '../app/[team]/search';
import { searches } from '../src/kolab/hooks';
/* eslint-enable import/first */

const NS = 'konnect.kolab.konjir.com_mcp';
const signedIn = (): SecureKV => {
  const m = new Map<string, string>([[`${NS}.login`, JSON.stringify({ actor: 'ann', team: 'hub', role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 })]]);
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
};
let qc: QueryClient | undefined;
const app = (children: ReactNode) => (
  <QueryClientProvider client={(qc = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always', gcTime: Infinity } } }))}>
    <AuthProvider kv={signedIn()}>{children}</AuthProvider>
  </QueryClientProvider>
);
const settle = (ms = 200) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** What a result's excerpt shows, its bold parts in brackets. */
const excerpt = (id: string) => {
  const kids = [screen.getByTestId(`excerpt-${id}`).props.children].flat(3) as unknown[];
  return kids.map((k) => (typeof k === 'string' ? k : (StyleSheet.flatten((k as { props: { style: object } }).props.style) as { fontWeight?: string } | undefined)?.fontWeight === '700' ? `[${(k as { props: { children: string } }).props.children}]` : '?')).join('');
};

jest.setTimeout(30_000);
afterEach(async () => { await cleanup(); qc?.clear(); });
beforeEach(() => {
  mockParams = {};
  mockSearches.length = 0;
  mockSetParams.mockClear();
  mockPush.mockClear();
  mockSecondPageOk = true;
  mockFocused = true;
  searches.clear();
});

describe('the search screen', () => {
  test('an address with q searches it at once: results grouped by conversation, newest first, with their words in bold', async () => {
    mockParams = { team: 'hub', q: 'deploy' };
    await render(app(<Search />));
    await settle();
    expect(mockSearches).toEqual([{ query: 'deploy', limit: 20 }]);
    expect(screen.getByTestId('search-field').props.value).toBe('deploy');
    const headers = screen.getAllByRole('header').map((h) => h.props.children);
    expect(headers).toEqual(['#general', '@bo', '@ann/helper and @bo']);
    expect(excerpt('01G9')).toBe('the [deploy] is out');
    expect(excerpt('01D8')).toBe('did you [deploy]? 🚀 [deploy]');
    expect(excerpt('01A7')).toBe('[deploying] now');
    // Each with its sender and time.
    expect(screen.getAllByText('bo').length).toBeGreaterThan(0);
    expect(screen.getByText('@ann/helper')).toBeTruthy();
  });

  test('scrolling to the end reads the next page, after what is shown', async () => {
    mockParams = { team: 'hub', q: 'deploy' };
    await render(app(<Search />));
    await settle();
    await fireEvent(screen.getByTestId('search-results'), 'endReached');
    await settle();
    expect(mockSearches.map((s) => s.cursor ?? null)).toEqual([null, 's2']);
    // A page read later never moves a row shown: its #general is a group of its own, after the rest.
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['#general', '@bo', '@ann/helper and @bo', '#general']);
    const ids = (screen.getByTestId('search-results').props.data as { type: string; result?: { id: string } }[]).flatMap((r) => (r.result ? [r.result.id] : []));
    expect(ids).toEqual(['01G9', '01D8', '01A7', '01G5']);
    expect(excerpt('01G5')).toBe('an older [deploy]');
    // No more pages: the end asks for nothing more.
    await fireEvent(screen.getByTestId('search-results'), 'endReached');
    await settle();
    expect(mockSearches).toHaveLength(2);
  });

  test('a page that can\'t be read says so, and Retry reads it', async () => {
    mockSecondPageOk = false;
    mockParams = { team: 'hub', q: 'deploy' };
    await render(app(<Search />));
    await settle();
    await fireEvent(screen.getByTestId('search-results'), 'endReached');
    await settle();
    expect(screen.getByTestId('more-failed')).toBeTruthy();
    expect(screen.getByText(/Kolab is busy/)).toBeTruthy();
    expect(screen.getByTestId('result-01G9')).toBeTruthy(); // what was found stays
    mockSecondPageOk = true;
    await fireEvent.press(screen.getByTestId('more-retry'));
    await settle();
    expect(screen.queryByTestId('more-failed')).toBeNull();
    expect(excerpt('01G5')).toBe('an older [deploy]');
  });

  test('typing searches once a word of two letters has rested, and puts the query in the address', async () => {
    mockParams = { team: 'hub' };
    await render(app(<Search />));
    await settle();
    expect(screen.getByTestId('search-status')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('search-field'), 'd');
    await settle(450);
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockSearches).toHaveLength(0);
    expect(screen.getByText('Keep typing, or press Enter to search.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('search-field'), 'de');
    await fireEvent.changeText(screen.getByTestId('search-field'), 'dep');
    await fireEvent.changeText(screen.getByTestId('search-field'), 'deploy');
    await settle(100);
    expect(mockSearches).toHaveLength(0); // still typing
    await settle(450);
    expect(mockSetParams.mock.calls).toEqual([[{ q: 'deploy' }]]);
    expect(mockParams).toEqual({ team: 'hub', q: 'deploy' });
    expect(mockSearches.map((s) => s.query)).toEqual(['deploy']);
    expect(screen.getByTestId('result-01G9')).toBeTruthy();
  });

  test('Enter searches at once, whatever was typed, and a refusal shows Kolab\'s words', async () => {
    mockParams = { team: 'hub' };
    await render(app(<Search />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('search-field'), '-deploy');
    await fireEvent(screen.getByTestId('search-field'), 'submitEditing');
    await settle();
    expect(mockParams.q).toBe('-deploy');
    expect(screen.getByText('"-deploy" only leaves words out: give a word to find too')).toBeTruthy();
    expect(screen.queryByTestId('search-empty')).toBeNull();
  });

  test('nothing found says so', async () => {
    mockParams = { team: 'hub', q: 'nothing' };
    await render(app(<Search />));
    await settle();
    expect(screen.getByTestId('search-empty').props.children).toBe('Nothing found for “nothing”.');
  });

  test('`in` narrows it to one conversation, as a chip that takes it away', async () => {
    mockParams = { team: 'hub', q: 'deploy', in: '#ops' };
    await render(app(<Search />));
    await settle();
    expect(mockSearches).toEqual([{ query: 'deploy', limit: 20, in: '#ops' }]);
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['#ops']);
    await fireEvent.press(screen.getByTestId('search-in'));
    await settle();
    expect(mockParams).toEqual({ team: 'hub', q: 'deploy' });
    expect(mockSearches.at(-1)).toEqual({ query: 'deploy', limit: 20 });
    expect(screen.queryByTestId('search-in')).toBeNull();
  });

  test('a query the address changes to elsewhere (Back, a link) is what the field holds, and is searched', async () => {
    mockParams = { team: 'hub', q: 'nothing' };
    await render(app(<Search />));
    await settle();
    await act(async () => { mockSetParams({ q: 'deploy' }); });
    await settle(450);
    expect(screen.getByTestId('search-field').props.value).toBe('deploy');
    expect(mockSearches.map((s) => s.query)).toEqual(['nothing', 'deploy']);
    expect(mockSetParams).toHaveBeenCalledTimes(1); // the field following the address puts nothing back
  });

  test('a result opens its conversation at it; one of your agents\' DMs read as its owner', async () => {
    mockParams = { team: 'hub', q: 'deploy' };
    await render(app(<Search />));
    await settle();
    await fireEvent.press(screen.getByTestId('result-01G9'));
    await fireEvent.press(screen.getByTestId('result-01D8'));
    await fireEvent.press(screen.getByTestId('result-01A7'));
    expect(mockPush.mock.calls.map(([href]) => href)).toEqual([
      { pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'channel', name: 'general', message: '01G9' } },
      { pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'dm', name: 'bo', message: '01D8' } },
      { pathname: '/[team]/c/[kind]/[name]', params: { team: 'hub', kind: 'dm', name: 'bo', message: '01A7', as: 'ann-helper' } },
    ]);
  });

  test('a result opened over the screen before the typing rested: nothing is put in the address of the screen in front, and coming back the field holds the query its results are for', async () => {
    mockParams = { team: 'hub', q: 'deploy' };
    await render(app(<Search />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('search-field'), 'rollback');
    await act(async () => { mockFocus(false); });
    await settle(450);
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(mockSearches).toHaveLength(1);
    await act(async () => { mockFocus(true); });
    await settle();
    expect(screen.getByTestId('search-field').props.value).toBe('deploy');
    expect(screen.getByTestId('result-01G9')).toBeTruthy();
  });

  test('typing past the app\'s budget a minute waits, and says so', async () => {
    for (let i = 0; i < 15; i++) searches.took();
    mockParams = { team: 'hub' };
    await render(app(<Search />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('search-field'), 'deploy');
    await settle(450);
    expect(screen.getByText('Waiting a moment before searching again…')).toBeTruthy();
    expect(mockSearches).toHaveLength(0);
    // Enter doesn't wait.
    await fireEvent(screen.getByTestId('search-field'), 'submitEditing');
    await settle();
    expect(mockSearches.map((x) => x.query)).toEqual(['deploy']);
    expect(screen.queryByText('Waiting a moment before searching again…')).toBeNull();
  });

  test('Enter on the query shown searches it afresh, from its first page alone', async () => {
    mockParams = { team: 'hub', q: 'deploy' };
    await render(app(<Search />));
    await settle();
    await fireEvent(screen.getByTestId('search-results'), 'endReached');
    await settle();
    expect(mockSearches).toHaveLength(2);
    await fireEvent(screen.getByTestId('search-field'), 'submitEditing');
    await settle();
    expect(mockSearches.map((x) => x.cursor ?? null)).toEqual([null, 's2', null]);
    expect(screen.queryByTestId('result-01G5')).toBeNull();
  });

  test('a query or `in` repeated in the address is taken once, the first', async () => {
    mockParams = { team: 'hub', q: ['deploy', 'other'], in: ['#ops', '#general'] };
    await render(app(<Search />));
    await settle();
    expect(screen.getByTestId('search-field').props.value).toBe('deploy');
    expect(mockSearches).toEqual([{ query: 'deploy', limit: 20, in: '#ops' }]);
  });
});
