// What konnect's screens for instructions, profiles and memory check and say (src/lib/agent-config.ts),
// as the Expo app's test/agent-config.test.tsx checked them.
import { describe, expect, test } from 'vitest';
import { KonnectRefused } from '@konjir/konnect-client';
import type { AgentProfile, ConfigVersion } from '@konjir/types';
import {
  accountsOf, asName, changesOf, choicesOf, countShows, didOf, directedByProblem, doneOf, draftOf, draftProblem, isOver, isStale, LIMITS,
  namesOf, noteNameProblem, permissionsOf, profileNameProblem, removedProfiles, saidOf, toggled, wakeOnProblem, whatOf,
  behind, runsLine,
} from '#lib/agent-config.ts';
import { noteHref, profileHref, teamHref, versionHref } from '#lib/routes.ts';

const PROFILE: AgentProfile = {
  name: 'reviewer', purpose: 'Reviews', instructions: 'Be kind.', act_for: 'me', directed_by: ['planner'], wake_on: ['reviews'], permissions: null, schedules: [],
  version: 2, updated_by: 'ann', updated_at: '2026-12-09T10:00:00Z',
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

  test('a draft sends only what changed', () => {
    const read = draftOf(PROFILE);
    expect(read).toEqual({ purpose: 'Reviews', instructions: 'Be kind.', act_for: 'me', directed_by: ['planner'], wake_on: ['reviews'], level: 'ask' });
    expect(changesOf(read, read)).toEqual({});
    expect(changesOf(read, { ...read, purpose: 'Reviews PRs', wake_on: ['reviews', 'builds'] })).toEqual({ purpose: 'Reviews PRs', wake_on: ['reviews', 'builds'] });
    expect(changesOf(read, { ...read, act_for: null })).toEqual({ act_for: null });
    expect(changesOf(read, { ...read, level: 'edits' })).toEqual({ permissions: { level: 'edits' } });
    expect(changesOf({ ...read, level: 'edits' }, read)).toEqual({ permissions: { level: 'ask' } });
    expect(permissionsOf({ level: 'all' })).toEqual({ level: 'all' });
    expect(permissionsOf({ level: 'ask' })).toEqual({ level: 'ask' });
    expect(namesOf('@planner, lead  planner')).toEqual(['planner', 'lead']);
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

  test('a change is named for what it is of, and what it did', () => {
    expect(whatOf({ profile: '' })).toBe('your instructions');
    expect(whatOf({ profile: 'reviewer' })).toBe('profile reviewer');
    expect(whatOf({ profile: '', note: 'deploy' })).toBe('note deploy in your memory');
    expect(whatOf({ profile: 'reviewer', note: 'style' })).toBe('note style in reviewer\'s memory');
    expect([didOf({ version: 1 }), didOf({ version: 2 }), didOf({ version: 3, removed: true }), didOf({ version: 4, reverted_from: 2 })]).toEqual(['wrote', 'changed', 'removed', 'put back version 2 of']);
    expect([doneOf({ version: 1 }), doneOf({ version: 4, reverted_from: 2 })]).toEqual(['written', 'put back from version 2']);
  });
});

describe('names chosen from the team', () => {
  test('are what the team has, with what the profile holds that it no longer has shown as gone', () => {
    expect(choicesOf(['reviews', 'old'], ['builds', 'reviews'])).toEqual([{ name: 'builds', gone: false }, { name: 'old', gone: true }, { name: 'reviews', gone: false }]);
    expect(choicesOf([], [])).toEqual([]);
    expect(toggled(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(toggled(['a', 'b'], 'a', false)).toEqual(['b']);
    expect(toggled(['a'], 'a', true)).toEqual(['a']);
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
    expect(noteHref('hub', '', 'deploy')).toBe('/hub/note?name=deploy');
    expect(noteHref('hub', 'reviewer', 'style', { fresh: true })).toBe('/hub/note?name=style&profile=reviewer&fresh=1');
    expect(versionHref('hub', { profile: '', note: 'deploy', version: 4 })).toBe('/hub/version?version=4&note=deploy');
  });
});

describe('what a running agent started with', () => {
  const runs = { profile: 'researcher', profile_version: 4, harness: 'opencode', harness_version: '2.6.3', level: 'edits' as const, machine: 'build-box', konnect: '0.12.0' };
  test('is said in one line, and nothing from a konnect that says none', () => {
    expect(runsLine(runs)).toBe('OpenCode 2.6.3 on build-box, at edits, with researcher version 4');
    expect(runsLine({ ...runs, harness: null, harness_version: null, level: null, profile: null, profile_version: null })).toBe('A harness konnect didn\'t start on build-box, with no profile');
    expect(runsLine(null)).toBeNull();
  });
  test('is behind when its profile has moved on since it started', () => {
    expect(behind(runs, { name: 'researcher', version: 5 })).toBe(true);
    expect(behind(runs, { name: 'researcher', version: 4 })).toBe(false);
    expect(behind(runs, undefined)).toBe(false);
    expect(behind({ ...runs, profile_version: null }, { name: 'researcher', version: 5 })).toBe(false);
  });
});
