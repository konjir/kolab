// A layer per team for instructions, profiles and memory, in the app (docs/plans/konnect-links-search-layers.md,
// part 3): against a server with layers, Instructions has every team's and this team's; a profile
// shows the merged view, each field this team sets marked, with "Use every team's", and a switch
// for where a save goes; one only this team has says so; making one asks which layer; memory marks
// a team's note, which hides every team's of its name, reachable still; a note moves between
// layers; history says each version's layer and puts it back there. test/agent-config.test.tsx is
// the same screens against a server from before layers, where none of this shows.
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { PROFILE_FIELDS, type AgentNoteLine, type AgentProfile, type ConfigVersion, type ProfileField } from '@konjir/types';
import type { SecureKV } from '../src/auth/store';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));
jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-notifications', () => ({ setNotificationHandler: jest.fn(), AndroidImportance: {} }));
jest.mock('react-native-safe-area-context', () => jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default);
const mockPushed: unknown[] = [];
const mockReplaced: unknown[] = [];
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: (href: unknown) => { mockPushed.push(href); }, replace: (href: unknown) => { mockReplaced.push(href); }, back: jest.fn() }),
}));
const mockAsked: { title: string; message: string; yes: string }[] = [];
jest.mock('../src/dialogs', () => ({
  confirm: (title: string, message: string, yes: string, run: () => void) => { mockAsked.push({ title, message, yes }); run(); },
  tell: jest.fn(), choose: jest.fn(), Dialogs: () => null,
}));

const CONFIG_TOOLS = ['konjir_read_agent_config', 'konjir_list_profiles', 'konjir_set_profile', 'konjir_remove_profile', 'konjir_list_notes', 'konjir_read_note',
  'konjir_write_note', 'konjir_remove_note', 'konjir_list_config_versions', 'konjir_revert_config'];

type Layer = 'base' | 'team';
type Row = Omit<AgentProfile, 'from' | 'team_version'>;
type NoteRow = { summary: string; text: string; version: number };
const mockTeam = 'hub';
const mockEmpty = { purpose: '', instructions: '', act_for: null, directed_by: [], wake_on: [], permissions: null, schedules: [] };
const mockFields = PROFILE_FIELDS;

/**
 * konnect's server with layers, as the app's MCP client sees it: the person's own instructions in
 * each layer, profiles by layer (a team's with the fields it sets), notes by layer and scope, merged
 * as the server merges them. Each call is recorded.
 */
const mockCalls: { name: string; args: Record<string, unknown> }[] = [];
let mockOwn: Record<Layer, { text: string; version: number }>;
let mockProfiles: Record<Layer, Record<string, Row>>;
let mockNotes: Record<Layer, Record<string, Record<string, NoteRow>>>;
let mockVersions: ConfigVersion[];
/** Profiles the person removed from the team's layer: a note there is refused, as the server refuses it. */
let mockRemovedInTeam: Set<string>;
/** Set, a note's removal, or a read of one layer's note, fails as a server error would. */
let mockFail: { remove?: boolean; read?: boolean };
const mockRefuse = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });
const mockFrom = (l: Layer) => (l === 'base' ? 'base' : mockTeam);
function mockMerged(name: string): AgentProfile | null {
  const b = mockProfiles.base[name];
  const t = mockProfiles.team[name];
  if (!b && !t) return null;
  const sets = new Set(t?.sets ?? []);
  const out = { ...(b ?? { ...mockEmpty, name }), from: {} as Record<ProfileField, string>, version: b?.version ?? 0, team_version: t?.version ?? 0, updated_by: 'ann', updated_at: '2026-12-11T10:00:00Z' } as AgentProfile;
  delete (out as { sets?: unknown }).sets;
  for (const f of PROFILE_FIELDS) {
    if (sets.has(f) || !b) (out as unknown as Record<string, unknown>)[f] = t ? (t as unknown as Record<string, unknown>)[f] : undefined;
    out.from![f] = sets.has(f) || !b ? mockTeam : 'base';
  }
  return out;
}
function mockNoteLines(profile: string, layers: Layer[]): AgentNoteLine[] {
  const out = new Map<string, AgentNoteLine>();
  for (const l of [...layers].sort((a) => (a === 'team' ? 1 : -1))) {
    for (const [name, n] of Object.entries(mockNotes[l][profile] ?? {})) out.set(name, { profile, name, summary: n.summary, version: n.version, updated_by: 'ann', updated_at: '2026-12-11T10:00:00Z', from: mockFrom(l) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
jest.mock('../src/auth/mcp', () => ({
  teamClient: async () => ({
    close: async () => undefined,
    listTools: async () => ({ tools: CONFIG_TOOLS.map((name) => ({ name, inputSchema: { properties: {} } })) }),
    callTool: async ({ name, arguments: args }: { name: string; arguments: Record<string, unknown> }) => {
      mockCalls.push({ name, args });
      const ok = (structuredContent: unknown) => ({ structuredContent });
      const layer = args.layer as Layer | undefined;
      const scope = (args.profile as string | undefined) ?? '';
      switch (name) {
        case 'konjir_whoami': return ok({ actor: 'ann', kolab: mockTeam, role: 'product', kind: 'person', subscribe: [] });
        case 'konjir_list_members': return ok({ members: [{ actor: 'ann', kind: 'person', owner: null, here: true, you: true }] });
        case 'konjir_read_agent_config': {
          const p = args.profile as string | undefined;
          const profile = p === undefined ? null : layer ? (mockProfiles[layer][p] ?? null) : mockMerged(p);
          const layers: Layer[] = layer ? [layer] : ['base', 'team'];
          return ok({ owner: 'ann', team: mockTeam, instructions: mockOwn.base, team_instructions: mockOwn.team, profile, notes: [...mockNoteLines('', layers), ...(p ? mockNoteLines(p, layers) : [])] });
        }
        case 'konjir_list_profiles': {
          const names = [...new Set([...Object.keys(mockProfiles.base), ...Object.keys(mockProfiles.team)])].sort();
          return ok({ profiles: names.map((n) => { const { instructions, schedules, ...rest } = mockMerged(n)!; return { ...rest, instructions_chars: instructions.length, notes: 0, schedules: schedules.length }; }) });
        }
        case 'konjir_set_profile': {
          const on: Layer = layer ?? 'base';
          const { name: n, version, layer: _l, use_base: useBase, ...changes } = args as Record<string, unknown> & { name: string; version?: number; use_base?: ProfileField[] };
          if (n === '') {
            if ((version ?? 0) !== mockOwn[on].version) return mockRefuse(`LimitError: your own instructions are at version ${mockOwn[on].version} now, and this write read version ${String(version)}: read it again`);
            mockOwn[on] = { text: changes.instructions as string, version: mockOwn[on].version + 1 };
            return ok({ profile: { ...mockEmpty, name: '', instructions: mockOwn[on].text, version: mockOwn[on].version, updated_by: 'ann', updated_at: '2026-12-11T11:00:00Z' }, changed: true });
          }
          if (!layer && !mockProfiles.base[n] && mockProfiles.team[n]) return mockRefuse(`TenancyError: profile ${n} is in ann's layer for ${mockTeam} alone: write it there (layer team), or name layer base to make one of its name in every team`);
          const old = mockProfiles[on][n];
          if (!old && version) return mockRefuse(`TenancyError: there is no profile ${n} in ${mockTeam} to have read at version ${String(version)}: leave version out to make it`);
          if ((version ?? 0) !== (old?.version ?? 0)) return mockRefuse(`LimitError: profile ${n} is at version ${old?.version ?? 0} now, and this write read version ${String(version)}: read it again`);
          const sets = on === 'team' ? mockFields.filter((f) => (old?.sets?.includes(f) || f in changes) && !useBase?.includes(f)) : undefined;
          const row = { ...mockEmpty, ...old, ...changes, name: n, version: (old?.version ?? 0) + 1, updated_by: 'ann', updated_at: '2026-12-11T11:00:00Z', ...(sets ? { sets } : {}) } as Row;
          mockProfiles[on][n] = row;
          return ok({ profile: row, changed: true });
        }
        case 'konjir_remove_profile': { const on: Layer = layer ?? 'base'; const had = !!mockProfiles[on][args.name as string]; delete mockProfiles[on][args.name as string]; return ok({ removed: had }); }
        case 'konjir_list_notes': return ok({ notes: mockNoteLines(scope, layer ? [layer] : ['base', 'team']) });
        case 'konjir_read_note': {
          if (mockFail.read && layer) return mockRefuse('LimitError: Kolab is busy: try again in a minute');
          const at: Layer | undefined = layer ?? (mockNotes.team[scope]?.[args.name as string] ? 'team' : mockNotes.base[scope]?.[args.name as string] ? 'base' : undefined);
          const n = at && mockNotes[at][scope]?.[args.name as string];
          if (!at || !n) return mockRefuse(`TenancyError: there is no note ${String(args.name)} in ann's own memory: konjir_list_notes lists them`);
          return ok({ note: { profile: scope, name: args.name, summary: n.summary, text: n.text, version: n.version, updated_by: 'ann', updated_at: '2026-12-11T10:00:00Z', from: mockFrom(at) } });
        }
        case 'konjir_write_note': {
          const n = args.name as string;
          const at: Layer = layer ?? (mockNotes.team[scope]?.[n] ? 'team' : 'base');
          if (at === 'team' && mockRemovedInTeam.has(scope)) return mockRefuse(`TenancyError: ann has no profile ${scope}: konjir_list_profiles lists them`);
          const old = mockNotes[at][scope]?.[n];
          if ((args.version ?? 0) !== (old?.version ?? 0)) return mockRefuse(`LimitError: note ${n} is at version ${old?.version ?? 0} now, and this write read version ${String(args.version)}: read it again`);
          (mockNotes[at][scope] ??= {})[n] = { summary: args.summary as string, text: args.text as string, version: (old?.version ?? 0) + 1 };
          return ok({ note: { profile: scope, name: n, summary: args.summary, version: (old?.version ?? 0) + 1, updated_by: 'ann', updated_at: '2026-12-11T11:00:00Z', from: mockFrom(at) }, changed: true });
        }
        case 'konjir_remove_note': {
          if (mockFail.remove) return mockRefuse('LimitError: Kolab is busy: try again in a minute');
          const n = args.name as string;
          const at: Layer = layer ?? (mockNotes.team[scope]?.[n] ? 'team' : 'base');
          const had = !!mockNotes[at][scope]?.[n];
          delete mockNotes[at][scope]?.[n];
          return ok({ removed: had });
        }
        case 'konjir_list_config_versions': {
          const of = (v: ConfigVersion) => (args.layer === undefined || v.from === mockFrom(args.layer as Layer));
          if (args.profile === undefined) return ok({ versions: mockVersions });
          const mine = mockVersions.filter((v) => v.profile === args.profile && v.note === args.note && of(v));
          return ok({ versions: args.version === undefined ? mine : mine.filter((v) => v.version === args.version) });
        }
        case 'konjir_revert_config': return ok(args.note ? { note: { profile: scope, name: args.note, summary: 'x', version: 9, updated_by: 'ann', updated_at: '', from: mockFrom(layer ?? 'base') } } : { profile: { ...mockEmpty, name: args.profile, version: 9 } });
        default: return ok({ agents: [], items: [], conversations: [], channels: [] });
      }
    },
  }),
}));

/* eslint-disable import/first */
import { AuthProvider } from '../src/auth/AuthProvider';
import AgentProfileScreen from '../app/[team]/agent-profile/[name]';
import AgentProfiles from '../app/[team]/agent-profiles';
import ConfigVersionScreen from '../app/[team]/config-version';
import Instructions from '../app/[team]/instructions';
import Note from '../app/[team]/note';
import { KolabRefused } from '../src/kolab/api';
import { afterWrite, changesFor, hasLayers, isStale, isTeamOnly, layerLabel, layerOf, noteHref, otherLayer, profileHref, teamFields, versionHref, whatOf } from '../src/kolab/agent-config';
/* eslint-enable import/first */

const NS = 'konnect.kolab.konjir.com_mcp';
const signedIn = (): SecureKV => {
  const m = new Map<string, string>([[`${NS}.login`, JSON.stringify({ actor: 'ann', team: mockTeam, role: 'product', url: 'https://kolab.konjir.com/mcp', clientId: 'kjcl_x', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 600_000 })]]);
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
const keys = () => qc!.getQueryCache().getAll().map((q) => q.queryKey);

jest.setTimeout(30_000);

const REVIEWER: Row = { ...mockEmpty, name: 'reviewer', purpose: 'Reviews pull requests', instructions: 'Read the diff first.', act_for: 'me', directed_by: [], wake_on: ['reviews'], version: 3, updated_by: 'ann', updated_at: '2026-12-09T09:00:00Z' };

beforeEach(() => {
  mockCalls.length = 0; mockPushed.length = 0; mockReplaced.length = 0; mockAsked.length = 0; mockParams = {};
  mockRemovedInTeam = new Set(); mockFail = {};
  mockOwn = { base: { text: 'Ask before you push.', version: 2 }, team: { text: 'In hub, write in British English.', version: 1 } };
  mockProfiles = {
    base: { reviewer: { ...REVIEWER } },
    team: {
      // hub's layer sets reviewer's purpose over every team's.
      reviewer: { ...mockEmpty, name: 'reviewer', purpose: 'Reviews hub\'s pull requests', version: 2, updated_by: 'ann', updated_at: '2026-12-10T09:00:00Z', sets: ['purpose'] },
      // And a profile only hub has.
      triager: { ...mockEmpty, name: 'triager', purpose: 'Triages hub\'s issues', instructions: 'Label everything.', version: 1, updated_by: 'ann', updated_at: '2026-12-10T09:00:00Z', sets: ['purpose', 'instructions'] },
    },
  };
  mockNotes = {
    base: { '': { deploy: { summary: 'How we deploy', text: 'From CI, after approval.', version: 4 }, style: { summary: 'How we write', text: 'Short sentences.', version: 1 } } },
    team: { '': { deploy: { summary: 'How hub deploys', text: 'By hand, on Fridays.', version: 2 } } },
  };
  mockVersions = [
    { from: mockTeam, kind: 'profile', profile: '', version: 1, written_by: 'ann', by_agent: false, written_at: '2026-12-11T09:00:00Z' },
    { from: 'base', kind: 'profile', profile: '', version: 2, written_by: 'ann', by_agent: false, written_at: '2026-12-08T09:00:00Z' },
    { from: mockTeam, kind: 'note', profile: '', note: 'deploy', version: 2, written_by: 'ann', by_agent: false, written_at: '2026-12-10T10:00:00Z', content: { summary: 'How hub deploys', text: 'By hand, on Fridays.' } },
    { from: mockTeam, kind: 'profile', profile: 'reviewer', version: 2, written_by: 'ann', by_agent: false, written_at: '2026-12-10T09:00:00Z',
      content: { purpose: 'Reviews hub\'s pull requests', instructions: '', act_for: null, directed_by: [], wake_on: [], permissions: null, schedules: [], sets: ['purpose'] } as unknown as ConfigVersion['content'] },
  ];
});
afterEach(async () => { await cleanup(); qc?.clear(); });

describe('the layers, as the screens read them', () => {
  test('a server with layers says so by its team_instructions; one before them, by their absence', () => {
    expect(hasLayers({ owner: 'ann', team: mockTeam, instructions: { text: '', version: 0 }, team_instructions: { text: '', version: 0 }, profile: null, notes: [] })).toBe(true);
    expect(hasLayers({ owner: 'ann', instructions: { text: '', version: 0 }, profile: null, notes: [] } as never)).toBe(false);
    expect(hasLayers(null)).toBe(false);
    expect([layerOf('base'), layerOf(mockTeam), layerOf(undefined)]).toEqual(['base', 'team', undefined]);
    expect([layerLabel('base', mockTeam), layerLabel('team', mockTeam), otherLayer('base'), otherLayer('team')]).toEqual(['Every team', 'hub only', 'team', 'base']);
  });

  test('a merged profile says which fields the team sets, and whether only the team has it', () => {
    expect(teamFields(mockMerged('reviewer'))).toEqual(['purpose']);
    expect(isTeamOnly(mockMerged('reviewer'))).toBe(false);
    expect(isTeamOnly(mockMerged('triager'))).toBe(true);
    expect(teamFields(mockMerged('triager'))).toEqual([...PROFILE_FIELDS]);
  });

  test('a write in a layer takes its place in the merged view: a team\'s over the base, the base\'s where the base gives it', () => {
    const merged = mockMerged('reviewer')!;
    const team = afterWrite(merged, { ...mockProfiles.team.reviewer, wake_on: ['builds'], sets: ['purpose', 'wake_on'], version: 3 } as AgentProfile, 'team', mockTeam);
    expect(team).toMatchObject({ purpose: 'Reviews hub\'s pull requests', wake_on: ['builds'], version: 3, team_version: 3 });
    expect(team.from).toMatchObject({ purpose: mockTeam, wake_on: mockTeam, instructions: 'base' });
    const base = afterWrite(merged, { ...REVIEWER, purpose: 'Every team\'s new purpose', instructions: 'New.', version: 4 } as AgentProfile, 'base', mockTeam);
    // The team's purpose still wins here; the base's instructions show.
    expect(base).toMatchObject({ purpose: 'Reviews hub\'s pull requests', instructions: 'New.', version: 4, team_version: 2 });
    // Before layers: what was written is the profile.
    const written = { ...REVIEWER, version: 4 } as AgentProfile;
    expect(afterWrite(written, written, undefined, mockTeam)).toBe(written);
  });

  test('a version is named, and opened, in the layer it was written in', () => {
    expect(whatOf({ profile: '', from: mockTeam })).toBe('your instructions (hub only)');
    expect(whatOf({ profile: '', note: 'deploy', from: mockTeam })).toBe('note deploy in your memory (hub only)');
    expect(whatOf({ profile: 'reviewer', from: 'base' })).toBe('profile reviewer');
    expect(versionHref(mockTeam, { profile: '', note: 'deploy', version: 2, from: mockTeam })).toEqual({ pathname: '/[team]/config-version', params: { team: mockTeam, version: '2', note: 'deploy', layer: 'team' } });
    expect(versionHref(mockTeam, { profile: 'reviewer', version: 3 })).toEqual({ pathname: '/[team]/config-version', params: { team: mockTeam, version: '3', profile: 'reviewer' } });
    expect(noteHref(mockTeam, '', 'deploy', false, 'base')).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'deploy', layer: 'base' } });
    expect(profileHref(mockTeam, 'triager', 'team')).toEqual({ pathname: '/[team]/agent-profile/[name]', params: { team: mockTeam, name: 'triager', layer: 'team' } });
  });
});

describe('Instructions, with a layer for the team', () => {
  test('show every team\'s and the team\'s, each saved in its own layer naming its version, with the line that the team\'s win', async () => {
    await render(app(<Instructions />));
    await settle();
    expect(screen.getByTestId('instructions-text').props.value).toBe('Ask before you push.');
    expect(screen.getByTestId('team-instructions-text').props.value).toBe('In hub, write in British English.');
    expect(screen.getByText(/read after every team's: where the two disagree, these win/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('team-instructions-text'), 'In hub, write in British English. Tag @bo on releases.');
    await fireEvent.press(screen.getByTestId('team-instructions-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: '', instructions: 'In hub, write in British English. Tag @bo on releases.', version: 1, layer: 'team' }]);
    expect(mockOwn.base.text).toBe('Ask before you push.');
    await fireEvent.changeText(screen.getByTestId('instructions-text'), 'Ask first.');
    await fireEvent.press(screen.getByTestId('instructions-save'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: '', instructions: 'Ask first.', version: 2, layer: 'base' });
    // Each kept what it saved, and the next save names the version it wrote.
    expect(screen.getByTestId('team-instructions-text').props.value).toBe('In hub, write in British English. Tag @bo on releases.');
    await fireEvent.changeText(screen.getByTestId('team-instructions-text'), 'Tag @bo.');
    await fireEvent.press(screen.getByTestId('team-instructions-save'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: '', instructions: 'Tag @bo.', version: 2, layer: 'team' });
  });

  test('a first write of the team\'s names no version', async () => {
    mockOwn.team = { text: '', version: 0 };
    await render(app(<Instructions />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('team-instructions-text'), 'Only here.');
    await fireEvent.press(screen.getByTestId('team-instructions-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: '', instructions: 'Only here.', layer: 'team' }]);
  });

  test('a save of the team\'s over a newer version says so and reloads that layer', async () => {
    await render(app(<Instructions />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('team-instructions-text'), 'Mine.');
    mockOwn.team = { text: 'The agent\'s.', version: 2 };
    await fireEvent.press(screen.getByTestId('team-instructions-save'));
    await settle();
    expect(screen.getByText(/Your instructions for hub changed since you read it here/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('reload'));
    await settle();
    expect(screen.getByTestId('team-instructions-text').props.value).toBe('The agent\'s.');
    expect(screen.getByTestId('instructions-text').props.value).toBe('Ask before you push.');
  });

  test('memory marks the team\'s notes; one that hides every team\'s says so, and the hidden one opens', async () => {
    await render(app(<Instructions />));
    await settle();
    expect(screen.getByText('hub only: How hub deploys')).toBeTruthy();
    expect(screen.getByText('How we write')).toBeTruthy();
    expect(screen.getByText('hidden here by hub\'s')).toBeTruthy();
    expect(screen.queryByTestId('hidden-note-style')).toBeNull();
    await fireEvent.press(screen.getByTestId('note-deploy'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'deploy' } });
    await fireEvent.press(screen.getByTestId('hidden-note-deploy'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'deploy', layer: 'base' } });
    // The base read raw is keyed with its layer, under the team's config.
    expect(keys()).toContainEqual([mockTeam, 'config', 'notes', '', 'base']);
  });

  test('a new note goes to the layer chosen; the same name is no clash in the other layer', async () => {
    await render(app(<Instructions />));
    await settle();
    expect(screen.getByTestId('new-note-layer-base').props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.changeText(screen.getByTestId('new-note'), 'style');
    await fireEvent.press(screen.getByTestId('new-note-add'));
    expect(screen.getByText('There is already a note style here.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('new-note-layer-team'));
    await fireEvent.press(screen.getByTestId('new-note-add'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'style', fresh: '1', layer: 'team' } });
  });

  test('history is each layer\'s, each version saying its layer', async () => {
    await render(app(<Instructions />));
    await settle();
    expect(called('konjir_list_config_versions')).toContainEqual({ profile: '', layer: 'base' });
    expect(screen.getByTestId('version-2')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('history-layer-team'));
    await settle();
    expect(called('konjir_list_config_versions')).toContainEqual({ profile: '', layer: 'team' });
    expect(screen.getByText(/· hub only$/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('version-1'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/config-version', params: { team: mockTeam, version: '1', layer: 'team' } });
  });
});

describe('Profiles, with a layer for the team', () => {
  test('mark one only the team has and one it sets some of; a new one is made in the layer chosen', async () => {
    await render(app(<AgentProfiles />));
    await settle();
    expect(screen.getByText('hub only: Triages hub\'s issues')).toBeTruthy();
    expect(screen.getByText('hub sets some: Reviews hub\'s pull requests')).toBeTruthy();
    // Every team's, by default, named as such: a write that names none never makes one beside a team's.
    await fireEvent.changeText(screen.getByTestId('new-profile'), 'planner');
    await fireEvent.press(screen.getByTestId('new-profile-create'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'planner', layer: 'base' }]);
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/agent-profile/[name]', params: { team: mockTeam, name: 'planner' } });
    await fireEvent.changeText(screen.getByTestId('new-profile'), 'scribe');
    await fireEvent.press(screen.getByTestId('new-profile-layer-team'));
    expect(screen.getByText('In hub alone: your other teams don\'t have it.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('new-profile-create'));
    await settle();
    expect(called('konjir_set_profile').at(-1)).toEqual({ name: 'scribe', layer: 'team' });
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/agent-profile/[name]', params: { team: mockTeam, name: 'scribe', layer: 'team' } });
  });

  test('the latest changes say each one\'s layer and open it there', async () => {
    await render(app(<AgentProfiles />));
    await settle();
    expect(screen.getByText('@ann changed note deploy in your memory (hub only)')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('change-reviewer-profile-2-team'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/config-version', params: { team: mockTeam, version: '2', profile: 'reviewer', layer: 'team' } });
  });
});

describe('a profile, with a layer for the team', () => {
  test('shows the merged view, marks what the team sets, and saves to every team what every team gives', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(called('konjir_read_agent_config')).toContainEqual({ profile: 'reviewer' });
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews hub\'s pull requests');
    expect(screen.getByTestId('profile-instructions').props.value).toBe('Read the diff first.');
    expect(screen.getByTestId('layer-base').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByText('Set for hub only, over every team\'s: switch to hub only to change it here.')).toBeTruthy();
    // In every team's view, what the team sets isn't changed here.
    expect(screen.getByTestId('profile-purpose').props.editable).toBe(false);
    await fireEvent.changeText(screen.getByTestId('profile-instructions'), 'Read the diff, then the tests.');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'reviewer', instructions: 'Read the diff, then the tests.', version: 3, layer: 'base' }]);
    expect(screen.getByTestId('profile-instructions').props.value).toBe('Read the diff, then the tests.');
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews hub\'s pull requests');
  });

  test('saves to the team\'s layer, naming its version, and the field it sets says so', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.press(screen.getByTestId('layer-team'));
    expect(screen.getByTestId('profile-purpose').props.editable).toBe(true);
    await fireEvent.changeText(screen.getByTestId('profile-wake-on'), 'reviews, hub-builds');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'reviewer', wake_on: ['reviews', 'hub-builds'], version: 2, layer: 'team' }]);
    expect(screen.getByTestId('use-base-wake_on')).toBeTruthy();
    expect(mockProfiles.base.reviewer?.wake_on).toEqual(['reviews']);
  });

  test('"Use every team\'s" hands a field back to the base, and shows every team\'s again', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.press(screen.getByTestId('use-base-purpose'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'reviewer', version: 2, layer: 'team', use_base: ['purpose'] }]);
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews pull requests');
    expect(screen.queryByTestId('use-base-purpose')).toBeNull();
    // Hidden while a draft is unsaved: it would drop the draft.
    await fireEvent.press(screen.getByTestId('layer-team'));
    await fireEvent.changeText(screen.getByTestId('profile-purpose'), 'Draft');
    expect(screen.queryByTestId(/^use-base-/)).toBeNull();
  });

  test('one only the team has says so, has no switch, and is written and removed there', async () => {
    mockParams = { name: 'triager' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByText('Only in hub: your other teams have no profile triager. What you save here is hub\'s alone.')).toBeTruthy();
    expect(screen.queryByTestId('layer-base')).toBeNull();
    expect(screen.queryByTestId(/^use-base-/)).toBeNull();
    // Its notes are only the team's to keep: no layer to choose.
    expect(screen.queryByTestId('new-note-layer-base')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('new-note'), 'labels');
    await fireEvent.press(screen.getByTestId('new-note-add'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'labels', profile: 'triager', fresh: '1', layer: 'team' } });
    await fireEvent.changeText(screen.getByTestId('profile-purpose'), 'Triages issues');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'triager', purpose: 'Triages issues', version: 1, layer: 'team' }]);
    expect(called('konjir_list_config_versions')).toContainEqual({ profile: 'triager', layer: 'team' });
    await fireEvent.press(screen.getByTestId('profile-remove'));
    await settle();
    expect(mockAsked.at(-1)).toMatchObject({ title: 'Remove profile triager?', message: expect.stringMatching(/hub's alone/) });
    expect(called('konjir_remove_profile')).toEqual([{ name: 'triager', layer: 'team' }]);
  });

  test('removing what the team sets is the team\'s layer\'s removal; removing it from every team, the base\'s', async () => {
    mockParams = { name: 'reviewer', layer: 'team' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByTestId('layer-team').props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByTestId('profile-remove'));
    await settle();
    expect(mockAsked.at(-1)).toMatchObject({ title: 'Remove what hub sets of reviewer?' });
    expect(called('konjir_remove_profile')).toEqual([{ name: 'reviewer', layer: 'team' }]);
    // What is left is every team's.
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews pull requests');
    await fireEvent.press(screen.getByTestId('layer-base'));
    await fireEvent.press(screen.getByTestId('profile-remove'));
    await settle();
    expect(mockAsked.at(-1)).toMatchObject({ title: 'Remove profile reviewer from every team?' });
    expect(called('konjir_remove_profile').at(-1)).toEqual({ name: 'reviewer', layer: 'base' });
  });
});

describe('a note, with a layer for the team', () => {
  test('the team\'s says it hides every team\'s, which opens; moving it to every team writes there over that one, then removes it here', async () => {
    mockParams = { name: 'deploy' };
    await render(app(<Note />));
    await settle();
    expect(called('konjir_read_note')).toContainEqual({ name: 'deploy' });
    expect(screen.getByText('A note in your memory, for hub only.')).toBeTruthy();
    expect(screen.getByText('It hides your note deploy for every team: agents in hub read this one.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('open-hidden'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'deploy', layer: 'base' } });
    // A save stays in its layer.
    await fireEvent.changeText(screen.getByTestId('note-text'), 'By hand, on Thursdays.');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note')).toEqual([{ name: 'deploy', summary: 'How hub deploys', text: 'By hand, on Thursdays.', version: 2, layer: 'team' }]);
    expect(screen.getByText(/· hub only$/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('note-move'));
    await settle();
    expect(mockAsked.at(-1)).toMatchObject({ title: 'Move note deploy for every team?', message: expect.stringMatching(/It replaces the note deploy for every team/) });
    expect(called('konjir_write_note').at(-1)).toEqual({ name: 'deploy', summary: 'How hub deploys', text: 'By hand, on Thursdays.', version: 4, layer: 'base' });
    expect(called('konjir_remove_note')).toEqual([{ name: 'deploy', layer: 'team' }]);
    expect(mockReplaced.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'deploy', layer: 'base' } });
    expect(mockNotes.base['']!.deploy).toMatchObject({ text: 'By hand, on Thursdays.', version: 5 });
    expect(mockNotes.team['']!.deploy).toBeUndefined();
  });

  test('every team\'s, opened by its layer, says the team\'s hides it here; it is written and removed in its layer', async () => {
    mockParams = { name: 'deploy', layer: 'base' };
    await render(app(<Note />));
    await settle();
    expect(called('konjir_read_note')).toContainEqual({ name: 'deploy', layer: 'base' });
    expect(keys()).toContainEqual([mockTeam, 'config', 'note', '', 'deploy', 'base']);
    expect(screen.getByTestId('note-text').props.value).toBe('From CI, after approval.');
    expect(screen.getByText('Hidden in hub: your note deploy for hub only is the one agents here read.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('open-hiding'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'deploy', layer: 'team' } });
    await fireEvent.changeText(screen.getByTestId('note-text'), 'From CI.');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note')).toEqual([{ name: 'deploy', summary: 'How we deploy', text: 'From CI.', version: 4, layer: 'base' }]);
    expect(called('konjir_list_config_versions')).toContainEqual({ profile: '', note: 'deploy', layer: 'base' });
    await fireEvent.press(screen.getByTestId('note-remove'));
    await settle();
    expect(called('konjir_remove_note')).toEqual([{ name: 'deploy', layer: 'base' }]);
  });

  test('moving every team\'s note to the team, with none there, writes it new there', async () => {
    mockParams = { name: 'style' };
    await render(app(<Note />));
    await settle();
    expect(screen.getByText('A note in your memory, for every team.')).toBeTruthy();
    expect(screen.queryByTestId('open-hidden')).toBeNull();
    await fireEvent.press(screen.getByTestId('note-move'));
    await settle();
    expect(mockAsked.at(-1)?.message).not.toMatch(/replaces/);
    expect(called('konjir_write_note')).toEqual([{ name: 'style', summary: 'How we write', text: 'Short sentences.', layer: 'team' }]);
    expect(called('konjir_remove_note')).toEqual([{ name: 'style', layer: 'base' }]);
  });

  test('a fresh one goes to the layer it was named for, or the one chosen here', async () => {
    mockParams = { name: 'release', fresh: '1', layer: 'team' };
    await render(app(<Note />));
    await settle();
    expect(screen.getByTestId('note-layer-team').props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByTestId('note-layer-base'));
    await fireEvent.press(screen.getByTestId('note-layer-team'));
    await fireEvent.changeText(screen.getByTestId('note-summary'), 'How hub releases');
    await fireEvent.changeText(screen.getByTestId('note-text'), 'Tag, then ship.');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note')).toEqual([{ name: 'release', summary: 'How hub releases', text: 'Tag, then ship.', layer: 'team' }]);
    // Read from that layer from now on.
    expect(screen.getByText('A note in your memory, for hub only.')).toBeTruthy();
    expect(screen.queryByTestId('note-layer-team')).toBeNull();
  });
});

describe('a version, with a layer for the team', () => {
  test('is read and put back in its layer, and a team\'s profile version says what it set', async () => {
    mockParams = { version: '2', profile: 'reviewer', layer: 'team' };
    await render(app(<ConfigVersionScreen />));
    await settle();
    expect(called('konjir_list_config_versions')).toEqual([{ profile: 'reviewer', layer: 'team', version: 2 }]);
    expect(screen.getByText(/^Profile reviewer \(hub only\): changed by @ann/)).toBeTruthy();
    expect(screen.getByText('It set what it is for for hub only; the rest was every team\'s.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('revert'));
    await settle();
    expect(mockAsked.at(-1)?.message).toMatch(/as a new version, for hub only/);
    expect(called('konjir_revert_config')).toEqual([{ profile: 'reviewer', layer: 'team', version: 2 }]);
    await fireEvent.press(screen.getByTestId('undo'));
    await settle();
    expect(called('konjir_revert_config').at(-1)).toEqual({ profile: 'reviewer', layer: 'team', version: 1 });
  });

  test('one opened by an address that names no layer is put back in the layer it says it was written in', async () => {
    mockParams = { version: '2', note: 'deploy' };
    await render(app(<ConfigVersionScreen />));
    await settle();
    expect(screen.getByText(/^Note deploy in your memory \(hub only\)/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('revert'));
    await settle();
    expect(called('konjir_revert_config')).toEqual([{ profile: '', note: 'deploy', layer: 'team', version: 2 }]);
  });
});

// The review of PR 251: each finding, as the person would meet it.
describe('what the review found', () => {
  test('a value typed for the team never goes to every team: switching layers with it unsaved asks, and drops it', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.press(screen.getByTestId('layer-team'));
    await fireEvent.changeText(screen.getByTestId('profile-purpose'), 'HUB ONLY SECRET');
    await fireEvent.press(screen.getByTestId('layer-base'));
    expect(mockAsked.at(-1)).toMatchObject({ title: 'Discard your changes?', yes: 'Discard' });
    expect(screen.getByTestId('layer-base').props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews hub\'s pull requests');
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([]);
    expect(mockCalls.some((c) => JSON.stringify(c.args).includes('HUB ONLY SECRET'))).toBe(false);
  });

  test('and a save to every team drops any change to a field the team sets, whatever the form held', () => {
    expect(changesFor({ purpose: 'HUB ONLY SECRET', wake_on: ['builds'] }, 'base', ['purpose'])).toEqual({ wake_on: ['builds'] });
    expect(changesFor({ purpose: 'Hub\'s' }, 'team', ['purpose'])).toEqual({ purpose: 'Hub\'s' });
    expect(changesFor({ purpose: 'x' }, undefined, ['purpose'])).toEqual({ purpose: 'x' });
  });

  test('a note of a profile only the team has offers no move to every team', async () => {
    mockNotes.team.triager = { labels: { summary: 'Which labels', text: 'bug, chore.', version: 1 } };
    mockParams = { name: 'labels', profile: 'triager' };
    await render(app(<Note />));
    await settle();
    expect(screen.getByText('A note in triager\'s memory, for hub only.')).toBeTruthy();
    expect(screen.queryByTestId('note-move')).toBeNull();
    expect(screen.getByTestId('note-remove')).toBeTruthy();
  });

  test('a profile its team\'s layer removed offers neither a team note nor a move to the team', async () => {
    delete mockProfiles.team.reviewer;
    mockRemovedInTeam.add('reviewer');
    mockVersions.unshift({ from: mockTeam, kind: 'profile', profile: 'reviewer', version: 3, written_by: 'ann', by_agent: false, written_at: '2026-12-11T12:00:00Z', removed: true });
    mockNotes.base.reviewer = { style: { summary: 'How it reviews', text: 'Kindly.', version: 1 } };
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByTestId('note-style')).toBeTruthy();
    expect(screen.queryByTestId('new-note-layer-team')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('new-note'), 'tone');
    await fireEvent.press(screen.getByTestId('new-note-add'));
    expect(mockPushed.at(-1)).toEqual({ pathname: '/[team]/note', params: { team: mockTeam, name: 'tone', profile: 'reviewer', fresh: '1', layer: 'base' } });
    await cleanup(); qc?.clear();
    mockParams = { name: 'style', profile: 'reviewer' };
    await render(app(<Note />));
    await settle();
    expect(screen.getByText('A note in reviewer\'s memory, for every team.')).toBeTruthy();
    expect(screen.queryByTestId('note-move')).toBeNull();
  });

  test('a team note refused because the profile was removed from the team says so, and keeps the draft', async () => {
    // Removed there, with no history to tell the app so: the server's refusal does.
    mockRemovedInTeam.add('reviewer');
    mockParams = { name: 'tone', profile: 'reviewer', fresh: '1', layer: 'team' };
    await render(app(<Note />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('note-summary'), 'How it sounds');
    await fireEvent.changeText(screen.getByTestId('note-text'), 'Plain.');
    await fireEvent.press(screen.getByTestId('note-save'));
    await settle();
    expect(called('konjir_write_note')).toEqual([{ name: 'tone', profile: 'reviewer', summary: 'How it sounds', text: 'Plain.', layer: 'team' }]);
    expect(screen.getByText(/^reviewer was removed from hub's settings/)).toBeTruthy();
    expect(screen.getByTestId('note-text').props.value).toBe('Plain.');
  });

  test('a move whose removal fails says the note is in both, and reads both again', async () => {
    mockFail.remove = true;
    mockParams = { name: 'style' };
    await render(app(<Note />));
    await settle();
    const reads = mockCalls.length;
    await fireEvent.press(screen.getByTestId('note-move'));
    await settle();
    expect(called('konjir_write_note')).toEqual([{ name: 'style', summary: 'How we write', text: 'Short sentences.', layer: 'team' }]);
    expect(screen.getByText('Note style is now for hub only and still for every team: removing it here failed (Kolab is busy: try again in a minute). Remove one of them.')).toBeTruthy();
    expect(mockReplaced).toEqual([]);
    // Read again after the write: the screen's queries were refreshed.
    expect(mockCalls.slice(reads).filter((c) => c.name === 'konjir_read_note' && !c.args.layer).length).toBeGreaterThan(0);
  });

  test('a move stops when what the other layer holds can\'t be read, rather than take it for none', async () => {
    mockParams = { name: 'style' };
    await render(app(<Note />));
    await settle();
    mockFail.read = true;
    await fireEvent.press(screen.getByTestId('note-move'));
    await settle();
    expect(called('konjir_write_note')).toEqual([]);
    expect(called('konjir_remove_note')).toEqual([]);
    expect(screen.getByText('Kolab is busy: try again in a minute')).toBeTruthy();
  });

  test('the team\'s layer removed elsewhere: an untouched form takes what is there now', async () => {
    mockParams = { name: 'reviewer' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews hub\'s pull requests');
    delete mockProfiles.team.reviewer;
    await act(async () => { await qc!.invalidateQueries({ queryKey: [mockTeam, 'config'] }); });
    await settle();
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews pull requests');
    expect(screen.queryByTestId('use-base-purpose')).toBeNull();
  });

  test('a save to a team layer removed meanwhile is a stale read, and offers Reload', async () => {
    expect(isStale(new KolabRefused('TenancyError: there is no profile reviewer in hub to have read at version 2: leave version out to make it'))).toBe(true);
    mockParams = { name: 'reviewer', layer: 'team' };
    await render(app(<AgentProfileScreen />));
    await settle();
    await fireEvent.changeText(screen.getByTestId('profile-wake-on'), 'hub-builds');
    delete mockProfiles.team.reviewer;
    await fireEvent.press(screen.getByTestId('profile-save'));
    await settle();
    expect(called('konjir_set_profile')).toEqual([{ name: 'reviewer', wake_on: ['hub-builds'], version: 2, layer: 'team' }]);
    expect(screen.getByText(/Profile reviewer changed since you read it here/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('reload'));
    await settle();
    expect(screen.getByTestId('profile-wake-on').props.value).toBe('reviews');
    expect(screen.getByTestId('profile-purpose').props.value).toBe('Reviews pull requests');
  });

  test('a team row that sets nothing is no override: not "sets some", and nothing of the team\'s to remove', async () => {
    mockProfiles.team.reviewer!.sets = [];
    await render(app(<AgentProfiles />));
    await settle();
    expect(screen.getByText('Reviews pull requests')).toBeTruthy();
    expect(screen.queryByText(/hub sets some/)).toBeNull();
    await cleanup(); qc?.clear();
    mockParams = { name: 'reviewer', layer: 'team' };
    await render(app(<AgentProfileScreen />));
    await settle();
    expect(screen.queryByTestId('profile-remove')).toBeNull();
    expect(screen.queryByTestId(/^use-base-/)).toBeNull();
  });
});
