// Instructions, profiles and memory in the app (docs/plans/konnect-feature-gaps.md, phase 5): the
// person reads and edits what their agents are told and keep; a save names the version it read, and
// one over a newer version says so and offers to reload; a profile's screen writes only what
// changed; a version is put back; Activity lists what an agent changed; and against a server
// without the tools none of it shows.
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { AgentProfile, ConfigVersion } from '@konjir/types';
import type { SecureKV } from '../src/auth/store';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), AndroidImportance: {} }));
jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);
const mockPushed: unknown[] = [];
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: (href: unknown) => { mockPushed.push(href); }, replace: jest.fn(), back: jest.fn() }),
}));
// A question is answered yes at once, and kept to read what it asked.
const mockAsked: { title: string; message: string; yes: string }[] = [];
jest.mock('../src/dialogs', () => ({
  confirm: (title: string, message: string, yes: string, run: () => void) => { mockAsked.push({ title, message, yes }); run(); },
  tell: jest.fn(), choose: jest.fn(), Dialogs: () => null,
}));

const CONFIG_TOOLS = ['konjir_read_agent_config', 'konjir_list_profiles', 'konjir_set_profile', 'konjir_remove_profile', 'konjir_list_notes', 'konjir_read_note',
  'konjir_write_note', 'konjir_remove_note', 'konjir_list_config_versions', 'konjir_revert_config'];

/** konnect's server, as the app's MCP client sees it: the person's instructions, one profile and one note, each call recorded. */
const mockCalls: { name: string; args: Record<string, unknown> }[] = [];
let mockTools: string[] = [];
let mockOwn: { text: string; version: number };
let mockProfile: AgentProfile;
let mockNote: { summary: string; text: string; version: number };
let mockVersions: ConfigVersion[];
/** Set, the server's reads fail: what a save wrote is then all the app has. */
let mockReadsFail = false;
const mockRefuse = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });
jest.mock('../src/auth/mcp', () => ({
  teamClient: async () => ({
    close: async () => undefined,
    listTools: async () => ({ tools: mockTools.map((name) => ({ name, inputSchema: { properties: {} } })) }),
    callTool: async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
      mockCalls.push({ name, args });
      const ok = (structuredContent: unknown) => ({ structuredContent });
      if (mockReadsFail && (name === 'konjir_read_agent_config' || name === 'konjir_read_note')) return mockRefuse('TenancyError: ann has no profile reviewer: konjir_list_profiles lists them');
      const line = { profile: '', name: 'deploy', summary: mockNote.summary, version: mockNote.version, updated_by: 'ann', updated_at: '2026-12-09T10:00:00Z' };
      switch (name) {
        case 'konjir_whoami': return ok({ actor: 'ann', kolab: 'hub', role: 'product', kind: 'person', subscribe: [] });
        case 'konjir_list_members': return ok({ members: [{ actor: 'ann', kind: 'person', owner: null, here: true, you: true }, { actor: 'ann-helper', kind: 'agent', owner: 'ann', label: 'helper', here: false }] });
        case 'konjir_read_agent_config': return ok({ owner: 'ann', instructions: mockOwn, profile: args.profile === mockProfile.name ? mockProfile : null, notes: [line] });
        case 'konjir_list_profiles': { const { instructions, ...rest } = mockProfile; return ok({ profiles: [{ ...rest, instructions_chars: instructions.length, notes: 0 }] }); }
        case 'konjir_set_profile': {
          if (args.name === '') {
            if ((args.version ?? 0) !== mockOwn.version) return mockRefuse(`LimitError: your own instructions are at version ${mockOwn.version} now, and this write read version ${String(args.version)}: read it again (konjir_read_agent_config) and write what you mean`);
            mockOwn = { text: args.instructions as string, version: mockOwn.version + 1 };
            return ok({ profile: { ...mockProfile, name: '', instructions: mockOwn.text, version: mockOwn.version }, changed: true });
          }
          if (args.name !== mockProfile.name) return ok({ profile: { ...mockProfile, name: args.name, purpose: '', instructions: '', version: 1 }, changed: true });
          if (args.version !== mockProfile.version) return mockRefuse(`LimitError: profile ${mockProfile.name} is at version ${mockProfile.version} now, and this write read version ${String(args.version)}: read it again`);
          const { name: _n, version: _v, ...changes } = args;
          mockProfile = { ...mockProfile, ...(changes as Partial<AgentProfile>), version: mockProfile.version + 1 };
          return ok({ profile: mockProfile, changed: true });
        }
        case 'konjir_remove_profile': return ok({ removed: true });
        case 'konjir_list_notes': return ok({ notes: args.profile ? [] : [line] });
        case 'konjir_read_note': return ok({ note: { ...line, text: mockNote.text } });
        case 'konjir_write_note': {
          if (args.name === 'deploy' && args.version !== mockNote.version) return mockRefuse(`LimitError: note deploy is at version ${mockNote.version} now, and this write read version ${String(args.version)}: read it again`);
          if (args.name === 'deploy') mockNote = { summary: args.summary as string, text: args.text as string, version: mockNote.version + 1 };
          return ok({ note: { ...line, name: args.name, profile: args.profile ?? '', summary: args.summary, version: args.name === 'deploy' ? mockNote.version : 1 }, changed: true });
        }
        case 'konjir_remove_note': return ok({ removed: true });
        case 'konjir_list_config_versions': {
          if (args.version !== undefined) return ok({ versions: mockVersions.filter((v) => v.profile === (args.profile ?? '') && v.note === args.note && v.version === args.version) });
          if (args.profile === undefined) return ok({ versions: mockVersions });
          return ok({ versions: mockVersions.filter((v) => v.profile === args.profile && v.note === args.note) });
        }
        case 'konjir_revert_config': return ok(args.note ? { note: { ...line, version: 9 } } : { profile: { ...mockProfile, version: 9 } });
        default: return ok({ agents: [], items: [], conversations: [], channels: [] });
      }
    },
  }),
}));

/* eslint-disable import/first */
import { AuthProvider } from '../src/auth/AuthProvider';
import Activity from '../app/[team]/(tabs)/activity';
import You from '../app/[team]/(tabs)/you';
import AgentProfileScreen from '../app/[team]/agent-profile/[name]';
import AgentProfiles from '../app/[team]/agent-profiles';
import ConfigVersionScreen from '../app/[team]/config-version';
import Instructions from '../app/[team]/instructions';
import Note from '../app/[team]/note';
import { KolabRefused } from '../src/kolab/api';
import {
  agentChanges, asName, removedProfiles, saidOf, changesOf, countShows, didOf, directedByProblem, doneOf, draftOf, draftProblem, isOver, isStale, LEVEL_EXPLAINED, LIMITS, namesOf, noteHref, noteNameProblem,
  permissionsOf, profileNameProblem, rulesOf, versionHref, wakeOnProblem, whatOf,
} from '../src/kolab/agent-config';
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
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 200)); });
const called = (name: string) => mockCalls.filter((c) => c.name === name).map((c) => c.args);
// As a server before schedules gives one: without them (test/schedules.test.tsx has one with).
const PROFILE = { name: 'reviewer', purpose: 'Reviews pull requests', instructions: 'Read the diff first.', act_for: 'me', directed_by: ['planner'], wake_on: ['reviews'], permissions: null, version: 3, updated_by: 'ann', updated_at: '2026-12-09T09:00:00Z' } as unknown as AgentProfile;

jest.setTimeout(30_000);

beforeEach(() => {
  mockCalls.length = 0; mockPushed.length = 0; mockAsked.length = 0; mockParams = {};
  mockTools = [...CONFIG_TOOLS]; mockReadsFail = false;
  mockOwn = { text: 'Ask before you push.', version: 2 };
  mockProfile = { ...PROFILE };
  mockNote = { summary: 'How we deploy', text: 'From CI, after approval.', version: 4 };
  mockVersions = [
    { kind: 'note', profile: '', note: 'deploy', version: 4, written_by: 'ann-helper', by_agent: true, written_at: '2026-12-09T10:00:00Z', content: { summary: 'How we deploy', text: 'From CI, after approval.' } },
    { kind: 'profile', profile: 'reviewer', version: 3, written_by: 'ann', by_agent: false, written_at: '2026-12-09T09:00:00Z', content: { purpose: 'Reviews pull requests', instructions: 'Read the diff first.', act_for: 'me', directed_by: ['planner'], wake_on: ['reviews'], permissions: { level: 'tools', allow: ['Bash(npm test:*)'] } } as unknown as ConfigVersion['content'] },
    { kind: 'profile', profile: '', version: 2, written_by: 'ann-helper', by_agent: true, written_at: '2026-12-08T09:00:00Z' },
  ];
});
afterEach(async () => { await cleanup(); qc?.clear(); });

describe('what the screens check and say', () => {
  test('names are lowercase letters, digits and -, and one there already is refused', () => {
    expect(profileNameProblem('reviewer')).toBeUndefined();
    expect(profileNameProblem('Reviewer')).toMatch(/lowercase letters, digits and -/);
    expect(profileNameProblem('a'.repeat(25))).toMatch(/at most 24/);
    expect(profileNameProblem('reviewer', ['reviewer'])).toBe('You already have a profile reviewer.');
    expect(noteNameProblem('deploy-steps')).toBeUndefined();
    expect(noteNameProblem('-x')).toMatch(/at most 40/);
    expect(noteNameProblem('deploy', ['deploy'])).toBe('There is already a note deploy here.');
    expect(asName('Deploy Steps')).toBe('deploy-steps');
  });

  test('the limits are the server\'s, and a count shows near each as the composer\'s does', () => {
    expect(LIMITS).toEqual({ instructions: 16_000, purpose: 200, summary: 200, note: 8_000 });
    expect(countShows('a'.repeat(14_000), LIMITS.instructions)).toBe(false);
    expect(countShows('a'.repeat(14_001), LIMITS.instructions)).toBe(true);
    expect(countShows('a'.repeat(161), LIMITS.purpose)).toBe(true);
    expect(isOver('a'.repeat(200), LIMITS.purpose)).toBe(false);
    expect(isOver('a'.repeat(201), LIMITS.purpose)).toBe(true);
    // Counted as the server counts: by character, not by UTF-16 unit.
    expect(isOver('😀'.repeat(200), LIMITS.purpose)).toBe(false);
  });

  test('a draft sends only what changed, with lists as typed and rules at the level tools alone', () => {
    const read = draftOf(PROFILE);
    expect(read).toMatchObject({ directed_by: 'planner', wake_on: 'reviews', level: null, allow: '' });
    expect(changesOf(read, read)).toEqual({});
    expect(changesOf(read, { ...read, purpose: 'Reviews PRs', wake_on: '#reviews, builds' })).toEqual({ purpose: 'Reviews PRs', wake_on: ['reviews', 'builds'] });
    expect(changesOf(read, { ...read, act_for: null })).toEqual({ act_for: null });
    expect(changesOf(read, { ...read, level: 'tools', allow: 'Bash(npm test:*)\n\n Read ' })).toEqual({ permissions: { level: 'tools', allow: ['Bash(npm test:*)', 'Read'] } });
    expect(permissionsOf({ level: 'all', allow: 'Read' })).toEqual({ level: 'all' });
    expect(permissionsOf({ level: null, allow: 'Read' })).toBeNull();
    expect(namesOf('@planner, lead  planner')).toEqual(['planner', 'lead']);
    expect(rulesOf('a\n\n b ')).toEqual(['a', 'b']);
    expect(directedByProblem(['Planner!'])).toMatch(/isn't an agent's label/);
    expect(wakeOnProblem(Array.from({ length: 21 }, (_, i) => `c${i}`))).toMatch(/at most 20 channels/);
    expect(draftProblem({ ...read, instructions: 'a'.repeat(16_001) })).toBe('Instructions are at most 16,000 characters.');
    expect(draftProblem(read)).toBeUndefined();
  });

  test('a write over a newer version is known by the server\'s words, and nothing else is', () => {
    expect(isStale(new KolabRefused('LimitError: profile reviewer is at version 4 now, and this write read version 3: read it again'))).toBe(true);
    expect(isStale(new KolabRefused('LimitError: note deploy is at version 2: name the version you read'))).toBe(true);
    expect(isStale(new KolabRefused('LimitError: instructions is at most 16,000 characters (this is 16,001)'))).toBe(false);
    expect(isStale(new Error('profile reviewer is at version 4 now'))).toBe(false);
  });

  test('a change is named for what it is of and what it did, and only agents\' are Activity\'s', () => {
    expect(whatOf({ profile: '' })).toBe('your instructions');
    expect(whatOf({ profile: 'reviewer' })).toBe('profile reviewer');
    expect(whatOf({ profile: '', note: 'deploy' })).toBe('note deploy in your memory');
    expect(whatOf({ profile: 'reviewer', note: 'style' })).toBe('note style in reviewer\'s memory');
    expect([didOf({ version: 1 }), didOf({ version: 2 }), didOf({ version: 3, removed: true }), didOf({ version: 4, reverted_from: 2 })]).toEqual(['wrote', 'changed', 'removed', 'put back version 2 of']);
    expect([doneOf({ version: 1 }), doneOf({ version: 4, reverted_from: 2 })]).toEqual(['written', 'put back from version 2']);
    expect(agentChanges(mockVersions).map((v) => v.version)).toEqual([4, 2]);
    expect(agentChanges(null)).toEqual([]);
    expect(versionHref('hub', { profile: '', note: 'deploy', version: 4 })).toEqual({ pathname: '/[team]/config-version', params: { team: 'hub', version: '4', note: 'deploy' } });
    expect(noteHref('hub', 'reviewer', 'style', true)).toEqual({ pathname: '/[team]/note', params: { team: 'hub', name: 'style', profile: 'reviewer', fresh: '1' } });
  });
});

describe('a refusal, for a person to read', () => {
  test('leaves out the kind of error and the tools the server names', () => {
    const said = (text: string) => saidOf(new KolabRefused(text));
    expect(said('TenancyError: ann has no profile reviewer: konjir_list_profiles lists them')).toBe('Ann has no profile reviewer');
    expect(said('LimitError: ann has 50 profiles, the most a person keeps (50): remove one no agent uses (konjir_remove_profile) first')).toBe('Ann has 50 profiles, the most a person keeps (50): remove one no agent uses first');
    expect(said('TenancyError: note deploy has no version 3 kept: konjir_list_config_versions lists them')).toBe('Note deploy has no version 3 kept');
    expect(said('LimitError: version is the one to put back, as konjir_list_config_versions numbers them')).toBe('Version is the one to put back');
    expect(said('LimitError: your own instructions are not a profile to remove: set them to nothing (konjir_set_profile with an empty name and empty instructions)')).toBe('Your own instructions are not a profile to remove: set them to nothing');
    expect(said('AccessError: ask through konjir_whatever now')).toBe('Ask through konnect now');
    expect(said('instructions is at most 16,000 characters (this is 16,001)')).toBe('Instructions is at most 16,000 characters (this is 16,001)');
  });

  test('is what a screen shows when the server refuses', async () => {
    mockReadsFail = true;
    await render(app(<Instructions />));
    await settle();
    expect(screen.getByText('Ann has no profile reviewer')).toBeTruthy();
    expect(screen.queryByText(/konjir_|Error:/)).toBeNull();
  });
});

describe('what was just saved stays, while the app reads again and when it can\'t', () => {
  test('instructions', async () => {
    await render(app(<Instructions />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'Run the tests.');
    mockReadsFail = true;
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(screen.getByTestId('instructions-text').props.value).toBe('Run the tests.');
    expect(screen.queryByTestId('reload')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'Run the tests twice.');
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: '', instructions: 'Run the tests twice.', version: 3 });
    expect(screen.getByTestId('instructions-text').props.value).toBe('Run the tests twice.');
  });

  test('a profile', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('profile-purpose'), 'Reviews PRs');
    mockReadsFail = true;
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews PRs');
    await fireEvent.changeText(screen.getByTestId('profile-purpose'), 'Reviews every PR');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: 'reviewer', purpose: 'Reviews every PR', version: 4 });
  });

  test('a note', async () => {
    mockParams = { name: 'deploy' };
    await render(app(<Note />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('note-text'), 'From CI alone.');
    mockReadsFail = true;
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(screen.getByTestId('note-text').props.value).toBe('From CI alone.');
    await fireEvent.changeText(screen.getByTestId('note-text'), 'From CI alone, always.');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note').at(-1)).toEqual({ name: 'deploy', summary: 'How we deploy', text: 'From CI alone, always.', version: 5 });
  });
});

describe('You', () => {
  test('leads to Instructions and Profiles against a server that keeps them, and shows neither against one that doesn\'t', async () => {
    await render(app(<You />));
    await settle();
    await fireEvent.press(screen.getByTestId('instructions'));
    await fireEvent.press(screen.getByTestId('agent-profiles'));
    expect(mockPushed).toEqual([{ pathname: '/[team]/instructions', params: { team: 'hub' } }, { pathname: '/[team]/agent-profiles', params: { team: 'hub' } }]);
    await cleanup(); qc?.clear();
    mockTools = [];
    await render(app(<You />));
    await settle();
    expect(screen.queryByTestId('instructions')).toBeNull();
    expect(screen.queryByTestId('agent-profiles')).toBeNull();
    expect(screen.getByTestId('about')).toBeTruthy();
  });
});

describe('Instructions', () => {
  test('are read, edited and saved naming the version read; the person\'s memory and history are under them', async () => {
    await render(app(<Instructions />));
    await settle();
    expect(screen.getByTestId('instructions-text').props.value).toBe('Ask before you push.');
    expect(screen.queryByTestId('instructions-text-count')).toBeNull();
    // Nothing changed: Save sends nothing.
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'Ask before you push. Run the tests.');
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: '', instructions: 'Ask before you push. Run the tests.', version: 2 }]);
    expect(screen.getByText('Saved')).toBeTruthy();
    // The next save names the version the last one wrote.
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'Ask first.');
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: '', instructions: 'Ask first.', version: 3 });
    // The person's own notes, and the history of their instructions.
    await fireEvent.press(screen.getByTestId('note-deploy'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: 'hub', name: 'deploy' } });
    await fireEvent.press(screen.getByTestId('version-2'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/config-version', params: { team: 'hub', version: '2' } });
    expect(screen.getByText(/@ann\/helper \(an agent\)/)).toBeTruthy();
    expect(screen.queryByText(/Kolab|kolab/)).toBeNull();
  });

  test('a save over a newer version says so and offers to reload, which shows what is there now', async () => {
    await render(app(<Instructions />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'Mine.');
    // An agent of theirs writes meanwhile.
    mockOwn = { text: 'The agent\'s.', version: 3 };
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: '', instructions: 'Mine.', version: 2 }]);
    expect(screen.getByText(/Your instructions changed since you read it here/)).toBeTruthy();
    expect(screen.getByTestId('instructions-text').props.value).toBe('Mine.');
    await fireEvent.press(screen.getByTestId('reload'));
    await settle();
    expect(screen.getByTestId('instructions-text').props.value).toBe('The agent\'s.');
    expect(screen.queryByTestId('reload')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'Mine, again.');
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: '', instructions: 'Mine, again.', version: 3 });
  });

  test('past 16,000 characters the count says so and nothing is sent; a first write names no version', async () => {
    mockOwn = { text: '', version: 0 };
    await render(app(<Instructions />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'a'.repeat(16_001));
    expect(screen.getByTestId('instructions-text-count').props.children).toBe('16,001 / 16,000');
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(screen.getByText('Instructions are at most 16,000 characters.')).toBeTruthy();
    expect(called('konjir_set_profile')).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'First.');
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: '', instructions: 'First.' }]);
  });

  test('a new note of the person\'s own is named here, and a wrong name refused', async () => {
    await render(app(<Instructions />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('new-note'), 'deploy');
    await fireEvent.press(screen.getByTestId('new-note-add'));
    expect(screen.getByText('There is already a note deploy here.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('new-note'), 'Release Steps');
    await fireEvent.press(screen.getByTestId('new-note-add'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: 'hub', name: 'release-steps', fresh: '1' } });
  });

  test('against a server without them, it says so', async () => {
    mockTools = [];
    await render(app(<Instructions />));
    await settle();
    expect(screen.getByText(/konnect's server is older than this app/)).toBeTruthy();
    expect(screen.queryByTestId('instructions-text')).toBeNull();
  });
});

describe('Profiles', () => {
  test('are listed, each opening its screen, with the latest changes; a new one is made by name', async () => {
    await render(app(<AgentProfiles />));
    await settle();
    await fireEvent.press(screen.getByTestId('profile-reviewer'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/agent-profile/[name]', params: { team: 'hub', name: 'reviewer' } });
    expect(screen.getByText('@ann/helper changed note deploy in your memory')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('change-own-deploy-4'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/config-version', params: { team: 'hub', version: '4', note: 'deploy' } });
    await fireEvent.changeText(screen.getByTestId('new-profile'), 'reviewer');
    await fireEvent.press(screen.getByTestId('new-profile-create'));
    await settle();
    expect(screen.getByText('You already have a profile reviewer.')).toBeTruthy();
    expect(called('konjir_set_profile')).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('new-profile'), 'Planner');
    await fireEvent.press(screen.getByTestId('new-profile-create'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'planner' }]);
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/agent-profile/[name]', params: { team: 'hub', name: 'planner' } });
  });

  test('one removed among the latest changes is listed, and opens its screen, whose history puts it back', async () => {
    const at = '2026-12-09T12:00:00Z';
    mockVersions = [
      { kind: 'profile', profile: 'planner', version: 3, written_by: 'ann', by_agent: false, written_at: at, removed: true },
      { kind: 'profile', profile: 'planner', version: 2, written_by: 'ann', by_agent: false, written_at: at },
      // Put back since, and one there now: neither is removed.
      { kind: 'profile', profile: 'scribe', version: 3, written_by: 'ann', by_agent: false, written_at: at, reverted_from: 1 },
      { kind: 'profile', profile: 'scribe', version: 2, written_by: 'ann', by_agent: false, written_at: at, removed: true },
      { kind: 'note', profile: 'old', note: 'x', version: 2, written_by: 'ann', by_agent: false, written_at: at, removed: true },
    ];
    expect(removedProfiles(mockVersions, ['reviewer']).map((v) => v.profile)).toEqual(['planner']);
    expect(removedProfiles(mockVersions, ['reviewer', 'planner'])).toEqual([]);
    expect(removedProfiles(null, [])).toEqual([]);
    await render(app(<AgentProfiles />));
    await settle();
    expect(screen.queryByTestId('removed-scribe')).toBeNull();
    await fireEvent.press(screen.getByTestId('removed-planner'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/agent-profile/[name]', params: { team: 'hub', name: 'planner' } });
  });

  test('a profile\'s screen shows every field, and one Save writes what changed, naming the version read', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(called('konjir_read_agent_config')).toContainEqual({ profile: 'reviewer' });
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews pull requests');
    expect(screen.getByTestId('profile-instructions').props.value).toBe('Read the diff first.');
    expect(screen.getByTestId('profile-directed-by').props.value).toBe('planner');
    expect(screen.getByTestId('profile-wake-on').props.value).toBe('reviews');
    expect(screen.getByTestId('act-for-me').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId('level-unset').props.accessibilityState).toMatchObject({ checked: true });
    // What the level does and doesn't decide.
    expect(LEVEL_EXPLAINED).toMatch(/The machine an agent runs on decides how far it actually goes/);
    expect(screen.getByText(/each machine allows up to the level you set there/)).toBeTruthy();
    // Rules are asked for at the level tools alone.
    expect(screen.queryByTestId('profile-allow')).toBeNull();
    await fireEvent.press(screen.getByTestId('level-tools'));
    await fireEvent.changeText(screen.getByTestId('profile-allow'), 'Bash(npm test:*)\nRead');
    await fireEvent.press(screen.getByTestId('act-for-team'));
    await fireEvent.changeText(screen.getByTestId('profile-wake-on'), 'reviews, #builds');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'reviewer', version: 3, act_for: 'team', wake_on: ['reviews', 'builds'], permissions: { level: 'tools', allow: ['Bash(npm test:*)', 'Read'] } }]);
    // Unset again: null, which the server takes as "left to where the agent starts".
    await fireEvent.press(screen.getByTestId('level-unset'));
    await fireEvent.press(screen.getByTestId('act-for-unset'));
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: 'reviewer', version: 4, act_for: null, permissions: null });
    expect(screen.getByTestId('version-3')).toBeTruthy();
    expect(screen.queryByText(/Kolab|kolab/)).toBeNull();
  });

  test('a save over a newer version offers to reload; a wrong list is refused here', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('profile-directed-by'), 'Not A Label!');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(screen.getByText(/isn't an agent's label/)).toBeTruthy();
    expect(called('konjir_set_profile')).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('profile-directed-by'), 'planner');
    await fireEvent.changeText(screen.getByTestId('profile-purpose'), 'Mine');
    mockProfile = { ...mockProfile, purpose: 'The agent\'s', version: 4 };
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(screen.getByText(/Profile reviewer changed since you read it here/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('reload'));
    await settle();
    expect(screen.getByTestId('profile-purpose').props.value).toBe('The agent\'s');
  });

  test('removing one asks first, saying it is kept 30 days', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.press(screen.getByTestId('profile-remove'));
    await settle();
    expect(mockAsked).toEqual([{ title: 'Remove profile reviewer?', message: expect.stringMatching(/kept 30 days/), yes: 'Remove' }]);
    expect(called('konjir_remove_profile')).toEqual([{ name: 'reviewer' }]);
  });
});

describe('a note', () => {
  test('is read, edited and saved naming the version read, and removed after asking', async () => {
    mockParams = { name: 'deploy' };
    await render(app(<Note />));
    await settle();
    expect(called('konjir_read_note')).toEqual([{ name: 'deploy' }]);
    expect(screen.getByTestId('note-summary').props.value).toBe('How we deploy');
    expect(screen.getByTestId('note-text').props.value).toBe('From CI, after approval.');
    await fireEvent.changeText(screen.getByTestId('note-text'), 'From CI, after two approvals.');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note')).toEqual([{ name: 'deploy', summary: 'How we deploy', text: 'From CI, after two approvals.', version: 4 }]);
    expect(screen.getByTestId('version-4')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('note-remove'));
    await settle();
    expect(mockAsked[0]).toMatchObject({ title: 'Remove note deploy?' });
    expect(called('konjir_remove_note')).toEqual([{ name: 'deploy' }]);
  });

  test('a new one of a profile\'s needs its line, and is written with no version', async () => {
    mockParams = { name: 'style', profile: 'reviewer', fresh: '1' };
    await render(app(<Note />));
    await settle();
    expect(called('konjir_read_note')).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('note-text'), 'Short sentences.');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(screen.getByText(/Say in one line what the note holds/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('note-summary'), 'a'.repeat(201));
    expect(screen.getByTestId('note-summary-count').props.children).toBe('201 / 200');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note')).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('note-summary'), 'How it writes');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note')).toEqual([{ name: 'style', profile: 'reviewer', summary: 'How it writes', text: 'Short sentences.' }]);
  });

  test('a save over a newer version offers to reload', async () => {
    mockParams = { name: 'deploy' };
    await render(app(<Note />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('note-text'), 'Mine.');
    mockNote = { summary: 'How we deploy', text: 'The agent\'s.', version: 5 };
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(screen.getByText(/Note deploy changed since you read it here/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('reload'));
    await settle();
    expect(screen.getByTestId('note-text').props.value).toBe('The agent\'s.');
  });
});

describe('a version', () => {
  test('of a note shows who wrote it and what it held, and is put back, or undone, after asking', async () => {
    mockParams = { version: '4', note: 'deploy' };
    await render(app(<ConfigVersionScreen />));
    await settle();
    expect(called('konjir_list_config_versions')).toEqual([{ profile: '', note: 'deploy', version: 4 }]);
    expect(screen.getByText(/^Note deploy in your memory: changed by @ann\/helper \(an agent\)/)).toBeTruthy();
    expect(screen.getByText('From CI, after approval.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('revert'));
    await settle();
    expect(mockAsked[0]).toMatchObject({ title: 'Put version 4 back?', yes: 'Put it back' });
    expect(called('konjir_revert_config')).toEqual([{ profile: '', note: 'deploy', version: 4 }]);
    expect(screen.getByText('Version 4 of note deploy in your memory is back, as version 9.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('undo'));
    await settle();
    expect(called('konjir_revert_config').at(-1)).toEqual({ profile: '', note: 'deploy', version: 3 });
  });

  test('of a profile shows its fields; a removal has nothing to put back but the one before', async () => {
    mockParams = { version: '3', profile: 'reviewer' };
    await render(app(<ConfigVersionScreen />));
    await settle();
    expect(screen.getByText('Reviews pull requests')).toBeTruthy();
    expect(screen.getByText('#reviews')).toBeTruthy();
    expect(screen.getByText('Bash(npm test:*)')).toBeTruthy();
    await cleanup(); qc?.clear();
    mockVersions = [{ kind: 'profile', profile: 'reviewer', version: 5, written_by: 'ann', by_agent: false, written_at: '2026-12-09T11:00:00Z', removed: true }];
    mockParams = { version: '5', profile: 'reviewer' };
    await render(app(<ConfigVersionScreen />));
    await settle();
    expect(screen.getByText(/This version is the removal/)).toBeTruthy();
    expect(screen.queryByTestId('revert')).toBeNull();
    await fireEvent.press(screen.getByTestId('undo'));
    await settle();
    expect(called('konjir_revert_config')).toEqual([{ profile: 'reviewer', version: 4 }]);
  });
});

describe('a server from before layers (docs/plans/konnect-links-search-layers.md, part 3)', () => {
  test('shows no switch, no team\'s instructions and no layer marks, and is sent no layer', async () => {
    await render(app(<Instructions />));
    await settle();
    expect(screen.getByTestId('instructions-text')).toBeTruthy();
    expect(screen.queryByTestId('team-instructions-text')).toBeNull();
    expect(screen.queryByTestId('new-note-layer-base')).toBeNull();
    expect(screen.queryByTestId('history-layer-base')).toBeNull();
    expect(screen.queryByText(/only/)).toBeNull();
    await cleanup(); qc?.clear();
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.queryByTestId('layer-base')).toBeNull();
    expect(screen.queryByTestId(/^use-base-/)).toBeNull();
    expect(screen.getByText('Save')).toBeTruthy();
    await cleanup(); qc?.clear();
    await render(app(<AgentProfiles />));
    await settle();
    expect(screen.queryByTestId('new-profile-layer-base')).toBeNull();
    await cleanup(); qc?.clear();
    mockParams = { name: 'deploy' };
    await render(app(<Note />));
    await settle();
    expect(screen.queryByTestId('note-move')).toBeNull();
    expect(screen.getByText('A note in your memory.')).toBeTruthy();
    expect(mockCalls.some((c) => 'layer' in c.args)).toBe(false);
  });
});

describe('Activity', () => {
  test('lists what the person\'s agents changed under Your agents, each opening the version it wrote', async () => {
    await render(app(<Activity />));
    await settle();
    await fireEvent.press(screen.getByTestId('activity-filter-agents'));
    await settle();
    expect(screen.getByText('@ann/helper changed note deploy in your memory')).toBeTruthy();
    expect(screen.getByText('@ann/helper changed your instructions')).toBeTruthy();
    // The person's own write is not an agent's.
    expect(screen.queryByTestId('agent-change-reviewer-profile-3')).toBeNull();
    await fireEvent.press(screen.getByTestId('agent-change-own-profile-2'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/config-version', params: { team: 'hub', version: '2' } });
  });

  test('against a server without the tools, shows no such section', async () => {
    mockTools = [];
    await render(app(<Activity />));
    await settle();
    expect(screen.queryByText('What your agents changed')).toBeNull();
    expect(called('konjir_list_config_versions')).toEqual([]);
  });
});
