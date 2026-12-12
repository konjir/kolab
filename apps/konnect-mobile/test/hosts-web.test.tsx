// In a browser, konnect's app keeps no machine's code (a page has no store its own script can't
// read): Machines lists the person's machines and says pairing and starting are the phone's, an
// agent's screen says where it runs and no more, and nothing is ever written to the browser's store.
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import type { SecureKV } from '../src/auth/store';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), AndroidImportance: {} }));
jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);
/** Node's crypto, as much of it as is used here: the app's TypeScript settings know nothing of Node. */
interface NodeCrypto { randomBytes: (n: number) => Uint8Array }
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(jest.requireActual<NodeCrypto>('node:crypto').randomBytes(n)) }));
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({ Stack: { Screen: () => null }, useLocalSearchParams: () => mockParams, useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }) }));
jest.mock('../src/dialogs', () => ({ confirm: jest.fn(), tell: jest.fn(), choose: jest.fn(), Dialogs: () => null }));
const mockSecure = new Map<string, string>();
jest.mock('../src/auth/secure-kv', () => ({ secureKV: { get: async (k: string) => mockSecure.get(k) ?? null, set: async (k: string, v: string) => { mockSecure.set(k, v); }, remove: async (k: string) => { mockSecure.delete(k); } } }));
jest.mock('@konjir/login', () => ({ revokeIssued: jest.fn(), keepSignIn: jest.fn(), logout: jest.fn() }), { virtual: true });
jest.mock('../src/auth/mcp', () => ({ teamClient: async () => ({ ...jest.requireActual<typeof import('./host-machine')>('./host-machine').mockHostServer }) }));

// A browser, from before the app's modules are read: what pairs is decided as they load.
Platform.OS = 'web';

/* eslint-disable import/first, @typescript-eslint/no-require-imports */
import { cliSeal, HOST, mockState, TEAM } from './host-machine';
const { AuthProvider } = require('../src/auth/AuthProvider') as typeof import('../src/auth/AuthProvider');
const hosts = require('../src/kolab/hosts') as typeof import('../src/kolab/hosts');
const Machines = (require('../app/[team]/machines') as typeof import('../app/[team]/machines')).default;
const YourAgent = (require('../app/[team]/agent/[actor]') as typeof import('../app/[team]/agent/[actor]')).default;
const { teamClient } = require('../src/auth/mcp') as typeof import('../src/auth/mcp');
/* eslint-enable import/first, @typescript-eslint/no-require-imports */

const NS = 'konnect.kolab.konjir.com_mcp';
const signedIn = (): SecureKV => {
  const m = new Map<string, string>([[`${NS}.login`, JSON.stringify({ actor: 'ann', team: TEAM, role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 })]]);
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
};
let qc: QueryClient | undefined;
const app = (children: ReactNode) => (
  <QueryClientProvider client={(qc = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always', gcTime: Infinity } } }))}>
    <AuthProvider kv={signedIn()}>{children}</AuthProvider>
  </QueryClientProvider>
);
const settle = (ms = 200) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const shows = async (find: () => unknown) => {
  for (let i = 0; i < 100; i++) { try { find(); return; } catch { await settle(50); } }
  find();
};

jest.setTimeout(30_000);
beforeEach(() => {
  const code = cliSeal.newCode();
  Object.assign(mockState, {
    tools: ['konjir_list_hosts', 'konjir_ask_host', 'konjir_read_host_request'], code, publishes: cliSeal.fingerprint(cliSeal.keyOf(code, TEAM, HOST), TEAM, HOST),
    serving: true, running: ['helper'], agents: ['helper'], does: 'start', opened: [], bodies: [], words: new Set(), requests: new Map(), calls: [],
  });
  mockSecure.clear(); mockParams = {};
});
afterEach(async () => { await cleanup(); qc?.clear(); });

test('a browser keeps no code, pairs with nothing and asks nothing', async () => {
  expect(hosts.CAN_PAIR).toBe(false);
  const api = hosts.hostsApi(await (teamClient as unknown as () => Promise<Parameters<typeof hosts.hostsApi>[0]>)());
  const h = (await api.list())[0]!;
  const ANN = { server: 'https://kolab.konjir.com/mcp', me: 'ann', team: TEAM };
  await expect(hosts.pair(ANN, h, mockState.code)).rejects.toThrow(/are in konnect's phone app for now/);
  expect(mockSecure.size).toBe(0);
  // Even with a code somehow in the store, nothing is read from it.
  mockSecure.set('konnect.pair.ann.hub.desktop', mockState.code);
  mockSecure.set('konnect.pairs', JSON.stringify([{ me: 'ann', team: TEAM, host: HOST }]));
  expect(await hosts.pairedHosts(ANN)).toEqual([]);
  expect(await hosts.pairingOf(ANN, h)).toBe('unpaired');
  await expect(hosts.startOn(api, ANN, { ...h, running: [] }, { agent: 'helper', harness: 'claude' }, { every: 1, pause: async () => undefined })).rejects.toThrow(/are in konnect's phone app for now/);
  await expect(hosts.stopOn(api, ANN, h, 'helper', { every: 1, pause: async () => undefined })).rejects.toThrow(/are in konnect's phone app for now/);
  expect(mockState.bodies).toHaveLength(0);
});

test('Machines lists the machines and says where pairing is; an agent\'s screen says where it runs', async () => {
  await render(app(<Machines />));
  await shows(() => screen.getByText('Hosting · running helper'));
  expect(screen.getByText(hosts.WEB_SAYS)).toBeTruthy();
  for (const id of ['pair-desktop', 'unpair-desktop', 'paired-desktop', 'code-desktop']) expect(screen.queryByTestId(id)).toBeNull();
  await cleanup(); qc?.clear();

  mockParams = { actor: 'ann-helper' };
  await render(app(<YourAgent />));
  await shows(() => screen.getByTestId('running-on-desktop'));
  for (const id of ['start-open', 'stop-on-desktop', 'restart-on-desktop', 'open-machines']) expect(screen.queryByTestId(id)).toBeNull();
  expect(mockSecure.size).toBe(0);
});
