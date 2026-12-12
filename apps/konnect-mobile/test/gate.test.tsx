import { describe, expect, jest, test } from '@jest/globals';
import { screen } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import type { SecureKV } from '../src/auth/store';
import type { MyTeams, TeamsAdapter } from '../src/kolab/teams';

jest.mock('expo-sqlite/kv-store', () => {
  const m = new Map<string, string>();
  return { __esModule: true, default: { getItem: async (k: string) => m.get(k) ?? null, setItem: async (k: string, v: string) => { m.set(k, v); }, removeItem: async (k: string) => { m.delete(k); } } };
});

/** The secure store, as a Map, signed in (to `team`) or not, at the app's default Kolab URL. */
function storeWith(team?: string): SecureKV {
  const m = new Map<string, string>();
  if (team) m.set('konnect.kolab.konjir.com_mcp.login', JSON.stringify({ actor: 'ann', team, role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 }));
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
}

let mockKv: SecureKV;
// The person's teams, as Kolab lists them: hub's alone, unless a test says otherwise.
let mockTeams: MyTeams;
const team = (kolab: string, current = false) => ({ kolab, role: 'product', owner: 'ann', current, unread: 0, unread_more: false, mentions: 0, mentions_more: false });
const mockAdapter: TeamsAdapter = {
  list: async () => mockTeams,
  switchTo: () => new Promise(() => undefined),
  accept: async () => { throw new Error('not here'); },
  decline: async () => undefined,
  make: async () => { throw new Error('not here'); },
};
jest.mock('../src/auth/AuthProvider', () => {
  const actual = jest.requireActual<typeof import('../src/auth/AuthProvider')>('../src/auth/AuthProvider');
  return { ...actual, AuthProvider: ({ children }: { children: ReactNode }) => <actual.AuthProvider kv={mockKv} adapter={mockAdapter}>{children}</actual.AuthProvider> };
});
// Push: a simulator gets no token (Device.isDevice is false), and nothing is tapped.
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), addNotificationResponseReceivedListener: () => ({ remove: jest.fn() }), getLastNotificationResponse: () => null, setBadgeCountAsync: async () => true }));
// Home reads the team from Kolab; here the gate is what's tested, so nothing answers but the
// person's teams (mockAdapter).
jest.mock('../src/auth/mcp', () => ({ teamClient: async () => ({ close: async () => undefined, listTools: () => new Promise(() => undefined), callTool: () => new Promise(() => undefined) }) }));

/** A conversation, as the address gives it: which team, which conversation, and its query. */
function ConversationStub() {
  const p = useLocalSearchParams();
  return <Text testID="conversation-stub">{JSON.stringify(p)}</Text>;
}

const routes = () => ({
  _layout: require('../app/_layout').default,
  index: require('../app/index').default,
  'sign-in': require('../app/sign-in').default,
  '[team]/_layout': require('../app/[team]/_layout').default,
  '[team]/(tabs)/_layout': require('../app/[team]/(tabs)/_layout').default,
  '[team]/(tabs)/index': require('../app/[team]/(tabs)/index').default,
  '[team]/(tabs)/you': require('../app/[team]/(tabs)/you').default,
  '[team]/(tabs)/dms': require('../app/[team]/(tabs)/dms').default,
  '[team]/(tabs)/activity': require('../app/[team]/(tabs)/activity').default,
  '[team]/c/[kind]/[name]': ConversationStub,
  '+not-found': require('../app/+not-found').default,
});

// Rendering the whole router (every tab's screen) is the slowest thing these tests do: under a
// loaded machine it can take longer than Jest's default 5 s, which says nothing about the gate.
const ROUTER_MS = 30_000;

describe('the auth gate', () => {
  test('signed in to no team, the app is the sign-in screen and nothing else, even for a deep link', async () => {
    mockKv = storeWith();
    await renderRouter(routes(), { initialUrl: '/expo-development-client?url=http%3A%2F%2F127.0.0.1%3A8081' });
    expect(await screen.findByTestId('sign-in-screen', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByLabelText('Konjir')).toBeTruthy();
    expect(screen.queryByTestId('you')).toBeNull();
    expect(screen.queryByTestId('home')).toBeNull();
  }, ROUTER_MS);

  test('signed in, the tabs, and no sign-in screen; `/` is the team\'s Home, under its name', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/' });
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.queryByTestId('sign-in-screen')).toBeNull();
    expect(screen).toHavePathname('/hub');
  }, ROUTER_MS);
});

describe('addresses that name the team', () => {
  test('a team\'s screen opens in it, when it is the sign-in\'s', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/hub/c/channel/general?message=01M1' });
    expect(JSON.parse((await screen.findByTestId('conversation-stub', {}, { timeout: 10_000 })).props.children as string)).toEqual({ team: 'hub', kind: 'channel', name: 'general', message: '01M1' });
  }, ROUTER_MS);

  test('an address from before teams were named in it opens the same screen in the sign-in\'s team, its query kept', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/c/channel/general?only=ann-helper' });
    expect(JSON.parse((await screen.findByTestId('conversation-stub', {}, { timeout: 10_000 })).props.children as string)).toEqual({ team: 'hub', kind: 'channel', name: 'general', only: 'ann-helper' });
    expect(screen).toHavePathname('/hub/c/channel/general');
  }, ROUTER_MS);

  test('one with a single part, a screen\'s name, does too, never taken for a team', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/dms' });
    expect(await screen.findByTestId('dms', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/hub/dms');
  }, ROUTER_MS);

  test('another of the person\'s teams: the sign-in moves there, and says so meanwhile', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/side/c/channel/ops' });
    expect(await screen.findByText('Switching to side…', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.queryByTestId('conversation-stub')).toBeNull(); // never hub's #ops under side's address
  }, ROUTER_MS);

  test('a team the person isn\'t in: they are told so, with a way to theirs', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/elsewhere/c/channel/general' });
    expect(await screen.findByText('You\'re not in elsewhere', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByTestId('go-current')).toBeTruthy();
    expect(screen.queryByTestId('conversation-stub')).toBeNull();
  }, ROUTER_MS);
});
