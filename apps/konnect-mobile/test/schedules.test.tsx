// A profile's schedules in the app (docs/plans/konnect-feature-gaps.md, phase 8): when each fires in
// plain words; when the next is due, worked out on the device, through a zone's clock changes; the
// form, held to what the server holds a schedule to; the list written with the profile's one Save,
// as a whole and without what only an agent's konnect sets; a version's schedules; what the screen
// says of machines; and nothing of it against a server whose profiles hold none.
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { AgentProfile, ConfigVersion, ProfileSchedule } from '@konjir/types';
import type { SecureKV } from '../src/auth/store';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), AndroidImportance: {} }));
jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}));
jest.mock('../src/dialogs', () => ({ confirm: (_t: string, _m: string, _y: string, run: () => void) => run(), tell: jest.fn(), choose: jest.fn(), Dialogs: () => null }));

const TOOLS = ['konjir_read_agent_config', 'konjir_list_profiles', 'konjir_set_profile', 'konjir_remove_profile', 'konjir_list_notes', 'konjir_read_note',
  'konjir_write_note', 'konjir_remove_note', 'konjir_list_config_versions', 'konjir_revert_config'];
const mockCalls: { name: string; args: Record<string, unknown> }[] = [];
let mockTools: string[] = [];
let mockProfile: AgentProfile;
let mockHosts: unknown[] = [];
let mockVersions: ConfigVersion[] = [];
let mockRefusal: string | undefined;
jest.mock('../src/auth/mcp', () => ({
  teamClient: async () => ({
    close: async () => undefined,
    listTools: async () => ({ tools: mockTools.map((name) => ({ name, inputSchema: { properties: {} } })) }),
    callTool: async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
      mockCalls.push({ name, args });
      const ok = (structuredContent: unknown) => ({ structuredContent });
      switch (name) {
        case 'konjir_whoami': return ok({ actor: 'ann', kolab: 'hub', role: 'product', kind: 'person', subscribe: [] });
        case 'konjir_list_members': return ok({ members: [{ actor: 'ann', kind: 'person', owner: null, here: true, you: true }] });
        case 'konjir_read_agent_config': return ok({ owner: 'ann', instructions: { text: '', version: 0 }, profile: args.profile === mockProfile.name ? mockProfile : null, notes: [] });
        case 'konjir_set_profile': {
          if (mockRefusal) return { isError: true, content: [{ type: 'text' as const, text: mockRefusal }] };
          const { name: _n, version: _v, ...changes } = args;
          mockProfile = { ...mockProfile, ...(changes as Partial<AgentProfile>), version: mockProfile.version + 1 };
          return ok({ profile: mockProfile, changed: true });
        }
        case 'konjir_list_notes': return ok({ notes: [] });
        case 'konjir_list_hosts': return ok({ hosts: mockHosts });
        case 'konjir_list_config_versions': return ok({ versions: args.version === undefined ? mockVersions : mockVersions.filter((v) => v.version === args.version) });
        default: return ok({ agents: [], items: [], conversations: [], channels: [] });
      }
    },
  }),
}));

/* eslint-disable import/first */
import { AuthProvider } from '../src/auth/AuthProvider';
import AgentProfileScreen from '../app/[team]/agent-profile/[name]';
import ConfigVersionScreen from '../app/[team]/config-version';
import { changesOf, draftOf, draftProblem } from '../src/kolab/agent-config';
import {
  cronProblem, everyOf, formOf, instantsOf, lastOf, machineFor, machineSays, newForm, nextCron, nextOf, parseCron, sameSchedules, scheduleOf, schedulesProblem, specOf, whenOf, zoneProblem, zoneWords,
  type Cron,
} from '../src/kolab/schedules';
/* eslint-enable import/first */

const NS = 'konnect.kolab.konjir.com_mcp';
const signedIn = (): SecureKV => {
  const m = new Map<string, string>([[`${NS}.login`, JSON.stringify({ actor: 'ann', team: 'hub', role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 })]]);
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
};
let qc: QueryClient | undefined;
const app = (children: ReactNode) => (
  <QueryClientProvider client={(qc = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always', gcTime: Infinity } } }))}>
    <AuthProvider kv={signedIn()}>{children}</AuthProvider>
  </QueryClientProvider>
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 200)); });
const called = (name: string) => mockCalls.filter((c) => c.name === name).map((c) => c.args);

const MORNING: ProfileSchedule = { name: 'morning-ci', cron: '0 9 * * 1-5', tz: 'America/New_York', words: 'Look at last night\'s CI runs.', last_run: '2026-12-09T14:00:00Z' };
const BEAT: ProfileSchedule = { name: 'look-around', every: '30m', while_idle: true, words: 'See whether anything waits for you.' };
const PROFILE: AgentProfile = {
  name: 'reviewer', purpose: 'Reviews pull requests', instructions: 'Read the diff first.', act_for: 'me', directed_by: [], wake_on: [], permissions: null, schedules: [MORNING, BEAT],
  version: 3, updated_by: 'ann', updated_at: '2026-12-09T09:00:00Z',
};
const cron = (line: string) => parseCron(line) as Cron;
const NY = 'America/New_York';

jest.setTimeout(30_000);
beforeEach(() => {
  mockCalls.length = 0; mockParams = { name: 'reviewer' }; mockTools = [...TOOLS]; mockProfile = { ...PROFILE }; mockHosts = []; mockVersions = []; mockRefusal = undefined;
});
afterEach(async () => { await cleanup(); qc?.clear(); });

describe('a time, read and said', () => {
  test('a cron line is five fields of numbers, ranges, lists and steps; anything else says what it wants', () => {
    expect(cron('0 9 * * 1-5')).toMatchObject({ minutes: [0], hours: [9], weekdays: [1, 2, 3, 4, 5], domAny: true, dowAny: false });
    expect(cron('*/15 8-10 1,15 * *')).toMatchObject({ minutes: [0, 15, 30, 45], hours: [8, 9, 10], days: [1, 15], domAny: false, dowAny: true });
    expect(cron('0 0 * * 7').weekdays).toStrictEqual([0]);
    expect(cron('5/20 * * * *').minutes).toStrictEqual([5, 25, 45]);
    expect(parseCron('0 9 * *')).toMatch(/five fields/);
    expect(parseCron('')).toMatch(/five fields/);
    expect(parseCron('60 9 * * *')).toBe('The minute is 0 to 59.');
    expect(parseCron('0 24 * * *')).toBe('The hour is 0 to 23.');
    expect(parseCron('0 9 0 * *')).toBe('The day of the month is 1 to 31.');
    expect(parseCron('0 9 * 13 *')).toBe('The month is 1 to 12.');
    expect(parseCron('0 9 * * 8')).toBe('The day of the week is 0 to 7.');
    expect(parseCron('0 9 * * mon')).toMatch(/isn't one a cron line takes/);
    expect(parseCron('@daily')).toMatch(/five fields/);
    expect(parseCron('0 9 * * 5-1')).toBe('The day of the week is 0 to 7.');
  });

  test('every is a count of minutes, hours or days', () => {
    expect(everyOf('30m')).toStrictEqual({ n: 30, unit: 'm', minutes: 30 });
    expect(everyOf('2h')?.minutes).toBe(120);
    expect(everyOf('1d')?.minutes).toBe(1_440);
    for (const bad of ['', '0m', '30', '30s', '1.5h', 'm', '-5m', undefined]) expect([bad, everyOf(bad)]).toStrictEqual([bad, undefined]);
  });

  test('when one fires, in plain words', () => {
    expect(whenOf(MORNING)).toBe('Every weekday at 09:00, New York time');
    expect(whenOf(BEAT)).toBe('Every 30 minutes while idle');
    expect(whenOf({ name: 'x', every: '1h', words: 'w' })).toBe('Every hour');
    expect(whenOf({ name: 'x', every: '2d', words: 'w' })).toBe('Every 2 days');
    expect(whenOf({ name: 'x', cron: '30 17 * * *', tz: 'UTC', words: 'w' })).toBe('Every day at 17:30, UTC');
    expect(whenOf({ name: 'x', cron: '0 8 * * 1,3,5', tz: 'Europe/Paris', words: 'w' })).toBe('Every Monday, Wednesday and Friday at 08:00, Paris time');
    expect(whenOf({ name: 'x', cron: '0 10 * * 0,6', tz: 'Asia/Ho_Chi_Minh', words: 'w' })).toBe('Every weekend day at 10:00, Ho Chi Minh time');
    // Anything less simple is shown as it is written.
    expect(whenOf({ name: 'x', cron: '*/15 9 1 * *', tz: 'UTC', words: 'w' })).toBe('Cron */15 9 1 * *, UTC');
    expect(whenOf({ name: 'x', cron: 'not a line', tz: 'UTC', words: 'w' })).toBe('Cron not a line, UTC');
    expect(zoneWords('Etc/UTC')).toBe('UTC');
  });

  test('a zone is one the device knows', () => {
    expect(zoneProblem(NY)).toBeUndefined();
    expect(zoneProblem('UTC')).toBeUndefined();
    expect(zoneProblem('Mars/Olympus')).toMatch(/isn't a time zone/);
    expect(zoneProblem('')).toMatch(/needs its zone/);
  });
});

describe('when the next one is due', () => {
  const next = (line: string, tz: string, after: string) => nextCron(cron(line), tz, new Date(after))?.toISOString();

  test('in the zone\'s own time, whatever the device\'s', () => {
    // Wednesday 9 December 2026, 10:00 in New York: today's 09:00 has gone.
    expect(next('0 9 * * 1-5', NY, '2026-12-09T15:00:00Z')).toBe('2026-12-10T14:00:00.000Z');
    // Friday evening: Monday.
    expect(next('0 9 * * 1-5', NY, '2026-12-11T23:00:00Z')).toBe('2026-12-14T14:00:00.000Z');
    // The moment it fires is not after itself.
    expect(next('0 9 * * *', 'UTC', '2026-12-09T09:00:00Z')).toBe('2026-12-10T09:00:00.000Z');
    expect(next('0 9 * * *', 'UTC', '2026-12-09T08:59:59Z')).toBe('2026-12-09T09:00:00.000Z');
    // 05:30 in Kolkata is midnight UTC: a zone off the hour.
    expect(next('30 5 * * *', 'Asia/Kolkata', '2026-12-09T00:00:00Z')).toBe('2026-12-10T00:00:00.000Z');
    expect(next('30 5 * * *', 'Asia/Kolkata', '2026-12-08T23:59:00Z')).toBe('2026-12-09T00:00:00.000Z');
    expect(next('*/15 * * * *', 'UTC', '2026-12-09T10:07:00Z')).toBe('2026-12-09T10:15:00.000Z');
  });

  test('a day of the month and a day of the week, both named, are either; a date that never comes is never', () => {
    // The 15th or a Monday, from Wednesday the 9th: Monday the 14th.
    expect(next('0 0 15 * 1', 'UTC', '2026-12-09T00:00:00Z')).toBe('2026-12-14T00:00:00.000Z');
    expect(next('0 0 15 * *', 'UTC', '2026-12-09T00:00:00Z')).toBe('2026-12-15T00:00:00.000Z');
    expect(next('0 0 29 2 *', 'UTC', '2026-12-09T00:00:00Z')).toBe('2028-02-29T00:00:00.000Z');
    expect(next('0 0 31 2 *', 'UTC', '2026-12-09T00:00:00Z')).toBeUndefined();
    expect(nextCron(cron('0 9 * * *'), 'Mars/Olympus', new Date('2026-12-09T00:00:00Z'))).toBeUndefined();
  });

  test('a time the clocks skip doesn\'t fire that day, and one they repeat fires once', () => {
    // New York, 8 March 2026: 02:00 becomes 03:00. There is no 02:30 that day.
    expect(instantsOf(Date.UTC(2026, 2, 8, 2, 30), NY)).toStrictEqual([]);
    expect(next('30 2 * * *', NY, '2026-03-07T17:00:00Z')).toBe('2026-03-09T06:30:00.000Z');
    // The day before and the hour after are as ever.
    expect(next('30 3 * * *', NY, '2026-03-07T17:00:00Z')).toBe('2026-03-08T07:30:00.000Z');
    // 1 November 2026: 02:00 becomes 01:00, so 01:30 comes twice. It fires at the first, and not again an hour on.
    expect(instantsOf(Date.UTC(2026, 10, 1, 1, 30), NY).map((t) => new Date(t).toISOString())).toStrictEqual(['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z']);
    expect(next('30 1 * * *', NY, '2026-10-31T17:00:00Z')).toBe('2026-11-01T05:30:00.000Z');
    expect(next('30 1 * * *', NY, '2026-11-01T05:30:00Z')).toBe('2026-11-02T06:30:00.000Z');
  });

  test('every counts from when it last ran, and a heartbeat from when its agent went idle', () => {
    const now = new Date('2026-12-09T15:00:00Z');
    expect(nextOf({ name: 'x', every: '2h', words: 'w', last_run: '2026-12-09T14:00:00Z' }, now).at?.toISOString()).toBe('2026-12-09T16:00:00.000Z');
    // Past due, its agent isn't running: a fresh one waits the whole time again.
    expect(nextOf({ name: 'x', every: '30m', words: 'w', last_run: '2026-12-09T14:00:00Z' }, now)).toStrictEqual({ says: 'Next: 30 minutes after its agent next starts.' });
    expect(nextOf({ name: 'x', every: '2h', words: 'w' }, now)).toStrictEqual({ says: 'Next: 2 hours after its agent starts or first sees it.' });
    // A cron's next time is never now or before, whenever it last ran.
    for (const last of [undefined, '2026-12-09T14:00:00Z', '2027-01-01T00:00:00Z']) expect(nextOf({ ...MORNING, last_run: last }, new Date('2026-12-09T14:00:00Z')).at?.toISOString()).toBe('2026-12-10T14:00:00.000Z');
    expect(nextOf(BEAT, now)).toStrictEqual({ says: 'Next: once its agent has been idle 30 minutes.' });
    expect(nextOf(MORNING, now).at?.toISOString()).toBe('2026-12-10T14:00:00.000Z');
    expect(nextOf({ name: 'x', cron: 'nonsense', tz: NY, words: 'w' }, now).says).toBe('Not a cron line konnect reads.');
    expect(nextOf({ name: 'x', cron: '0 0 31 2 *', tz: NY, words: 'w' }, now).says).toBe('It never comes due.');
    expect(lastOf({}, now)).toBe('Hasn\'t run yet.');
    expect(lastOf({ last_run: 'not a date' }, now)).toBe('Hasn\'t run yet.');
    expect(lastOf(MORNING, now)).toMatch(/^Last ran today at |^Last ran \w{3}/);
  });
});

describe('the form', () => {
  const form = (change: Partial<ReturnType<typeof newForm>>) => ({ ...newForm(), name: 'standup', words: 'Post what you did.', tz: NY, ...change });

  test('a time on chosen days writes a cron line; every writes a count; the heartbeat is every, while idle', () => {
    expect(scheduleOf(form({ kind: 'at', time: '9:05', days: [5, 1, 3] }), [])).toStrictEqual({ name: 'standup', cron: '5 9 * * 1,3,5', tz: NY, words: 'Post what you did.' });
    expect(scheduleOf(form({ kind: 'at', time: '17:30', days: [0, 1, 2, 3, 4, 5, 6] }), [])).toMatchObject({ cron: '30 17 * * *' });
    expect(scheduleOf(form({ kind: 'every', n: '2', unit: 'h' }), [])).toStrictEqual({ name: 'standup', every: '2h', words: 'Post what you did.' });
    expect(scheduleOf(form({ kind: 'every', n: '30', unit: 'm', idle: true }), [])).toStrictEqual({ name: 'standup', every: '30m', while_idle: true, words: 'Post what you did.' });
    expect(scheduleOf(form({ kind: 'cron', cron: '  */15   9 * * 1-5 ' }), [])).toMatchObject({ cron: '*/15 9 * * 1-5', tz: NY });
  });

  test('it is held to what the server holds a schedule to, and says the first thing wrong', () => {
    expect(scheduleOf(form({ name: 'Stand Up' }), [])).toMatch(/A schedule's name is lowercase/);
    expect(scheduleOf(form({ name: '' }), [])).toMatch(/A schedule's name/);
    expect(scheduleOf(form({}), ['standup'])).toBe('This profile already has a schedule standup.');
    expect(scheduleOf(form({ words: '   ' }), [])).toBe('Say what its agent is to do when it fires.');
    expect(scheduleOf(form({ words: 'x'.repeat(2_001) }), [])).toBe('What it says is at most 2,000 characters.');
    expect(scheduleOf(form({ words: 'x'.repeat(2_000) }), [])).toMatchObject({ name: 'standup' });
    expect(scheduleOf(form({ kind: 'every', n: '4', unit: 'm' }), [])).toBe('A schedule fires every 5 minutes at the most often.');
    expect(scheduleOf(form({ kind: 'every', n: '5', unit: 'm' }), [])).toMatchObject({ every: '5m' });
    expect(scheduleOf(form({ kind: 'every', n: '', unit: 'm' }), [])).toMatch(/whole number/);
    expect(scheduleOf(form({ kind: 'every', n: '366', unit: 'd' }), [])).toBe('A schedule fires once a year (365 days) at the least often.');
    expect(scheduleOf(form({ kind: 'every', n: '365', unit: 'd' }), [])).toMatchObject({ every: '365d' });
    expect(scheduleOf(form({ kind: 'every', n: '8761', unit: 'h' }), [])).toMatch(/once a year/);
    // Words are words: new lines and tabs, and no other control character.
    expect(scheduleOf(form({ words: 'One.\n\tTwo.' }), [])).toMatchObject({ words: 'One.\n\tTwo.' });
    for (const bad of ['a\u0000b', 'a\u001bb', 'a\u007fb', 'a\u0085b']) expect(scheduleOf(form({ words: bad }), [])).toMatch(/a character that can't be shown/);
    expect(scheduleOf(form({ kind: 'at', time: '25:00' }), [])).toMatch(/24-hour clock/);
    expect(scheduleOf(form({ kind: 'at', time: '09:00', days: [] }), [])).toBe('Choose at least one day.');
    expect(scheduleOf(form({ kind: 'at', tz: 'Mars/Olympus' }), [])).toMatch(/isn't a time zone/);
    expect(scheduleOf(form({ kind: 'cron', cron: '0 9 * *' }), [])).toMatch(/five fields/);
    expect(scheduleOf(form({ kind: 'cron', cron: '0 9 * * *', tz: '' }), [])).toMatch(/needs its zone/);
  });

  test('a schedule opens in the form it was made in, where it is that simple', () => {
    expect(formOf(MORNING)).toMatchObject({ was: 'morning-ci', kind: 'at', time: '09:00', days: [1, 2, 3, 4, 5], tz: NY });
    expect(formOf(BEAT)).toMatchObject({ kind: 'every', n: '30', unit: 'm', idle: true });
    expect(formOf({ name: 'x', cron: '*/15 9 1 * *', tz: 'UTC', words: 'w' })).toMatchObject({ kind: 'cron', cron: '*/15 9 1 * *', tz: 'UTC' });
    expect(formOf({ name: 'x', cron: '0 9 * * *', tz: 'UTC', words: 'w' }).days).toHaveLength(7);
    // And says the same again untouched.
    expect(scheduleOf(formOf(MORNING), [])).toStrictEqual(specOf(MORNING));
    expect(scheduleOf(formOf(BEAT), [])).toStrictEqual(BEAT);
  });

  test('a profile holds twenty at most, each by its own name; when one last ran is never written, nor a change', () => {
    const many = Array.from({ length: 21 }, (_, i) => ({ ...BEAT, name: `beat-${i}` }));
    expect(schedulesProblem(many)).toBe('A profile holds at most 20 schedules.');
    expect(schedulesProblem(many.slice(0, 20))).toBeUndefined();
    expect(schedulesProblem([BEAT, BEAT])).toBe('Schedule look-around: This profile already has a schedule look-around.');
    expect(schedulesProblem([{ ...BEAT, every: '1m' }])).toMatch(/Schedule look-around: A schedule fires every 5 minutes/);
    expect(specOf(MORNING)).toStrictEqual({ name: 'morning-ci', cron: '0 9 * * 1-5', tz: NY, words: MORNING.words });
    expect(sameSchedules([MORNING], [{ ...MORNING, last_run: '2026-12-10T14:00:00Z' }])).toBe(true);
    expect(sameSchedules([MORNING, BEAT], [BEAT, MORNING])).toBe(false);
    const read = draftOf(PROFILE);
    expect(changesOf(read, { ...read, schedules: [{ ...MORNING, last_run: undefined }, BEAT] })).toStrictEqual({});
    expect(changesOf(read, { ...read, schedules: [MORNING] })).toStrictEqual({ schedules: [specOf(MORNING)] });
    expect(draftProblem({ ...read, schedules: [BEAT, BEAT] })).toMatch(/already has a schedule/);
    // A server that keeps none: nothing of them in the draft, nothing sent.
    const { schedules: _none, ...older } = PROFILE;
    expect(draftOf(older as AgentProfile).schedules).toBeUndefined();
    expect(changesOf(draftOf(older as AgentProfile), draftOf(older as AgentProfile))).toStrictEqual({});
  });
});

describe('a cron line the server takes', () => {
  test('leaves five minutes at least between any two firings, within the hour and across it', () => {
    for (const ok of ['*/5 * * * *', '0,15,30,45 * * * *', '0 * * * *', '0 9 * * 1-5', '55 * * * *', '0,55 * * * *', '5/5 * * * *']) expect([ok, cronProblem(ok)]).toStrictEqual([ok, undefined]);
    for (const bad of ['* * * * *', '*/2 * * * *', '*/4 9 * * *', '58,1 * * * *', '0,3 9 * * *', '0-10 * * * *', '0,56 * * * *']) expect([bad, cronProblem(bad)]).toStrictEqual([bad, expect.stringMatching(/five minutes at least/)]);
    expect(scheduleOf({ ...newForm(), name: 'x', words: 'w', kind: 'cron', cron: '*/2 * * * *', tz: 'UTC' }, [])).toMatch(/five minutes at least/);
    expect(schedulesProblem([{ name: 'x', cron: '* * * * *', tz: 'UTC', words: 'w' }])).toMatch(/^Schedule x: .*five minutes at least/);
  });

  test('is a hundred characters at most, and comes due some day', () => {
    const long = `${Array.from({ length: 40 }, (_, i) => i % 12 * 5).join(',')} 9 * * *`;
    expect(long.length).toBeGreaterThan(100);
    expect(cronProblem(long)).toBe('A cron line is at most 100 characters.');
    for (const never of ['0 0 30 2 *', '0 0 31 4 *', '0 0 31 2,4,6,9,11 *']) expect([never, cronProblem(never)]).toStrictEqual([never, expect.stringMatching(/never comes/)]);
    expect(cronProblem('0 0 29 2 *')).toBeUndefined();
    expect(cronProblem('0 0 31 * *')).toBeUndefined();
    // With a day of the week named too, either will do: it comes.
    expect(cronProblem('0 0 30 2 1')).toBeUndefined();
  });

  test('the form\'s own choices never write one it would refuse', () => {
    for (const time of ['00:00', '09:05', '23:59']) for (const days of [[0], [1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5, 6]]) {
      const s = scheduleOf({ ...newForm(), name: 'x', words: 'w', kind: 'at', time, days, tz: 'UTC' }, []) as ProfileSchedule;
      expect([s.cron, cronProblem(s.cron ?? '')]).toStrictEqual([s.cron, undefined]);
    }
  });
});

describe('what a machine has to do with it', () => {
  const host = (name: string, agents: string[], running: string[] = []) => ({ name, agents, running });

  test('a machine that hosts an agent of the profile\'s own name is there to fire them', () => {
    expect(machineFor('reviewer', [host('studio', ['helper']), host('mini', ['reviewer-2'])])).toBe('mini');
    expect(machineFor('reviewer', [host('studio', [], ['reviewer'])])).toBe('studio');
    expect(machineFor('reviewer', [host('studio', ['reviewer-x', 'reviewers', 'pre-reviewer'])])).toBeUndefined();
    expect(machineSays('reviewer', [host('mini', ['reviewer'])])).toMatch(/mini hosts an agent named reviewer\.$/);
    expect(machineSays('reviewer', [])).toMatch(/these schedules have no machine/);
    // A server that lists no machines: the general line alone.
    expect(machineSays('reviewer', null)).toBe('A schedule fires while its agent runs, or on a machine that hosts it and remembers it (You, then Machines).');
  });
});

describe('a profile\'s screen', () => {
  test('lists its schedules, each with when it fires, its words, when it is next due and when it last ran', async () => {
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByText('Schedules')).toBeTruthy();
    expect(screen.getByTestId('schedule-morning-ci')).toBeTruthy();
    expect(screen.getByText('Every weekday at 09:00, New York time')).toBeTruthy();
    expect(screen.getByText('Look at last night\'s CI runs.')).toBeTruthy();
    expect(screen.getByText(/^Next: .+ Last ran /)).toBeTruthy();
    expect(screen.getByText('Every 30 minutes while idle')).toBeTruthy();
    expect(screen.getByText('Next: once its agent has been idle 30 minutes. Hasn\'t run yet.')).toBeTruthy();
    expect(screen.getByText(/Every time a schedule fires is a turn your model is paid for\./)).toBeTruthy();
    // This server lists no machines: the general line.
    expect(screen.getByText('A schedule fires while its agent runs, or on a machine that hosts it and remembers it (You, then Machines).')).toBeTruthy();
  });

  test('says whether a machine is there for them, where the server lists machines', async () => {
    mockTools = [...TOOLS, 'konjir_list_hosts', 'konjir_ask_host', 'konjir_read_host_request'];
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByText(/No machine of yours hosts an agent named reviewer in this team: these schedules have no machine/)).toBeTruthy();
    await cleanup(); qc?.clear();
    mockHosts = [{ name: 'studio', folder: '/work', serving: true, started_at: '2026-12-09T09:00:00Z', seen_at: '2026-12-09T09:00:00Z', agents: ['reviewer'], running: [], public_key: '' }];
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByText(/studio hosts an agent named reviewer\.$/)).toBeTruthy();
  });

  test('a new schedule is kept on the screen by Done and written by the profile\'s Save: the whole list, without when each last ran, naming the version read', async () => {
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.press(screen.getByTestId('schedule-add'));
    // Done with nothing filled in says what is missing, and nothing is added.
    await fireEvent.press(screen.getByTestId('schedule-done'));
    expect(screen.getByText(/A schedule's name is lowercase/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('schedule-name'), 'Friday Notes');
    await fireEvent.press(screen.getByTestId('schedule-kind-at'));
    await fireEvent.changeText(screen.getByTestId('schedule-time'), '16:00');
    for (const d of [1, 2, 3, 4]) await fireEvent.press(screen.getByTestId(`schedule-day-${d}`));
    await fireEvent.changeText(screen.getByTestId('schedule-tz'), 'Europe/Paris');
    await fireEvent.changeText(screen.getByTestId('schedule-words'), 'Write up the week.');
    await fireEvent.press(screen.getByTestId('schedule-done'));
    expect(screen.queryByTestId('schedule-editor')).toBeNull();
    expect(screen.getByText('Every Friday at 16:00, Paris time')).toBeTruthy();
    expect(called('konjir_set_profile')).toStrictEqual([]);
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toStrictEqual([{
      name: 'reviewer', version: 3,
      schedules: [
        { name: 'morning-ci', cron: '0 9 * * 1-5', tz: NY, words: 'Look at last night\'s CI runs.' },
        { name: 'look-around', every: '30m', while_idle: true, words: 'See whether anything waits for you.' },
        { name: 'friday-notes', cron: '0 16 * * 5', tz: 'Europe/Paris', words: 'Write up the week.' },
      ],
    }]);
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  test('one is changed or removed in its form; a name another has is refused; Cancel leaves it', async () => {
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.press(screen.getByTestId('schedule-look-around'));
    expect(screen.getByText('Schedule look-around')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('schedule-name'), 'morning-ci');
    await fireEvent.press(screen.getByTestId('schedule-done'));
    expect(screen.getByText('This profile already has a schedule morning-ci.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('schedule-cancel'));
    expect(screen.getByText('Every 30 minutes while idle')).toBeTruthy();
    // The heartbeat, every hour, and no longer only while idle.
    await fireEvent.press(screen.getByTestId('schedule-look-around'));
    await fireEvent.changeText(screen.getByTestId('schedule-n'), '1');
    await fireEvent.press(screen.getByTestId('schedule-unit-h'));
    await fireEvent(screen.getByTestId('schedule-idle'), 'valueChange', false);
    await fireEvent.press(screen.getByTestId('schedule-done'));
    expect(screen.getByText('Every hour')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('schedule-morning-ci'));
    await fireEvent.press(screen.getByTestId('schedule-remove'));
    expect(screen.queryByTestId('schedule-morning-ci')).toBeNull();
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toStrictEqual([{ name: 'reviewer', version: 3, schedules: [{ name: 'look-around', every: '1h', words: 'See whether anything waits for you.' }] }]);
  });

  test('what the server still refuses is said in a person\'s words', async () => {
    mockRefusal = 'LimitError: a schedule fires every 5 minutes at the most often (konjir_set_profile)';
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.press(screen.getByTestId('schedule-morning-ci'));
    await fireEvent.press(screen.getByTestId('schedule-remove'));
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(screen.getByText('A schedule fires every 5 minutes at the most often')).toBeTruthy();
  });

  test('against a server whose profiles hold no schedules, the section isn\'t there and a save sends none', async () => {
    const { schedules: _none, ...older } = PROFILE;
    mockProfile = older as AgentProfile;
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByTestId('profile-purpose')).toBeTruthy();
    expect(screen.queryByText('Schedules')).toBeNull();
    expect(screen.queryByTestId('schedule-add')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('profile-purpose'), 'Reviews');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toStrictEqual([{ name: 'reviewer', version: 3, purpose: 'Reviews' }]);
  });
});

describe('a version', () => {
  test('shows the schedules it held, so putting it back says what comes back', async () => {
    mockParams = { profile: 'reviewer', version: '2' };
    mockVersions = [{
      kind: 'profile', profile: 'reviewer', version: 2, written_by: 'ann', by_agent: false, written_at: '2026-12-08T09:00:00Z',
      content: { purpose: 'Reviews', instructions: 'Read.', act_for: 'me', directed_by: [], wake_on: [], permissions: null, schedules: [specOf(MORNING)] },
    }];
    await render(app(<ConfigVersionScreen />));
    await settle();
    expect(screen.getByText('Schedules')).toBeTruthy();
    expect(screen.getByText('morning-ci')).toBeTruthy();
    expect(screen.getByText('Every weekday at 09:00, New York time')).toBeTruthy();
    expect(screen.getByText('Look at last night\'s CI runs.')).toBeTruthy();
  });
});
