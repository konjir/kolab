// What konnect's screens for instructions, profiles and memory check and say (src/lib/agent-config.ts),
// as the Expo app's test/agent-config.test.tsx checked them.
import { describe, expect, test } from 'vitest';
import { KonnectRefused } from '@konjir/konnect-client';
import type { ActFor, AgentProfile } from '@konjir/types';
import {
  ACT_FOR_CHOICES, accountsOf, givesSaid, savedSaid, startUnknown, actForShown, asName, changesOf, choicesOf, countShows, didOf, directedByProblem, doneOf, draftOf, draftProblem, isOver, isStale, isUnwritten, LIMITS,
  namesOf, noteNameProblem, permissionsOf, profileNameProblem, saidOf, toggled, wakeOnProblem, whatOf,
  behind, boardOrder, boardRuns, needsOf, stateWord, harnessCannot, mcpSettings, otherTeams, panelLine, runProfiles,
  emptyMcpForm, formOf, looksSecret, mcpFormProblem, mcpWhat, modelsDraftOf, modelsOf, serverOf, urlLooksSecret,
} from '#lib/agent-config.ts';
import { changesHref, changesTarget, noteHref, profileHref, teamHref, versionHref } from '#lib/routes.ts';

const PROFILE: AgentProfile = {
  name: 'reviewer', purpose: 'Reviews', instructions: 'Be kind.', reminder: 'Never push.', act_for: 'me', directed_by: ['planner'], wake_on: ['reviews'], permissions: null, schedules: [], mcp: [], models: {},
  version: 2, updated_by: 'ann', updated_at: '2026-12-09T10:00:00Z',
};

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
    expect(LIMITS).toEqual({ instructions: 16_000, purpose: 200, reminder: 600, summary: 200, note: 8_000 });
    expect(countShows('a'.repeat(14_000), LIMITS.instructions)).toBe(false);
    expect(countShows('a'.repeat(14_001), LIMITS.instructions)).toBe(true);
    expect(isOver('a'.repeat(201), LIMITS.purpose)).toBe(true);
    // Counted as the server counts: by character, not by UTF-16 unit.
    expect(isOver('😀'.repeat(200), LIMITS.purpose)).toBe(false);
  });

  test('a draft sends only what changed', () => {
    const read = draftOf(PROFILE);
    expect(read).toEqual({ purpose: 'Reviews', instructions: 'Be kind.', reminder: 'Never push.', act_for: 'me', directed_by: ['planner'], wake_on: ['reviews'], level: 'ask', mcp: [], models: { claude: '', codex: '', opencode: '' }, schedules: [] });
    expect(changesOf(read, read)).toEqual({});
    expect(changesOf(read, { ...read, purpose: 'Reviews PRs', wake_on: ['reviews', 'builds'] })).toEqual({ purpose: 'Reviews PRs', wake_on: ['reviews', 'builds'] });
    expect(changesOf(read, { ...read, act_for: null })).toEqual({ act_for: null });
    expect(changesOf(read, { ...read, reminder: 'Never push. Ask first.' })).toEqual({ reminder: 'Never push. Ask first.' });
    expect(changesOf(read, { ...read, reminder: '' })).toEqual({ reminder: '' });
    expect(changesOf(read, { ...read, level: 'edits' })).toEqual({ permissions: { level: 'edits' } });
    expect(changesOf({ ...read, level: 'edits' }, read)).toEqual({ permissions: { level: 'ask' } });
    expect(permissionsOf({ level: 'all' })).toEqual({ level: 'all' });
    expect(permissionsOf({ level: 'ask' })).toEqual({ level: 'ask' });
    expect(namesOf('@planner, lead  planner')).toEqual(['planner', 'lead']);
    expect(directedByProblem(['Planner!'])).toMatch(/isn't an agent's label/);
    expect(wakeOnProblem(Array.from({ length: 21 }, (_, i) => `c${i}`))).toMatch(/at most 20 channels/);
    expect(draftProblem({ ...read, instructions: 'a'.repeat(16_001) })).toBe('Instructions are at most 16,000 characters.');
    expect(draftProblem({ ...read, reminder: 'a'.repeat(601) })).toBe('A reminder is at most 600 characters.');
    expect(draftProblem(read)).toBeUndefined();
  });

  test('a profile\'s MCP servers and models: sent when they change, read as none from an older service', () => {
    const read = draftOf(PROFILE);
    const github = { name: 'github', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' }, unasked: true };
    expect(changesOf(read, { ...read, mcp: [github] })).toEqual({ mcp: [github] });
    expect(changesOf({ ...read, mcp: [github] }, read)).toEqual({ mcp: [] });
    expect(changesOf(read, { ...read, models: { ...read.models, claude: ' claude-sonnet-5-5 ' } })).toEqual({ models: { claude: 'claude-sonnet-5-5' } });
    expect(changesOf({ ...read, models: { ...read.models, codex: 'gpt-5.5' } }, read)).toEqual({ models: {} });
    expect(modelsOf(modelsDraftOf({ opencode: 'anthropic/claude-sonnet-5-5' }))).toEqual({ opencode: 'anthropic/claude-sonnet-5-5' });
    expect(draftProblem({ ...read, models: { ...read.models, claude: 'no spaces allowed' } })).toMatch(/^The model for Claude Code is its own name for one/);
    const { mcp: _m, models: _o, ...older } = PROFILE;
    expect(draftOf(older)).toMatchObject({ mcp: [], models: { claude: '', codex: '', opencode: '' } });
    // The draft is a copy: editing it leaves what was read.
    const withOne = { ...PROFILE, mcp: [github] };
    const d = draftOf(withOne);
    d.mcp[0].unasked = false;
    expect(withOne.mcp[0].unasked).toBe(true);
  });

  test('an MCP server\'s form: to a server and back, checked as the service checks it', () => {
    const url = { name: 'github', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}', 'X-Team': 'hub' }, unasked: true };
    const cmd = { name: 'files', command: 'npx', args: ['-y', 'server-filesystem', '.'], env: { ROOT: '${HOME}' }, unasked: false };
    expect(serverOf(formOf(url))).toEqual(url);
    expect(serverOf(formOf(cmd))).toEqual(cmd);
    expect(mcpWhat(url)).toBe('https://api.githubcopilot.com/mcp/');
    expect(mcpWhat(cmd)).toBe('npx -y server-filesystem .');
    // Only the chosen kind's fields; empty rows and spaces dropped.
    const f = { ...formOf(cmd), kind: 'url' as const, url: ' https://x.example/mcp ', headers: [{ key: '', value: '' }, { key: 'X-Key', value: '${API_KEY}' }] };
    expect(serverOf(f)).toEqual({ name: 'files', url: 'https://x.example/mcp', headers: { 'X-Key': '${API_KEY}' }, unasked: false });
    expect(serverOf({ ...emptyMcpForm(), name: 'x', kind: 'command', command: 'run', args: ['', ' a '] })).toEqual({ name: 'x', command: 'run', args: ['a'], unasked: false });
    // Checked: a name another has, the service's own checks, the most a profile has.
    expect(mcpFormProblem(formOf(url), [cmd])).toBeUndefined();
    expect(mcpFormProblem(formOf(url), [url])).toBe('This profile has an MCP server github already.');
    expect(mcpFormProblem({ ...formOf(url), headers: [{ key: 'X-Key', value: 'key ${API_KEY}' }] }, [])).toMatch(/^MCP server github's header X-Key mixes words and a variable's name/);
    expect(mcpFormProblem({ ...formOf(url), url: 'http://example.com' }, [])).toMatch(/url is https, or http on the machine itself/);
    expect(mcpFormProblem({ ...emptyMcpForm(), name: 'Bad Name' }, [])).toMatch(/name is 1 to 24 lowercase letters/);
    expect(mcpFormProblem(formOf(url), Array.from({ length: 20 }, (_, i) => ({ ...cmd, name: `s${i}` })))).toBe('A profile has at most 20 MCP servers.');
  });

  test('a value that looks like a token typed in, rather than a variable named', () => {
    expect(looksSecret('Authorization', 'Bearer abc')).toBe(true);
    expect(looksSecret('Authorization', 'Bearer ${GITHUB_TOKEN}')).toBe(false);
    expect(looksSecret('X-Team', 'hub')).toBe(false);
    expect(looksSecret('X-Api-Key', 'abc')).toBe(true);
    expect(looksSecret('MODE', 'ghp_0123456789abcdef')).toBe(true);
    expect(looksSecret('MODE', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7')).toBe(true);
    expect(looksSecret('ROOT', '/usr/local/share/some/long/path/here')).toBe(false);
    expect(looksSecret('TOKEN', '')).toBe(false);
    expect(urlLooksSecret('https://x.example/mcp?token=abc')).toBe(true);
    expect(urlLooksSecret('https://user:pw@x.example/mcp')).toBe(true);
    expect(urlLooksSecret('https://x.example/mcp?team=hub')).toBe(false);
  });

  test('a write over a newer version is known by the server\'s words, and nothing else is', () => {
    expect(isStale(new KonnectRefused('LimitError: profile reviewer is at version 4 now, and this write read version 3: read it again'))).toBe(true);
    expect(isStale(new KonnectRefused('LimitError: note deploy is at version 2: name the version you read'))).toBe(true);
    expect(isStale(new KonnectRefused('LimitError: instructions is at most 16,000 characters (this is 16,001)'))).toBe(false);
    expect(isStale(new Error('profile reviewer is at version 4 now'))).toBe(false);
  });

  test('the history of instructions never written is known by the server\'s words, and no other refusal is', () => {
    expect(isUnwritten(new KonnectRefused('TenancyError: ann has written no instructions of their own yet: there is no version of them'))).toBe(true);
    expect(isUnwritten(new KonnectRefused('TenancyError: ann has no profile reviewer: konjir_list_profiles lists them'))).toBe(false);
    expect(isUnwritten(new KonnectRefused('TenancyError: there is no note deploy in ann\'s own memory: konjir_list_notes lists them'))).toBe(false);
    expect(isUnwritten(new KonnectRefused('TenancyError: your own instructions have no version 3 kept: konjir_list_config_versions lists them'))).toBe(false);
    expect(isUnwritten(new Error('ann has written no instructions of their own yet: there is no version of them'))).toBe(false);
    expect(isUnwritten(null)).toBe(false);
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

  test('whose messages it carries out: Me, the team or nobody; a profile that names none shows Me, and only a choice writes one', () => {
    expect(ACT_FOR_CHOICES.map((c) => c.value)).toStrictEqual(['me', 'team', 'nobody']);
    expect([null, undefined, 'me', 'team', 'nobody'].map((a) => actForShown(a as ActFor | null | undefined))).toStrictEqual(['me', 'me', 'me', 'team', 'nobody']);
    // Shown as Me, the draft is what was read: nothing to save.
    const read = draftOf({ ...PROFILE, act_for: null });
    expect(read.act_for).toBeNull();
    expect(changesOf(read, structuredClone(read))).toStrictEqual({});
    // Chosen, it is written, Me included.
    expect(changesOf(read, { ...read, act_for: 'me' })).toStrictEqual({ act_for: 'me' });
    expect(changesOf(read, { ...read, act_for: 'nobody' })).toStrictEqual({ act_for: 'nobody' });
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
  test('Changes: the latest writes to all of it, or narrowed to one profile, one note or the person\'s own instructions', () => {
    for (const [of, href] of [
      [undefined, '/hub/changes'],
      [{ profile: 'reviewer' }, '/hub/changes?profile=reviewer'],
      [{ profile: 'reviewer', note: 'style' }, '/hub/changes?profile=reviewer&note=style'],
      [{ profile: '', note: 'deploy' }, '/hub/changes?note=deploy'],
      [{ profile: '' }, '/hub/changes?instructions=1'],
    ] as const) {
      expect(changesHref('hub', of)).toBe(href);
      // And read back from the address, as the screen reads it.
      expect(changesTarget(new URL(href, 'http://konnect.test').searchParams)).toStrictEqual(of);
    }
    expect(changesHref('a b', { profile: '' })).toBe('/a%20b/changes?instructions=1');
  });
});

describe('what a running agent started with', () => {
  const runs = { profile: 'researcher', profile_version: 4, harness: 'opencode', harness_version: '2.6.3', level: 'edits' as const, machine: 'build-box', konnect: '0.12.0' };
  test('is behind when its profile has moved on since it started', () => {
    expect(behind(runs, { name: 'researcher', version: 5 })).toBe(true);
    expect(behind(runs, { name: 'researcher', version: 4 })).toBe(false);
    expect(behind(runs, undefined)).toBe(false);
    expect(behind({ ...runs, profile_version: null }, { name: 'researcher', version: 5 })).toBe(false);
  });
});

describe('the board of a person\'s agents', () => {
  const none = { mentioned_unread: 0, capped: 0, not_running_with_unread: 0, blocked: 0, failed: 0 };
  const runs = { profile: 'researcher', profile_version: 4, harness: 'opencode', harness_version: '2.6.3', level: 'edits' as const, machine: 'build-box', konnect: '0.12.0' };
  test('what an agent needs of its owner: each in a few words, the harness\'s note with the first of blocked and failed', () => {
    expect(needsOf({ needs_you: none })).toStrictEqual([]);
    // A server older than blocked and failed leaves them out.
    expect(needsOf({ needs_you: { mentioned_unread: 0, capped: 0, not_running_with_unread: 0 }, note: null })).toStrictEqual([]);
    expect(needsOf({ needs_you: { ...none, blocked: 1 }, note: 'May I run the tests?' })).toStrictEqual(['Waiting on you: May I run the tests?']);
    expect(needsOf({ needs_you: { ...none, failed: 1 }, note: 'Out of credit' })).toStrictEqual(['Its last turn failed: Out of credit']);
    expect(needsOf({ needs_you: { ...none, failed: 1 }, note: null })).toStrictEqual(['Its last turn failed']);
    expect(needsOf({ needs_you: { mentioned_unread: 2, capped: 1, not_running_with_unread: 3, blocked: 1, failed: 2 }, note: 'May I?' }))
      .toStrictEqual(['Waiting on you: May I?', 'Its last turn failed', '3 unread, not running', '2 for you', '1 past the reply cap']);
  });
  test('what it runs with: harness · machine · level · profile while it runs, that its konnect is too old to say when it hasn\'t said, the kept profile alone when it doesn\'t run', () => {
    expect(boardRuns({ state: 'working', runs, profile: 'writer' })).toBe('OpenCode · build-box · edits · researcher');
    expect(boardRuns({ state: 'idle', runs: { ...runs, harness: 'pi', level: null, profile: null }, profile: null })).toBe('pi · build-box');
    // Stopped: the profile kept for it alone, or nothing.
    expect(boardRuns({ state: null, runs: null, profile: 'writer' })).toBe('writer');
    expect(boardRuns({ state: null, profile: null })).toBe('');
    // Running with a konnect too old to say what it started with: that, not the profile kept for its next start.
    expect(boardRuns({ state: 'running', runs: null, profile: 'writer' })).toBe('doesn\'t say how it was started');
    expect(boardRuns({ state: 'idle', profile: null })).toBe('doesn\'t say how it was started');
  });
  test('a state is a word, and none is Not running', () => {
    expect(['working', 'running', 'idle', 'blocked', 'failed', null, undefined].map(stateWord)).toStrictEqual(['Working', 'Running', 'Idle', 'Blocked', 'Failed', 'Not running', 'Not running']);
  });
  test('the order: those that need their owner, then the running, then the stopped, each by name', () => {
    const a = (agent: string, state: 'idle' | 'working' | null, needs_you = none) => ({ agent, state, needs_you });
    const agents = [a('ann-zed', null), a('ann-idle', 'idle'), a('ann-busy', 'working'), a('ann-asks', 'working', { ...none, mentioned_unread: 1 }), a('ann-alpha', null), a('ann-unread', null, { ...none, not_running_with_unread: 2 })];
    expect(boardOrder(agents).map((x) => x.agent)).toStrictEqual(['ann-asks', 'ann-unread', 'ann-busy', 'ann-idle', 'ann-alpha', 'ann-zed']);
    // By the name shown, when one is given.
    expect(boardOrder([a('ann-b', null), a('ann-a', null)], (x) => (x.agent === 'ann-b' ? '@ann/a' : '@ann/z')).map((x) => x.agent)).toStrictEqual(['ann-b', 'ann-a']);
  });
});

describe('the command to run, and the teams to copy from', () => {
  test('the agent\'s own profile is offered first, then the rest by name', () => {
    const ps = [{ name: 'writer', purpose: 'Writes' }, { name: 'alpha', purpose: '' }, { name: 'researcher', purpose: 'Papers' }];
    expect(runProfiles(ps, 'writer').map((p) => [p.name, p.kept])).toStrictEqual([['writer', true], ['alpha', false], ['researcher', false]]);
    expect(runProfiles(ps, null).map((p) => p.name)).toStrictEqual(['alpha', 'researcher', 'writer']);
    expect(runProfiles(ps, 'gone').map((p) => p.kept)).toStrictEqual([false, false, false]);
  });
  test('the line: --profile whenever one is chosen, --profile \'\' for none over a kept one, --team for someone in more than one team', () => {
    const base = { agent: 'researcher-2', harness: 'opencode' as const, team: 'acme', teams: 2 };
    expect(panelLine({ ...base, profile: 'researcher', kept: null })).toStrictEqual({ line: 'konnect agent run --profile researcher --team acme researcher-2 opencode' });
    expect(panelLine({ ...base, profile: 'researcher', kept: 'researcher', teams: 1 })).toStrictEqual({ line: 'konnect agent run --profile researcher researcher-2 opencode' });
    expect(panelLine({ ...base, profile: null, kept: 'researcher', teams: 1 })).toStrictEqual({ line: 'konnect agent run --profile \'\' researcher-2 opencode' });
    expect(panelLine({ ...base, profile: null, kept: undefined, teams: 1, harness: 'claude' })).toStrictEqual({ line: 'konnect agent run researcher-2 claude' });
    expect(panelLine({ ...base, agent: '', profile: null, kept: undefined })).toMatchObject({ problem: expect.stringMatching(/^Name the agent/) });
    expect(panelLine({ ...base, agent: 'Bad Name', profile: null, kept: undefined })).toMatchObject({ problem: expect.stringMatching(/lowercase letters/) });
  });
  test('Codex can\'t be given a variable under another name than it holds: said, for Codex alone', () => {
    const p = { mcp: [{ name: 'files', command: 'x', env: { ROOT: '${HOME}', HOME: '${HOME}', MODE: 'read' }, unasked: false }, { name: 'gh', url: 'https://x.example', headers: { Authorization: 'Bearer ${T}' }, unasked: true }] };
    expect(harnessCannot('codex', p)).toStrictEqual(['In Codex, the agent starts without MCP server files: ROOT is set from HOME, and Codex can only pass a variable on under its own name. Set it as HOME = ${HOME}, or give ROOT a plain value.']);
    expect(mcpSettings({ name: 'gh', url: 'https://x.example', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' }, unasked: true })).toStrictEqual(['Authorization: Bearer ${GITHUB_TOKEN}']);
    expect(mcpSettings({ name: 'files', command: 'npx', env: { ROOT: '${HOME}', MODE: 'read' }, unasked: false })).toStrictEqual(['ROOT = ${HOME}', 'MODE = read']);
    expect(harnessCannot('claude', p)).toStrictEqual([]);
    expect(harnessCannot('codex', undefined)).toStrictEqual([]);
  });
  test('the teams to copy from are the person\'s others, by name', () => {
    expect(otherTeams([{ team: 'hub' }, { team: 'zed' }, { team: 'acme' }], 'hub')).toStrictEqual(['acme', 'zed']);
    expect(otherTeams(undefined, 'hub')).toStrictEqual([]);
  });
});

describe('what is said once a profile is saved', () => {
  const kj = { name: 'kj', ours: true };
  test('names the running agents, and which changes reach them now and which need a restart', () => {
    // Who gives it work is kept in two fields and is one setting: named once.
    expect(savedSaid({ act_for: 'me', directed_by: ['kj'] }, [kj])).toBe('Saved. Restart kj to apply the change to Takes work from.');
    expect(savedSaid({ instructions: 'x', permissions: { level: 'edits' }, models: {} }, [kj, { name: 'rev', ours: true }])).toBe(
      'Saved. kj and rev will get the change to Instructions shortly, or when the current turn ends. Restart kj and rev to apply the change to Permissions and Model.');
    expect(savedSaid({ purpose: 'x' }, [kj])).toBe('Saved. kj will get the change to Purpose shortly, or when the current turn ends.');
  });
  test('asks for no restart of an agent that doesn\'t say konnect started it, which one alone may not change', () => {
    expect(savedSaid({ models: {} }, [kj, { name: 'desk', ours: false }])).toBe(
      'Saved. Restart kj to apply the change to Model. desk may need more than a restart to apply the change to Model: the agent\'s page says what to do.');
    // An entry of konnect agent add says nothing of its start, as an older konnect doesn't: null, or no harness named.
    const runs = { profile: null, profile_version: null, harness: 'codex', harness_version: null, level: null, machine: null, konnect: null };
    expect([null, undefined, { ...runs, harness: null }, runs].map(startUnknown)).toStrictEqual([true, true, true, false]);
  });
  test('says a change waits when none is running, and no more than it knows', () => {
    expect(savedSaid({ purpose: 'x' }, [])).toContain('applies when you next start one');
    expect(savedSaid({ purpose: 'x' }, undefined)).toBe('Saved.');
  });

  test('what a profile, or none, gives of what a restart applies, each by its setting\'s name', () => {
    const base = { act_for: null, directed_by: [], permissions: null, wake_on: [] };
    const none = [{ name: 'Takes work from', says: 'Only me' }, { name: 'Permissions', says: 'Ask' }, { name: 'Woken by', says: 'Mentions, direct messages' }];
    expect(givesSaid(undefined)).toEqual(none);
    expect(givesSaid(base)).toEqual(none);
    expect(givesSaid({ ...base, directed_by: ['lead'], permissions: { level: 'all' }, wake_on: ['deploys'], models: { claude: 'opus' }, mcp: [{ name: 'github', url: 'https://x.example/mcp', unasked: false }] })).toEqual([
      { name: 'Takes work from', says: 'Only me, lead' }, { name: 'Permissions', says: 'All' }, { name: 'Woken by', says: 'Mentions, direct messages, #deploys' },
      { name: 'Model', says: 'opus in Claude Code' }, { name: 'MCP servers', says: 'github' },
    ]);
    // Leads count only with the owner's own messages.
    expect(givesSaid({ ...base, act_for: 'team', directed_by: ['lead'] })[0]).toEqual({ name: 'Takes work from', says: 'Anyone in the team' });
  });
});
