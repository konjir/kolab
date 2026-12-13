// What konnect's screens for instructions, profiles and memory check and say (src/lib/agent-config.ts),
// as the Expo app's test/agent-config.test.tsx checked them.
import { describe, expect, test } from 'vitest';
import { KonnectRefused } from '@konjir/konnect-client';
import type { AgentProfile, ConfigVersion } from '@konjir/types';
import {
  accountsOf, afterWrite, asName, changesFor, changesOf, countShows, didOf, directedByProblem, doneOf, draftOf, draftProblem, isOver, isStale, isTeamOnly, layerLabel, layerOf, LIMITS,
  namesOf, noteNameProblem, permissionsOf, profileNameProblem, removedProfiles, rulesOf, saidOf, teamFields, wakeOnProblem, whatOf,
} from '#lib/agent-config.ts';
import { noteHref, profileHref, teamHref, versionHref } from '#lib/routes.ts';

const PROFILE: AgentProfile = {
  name: 'reviewer', purpose: 'Reviews', instructions: 'Be kind.', act_for: 'me', directed_by: ['planner'], wake_on: ['reviews'], permissions: null, schedules: [],
  version: 2, updated_by: 'ann', updated_at: '2026-12-09T10:00:00Z',
  from: { purpose: 'base', instructions: 'hub', act_for: 'base', directed_by: 'base', wake_on: 'base', permissions: 'base', schedules: 'base' }, team_version: 1,
};
const version = (v: Partial<ConfigVersion>): ConfigVersion => ({ kind: 'profile', profile: 'reviewer', version: 1, written_by: 'ann', by_agent: false, written_at: '2026-12-09T10:00:00Z', ...v });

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

  test('GitHub usernames are taken as typed, an @ dropped, each once whatever its case', () => {
    expect(accountsOf('@Eve, bo  eve,,')).toEqual(['Eve', 'bo']);
    expect(accountsOf('   ')).toEqual([]);
  });

  test('the limits are the server\'s, and a count shows near each as the composer\'s does', () => {
    expect(LIMITS).toEqual({ instructions: 16_000, purpose: 200, summary: 200, note: 8_000 });
    expect(countShows('a'.repeat(14_000), LIMITS.instructions)).toBe(false);
    expect(countShows('a'.repeat(14_001), LIMITS.instructions)).toBe(true);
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
    expect(isStale(new KonnectRefused('LimitError: profile reviewer is at version 4 now, and this write read version 3: read it again'))).toBe(true);
    expect(isStale(new KonnectRefused('LimitError: note deploy is at version 2: name the version you read'))).toBe(true);
    expect(isStale(new KonnectRefused('LimitError: instructions is at most 16,000 characters (this is 16,001)'))).toBe(false);
    expect(isStale(new Error('profile reviewer is at version 4 now'))).toBe(false);
  });

  test('a refusal leaves out the kind of error and the tools the server names', () => {
    const said = (text: string) => saidOf(new KonnectRefused(text));
    expect(said('TenancyError: ann has no profile reviewer: konjir_list_profiles lists them')).toBe('Ann has no profile reviewer');
    expect(said('LimitError: ann has 50 profiles, the most a person keeps (50): remove one no agent uses (konjir_remove_profile) first')).toBe('Ann has 50 profiles, the most a person keeps (50): remove one no agent uses first');
    expect(said('AccessError: ask through konjir_whatever now')).toBe('Ask through konnect now');
  });

  test('a change is named for what it is of, its layer, and what it did', () => {
    expect(whatOf({ profile: '' })).toBe('your instructions');
    expect(whatOf({ profile: '', from: 'hub' })).toBe('your instructions (hub only)');
    expect(whatOf({ profile: 'reviewer', from: 'base' })).toBe('profile reviewer');
    expect(whatOf({ profile: '', note: 'deploy' })).toBe('note deploy in your memory');
    expect(whatOf({ profile: 'reviewer', note: 'style' })).toBe('note style in reviewer\'s memory');
    expect([didOf({ version: 1 }), didOf({ version: 2 }), didOf({ version: 3, removed: true }), didOf({ version: 4, reverted_from: 2 })]).toEqual(['wrote', 'changed', 'removed', 'put back version 2 of']);
    expect([doneOf({ version: 1 }), doneOf({ version: 4, reverted_from: 2 })]).toEqual(['written', 'put back from version 2']);
  });
});

describe('the layers', () => {
  test('are said as their switch names them, and known by where something came from', () => {
    expect([layerLabel('base', 'hub'), layerLabel('team', 'hub')]).toEqual(['Every team', 'hub only']);
    expect([layerOf('base'), layerOf('hub'), layerOf(undefined)]).toEqual(['base', 'team', undefined]);
    expect(teamFields(PROFILE)).toEqual(['instructions']);
    expect(isTeamOnly(PROFILE)).toBe(false);
    expect(isTeamOnly({ version: 0, team_version: 2 })).toBe(true);
  });

  test('a save to every team never carries a field this team sets', () => {
    expect(changesFor({ purpose: 'x', instructions: 'y' }, 'base', ['instructions'])).toEqual({ purpose: 'x' });
    expect(changesFor({ purpose: 'x', instructions: 'y' }, 'team', ['instructions'])).toEqual({ purpose: 'x', instructions: 'y' });
  });

  test('a write takes its place in the merged view: the team\'s over the base\'s, the base\'s where the base gives it', () => {
    const team = afterWrite(PROFILE, { ...PROFILE, purpose: 'Team purpose', version: 2, sets: ['instructions', 'purpose'], from: undefined }, 'team', 'hub');
    expect(team).toMatchObject({ purpose: 'Team purpose', version: 2, team_version: 2 });
    expect(team.from).toMatchObject({ purpose: 'hub', instructions: 'hub' });
    const base = afterWrite(PROFILE, { ...PROFILE, purpose: 'Base purpose', instructions: 'base words', version: 3, from: undefined }, 'base', 'hub');
    // The base's instructions are hidden here by the team's: the merged view keeps the team's.
    expect(base).toMatchObject({ purpose: 'Base purpose', instructions: 'Be kind.', version: 3, team_version: 1 });
  });

  test('a profile removed among the latest changes, and not there now, is listed as removed', () => {
    const versions = [version({ profile: 'old', version: 3, removed: true }), version({ profile: 'old', version: 2 }), version({ profile: 'back', version: 4, removed: true }), version({ profile: '', version: 5 })];
    expect(removedProfiles(versions, ['back']).map((v) => v.profile)).toEqual(['old']);
    expect(removedProfiles(null, [])).toEqual([]);
  });
});

describe('the screens\' addresses', () => {
  test('are each in the team\'s, with only what is set', () => {
    expect(teamHref('hub', 'members')).toBe('/hub/members');
    expect(teamHref('hub', 'instructions')).toBe('/hub/instructions');
    expect(profileHref('hub', 'reviewer')).toBe('/hub/profiles/reviewer');
    expect(profileHref('hub', 'reviewer', 'team')).toBe('/hub/profiles/reviewer?layer=team');
    expect(noteHref('hub', '', 'deploy')).toBe('/hub/note?name=deploy');
    expect(noteHref('hub', 'reviewer', 'style', { fresh: true, layer: 'team' })).toBe('/hub/note?name=style&profile=reviewer&fresh=1&layer=team');
    expect(versionHref('hub', { profile: '', note: 'deploy', version: 4, layer: 'base' })).toBe('/hub/version?version=4&note=deploy&layer=base');
  });
});
