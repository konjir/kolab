// A question one of the person's agents asks from a machine, answered from the phone
// (docs/plans/konnect-feature-gaps.md, phase 9). The machine here is the command line's own code
// (apps/konnect/src/question.ts): it seals the question the app opens, and reads the answer the
// app seals with readAnswer, which takes nothing that isn't the answer to that one question. The
// server holds sealed text and is believed about nothing a card shows: a question the phone's code
// doesn't open, or that opens as something else, has nothing to press.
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
const mockAsked: { title: string; message: string; yes: string; run: () => void }[] = [];
jest.mock('../src/dialogs', () => ({
  confirm: (title: string, message: string, yes: string, run: () => void) => { mockAsked.push({ title, message, yes, run }); },
  tell: jest.fn(), choose: jest.fn(), Dialogs: () => null,
}));
const mockSecure = new Map<string, string>();
jest.mock('../src/auth/secure-kv', () => ({ secureKV: { get: async (k: string) => mockSecure.get(k) ?? null, set: async (k: string, v: string) => { mockSecure.set(k, v); }, remove: async (k: string) => { mockSecure.delete(k); } } }));
jest.mock('@konjir/login', () => ({ revokeIssued: jest.fn(), keepSignIn: jest.fn(), logout: jest.fn() }), { virtual: true });

/** What konnect's server holds and was sent, as the test sets and reads it. */
const mockServer = {
  tools: [] as string[],
  questions: [] as unknown[],
  answers: [] as { agent: string; ref: string; sealed: string }[],
  /** What the server says to an answer: nothing, or a refusal's words. */
  refuses: undefined as string | undefined,
  /** How long an answer takes, so two taps can land before the first comes back. */
  slow: 0,
};
jest.mock('../src/auth/mcp', () => ({
  teamClient: async () => ({
    close: async () => undefined,
    listTools: async () => ({ tools: mockServer.tools.map((name) => ({ name, inputSchema: { properties: {} } })) }),
    callTool: async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
      const ok = (structuredContent: unknown) => ({ structuredContent });
      switch (name) {
        case 'konjir_whoami': return ok({ actor: 'ann', kolab: 'hub', role: 'product', kind: 'person', subscribe: [] });
        case 'konjir_list_members': return ok({ members: [{ actor: 'ann', kind: 'person', owner: null, here: true, you: true }, { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper', here: false }] });
        case 'konjir_list_questions': return ok({ questions: mockServer.questions });
        case 'konjir_answer_question': {
          if (mockServer.slow) await new Promise((r) => setTimeout(r, mockServer.slow));
          if (mockServer.refuses) return { isError: true, content: [{ type: 'text' as const, text: mockServer.refuses }] };
          mockServer.answers.push(args as { agent: string; ref: string; sealed: string });
          mockServer.questions = mockServer.questions.filter((q) => (q as { ref?: string }).ref !== args.ref);
          return ok({ answered: true });
        }
        default: return ok({ agents: [], items: [], conversations: [], channels: [], hosts: [] });
      }
    },
  }),
}));

/* eslint-disable import/first, @typescript-eslint/no-require-imports */
import { cliSeal } from './host-machine';
import { AuthProvider } from '../src/auth/AuthProvider';
import Activity from '../app/[team]/(tabs)/activity';
import YourAgent from '../app/[team]/agent/[actor]';
import { teamClient } from '../src/auth/mcp';
import type { Mine } from '../src/kolab/hosts';
import { answerQuestion, askedAgo, cleaned, cutWords, leftWords, shownInput, openQuestion, questionAnswerBound, questionBound, questionsApi, readAsked, readWaiting, type Waiting } from '../src/kolab/questions';
import { routeOf } from '../src/push';

/** apps/konnect/src/question.ts, as much of it as the tests use: what konnect on the machine seals and reads with. */
interface CliQuestion {
  questionBound(team: string, host: string, agent: string, ref: string): string;
  questionAnswerBound(team: string, host: string, agent: string, ref: string): string;
  newRef(): string;
  questionOf(ref: string, tool: string, input: unknown, cwd: string | undefined, now: number): { body: Record<string, unknown> };
  sealQuestion(key: Uint8Array, team: string, host: string, agent: string, body: Record<string, unknown>): { sealed: string; body: Record<string, unknown> };
  readAnswer(key: Uint8Array, team: string, host: string, agent: string, ref: string, sealed: unknown, askedAt: number, now: number): string | undefined;
}
const cli = require('../../konnect/src/question') as CliQuestion;
/* eslint-enable import/first, @typescript-eslint/no-require-imports */

const TEAM = 'hub', HOST = 'desktop', AGENT = 'ann-helper';
const NS = 'konnect.kolab.konjir.com_mcp';
const ANN: Mine = { server: 'https://kolab.konjir.com/mcp', me: 'ann', team: TEAM };
const CODE_KEY = 'konnect.pair.kolab_2e_konjir_2e_com_2f_mcp.ann.hub.desktop';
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
const shows = async (find: () => unknown) => {
  for (let i = 0; i < 100; i++) { try { find(); return; } catch { await settle(50); } }
  find();
};
const api = async () => questionsApi(await (teamClient as unknown as () => Promise<Parameters<typeof questionsApi>[0]>)());

let code = '';
const key = () => cliSeal.keyOf(code, TEAM, HOST);
/** A question as konnect on the machine asks it, and the server lists it. */
function asks(tool: string, input: unknown, opts: { cwd?: string; agent?: string; askedAgo?: number; with?: Uint8Array; body?: (b: Record<string, unknown>) => Record<string, unknown> } = {}): Waiting {
  const ref = cli.newRef();
  const at = Date.now() - (opts.askedAgo ?? 0);
  const agent = opts.agent ?? AGENT;
  const { body } = cli.questionOf(ref, tool, input, opts.cwd ?? '/home/ann/work', at);
  const { sealed } = cli.sealQuestion(opts.with ?? key(), TEAM, HOST, agent, opts.body ? opts.body(body) : body);
  const w = { agent, host: HOST, ref, sealed, asked_at: new Date(at).toISOString(), expires_at: new Date(at + 3_600_000).toISOString() };
  mockServer.questions.push(w);
  return w;
}
/** The answer the machine takes from what the app sent, read as konnect there reads it. */
const taken = (w: Waiting, sent = mockServer.answers.at(-1)) => cli.readAnswer(key(), TEAM, HOST, w.agent, w.ref, sent?.sealed, Date.parse(w.asked_at), Date.now());

jest.setTimeout(30_000);

beforeEach(() => {
  code = cliSeal.newCode();
  Object.assign(mockServer, { tools: ['konjir_list_questions', 'konjir_answer_question'], questions: [], answers: [], refuses: undefined, slow: 0 });
  mockSecure.clear(); mockSecure.set(CODE_KEY, code);
  mockPushed.length = 0; mockAsked.length = 0; mockParams = {};
});
afterEach(async () => { await cleanup(); qc?.clear(); });

describe('sealing', () => {
  test('a question and its answer are bound as the command line binds them', () => {
    const r = 'a'.repeat(32);
    expect(questionBound(TEAM, HOST, AGENT, r)).toBe(cli.questionBound(TEAM, HOST, AGENT, r));
    expect(questionAnswerBound(TEAM, HOST, AGENT, r)).toBe(cli.questionAnswerBound(TEAM, HOST, AGENT, r));
    expect(questionBound(TEAM, HOST, AGENT, r)).not.toBe(questionAnswerBound(TEAM, HOST, AGENT, r));
  });

  test('the phone opens what konnect on the machine sealed, and the machine takes the answer the phone seals: allow, deny and always', async () => {
    const w = asks('Bash', { command: 'git status --short' });
    expect(await openQuestion(ANN, w)).toStrictEqual({ state: 'read', asked: { tool: 'Bash', input: 'git status --short', cwd: '/home/ann/work', always: 'exactly this command again (git status --short), for the rest of this session', at: expect.any(String) } });
    for (const decision of ['allow', 'deny', 'always'] as const) {
      mockServer.questions = [w];
      expect(await answerQuestion(await api(), ANN, w, decision)).toBe('answered');
      expect(mockServer.answers.at(-1)).toMatchObject({ agent: AGENT, ref: w.ref });
      expect(taken(w)).toBe(decision);
    }
    // Sealed afresh each time, and as the answer to that question alone.
    const [a, b] = mockServer.answers;
    expect(a!.sealed).not.toBe(b!.sealed);
    const other = asks('Bash', { command: 'ls' });
    expect(cli.readAnswer(key(), TEAM, HOST, other.agent, other.ref, a!.sealed, Date.parse(other.asked_at), Date.now())).toBeUndefined();
    expect(cli.readAnswer(key(), 'other-team', HOST, w.agent, w.ref, a!.sealed, Date.parse(w.asked_at), Date.now())).toBeUndefined();
    // And never the question's own bytes sent back.
    expect(() => cliSeal.unseal(key(), a!.sealed, cli.questionBound(TEAM, HOST, AGENT, w.ref))).toThrow();
  });

  test('a question opens only with this phone\'s code for its machine, as the question it was listed as', async () => {
    const w = asks('Bash', { command: 'make test' });
    // No code for the machine.
    mockSecure.delete(CODE_KEY);
    expect(await openQuestion(ANN, w)).toStrictEqual({ state: 'unpaired' });
    expect(await openQuestion({ ...ANN, me: 'bo' }, w)).toStrictEqual({ state: 'unpaired' });
    await expect(answerQuestion(await api(), ANN, w, 'allow')).rejects.toThrow(/isn't paired with desktop/);
    // Another code than the machine sealed with.
    mockSecure.set(CODE_KEY, cliSeal.newCode());
    expect(await openQuestion(ANN, w)).toStrictEqual({ state: 'unreadable' });
    mockSecure.set(CODE_KEY, code);
    // Listed under another agent, machine or word than it was sealed for: the server moved it.
    expect(await openQuestion(ANN, { ...w, agent: 'ann-other' })).toStrictEqual({ state: 'unreadable' });
    expect(await openQuestion(ANN, { ...w, ref: 'b'.repeat(32) })).toStrictEqual({ state: 'unreadable' });
    expect(await openQuestion({ ...ANN, team: 'elsewhere' }, w)).toMatchObject({ state: expect.stringMatching(/unpaired|unreadable/) });
    // Sealed rightly, saying another question's word, or not a question at all.
    for (const body of [
      (b: Record<string, unknown>) => ({ ...b, ref: 'c'.repeat(32) }), (b: Record<string, unknown>) => ({ ...b, v: 2 }), (b: Record<string, unknown>) => ({ ...b, tool: 7 }),
      (b: Record<string, unknown>) => ({ ...b, input: { command: 'x' } }), (b: Record<string, unknown>) => ({ ...b, at: 'yesterday' }), (b: Record<string, unknown>) => ({ ...b, always: '' }),
    ]) expect(await openQuestion(ANN, asks('Bash', { command: 'x' }, { body }))).toStrictEqual({ state: 'unreadable' });
    // Anything a question doesn't hold, or a count of what was cut that is none.
    for (const body of [
      (b: Record<string, unknown>) => ({ ...b, extra: 1 }), (b: Record<string, unknown>) => ({ ...b, decision: 'allow' }), (b: Record<string, unknown>) => ({ ...b, cut: -1 }),
      (b: Record<string, unknown>) => ({ ...b, cut: 1.5 }), (b: Record<string, unknown>) => ({ ...b, cut: '3' }), (b: Record<string, unknown>) => ({ ...b, cut: null }),
    ]) expect(await openQuestion(ANN, asks('Bash', { command: 'x' }, { body }))).toStrictEqual({ state: 'unreadable' });
    expect(await openQuestion(ANN, asks('Bash', { command: 'x' }, { body: (b) => ({ ...b, cut: 0 }) }))).toMatchObject({ state: 'read', asked: expect.not.objectContaining({ cut: expect.anything() }) });
    // What the command line seals of an input too long to carry: the part it carries, how much it doesn't, and no rule for always.
    const long = await openQuestion(ANN, asks('Bash', { command: `git status ${'x'.repeat(6_109)}` }));
    expect(long).toMatchObject({ state: 'read', asked: { cut: 4_120, input: `git status ${'x'.repeat(1_989)}` } });
    expect(long).not.toHaveProperty('asked.always');
    // A word that is no question's opens nothing and answers nothing.
    expect(readAsked(JSON.stringify({ v: 1, ref: 'short', tool: 'Bash', input: 'x', at: new Date().toISOString() }), 'short')).toBeUndefined();
    await expect(answerQuestion(await api(), ANN, { ...w, ref: 'A'.repeat(32) }, 'allow')).rejects.toThrow(/isn't a question/);
    expect(readAsked('[]', w.ref)).toBeUndefined();
    expect(readAsked('not json', w.ref)).toBeUndefined();
  });

  test('what the server lists is read strictly, and what a machine wrote is shown as plain text', () => {
    const w = asks('Bash', { command: 'x' });
    expect(readWaiting(w)).toStrictEqual(w);
    for (const bad of [null, 'x', { ...w, host: 'Desk Top' }, { ...w, agent: '' }, { ...w, agent: 'a\nb' }, { ...w, ref: '../x' }, { ...w, ref: 'A'.repeat(32) }, { ...w, ref: 'a'.repeat(31) }, { ...w, ref: 'a'.repeat(33) }, { ...w, ref: 'abcdefgh' }, { ...w, ref: 'g'.repeat(32) }, { ...w, sealed: 'plain words' }, { ...w, asked_at: 'then' }, { ...w, expires_at: 5 }]) expect(readWaiting(bad)).toBeUndefined();
    expect(cleaned('rm -rf ‮/ # safe​\u0007\r\nnext\tline')).toBe('rm -rf / # safe\nnext\tline');
    const read = readAsked(JSON.stringify({ v: 1, ref: w.ref, tool: 'Bash‮\n', input: 'echo ‮hi', cwd: '/tmp/​x', always: 'any\ncommand', at: new Date().toISOString() }), w.ref);
    expect(read).toMatchObject({ tool: 'Bash', input: 'echo hi', cwd: '/tmp/x', always: 'any command' });
  });

  test('emptiness in an input hides nothing: runs of blank lines and of spaces are said as what they are, with how long it is', () => {
    expect(shownInput('git status')).toStrictEqual({ text: 'git status', size: '10 characters, 1 line' });
    expect(shownInput('a\n\nb')).toStrictEqual({ text: 'a\n\nb', size: '4 characters, 3 lines' });
    expect(shownInput(`echo ok${'\n'.repeat(13)}rm -rf ~`).text).toBe('echo ok\n[12 blank lines]\nrm -rf ~');
    expect(shownInput('a\n  \n\t\n\nb').text).toBe('a\n[3 blank lines]\nb');
    expect(shownInput('\n\na\n').text).toBe('[2 blank lines]\na\n[1 blank line]');
    expect(shownInput(`echo ok${' '.repeat(400)}; rm -rf ~`).text).toBe('echo ok [400 spaces] ; rm -rf ~');
    expect(shownInput('   \n ')).toStrictEqual({ text: '[2 blank lines]', size: '5 characters, 2 lines' });
    expect(shownInput('')).toStrictEqual({ text: '', size: '0 characters, 1 line' });
    expect(cutWords(1)).toBe('1 more character is not shown. Allow it at the machine, where you can read all of it.');
  });

  test('how long is left is said as what it means: konnect there waits ten minutes, then the harness asks at its own terminal', () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    const w = (minutesAgo: number): Waiting => ({ agent: AGENT, host: HOST, ref: 'a'.repeat(32), sealed: 'k1.x.y.z', asked_at: new Date(now - minutesAgo * 60_000).toISOString(), expires_at: new Date(now + (60 - minutesAgo) * 60_000).toISOString() });
    expect(askedAgo(w(0), now)).toBe('Asked just now');
    expect(askedAgo(w(3), now)).toBe('Asked 3 minutes ago');
    expect(leftWords(w(3), now)).toBe('konnect on desktop waits 7 minutes more for an answer from here. After that the agent\'s harness asks at its own terminal.');
    expect(leftWords(w(9.8), now)).toMatch(/waits under a minute more/);
    expect(leftWords(w(25), now)).toBe('konnect on desktop waits ten minutes, and has likely stopped: the agent\'s harness asks at its own terminal now, and an answer from here may come too late. The question goes in 35 minutes.');
    expect(leftWords(w(61), now)).toMatch(/has run out/);
  });
});

describe('an agent\'s screen', () => {
  const open = async () => { mockParams = { actor: AGENT }; await render(app(<YourAgent />)); };

  test('shows what it asks, read from the sealed text, and Allow sends one answer the machine takes', async () => {
    const w = asks('Bash', { command: 'ls -la src' }, { askedAgo: 120_000 });
    await open();
    await shows(() => screen.getByTestId(`question-${w.ref}-allow`));
    expect(screen.getByText('It asks you')).toBeTruthy();
    expect(screen.getByTestId(`question-${w.ref}-tool`).props.children.join('')).toBe('It asks to use Bash');
    expect(screen.getByTestId(`question-${w.ref}-input`).props.children).toBe('ls -la src');
    expect(screen.getByText(/On desktop · Asked 2 minutes ago/)).toBeTruthy();
    expect(screen.getByText(/waits 8 minutes more for an answer from here/)).toBeTruthy();
    expect(screen.getByTestId(`question-${w.ref}-always-rule`)).toBeTruthy();
    mockServer.slow = 50;
    // Two taps before the screen redraws: one answer.
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${w.ref}-allow`)); fireEvent.press(screen.getByTestId(`question-${w.ref}-allow`)); fireEvent.press(screen.getByTestId(`question-${w.ref}-deny`)); });
    await shows(() => screen.getByText(/^Allowed\. konnect on desktop takes the answer if it still waits/));
    expect(mockServer.answers).toHaveLength(1);
    expect(taken(w)).toBe('allow');
    expect(screen.queryByTestId(`question-${w.ref}-allow`)).toBeNull();
    // Nothing of the question or the code is in what the app keeps of the list.
    const kept = JSON.stringify(qc!.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]));
    expect(kept).not.toContain('ls -la src');
    expect(kept).not.toContain(code);
  });

  test('Deny is one tap; Always shows the rule, asks once more, and only then sends', async () => {
    const [a, b] = [asks('Bash', { command: 'git push origin main' }), asks('WebFetch', { url: 'https://docs.konjir.com/guide' })];
    await open();
    await shows(() => screen.getByTestId(`question-${b.ref}-always`));
    expect(screen.getByText('It asks you 2 things')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${a.ref}-deny`)); });
    await shows(() => screen.getByText(/^Denied\./));
    expect(taken(a)).toBe('deny');
    expect(mockAsked).toHaveLength(0);

    await act(async () => { fireEvent.press(screen.getByTestId(`question-${b.ref}-always`)); });
    expect(mockAsked).toHaveLength(1);
    expect(mockAsked[0]).toMatchObject({ title: 'Always allow this?', yes: 'Always allow', message: expect.stringContaining('fetching from docs.konjir.com, for the rest of this session') });
    expect(mockServer.answers).toHaveLength(1);
    await act(async () => { mockAsked[0]!.run(); });
    await shows(() => screen.getByText(/^Allowed, and always from now on in this session\./));
    expect(taken(b)).toBe('always');
  });

  test('a question that carries only part of its input says so, and can only be denied', async () => {
    const w = asks('Bash', { command: `git status ${'x'.repeat(6_109)}` });
    await open();
    await shows(() => screen.getByTestId(`question-${w.ref}-deny`));
    expect(screen.getByText('4,120 more characters are not shown. Allow it at the machine, where you can read all of it.')).toBeTruthy();
    expect(screen.queryByTestId(`question-${w.ref}-allow`)).toBeNull();
    expect(screen.queryByTestId(`question-${w.ref}-always`)).toBeNull();
    expect(screen.queryByTestId(`question-${w.ref}-always-rule`)).toBeNull();
    expect(screen.getByTestId(`question-${w.ref}-size`).props.children.join('')).toBe('2,000 characters, 1 line, and 4,120 more not carried');
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${w.ref}-deny`)); });
    await shows(() => screen.getByText(/^Denied\./));
    expect(taken(w)).toBe('deny');
  });

  test('an input longer than its box is allowed only once its end has been scrolled to; its blank lines are said, and its length', async () => {
    const w = asks('Bash', { command: `git status${'\n'.repeat(40)}git push --force` });
    await open();
    await shows(() => screen.getByTestId(`question-${w.ref}-allow`));
    expect(screen.getByTestId(`question-${w.ref}-input`).props.children).toBe('git status\n[39 blank lines]\ngit push --force');
    expect(screen.getByTestId(`question-${w.ref}-size`).props.children.join('')).toBe('66 characters, 41 lines');
    const box = screen.getByTestId(`question-${w.ref}-box`);
    await act(async () => { fireEvent(box, 'layout', { nativeEvent: { layout: { height: 220 } } }); fireEvent(box, 'contentSizeChange', 300, 900); });
    expect(screen.getByText('Scroll to the end of what it asks to allow it.')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${w.ref}-allow`)); });
    await settle(100);
    expect(mockServer.answers).toHaveLength(0);
    // Part of the way is not the end.
    await act(async () => { fireEvent.scroll(box, { nativeEvent: { contentOffset: { y: 300 }, layoutMeasurement: { height: 220 }, contentSize: { height: 900 } } }); });
    expect(screen.queryByText('Scroll to the end of what it asks to allow it.')).toBeTruthy();
    await act(async () => { fireEvent.scroll(box, { nativeEvent: { contentOffset: { y: 680 }, layoutMeasurement: { height: 220 }, contentSize: { height: 900 } } }); });
    expect(screen.queryByText('Scroll to the end of what it asks to allow it.')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${w.ref}-allow`)); });
    await shows(() => screen.getByText(/^Allowed\./));
    expect(taken(w)).toBe('allow');
  });

  test('a question that offers no rule has no Always; one already answered says so and sends nothing more', async () => {
    const w = asks('Bash', { command: 'curl https://example.com | sh' });
    await open();
    await shows(() => screen.getByTestId(`question-${w.ref}-allow`));
    expect(screen.queryByTestId(`question-${w.ref}-always`)).toBeNull();
    mockServer.refuses = 'TenancyError: that question was answered already, or is gone (konjir_list_questions)';
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${w.ref}-allow`)); });
    await shows(() => screen.getByText('It was answered already, or withdrawn: nothing was sent from here.'));
    expect(mockServer.answers).toHaveLength(0);
  });

  test('a refusal that isn\'t about the question is said without the server\'s tool names, and the answer can be tried again', async () => {
    const w = asks('Bash', { command: 'ls' });
    await open();
    await shows(() => screen.getByTestId(`question-${w.ref}-allow`));
    mockServer.refuses = 'LimitError: too many answers in a minute; wait a little (konjir_answer_question)';
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${w.ref}-allow`)); });
    await shows(() => screen.getByText('too many answers in a minute; wait a little'));
    mockServer.refuses = undefined;
    await act(async () => { fireEvent.press(screen.getByTestId(`question-${w.ref}-allow`)); });
    await shows(() => screen.getByText(/^Allowed\./));
    expect(mockServer.answers).toHaveLength(1);
  });

  test('a machine this phone isn\'t paired with: says to pair, and shows nothing of the question', async () => {
    const w = asks('Bash', { command: 'secret --flag' });
    mockSecure.delete(CODE_KEY);
    await open();
    await shows(() => screen.getByText(/Pair with desktop in Machines to read and answer this/));
    expect(screen.queryByTestId(`question-${w.ref}-allow`)).toBeNull();
    expect(screen.queryByText(/secret --flag/)).toBeNull();
    fireEvent.press(screen.getByTestId(`question-${w.ref}-pair`));
    expect(mockPushed).toContainEqual({ pathname: '/[team]/machines', params: { team: TEAM } });
  });

  test('a question this phone\'s code doesn\'t open has nothing to press', async () => {
    const w = asks('Bash', { command: 'x' }, { with: cliSeal.keyOf(cliSeal.newCode(), TEAM, HOST) });
    await open();
    await shows(() => screen.getByText(/This question can't be read with this phone's code for desktop/));
    for (const b of ['allow', 'deny', 'always']) expect(screen.queryByTestId(`question-${w.ref}-${b}`)).toBeNull();
  });

  test('an agent named by its label is the same agent; another agent\'s questions aren\'t shown here; an older server shows none', async () => {
    const mine = asks('Bash', { command: 'ls' }, { agent: 'helper' });
    const other = asks('Bash', { command: 'ls' }, { agent: 'ann-other' });
    mockParams = { actor: 'helper', question: mine.ref };
    await render(app(<YourAgent />));
    await shows(() => screen.getByTestId(`question-${mine.ref}-allow`));
    expect(screen.queryByTestId(`question-${other.ref}`)).toBeNull();
    await cleanup(); qc?.clear();
    mockServer.tools = [];
    await open();
    await settle(400);
    expect(screen.queryByTestId(`question-${mine.ref}`)).toBeNull();
  });
});

describe('Activity and a notification', () => {
  test('Activity has a row for each question that waits, which opens its agent at that question', async () => {
    const w = asks('Bash', { command: 'ls' });
    await render(app(<Activity />));
    await shows(() => screen.getByTestId(`question-row-${w.ref}`));
    expect(screen.getByText('An agent of yours asks you')).toBeTruthy();
    expect(screen.getByText('@ann/helper has a question on desktop')).toBeTruthy();
    expect(screen.queryByText(/ls/)).toBeNull();
    fireEvent.press(screen.getByTestId(`question-row-${w.ref}`));
    expect(mockPushed.at(-1)).toStrictEqual({ pathname: '/[team]/agent/[actor]', params: { team: TEAM, actor: AGENT, question: w.ref } });
  });

  test('a notification about a question opens the agent\'s screen at it', () => {
    const ref = 'a'.repeat(32);
    expect(routeOf({ team: TEAM, kind: 'question', agent: AGENT, host: HOST, ref })).toStrictEqual({ team: TEAM, path: `/hub/agent/ann-helper?question=${ref}` });
    expect(routeOf({ team: TEAM, kind: 'question', agent: 'helper', host: HOST, ref: '../../you?x=' })).toStrictEqual({ team: TEAM, path: '/hub/agent/helper' });
    for (const bad of ['A'.repeat(32), 'a'.repeat(31), 'abcdefgh_-12', `${ref}0`]) expect(routeOf({ team: TEAM, kind: 'question', agent: AGENT, host: HOST, ref: bad })).toStrictEqual({ team: TEAM, path: '/hub/agent/ann-helper' });
    expect(routeOf({ team: TEAM, kind: 'question', agent: 'a b/c', ref })).toStrictEqual({ team: TEAM, path: `/hub/agent/a%20b%2Fc?question=${ref}` });
  });
});
