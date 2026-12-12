// In a browser, konnect's app keeps no machine's code, so it opens no question: an agent's screen
// says a question waits and where to answer it, with nothing of it shown and nothing to press.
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
const mockRead: string[] = [];
jest.mock('../src/auth/secure-kv', () => ({ secureKV: { get: async (k: string) => { mockRead.push(k); return mockSecure.get(k) ?? null; }, set: async (k: string, v: string) => { mockSecure.set(k, v); }, remove: async (k: string) => { mockSecure.delete(k); } } }));
jest.mock('@konjir/login', () => ({ revokeIssued: jest.fn(), keepSignIn: jest.fn(), logout: jest.fn() }), { virtual: true });
const mockServer = { questions: [] as unknown[], calls: [] as string[] };
jest.mock('../src/auth/mcp', () => ({
  teamClient: async () => ({
    close: async () => undefined,
    listTools: async () => ({ tools: ['konjir_list_questions', 'konjir_answer_question'].map((name) => ({ name, inputSchema: { properties: {} } })) }),
    callTool: async ({ name }: { name: string }) => {
      mockServer.calls.push(name);
      const ok = (structuredContent: unknown) => ({ structuredContent });
      switch (name) {
        case 'konjir_whoami': return ok({ actor: 'ann', kolab: 'hub', role: 'product', kind: 'person', subscribe: [] });
        case 'konjir_list_members': return ok({ members: [{ actor: 'ann', kind: 'person', owner: null, here: true, you: true }, { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper', here: false }] });
        case 'konjir_list_questions': return ok({ questions: mockServer.questions });
        default: return ok({ agents: [], items: [], conversations: [], channels: [], hosts: [] });
      }
    },
  }),
}));

// A browser, from before the app's modules are read: what pairs is decided as they load.
Platform.OS = 'web';

/* eslint-disable import/first, @typescript-eslint/no-require-imports */
import { cliSeal } from './host-machine';
const { AuthProvider } = require('../src/auth/AuthProvider') as typeof import('../src/auth/AuthProvider');
const questions = require('../src/kolab/questions') as typeof import('../src/kolab/questions');
const YourAgent = (require('../app/[team]/agent/[actor]') as typeof import('../app/[team]/agent/[actor]')).default;
interface CliQuestion { newRef(): string; questionOf(ref: string, tool: string, input: unknown, cwd: string | undefined, now: number): { body: Record<string, unknown> }; sealQuestion(key: Uint8Array, team: string, host: string, agent: string, body: Record<string, unknown>): { sealed: string } }
const cli = require('../../konnect/src/question') as CliQuestion;
/* eslint-enable import/first, @typescript-eslint/no-require-imports */

const TEAM = 'hub', HOST = 'desktop', AGENT = 'ann-helper';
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
beforeEach(() => { mockSecure.clear(); mockRead.length = 0; mockServer.questions = []; mockServer.calls = []; mockParams = {}; });
afterEach(async () => { await cleanup(); qc?.clear(); });

test('a browser opens no question, even with a code in its store, and says where to answer', async () => {
  const code = cliSeal.newCode();
  const ref = cli.newRef();
  const now = Date.now();
  const { sealed } = cli.sealQuestion(cliSeal.keyOf(code, TEAM, HOST), TEAM, HOST, AGENT, cli.questionOf(ref, 'Bash', { command: 'secret --flag' }, '/home/ann/work', now).body);
  const w = { agent: AGENT, host: HOST, ref, sealed, asked_at: new Date(now).toISOString(), expires_at: new Date(now + 3_600_000).toISOString() };
  mockServer.questions = [w];
  const ANN = { server: 'https://kolab.konjir.com/mcp', me: 'ann', team: TEAM };
  mockSecure.set('konnect.pair.kolab_2e_konjir_2e_com_2f_mcp.ann.hub.desktop', code);
  expect(await questions.openQuestion(ANN, w)).toStrictEqual({ state: 'web' });
  await expect(questions.answerQuestion({ has: async () => true, list: async () => [], answer: async () => { throw new Error('sent'); } }, ANN, w, 'allow')).rejects.toThrow(/isn't paired with desktop/);

  mockParams = { actor: AGENT };
  await render(app(<YourAgent />));
  await shows(() => screen.getByText(/Answer it in konnect's phone app, or on a machine paired with that one with konnect agent answer <agent> <ref> allow\|deny\|always, the ref as konnect agent questions shows it/));
  expect(screen.getByText('It asks you')).toBeTruthy();
  expect(screen.queryByText(/secret --flag/)).toBeNull();
  for (const b of ['allow', 'deny', 'always', 'pair']) expect(screen.queryByTestId(`question-${ref}-${b}`)).toBeNull();
  expect(mockRead.filter((k) => k.startsWith('konnect.pair'))).toHaveLength(0);
  expect(mockServer.calls).not.toContain('konjir_answer_question');
});
