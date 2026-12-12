// The app starts and stops the person's agents on a machine of theirs (docs/plans/konnect-feature-gaps.md,
// phase 7). The machine here is the command line's own code: it opens what the app sealed with
// apps/konnect/src/seal.ts and reads it with host-ask.ts's readHello, readStart and readStop, which
// refuse anything they don't know, so a request the app writes is one a real machine takes. A code
// is kept only once it matches what the machine publishes; a request carries a word the machine
// gave a moment before and takes once; an answer the pairing key doesn't open isn't the machine's.
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { SecureKV } from '../src/auth/store';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), AndroidImportance: {} }));
jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);
/** Node's crypto, as much of it as is used here: the app's TypeScript settings know nothing of Node. */
interface NodeCrypto { randomBytes: (n: number) => Uint8Array }
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(jest.requireActual<NodeCrypto>('node:crypto').randomBytes(n)) }));
const mockPushed: unknown[] = [];
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: (href: unknown) => { mockPushed.push(href); }, replace: jest.fn(), back: jest.fn() }),
}));
const mockAsked: { title: string; message: string; yes: string }[] = [];
jest.mock('../src/dialogs', () => ({
  confirm: (title: string, message: string, yes: string, run: () => void) => { mockAsked.push({ title, message, yes }); run(); },
  tell: jest.fn(), choose: jest.fn(), Dialogs: () => null,
}));
// The phone's secure store: what is kept there is all the test reads of a pairing.
const mockSecure = new Map<string, string>();
jest.mock('../src/auth/secure-kv', () => ({ secureKV: { get: async (k: string) => mockSecure.get(k) ?? null, set: async (k: string, v: string) => { mockSecure.set(k, v); }, remove: async (k: string) => { mockSecure.delete(k); } } }));
// The command line's own login module reaches for a browser and files: the machine here needs neither.
jest.mock('@konjir/login', () => ({ revokeIssued: jest.fn(), keepSignIn: jest.fn(), logout: jest.fn() }), { virtual: true });

const HOST_TOOLS = ['konjir_list_hosts', 'konjir_ask_host', 'konjir_read_host_request'];

// A connection of its own each time, as the app makes one: what a connection's tools are is remembered for it.
jest.mock('../src/auth/mcp', () => ({ teamClient: async () => ({ ...jest.requireActual<typeof import('./host-machine')>('./host-machine').mockHostServer }) }));

/* eslint-disable import/first */
import { cliSeal, HOST, mockState, TEAM } from './host-machine';
import { AuthProvider } from '../src/auth/AuthProvider';
import You from '../app/[team]/(tabs)/you';
import YourAgent from '../app/[team]/agent/[actor]';
import AgentProfileScreen from '../app/[team]/agent-profile/[name]';
import Machines from '../app/[team]/machines';
import { teamClient } from '../src/auth/mcp';
import { codeProblem, forgetPairings, HostSaid, hostLine, readHost, type Mine, hostProblem, hostsApi, pair, pairedHosts, pairingOf, startedWords, startOn, startRequest, stopOn, unpair, WAIT, type Host } from '../src/kolab/hosts';
/* eslint-enable import/first */

const NS = 'konnect.kolab.konjir.com_mcp';
const SERVER = 'https://kolab.konjir.com/mcp';
const ANN: Mine = { server: SERVER, me: 'ann', team: TEAM }, BO: Mine = { ...ANN, me: 'bo' };
/** Where ann's code for the machine is kept: named for the server, as the sign-in's own keys are. */
const CODE_KEY = 'konnect.pair.kolab_2e_konjir_2e_com_2f_mcp.ann.hub.desktop';
// The phone has one secure store: the sign-in is kept where the codes are.
const signedIn = (): SecureKV => {
  const m = mockSecure.set(`${NS}.login`, JSON.stringify({ actor: 'ann', team: TEAM, role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 }));
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
};
let qc: QueryClient | undefined;
const app = (children: ReactNode) => (
  <QueryClientProvider client={(qc = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always', gcTime: Infinity } } }))}>
    <AuthProvider kv={signedIn()}>{children}</AuthProvider>
  </QueryClientProvider>
);
const settle = (ms = 200) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** Waits until the screen shows what `find` looks for: the sign-in, the connection and the lists each take a turn. */
const shows = async (find: () => unknown) => {
  for (let i = 0; i < 100; i++) { try { find(); return; } catch { await settle(50); } }
  find();
};
const api = async () => hostsApi(await (teamClient as unknown as () => Promise<Parameters<typeof hostsApi>[0]>)());
const host = async (): Promise<Host> => (await (await api()).list())[0]!;
const FAST = { every: 1, pause: async () => undefined };
const opened = (kind: string) => mockState.opened.filter((o) => o.kind === kind).map((o) => o.read);

jest.setTimeout(30_000);

beforeEach(() => {
  const code = cliSeal.newCode();
  Object.assign(mockState, {
    tools: [...HOST_TOOLS, 'konjir_read_agent_config', 'konjir_list_profiles'], code, publishes: cliSeal.fingerprint(cliSeal.keyOf(code, TEAM, HOST), TEAM, HOST),
    serving: true, running: [], agents: ['helper'], listed: true, others: [], own: undefined, does: 'start', allowance: 'edits', opened: [], bodies: [], words: new Set(), requests: new Map(), calls: [],
  });
  mockSecure.clear(); mockPushed.length = 0; mockAsked.length = 0; mockParams = {};
  WAIT.every = 1;
});
afterEach(async () => { await cleanup(); qc?.clear(); WAIT.every = 1_000; });

describe('pairing', () => {
  test('a code is kept only when it is the one the machine shows, and is kept nowhere but the secure store', async () => {
    const h = await host();
    expect(codeProblem('nope', TEAM, h)).toMatch(/six groups of four/);
    expect(codeProblem(cliSeal.newCode(), TEAM, h)).toBe(`That isn't the code desktop shows now. Look at konnect host run on desktop, and type it again.`);
    await expect(pair(ANN, h, cliSeal.newCode())).rejects.toThrow(/isn't the code desktop shows now/);
    expect(mockSecure.size).toBe(0);
    expect(await pairingOf(ANN, h)).toBe('unpaired');

    // As typed: lowercase, spaces for dashes.
    await pair(ANN, h, mockState.code.toLowerCase().replace(/-/g, ' '));
    expect(await pairingOf(ANN, h)).toBe('paired');
    expect(await pairedHosts(ANN)).toEqual([HOST]);
    expect([...mockSecure.values()].filter((v) => v === mockState.code)).toHaveLength(1);
    expect(mockSecure.get(CODE_KEY)).toBe(mockState.code);
    // For that server: the same person and team at another keep their own.
    expect(await pairingOf({ ...ANN, server: 'https://kolab.example.org/mcp' }, h)).toBe('unpaired');
    expect(await pairedHosts({ ...ANN, server: 'https://kolab.example.org/mcp' })).toEqual([]);
    // For that person, team and machine alone.
    expect(await pairedHosts(BO)).toEqual([]);
    expect(await pairedHosts({ ...ANN, team: 'other' })).toEqual([]);
    expect(await pairingOf(BO, h)).toBe('unpaired');
    // The code is for this team's machine: the same code is no key to a machine of that name elsewhere.
    expect(await pairingOf(ANN, { ...h, public_key: cliSeal.fingerprint(cliSeal.keyOf(mockState.code, 'other', HOST), 'other', HOST) })).toBe('stale');

    // The machine made a new code: what the phone keeps opens nothing, and it says so before it asks.
    const again = cliSeal.newCode();
    const moved = { ...h, public_key: cliSeal.fingerprint(cliSeal.keyOf(again, TEAM, HOST), TEAM, HOST) };
    expect(await pairingOf(ANN, moved)).toBe('stale');
    await expect(startOn(await api(), ANN, moved, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow(/shows another code now than the one this phone was paired with/);
    expect(mockState.bodies).toHaveLength(0);

    await unpair(ANN, HOST);
    expect([await pairingOf(ANN, h), mockSecure.get('konnect.pairs')]).toEqual(['unpaired', '[]']);
    await pair(ANN, h, mockState.code);
    await forgetPairings();
    expect(mockSecure.size).toBe(0);
  });
  test('a code that couldn\'t be kept leaves nothing behind, and forgetting takes every code however the list stands', async () => {
    const h = await host();
    const real = jest.requireMock<{ secureKV: SecureKV }>('../src/auth/secure-kv').secureKV;
    const set = real.set;
    // The list can't be written: no code was.
    real.set = async (k, v) => { if (k === 'konnect.pairs') throw new Error('the store is full'); await set(k, v); };
    await expect(pair(ANN, h, mockState.code)).rejects.toThrow('the store is full');
    expect(mockSecure.size).toBe(0);
    // The code can't be written: its name isn't left listed.
    real.set = async (k, v) => { if (k === CODE_KEY) throw new Error('the store is full'); await set(k, v); };
    await expect(pair(ANN, h, mockState.code)).rejects.toThrow('the store is full');
    expect([mockSecure.has(CODE_KEY), mockSecure.get('konnect.pairs')]).toEqual([false, '[]']);
    expect(await pairedHosts(ANN)).toEqual([]);
    real.set = set;

    // A name listed with no code, a list that can't be read, and a code that won't go the first time.
    await pair(ANN, h, mockState.code);
    mockSecure.set('konnect.pairs', JSON.stringify([...JSON.parse(mockSecure.get('konnect.pairs')!) as unknown[], { server: 'kolab.konjir.com/mcp', me: 'ann', team: TEAM, host: 'laptop' }]));
    const remove = real.remove;
    let refused = 1;
    real.remove = async (k) => { if (k === CODE_KEY && refused-- > 0) throw new Error('busy'); await remove(k); };
    await expect(forgetPairings()).rejects.toThrow(/couldn't be forgotten/);
    expect(JSON.parse(mockSecure.get('konnect.pairs')!)).toEqual([{ server: 'kolab.konjir.com/mcp', me: 'ann', team: TEAM, host: HOST }]);
    await forgetPairings();
    real.remove = remove;
    expect(mockSecure.size).toBe(0);
    mockSecure.set('konnect.pairs', 'not a list');
    await forgetPairings();
    expect(mockSecure.size).toBe(0);
  });

  test('a machine is listed only by a machine\'s name, and what the server says of it is read as words', async () => {
    mockState.others = [
      { name: 'Desk‮top', folder: '/x', serving: true, started_at: '', seen_at: '', agents: [], running: [], public_key: mockState.publishes },
      { name: '../../etc', serving: true }, { name: 7 }, null, 'desktop',
      { name: 'laptop', folder: '/home/ann‮\nwork', serving: 'yes', started_at: 5, seen_at: '2026-12-10T09:00:00Z', agents: ['helper', 'Not A Name', 3], running: 'helper', public_key: 'short' },
    ];
    expect((await (await api()).list()).map((x) => x.name)).toEqual([HOST, 'laptop']);
    expect((await (await api()).list())[1]).toEqual({ name: 'laptop', folder: '/home/ann work', serving: false, started_at: '', seen_at: '2026-12-10T09:00:00Z', agents: ['helper'], running: [], public_key: '' });
    expect(readHost({ name: 'a'.repeat(41) })).toBeUndefined();
    // No code is kept, and nothing asked, for a name that isn't a machine's.
    const odd = { ...(await host()), name: 'Desk.top' };
    expect(codeProblem(mockState.code, TEAM, odd)).toBe('That isn\'t a machine\'s name.');
    await expect(pair(ANN, odd, mockState.code)).rejects.toThrow('That isn\'t a machine\'s name.');
    await expect(startOn(await api(), ANN, odd, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow('That isn\'t a machine\'s name.');
    expect([mockSecure.size, mockState.bodies.length]).toEqual([0, 0]);
  });
});

describe('asking a machine', () => {
  test('with no profile and no level the request is the one a machine has always taken; the machine\'s sealed answer says what ran', async () => {
    const h = await host();
    await pair(ANN, h, mockState.code);
    expect(startRequest({ agent: 'helper', harness: 'claude' })).toEqual({ harness: 'claude', agents: [{ name: 'helper' }], act_for: 'me' });
    const r = await startOn(await api(), ANN, h, { agent: 'helper', harness: 'claude' }, FAST);
    expect(opened('hello')).toHaveLength(1);
    expect(opened('start')).toEqual([expect.objectContaining({ v: 1, harness: 'claude', agents: [{ name: 'helper' }], act_for: 'me' })]);
    expect(opened('start')[0]).not.toHaveProperty('profile');
    expect(r).toEqual({ outcome: 'started', folder: '/home/ann/work', level: 'ask', allowance: 'edits', said: [], untrusted: true });
    expect(startedWords(r, 'helper', HOST, 'claude')).toEqual([
      'Claude Code is running as helper on desktop, in /home/ann/work, at ask.',
      'Claude Code hasn\'t been run in that folder: it waits at its question whether to trust it, until you answer on desktop.',
    ]);
    // Nothing that passed through the server says what was asked, and the code went nowhere.
    for (const body of mockState.bodies) { expect(body).toMatch(/^k1\./); expect(body).not.toMatch(/helper|claude/); }
    expect(JSON.stringify(mockState.calls)).not.toContain(mockState.code);
    expect(JSON.stringify(mockState.calls)).not.toContain(mockState.code.replace(/-/g, ''));
  });

  test('a profile or a level makes it version 2, and the machine says the level it held the agent to', async () => {
    const h = await host();
    await pair(ANN, h, mockState.code);
    const r = await startOn(await api(), ANN, h, { agent: 'helper', harness: 'codex', profile: 'reviewer', permissions: 'all', act_for: 'team', wake_on: ['reviews'] }, FAST);
    expect(opened('start')).toEqual([expect.objectContaining({ v: 2, harness: 'codex', profile: 'reviewer', permissions: 'all', act_for: 'team', wake_on: ['reviews'] })]);
    expect(r).toMatchObject({ outcome: 'started', profile: 'reviewer', level: 'edits', allowance: 'edits', said: ['all was asked for; this machine allows edits: running at edits.'] });
    expect(startedWords(r, 'helper', HOST, 'codex')[0]).toBe('Codex is running as helper on desktop, in /home/ann/work, with profile reviewer, at edits.');
  });

  test('each ask draws a word of its own, and a request sent again does nothing', async () => {
    const h = await host();
    await pair(ANN, h, mockState.code);
    const a = await api();
    await startOn(a, ANN, h, { agent: 'helper', harness: 'claude' }, FAST);
    await stopOn(a, ANN, { ...h, running: ['helper'] }, 'helper', FAST);
    expect(opened('hello')).toHaveLength(2);
    expect(opened('stop')).toEqual([expect.objectContaining({ v: 1, agent: 'helper' })]);
    expect(new Set([...opened('start'), ...opened('stop')].map((o) => o.word)).size).toBe(2);
    // The server, or whoever holds the sign-in, sends the start it kept once more: the word is spent.
    const kept = mockState.calls.filter((c) => c.name === 'konjir_ask_host' && c.args.kind === 'start')[0]!.args;
    const before = mockState.opened.length;
    await (await api()).ask(HOST, 'start', kept.body as string);
    expect(mockState.opened).toHaveLength(before);
    expect(mockState.running).toEqual([]);
  });

  test('what the machine can\'t do is said in words for the person', async () => {
    const h = await host();
    await pair(ANN, h, mockState.code);
    const a = await api();
    const start = (w = {}) => startOn(a, ANN, h, { agent: 'helper', harness: 'claude', ...w }, FAST);

    mockState.does = 'needs_login';
    expect(startedWords(await start(), 'helper', HOST, 'claude')).toEqual(['helper has no login on desktop yet. On that machine, run konnect agent add helper once, then start it here again.']);
    mockState.does = 'older';
    expect(startedWords(await start({ profile: 'reviewer' }), 'helper', HOST, 'claude')[0]).toMatch(/^desktop runs an earlier konnect, which takes no profile or level from another device\. Update konnect on desktop/);
    // Only a request that named a profile or a level is answered so: the same words to any other are the machine's refusal.
    expect(await start()).toEqual({ outcome: 'refused', why: 'the request is from a newer konnect than this machine\'s: update konnect on this machine' });
    mockState.does = 'fail';
    // The machine's own words, one line, with nothing that turns the text around.
    expect(await start()).toEqual({ outcome: 'refused', why: 'claude isn\'t installed there second line' });

    mockState.does = 'never';
    await expect(start()).rejects.toThrow(/^desktop didn't take the request in time\. Check that konnect host run is still running on it\. Nothing was asked of it\.$/);
    mockState.does = 'silent';
    await expect(startOn(a, ANN, h, { agent: 'helper', harness: 'claude' }, { ...FAST, most: 5 })).rejects.toThrow(/^desktop took the request and hasn't answered\. Whether it was carried out there isn't known/);
    mockState.does = 'start';
    await expect(startOn(a, ANN, { ...h, serving: false }, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow('desktop isn\'t hosting now. On that machine, run konnect host run desktop.');
    await expect(startOn(a, ANN, { ...h, running: ['helper'] }, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow('helper is running on desktop already.');
    await expect(stopOn(a, ANN, h, 'helper', FAST)).rejects.toThrow('desktop: your agent helper isn\'t running in the background there');
    await expect(startOn(a, BO, h, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow(/This phone isn't paired with desktop/);
  });

  test('an answer the pairing key doesn\'t open is not the machine\'s, whatever the server says of it', async () => {
    const h = await host();
    await pair(ANN, h, mockState.code);
    const a = await api();
    mockState.does = 'forged';
    await expect(startOn(a, ANN, h, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow(/^desktop's answer wasn't sealed with its code, so it isn't taken as its own\./);
    // The server answers in the machine's place, unsealed, that all went well.
    const forging = { ...a, read: async () => ({ state: 'done' as const, ok: true, result: JSON.stringify({ v: 1, ok: true, word: 'a'.repeat(32), started: [{ name: 'helper', session: 'x' }] }) }) };
    await expect(startOn(forging, ANN, h, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow(/wasn't sealed with its code/);
    // The machine's code changed between the list and the ask: it says it couldn't open the request.
    mockState.code = cliSeal.newCode();
    await expect(startOn(a, ANN, h, { agent: 'helper', harness: 'claude' }, FAST)).rejects.toThrow(/^desktop couldn't open the request: its code isn't the one this phone was paired with\. Pair it again under You, Machines\.$/);
    // An answer to another request, sealed by the machine itself, is not the answer to this one.
    const e = await startOn({ ...a, read: async () => ({ state: 'done' as const, ok: true, result: cliSeal.seal(cliSeal.keyOf(mockState.code, TEAM, HOST), '{"ok":true}', `konnect host answer v1\n${TEAM}\n${HOST}\n${'0'.repeat(32)}`) }) }, ANN, h, { agent: 'helper', harness: 'claude' }, FAST).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HostSaid);
  });

  test('words: a machine\'s line, and a refusal without the server\'s tool names', async () => {
    const h = await host();
    expect(hostLine({ ...h, running: ['helper', 'builder'] })).toBe('Hosting · running helper, builder');
    expect(hostLine(h)).toBe('Hosting · nothing running');
    expect(hostLine({ ...h, serving: false, seen_at: new Date(Date.now() - 3_600_000).toISOString() })).toBe('Not hosting · last seen 60 min ago');
    expect(hostProblem(new Error('TenancyError: you have no host of that name (konjir_list_hosts)'))).toBe('You have no host of that name');
    expect(hostProblem(new HostSaid('desktop isn\'t hosting now.'))).toBe('desktop isn\'t hosting now.');
  });
});

describe('the screens', () => {
  test('You lists Machines only against a server that knows them', async () => {
    await render(app(<You />));
    await settle();
    expect(screen.getByTestId('machines')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('machines'));
    expect(mockPushed).toEqual([{ pathname: '/[team]/machines', params: { team: 'hub' } }]);
  });

  test('against a server that knows no machines, You has no Machines', async () => {
    mockState.tools = [];
    await render(app(<You />));
    await shows(() => screen.getByTestId('you'));
    await settle();
    expect(screen.queryByTestId('machines')).toBeNull();
  });

  test('Machines pairs with the code the machine shows, refuses another, and unpairs', async () => {
    await render(app(<Machines />));
    await shows(() => screen.getByText('Hosting · nothing running'));
    expect(screen.getByText('Hosting · nothing running')).toBeTruthy();
    expect(screen.queryByTestId('paired-desktop')).toBeNull();
    await fireEvent.press(screen.getByTestId('pair-desktop'));
    await shows(() => screen.getByTestId('code-desktop'));
    await fireEvent.changeText(screen.getByTestId('code-desktop'), cliSeal.newCode());
    await fireEvent.press(screen.getByTestId('keep-desktop'));
    await shows(() => screen.getByText(/That isn't the code desktop shows now/));
    expect([...mockSecure.keys()].filter((k) => k.startsWith('konnect.pair'))).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('code-desktop'), mockState.code.toLowerCase());
    await fireEvent.press(screen.getByTestId('keep-desktop'));
    await shows(() => screen.getByTestId('paired-desktop'));
    expect(screen.queryByTestId('code-desktop')).toBeNull();
    expect(await pairedHosts(ANN)).toEqual([HOST]);
    // Nothing of the code is in what the screens keep to draw from.
    expect(JSON.stringify(qc!.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]))).not.toContain(mockState.code);
    await fireEvent.press(screen.getByTestId('unpair-desktop'));
    await shows(() => expect(screen.queryByTestId('paired-desktop')).toBeNull());
    expect(mockAsked[0]).toMatchObject({ title: 'Unpair desktop?', yes: 'Unpair' });
    expect(await pairedHosts(ANN)).toEqual([]);
  });

  test('a machine this phone is paired with that hosts no longer is listed still, to be unpaired', async () => {
    await pair(ANN, await host(), mockState.code);
    mockState.listed = false;
    await render(app(<Machines />));
    await shows(() => screen.getByTestId('machine-gone-desktop'));
    expect(screen.getByText('No longer hosting in this team')).toBeTruthy();
    expect(screen.queryByTestId('pair-desktop')).toBeNull();
    await fireEvent.press(screen.getByTestId('unpair-desktop'));
    await shows(() => expect(screen.queryByTestId('machine-gone-desktop')).toBeNull());
    expect([mockSecure.has(CODE_KEY), await pairedHosts(ANN)]).toEqual([false, []]);
    expect(screen.getByText(/No machine of yours hosts in this team yet/)).toBeTruthy();
  });

  test('the field a code is typed in is kept from the keyboard\'s memory, autofill and spelling', async () => {
    await render(app(<Machines />));
    await shows(() => screen.getByTestId('pair-desktop'));
    await fireEvent.press(screen.getByTestId('pair-desktop'));
    await shows(() => screen.getByTestId('code-desktop'));
    expect(screen.getByTestId('code-desktop').props).toMatchObject({ autoComplete: 'off', spellCheck: false, importantForAutofill: 'no', textContentType: 'none', autoCorrect: false, autoCapitalize: 'none' });
  });

  test('with no profile chosen, the profile of the agent\'s own name says whose messages it carries out, as the command line reads it', async () => {
    await pair(ANN, await host(), mockState.code);
    mockState.own = { act_for: 'nobody', wake_on: ['builds', 'Not A Channel'] };
    mockParams = { actor: 'ann-helper' };
    await render(app(<YourAgent />));
    await shows(() => screen.getByTestId('start-open'));
    await fireEvent.press(screen.getByTestId('start-open'));
    await shows(() => screen.getByTestId('start'));
    await fireEvent.press(screen.getByTestId('start'));
    await shows(() => expect(opened('start')).toHaveLength(1));
    // Written as it always was (no v: 2): the machine applies the profile of that name itself.
    expect(opened('start')[0]).toMatchObject({ harness: 'claude', agents: [{ name: 'helper' }], act_for: 'nobody', wake_on: ['builds'] });
    expect(mockState.bodies.length).toBe(2);
    expect(opened('start')[0]).not.toHaveProperty('profile');
    expect(mockState.calls.filter((c) => c.name === 'konjir_read_agent_config').map((c) => c.args.profile)).toContain('helper');
  });

  test('with no profile of its name, and none chosen, it carries out its owner\'s messages', async () => {
    await pair(ANN, await host(), mockState.code);
    mockParams = { actor: 'ann-helper' };
    await render(app(<YourAgent />));
    await shows(() => screen.getByTestId('start-open'));
    await fireEvent.press(screen.getByTestId('start-open'));
    await shows(() => screen.getByTestId('start'));
    await fireEvent.press(screen.getByTestId('start'));
    await shows(() => expect(opened('start')).toHaveLength(1));
    expect(opened('start')[0]).toMatchObject({ act_for: 'me' });
    expect(opened('start')[0]).not.toHaveProperty('wake_on');
  });

  test('an agent\'s screen starts it on a paired machine, with a profile and a level, and then stops it', async () => {
    await pair(ANN, await host(), mockState.code);
    mockParams = { actor: 'ann-helper' };
    await render(app(<YourAgent />));
    await shows(() => screen.getByTestId('start-open'));
    await fireEvent.press(screen.getByTestId('start-open'));
    await shows(() => screen.getByTestId('start-profile-reviewer'));
    await fireEvent.press(screen.getByTestId('start-profile-reviewer'));
    await fireEvent.press(screen.getByTestId('start-level-all'));
    await fireEvent.press(screen.getByTestId('start'));
    await shows(() => screen.getByText(/^Claude Code is running as helper/));
    // The profile says whose messages it carries out and what wakes it; the machine capped the level.
    expect(opened('start')).toEqual([expect.objectContaining({ v: 2, harness: 'claude', agents: [{ name: 'helper' }], profile: 'reviewer', permissions: 'all', act_for: 'team', wake_on: ['reviews'] })]);
    expect(screen.getByText('Claude Code is running as helper on desktop, in /home/ann/work, with profile reviewer, at edits.')).toBeTruthy();
    expect(screen.getByText('all was asked for; this machine allows edits: running at edits.')).toBeTruthy();
    await shows(() => screen.getByTestId('stop-on-desktop'));
    expect(screen.getByTestId('running-on-desktop')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('stop-on-desktop'));
    await shows(() => screen.getByText('Stopped helper on desktop. It stays in your team.'));
    expect(mockAsked.at(-1)).toMatchObject({ title: 'Stop helper on desktop?', yes: 'Stop' });
    expect(opened('stop')).toEqual([expect.objectContaining({ agent: 'helper' })]);
    expect(screen.getByText('Stopped helper on desktop. It stays in your team.')).toBeTruthy();
  });

  test('a profile\'s screen starts an agent with it; with no machine paired it points to Machines', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await shows(() => screen.getByText('This phone isn\'t paired with a machine of yours yet.'));
    await fireEvent.press(screen.getByTestId('open-machines'));
    expect(mockPushed).toEqual([{ pathname: '/[team]/machines', params: { team: 'hub' } }]);
    await cleanup(); qc?.clear();

    await pair(ANN, await host(), mockState.code);
    await render(app(<AgentProfileScreen />));
    await shows(() => screen.getByTestId('start-open'));
    await fireEvent.press(screen.getByTestId('start-open'));
    await shows(() => screen.getByTestId('start-agent-name'));
    await fireEvent.changeText(screen.getByTestId('start-agent-name'), 'helper');
    await fireEvent.press(screen.getByTestId('start'));
    await shows(() => expect(opened('start')).toHaveLength(1));
    expect(opened('start')).toEqual([expect.objectContaining({ v: 2, profile: 'reviewer', agents: [{ name: 'helper' }], act_for: 'team' })]);
    expect(opened('start')[0]).not.toHaveProperty('permissions');
  });

  test('against a server that knows no machines, an agent\'s screen and a profile\'s say nothing of them', async () => {
    mockState.tools = ['konjir_read_agent_config', 'konjir_list_profiles'];
    mockParams = { actor: 'ann-helper' };
    await render(app(<YourAgent />));
    await shows(() => screen.getByTestId('agent-tab-activity'));
    await settle();
    expect(screen.queryByTestId('start-open')).toBeNull();
    expect(screen.queryByTestId('open-machines')).toBeNull();
    expect(mockState.calls.some((c) => c.name === 'konjir_list_hosts')).toBe(false);
  });
});
