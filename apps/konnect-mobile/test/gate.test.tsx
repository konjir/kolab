import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, screen } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import type { ReactNode } from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { useAuth } from '../src/auth/AuthProvider';
import { queryClient } from '../src/kolab/live';
import { openTeam } from '../src/routes';
import type { SecureKV } from '../src/auth/store';
import type { MyTeams, TeamsAdapter } from '../src/kolab/teams';

// The phone's kv-store (the query cache is kept there), emptied for each test.
const mockStored = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async (k: string) => mockStored.get(k) ?? null, setItem: async (k: string, v: string) => { mockStored.set(k, v); }, removeItem: async (k: string) => { mockStored.delete(k); } } }));

/** The secure store, as a Map, signed in (to `team`) or not, at the app's default Kolab URL. */
function storeWith(team?: string, expiresAt = Date.now() + 600_000): SecureKV {
  const m = new Map<string, string>();
  if (team) m.set('konnect.kolab.konjir.com_mcp.login', JSON.stringify({ actor: 'ann', team, role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt }));
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
}

let mockKv: SecureKV;
// The person's teams, as Kolab lists them: hub's alone, unless a test says otherwise.
let mockTeams: MyTeams;
const team = (kolab: string, current = false) => ({ kolab, role: 'product', owner: 'ann', current, unread: 0, unread_more: false, mentions: 0, mentions_more: false });
// How Kolab answers a switch: by default never, so what shows while it is under way stays.
let mockSwitch: (kolab: string) => Promise<{ kolab: string; role: string }>;
// The team Kolab's token endpoint names in a refreshed token's scope (where the grant is).
let mockGrant = 'hub';
// Offline: Kolab can't be reached, so the person's teams can't be read.
let mockOffline = false;
const mockAdapter: TeamsAdapter = {
  list: async () => { if (mockOffline) throw new TypeError('Network request failed'); return mockTeams; },
  switchTo: (_c, kolab) => mockSwitch(kolab),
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
// The tap that launched the app, if a test says there was one, and who hears the taps after.
let mockLaunchTap: unknown = null;
let mockTapped: ((r: unknown) => void) | undefined;
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), addNotificationResponseReceivedListener: (f: (r: unknown) => void) => { mockTapped = f; return { remove: jest.fn() }; }, getLastNotificationResponse: () => mockLaunchTap, clearLastNotificationResponseAsync: async () => undefined, setBadgeCountAsync: async () => true }));
// Home reads the team from Kolab; here the gate is what's tested, so nothing answers but the
// person's teams (mockAdapter).
// Each client asks for its token, so a sign-in whose token has lapsed is renewed, as on a phone.
jest.mock('../src/auth/mcp', () => ({
  teamClient: async (_url: string, o: { token: () => Promise<string> }) => {
    await o.token().catch(() => undefined);
    return { close: async () => undefined, listTools: () => new Promise(() => undefined), callTool: () => new Promise(() => undefined) };
  },
}));

// Kolab's discovery and token endpoints, for a switch's new token and a lapsed one's renewal.
let realFetch: typeof fetch;
beforeEach(() => {
  mockStored.clear();
  mockLaunchTap = null;
  mockOffline = false;
  onlineManager.setOnline(true);
  queryClient.clear();
  mockSwitch = () => new Promise(() => undefined);
  mockGrant = 'hub';
  realFetch = globalThis.fetch;
  const reply = (json: unknown) => ({ ok: true, status: 200, json: async () => json }) as unknown as Response;
  globalThis.fetch = (async (url: string) => {
    if (String(url).includes('/.well-known/')) return reply({ issuer: 'https://kolab.konjir.com', authorization_endpoint: 'https://kolab.konjir.com/oauth/authorize', token_endpoint: 'https://kolab.konjir.com/oauth/token', registration_endpoint: 'https://kolab.konjir.com/oauth/register' });
    return reply({ access_token: `a-${mockGrant}`, refresh_token: 'r-1', expires_in: 900, scope: `konjir kolab:${mockGrant} role:product` });
  }) as typeof fetch;
});
// Each test's app is taken down after it, so none goes on navigating in the next.
afterEach(async () => { await cleanup(); globalThis.fetch = realFetch; jest.restoreAllMocks(); });

/** A Kolab that moves the sign-in where it is asked to, as konjir_switch_team does. */
const switches = (kolab: string) => { mockGrant = kolab; return Promise.resolve({ kolab, role: 'product' }); };

/** A conversation, as the address gives it: which team, which conversation, and its query; and a switch made elsewhere, as another tab's. */
function ConversationStub() {
  const p = useLocalSearchParams();
  const auth = useAuth();
  return (
    <>
      <Text testID="conversation-stub">{JSON.stringify(p)}</Text>
      <Pressable testID="switch-elsewhere" onPress={() => void auth.switchTeam('side')}><Text>side</Text></Pressable>
    </>
  );
}

/** The conversation's params, as the stub shows them. */
const shown = async () => JSON.parse((await screen.findByTestId('conversation-stub', {}, { timeout: 10_000 })).props.children as string) as Record<string, string>;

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
  '[team]/search': require('../app/[team]/search').default,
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

describe('a team named like one of a team\'s screens', () => {
  test('`team`: `/` is its Home, never `/team/team`', async () => {
    mockKv = storeWith('team');
    mockTeams = { teams: [team('team', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/' });
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/team');
  }, ROUTER_MS);

  test('`note`: a conversation in it, the sign-in\'s team or another of the person\'s', async () => {
    mockKv = storeWith('note');
    mockTeams = { teams: [team('note', true), team('hub')], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/note/c/channel/general' });
    expect(await shown()).toEqual({ team: 'note', kind: 'channel', name: 'general' });
    expect(screen).toHavePathname('/note/c/channel/general');
  }, ROUTER_MS);

  test('`note`, another of the person\'s teams: its address switches there, never opens hub\'s note screen', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('note')], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/note' });
    expect(await screen.findByText('Switching to note…', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/note');
  }, ROUTER_MS);

  test('`new`: an old address, signed in to it, opens in it', async () => {
    mockKv = storeWith('new');
    mockTeams = { teams: [team('new', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/dms' });
    expect(await screen.findByTestId('dms', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/new/dms');
  }, ROUTER_MS);

  test('`new`: an old conversation address, signed in to it, opens in it, query kept', async () => {
    mockKv = storeWith('new');
    mockTeams = { teams: [team('new', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/c/channel/general?message=01M1' });
    expect(await shown()).toEqual({ team: 'new', kind: 'channel', name: 'general', message: '01M1' });
  }, ROUTER_MS);

  test('a screen\'s name that is no team of the person\'s is an old address', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('new')], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/dms' });
    expect(await screen.findByTestId('dms', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/hub/dms');
  }, ROUTER_MS);
});

describe('when the sign-in moves', () => {
  test('a switch an address asked for lands there, and stays on it', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = switches;
    await renderRouter(routes(), { initialUrl: '/side/c/channel/ops?message=01M1' });
    expect(await shown()).toEqual({ team: 'side', kind: 'channel', name: 'ops', message: '01M1' });
    expect(screen).toHavePathname('/side/c/channel/ops');
  }, ROUTER_MS);

  test('on a phone, a switch made elsewhere goes to the new team\'s Home', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = switches;
    await renderRouter(routes(), { initialUrl: '/hub/c/channel/general' });
    await shown();
    await fireEvent.press(screen.getByTestId('switch-elsewhere'));
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/side');
  }, ROUTER_MS);

  test('in a browser, a tab whose team the sign-in left stays at its address, says so, and switches back; or by the team menu', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = switches;
    await renderRouter(routes(), { initialUrl: '/hub/c/channel/general' });
    await shown();
    await fireEvent.press(screen.getByTestId('switch-elsewhere'));
    expect(await screen.findByText('This tab is in hub; you switched to side', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/hub/c/channel/general');
    expect(screen.queryByTestId('conversation-stub')).toBeNull();
    await fireEvent.press(await screen.findByTestId('switch-back', {}, { timeout: 10_000 }));
    expect(await shown()).toEqual({ team: 'hub', kind: 'channel', name: 'general' });
    // Again, and this time hub is chosen in the team menu (openTeam), which this tab follows.
    await fireEvent.press(screen.getByTestId('switch-elsewhere'));
    expect(await screen.findByText('This tab is in hub; you switched to side', {}, { timeout: 10_000 })).toBeTruthy();
    await act(async () => openTeam('hub'));
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/hub');
  }, ROUTER_MS);

  test('in a browser, a tab at a team the person has since left says they are no longer in it, with no way back', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = async (kolab) => { mockTeams = { teams: [team('side', true)], invitations: [], switching: true }; return switches(kolab); };
    await renderRouter(routes(), { initialUrl: '/hub/c/channel/general' });
    await shown();
    await fireEvent.press(screen.getByTestId('switch-elsewhere'));
    expect(await screen.findByText('You\'re no longer in hub', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.queryByTestId('switch-back')).toBeNull();
    await fireEvent.press(screen.getByTestId('go-current'));
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/side');
  }, ROUTER_MS);

  test('in a browser, a move by Kolab (the team lost) goes to the new team\'s Home', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    // A lapsed token, renewed by Kolab into side's: the sign-in was moved there.
    mockKv = storeWith('hub', Date.now() - 1_000);
    mockGrant = 'side';
    mockTeams = { teams: [team('side', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/hub/c/channel/general' });
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/side');
  }, ROUTER_MS);

  test('a switch that fails says why, with Try again', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = async () => { throw new Error('Kolab said no'); };
    await renderRouter(routes(), { initialUrl: '/side' });
    expect(await screen.findByText('Couldn\'t switch to side', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByText(/Kolab said no/)).toBeTruthy();
    mockSwitch = switches;
    await fireEvent.press(screen.getByTestId('switch-again'));
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/side');
  }, ROUTER_MS);

  test('a notification\'s tap for another team opens its message there, the sign-in moved', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = switches;
    await renderRouter(routes(), { initialUrl: '/hub/c/channel/general' });
    await shown();
    await act(async () => mockTapped?.({ notification: { request: { identifier: 'n1', content: { data: { team: 'side', channel: 'ops', message_id: '01M1' } } }, date: 1 } }));
    expect(await shown()).toEqual({ team: 'side', kind: 'channel', name: 'ops', message: '01M1' });
    expect(screen).toHavePathname('/side/c/channel/ops');
  }, ROUTER_MS);

  test('a notification\'s tap that launched the app, for another team, opens its message there', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = switches;
    mockLaunchTap = { notification: { request: { identifier: 'n2', content: { data: { team: 'side', channel: 'ops', message_id: '01M1' } } }, date: 2 } };
    await renderRouter(routes(), { initialUrl: '/' });
    expect(await shown()).toEqual({ team: 'side', kind: 'channel', name: 'ops', message: '01M1' });
    expect(screen).toHavePathname('/side/c/channel/ops');
  }, ROUTER_MS);

  test('a notification\'s tap that launched the app, for its team, opens its message', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockLaunchTap = { notification: { request: { identifier: 'n3', content: { data: { team: 'hub', channel: 'ops', message_id: '01M1' } } }, date: 3 } };
    await renderRouter(routes(), { initialUrl: '/' });
    expect(await shown()).toEqual({ team: 'hub', kind: 'channel', name: 'ops', message: '01M1' });
  }, ROUTER_MS);
});

describe('offline, the person\'s teams unread', () => {
  const offline = () => { mockOffline = true; onlineManager.setOnline(false); };

  test('an old address opens in the sign-in\'s team', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    offline();
    await renderRouter(routes(), { initialUrl: '/dms' });
    expect(await screen.findByTestId('dms', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/hub/dms');
  }, ROUTER_MS);

  test('an old conversation address opens in the sign-in\'s team, query kept', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    offline();
    await renderRouter(routes(), { initialUrl: '/c/channel/general?message=01M1' });
    expect(await shown()).toEqual({ team: 'hub', kind: 'channel', name: 'general', message: '01M1' });
  }, ROUTER_MS);

  test('a link to another team says Kolab can\'t be reached, and opens it once online', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true), team('side')], invitations: [], switching: true };
    mockSwitch = switches;
    offline();
    await renderRouter(routes(), { initialUrl: '/side/c/channel/ops' });
    expect(await screen.findByText('Can\'t reach Kolab to open side', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByTestId('switch-retry')).toBeTruthy();
    expect(screen).toHavePathname('/side/c/channel/ops');
    mockOffline = false;
    await act(async () => { onlineManager.setOnline(true); });
    expect(await shown()).toEqual({ team: 'side', kind: 'channel', name: 'ops' });
  }, ROUTER_MS);

  test('a link to nothing in the app goes to the sign-in\'s team', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    offline();
    await renderRouter(routes(), { initialUrl: '/hub/c/channel/general/what/else' });
    expect(await screen.findByTestId('home', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/hub');
  }, ROUTER_MS);
});

describe('search\'s address', () => {
  test('Home\'s field, on Enter, opens /<team>/search with what it holds', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/hub' });
    const jump = await screen.findByTestId('jump', {}, { timeout: 10_000 });
    await fireEvent.changeText(jump, 'deploy plan');
    expect(screen.getByTestId('search-messages')).toBeTruthy(); // "Search messages for …", beside the names it filters
    await fireEvent(jump, 'submitEditing');
    expect(await screen.findByTestId('search', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen).toHavePathname('/hub/search');
    expect(screen).toHaveSearchParams({ team: 'hub', q: 'deploy plan' });
    expect(screen.getByTestId('search-field').props.value).toBe('deploy plan');
  }, ROUTER_MS);

  test('what is typed on the search screen goes into its address, and the address into it', async () => {
    mockKv = storeWith('hub');
    mockTeams = { teams: [team('hub', true)], invitations: [], switching: true };
    await renderRouter(routes(), { initialUrl: '/hub/search?q=deploy&in=%23ops' });
    const field = await screen.findByTestId('search-field', {}, { timeout: 10_000 });
    expect(field.props.value).toBe('deploy');
    expect(screen.getByTestId('search-in')).toBeTruthy();
    await fireEvent.changeText(field, 'rollback');
    // renderRouter's timers are Jest's: the typing rests past SEARCH_AS_YOU_TYPE_MS.
    expect(screen).toHaveSearchParams({ team: 'hub', q: 'deploy', in: '#ops' });
    await act(async () => { jest.advanceTimersByTime(450); });
    expect(screen).toHavePathname('/hub/search');
    expect(screen).toHaveSearchParams({ team: 'hub', q: 'rollback', in: '#ops' });
    await fireEvent.press(screen.getByTestId('search-in'));
    expect(screen).toHaveSearchParams({ team: 'hub', q: 'rollback' });
  }, ROUTER_MS);
});
