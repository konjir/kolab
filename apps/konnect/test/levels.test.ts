// How far an agent goes without asking (levels.ts; docs/plans/konnect-agent-config.md, 8): ask,
// edits or all, the profile's; ask with none.
import { readFileSync } from 'node:fs';
import { afterEach, expect, test } from '@jest/globals';
import { levelFor, levelLines, toolCommand, type Profile } from '../src/konnect.js';
import { browse, exitOf, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
const profile = (permissions: Profile['permissions'], name = 'researcher'): Profile => ({ name, purpose: '', instructions: '', act_for: null, directed_by: [], wake_on: [], permissions, removed: false, version: 1, updated_by: 'ann', updated_at: '' } as Profile);

/** A stand-in for one machine's tmux: its sessions, and what waited in each start's file. */
function tmux() {
  const sessions = new Set<string>();
  const kept = new Map<string, { cmd: string; args: string[]; env: Record<string, string>; cwd: string }>();
  const exec = async (cmd: string, args: string[]) => {
    if (cmd !== 'tmux') return { code: -1, out: 'not installed' };
    if (args[0] === '-V') return { code: 0, out: 'tmux 3.4' };
    if (args[0] === 'has-session') return { code: sessions.has(args[2].slice(1)) ? 0 : 1, out: '' };
    if (args[0] === 'list-sessions') return sessions.size ? { code: 0, out: [...sessions].join('\n') } : { code: 1, out: 'no server running' };
    if (args[0] === 'list-panes') return { code: 1, out: '' };
    if (args[0] === 'new-session') { sessions.add(args[3]); kept.set(args[3], JSON.parse(readFileSync(args.at(-1)!, 'utf8'))); return { code: 0, out: '' }; }
    if (args[0] === 'kill-session') { sessions.delete(args[2].slice(1)); return { code: 0, out: '' }; }
    return { code: 1, out: 'unexpected' };
  };
  return { sessions, kept, exec };
}
const modeOf = (c: { args: string[] }) => (c.args.includes('--permission-mode') ? c.args[c.args.indexOf('--permission-mode') + 1] : undefined);
const allowOf = (c: { args: string[] }) => (JSON.parse(c.args[c.args.indexOf('--settings') + 1]) as { permissions: { allow: string[] } }).permissions.allow;

test('the level an agent starts at: its profile\'s, ask with none, in every harness; the harness\'s own flags win', () => {
  for (const level of ['ask', 'edits', 'all'] as const) {
    expect(levelFor(profile({ level }))).toStrictEqual({ level, from: 'profile' });
  }
  // No profile, a profile with no level, or a level konnect doesn't know (an earlier service's tools): ask.
  for (const p of [null, undefined, profile(null), profile({ level: 'tools' as never }), profile({ level: 'constructor' as never })]) {
    expect(levelFor(p)).toStrictEqual({ level: 'ask', from: 'none' });
  }

  // Each level as the harness's own flags; konnect's own tools alone in Claude Code's allow rules.
  const entry = { command: 'node', args: ['k.mjs', 'mcp'], env: {} };
  expect(['ask', 'edits', 'all'].map((l) => modeOf(toolCommand('claude', 'konnect-a', entry, [], undefined, undefined, l as 'ask')))).toStrictEqual(['default', 'acceptEdits', 'bypassPermissions']);
  expect(allowOf(toolCommand('claude', 'konnect-a', entry, [], undefined, undefined, 'all'))).toStrictEqual(['mcp__konnect-a']);
  expect(toolCommand('codex', 'konnect-a', entry, [], undefined, undefined, 'ask').args).toEqual(expect.arrayContaining(['--sandbox', 'read-only', '--ask-for-approval', 'on-request']));
  expect(toolCommand('codex', 'konnect-a', entry, [], undefined, undefined, 'all').args).toContain('--dangerously-bypass-approvals-and-sandbox');
  // The person's own flag for the mode stands in place of konnect's.
  for (const own of [['--permission-mode', 'plan'], ['--permission-mode=default'], ['--dangerously-skip-permissions']]) {
    expect(toolCommand('claude', 'konnect-a', entry, own, undefined, undefined, 'all').args.filter((w) => w === 'bypassPermissions')).toStrictEqual([]);
  }

  // What konnect says: the level, and where it came from.
  expect(levelLines({ level: 'all', from: 'profile' }, { tool: 'claude', profile: 'researcher', several: true })).toStrictEqual(['Each runs at all, as profile researcher says: it asks nothing, and does whatever its harness can.']);
  expect(levelLines({ level: 'ask', from: 'none' }, { tool: 'claude', profile: 'plain' })).toStrictEqual(['It runs at ask, as profile plain names no level: it asks before it changes anything, but for what its harness\'s own settings already allow.']);
  expect(levelLines({ level: 'ask', from: 'none' }, { tool: 'claude' })[0]).toMatch(/^It runs at ask, as it runs with no profile that names one: /);
  expect(levelLines({ level: 'edits', from: 'profile' }, { tool: 'opencode', profile: 'researcher' })).toStrictEqual(['It runs at edits, as profile researcher says: it edits files in its folder without asking.']);
});

test('what set a level on this machine, or another way, is gone, and says so: --permissions on agent run, --allow, and tools', async () => {
  const { server, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  expect(await fails(ann.run(['agent', 'run', '--permissions', 'all', 'helper', 'claude'], { self }))).toMatch(/^konnect agent run takes no --permissions: that is the profile's to say\./);
  expect(await fails(ann.run(['profile', 'set', 'p', '--permissions', 'edits', '--allow', 'Bash(ls)']))).toBe('--allow is gone: a profile\'s level is ask, edits or all, set with konnect profile set <name> --permissions <level>');
  expect(await fails(ann.run(['profile', 'set', 'p', '--permissions', 'tools']))).toBe('--permissions tools is gone: the levels are ask, edits and all');
  expect(await fails(ann.run(['profile', 'set', 'p', '--permissions', 'root']))).toBe('--permissions is ask, edits or all (root isn\'t one)');
  expect(await ann.run(['profile', 'list'])).toMatch(/^You have no profiles/);
});

test('konnect agent run holds the harness to its profile\'s level, and to ask without one, and says so; the harness\'s own flag wins', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  const started: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
  const start = async (c: { cmd: string; args: string[]; env: Record<string, string> }) => { started.push(c); return 0; };
  const noWake = async () => async () => undefined;
  await ann.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources.', '--permissions', 'all']);
  await ann.run(['profile', 'set', 'editor', '--instructions', 'Edit.', '--permissions', 'edits']);
  await ann.run(['profile', 'set', 'plain', '--instructions', 'Nothing more.']);
  const allowed = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  await ann.run(['agent', 'add', 'researcher', 'editor', 'plain', 'nobody'], { open: allowed, self });
  // Each keeps the profile of its own name: a name alone chooses none.
  for (const name of ['researcher', 'editor', 'plain']) await ann.run(['agent', 'add', '--profile', name, name], { self });
  const run = async (argv: string[]) => { ann.err.length = 0; await ann.run(['agent', 'run', ...argv], { self, start, wakeOpenCode: noWake, port: async () => 4999, openCodeVersion: async () => 1 }); return { c: started.at(-1)!, said: ann.err.join('\n') }; };

  let r = await run(['researcher', 'claude']);
  expect(modeOf(r.c)).toBe('bypassPermissions');
  expect(r.said).toBe('Your agent @ann/researcher is in team hub, and runs with your profile researcher.\nIt runs at all, as profile researcher says: it asks nothing, and does whatever its harness can.');
  r = await run(['editor', 'claude']);
  expect(modeOf(r.c)).toBe('acceptEdits');
  r = await run(['editor', 'codex']);
  expect(r.c.args).toEqual(expect.arrayContaining(['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request']));
  // A profile with no level, and no profile: ask, set in the harness itself.
  r = await run(['plain', 'claude']);
  expect(modeOf(r.c)).toBe('default');
  expect(r.said).toBe('Your agent @ann/plain is in team hub, and runs with your profile plain.\nIt runs at ask, as profile plain names no level: it asks before it changes anything, but for what its harness\'s own settings already allow.');
  r = await run(['nobody', 'claude']);
  expect(modeOf(r.c)).toBe('default');
  expect(r.said).toContain('It runs at ask, as it runs with no profile that names one: ');
  r = await run(['nobody', 'codex']);
  expect(r.c.args).toEqual(expect.arrayContaining(['--sandbox', 'read-only']));
  // A flag of the harness's own, after its name, stands in place of the profile's level, and konnect says so.
  r = await run(['researcher', 'claude', '--permission-mode', 'plan']);
  expect(r.c.args.filter((w) => w === '--permission-mode')).toHaveLength(1);
  expect(modeOf(r.c)).toBe('plan');
  expect(r.said).toContain('The level konnect would set (all) was not set: the flag you gave claude for the same thing stands.');
  // OpenCode is held to it by rules in its configuration.
  r = await run(['researcher', 'opencode']);
  expect(r.c.cmd).toBe('opencode');
  expect(JSON.parse(r.c.env.OPENCODE_CONFIG_CONTENT).permission).toStrictEqual({ edit: 'allow', bash: 'allow', webfetch: 'allow', 'konnect-researcher_*': 'allow' });
  expect(r.said).toContain('It runs at all, as profile researcher says: it asks nothing, and does whatever its harness can.');
  r = await run(['plain', 'opencode']);
  expect(JSON.parse(r.c.env.OPENCODE_CONFIG_CONTENT).permission).toStrictEqual({ edit: 'ask', bash: 'ask', webfetch: 'ask', 'konnect-plain_*': 'allow' });

  // In the background, the level is in what konnect prints, and in its JSON.
  const mux = tmux();
  const out = await ann.run(['agent', 'run', '--background', 'editor', 'claude'], { self, exec: mux.exec, pause: async () => undefined });
  expect(out).toContain('\nIt runs with your profile editor.\nIt runs at edits, as profile editor says: it edits files in its folder without asking.\n');
  expect(modeOf(mux.kept.get('konnect_hub_editor')!)).toBe('acceptEdits');
  mux.sessions.clear();
  expect(JSON.parse(await ann.run(['agent', 'run', '--background', '--json', 'plain', 'claude'], { self, exec: mux.exec, pause: async () => undefined }))).toMatchObject({ agent: 'ann/plain', permissions: 'ask' });

  // An entry is for a harness konnect doesn't start: no level is set there, and konnect says so.
  expect(await ann.run(['agent', 'add', 'researcher'], { self })).toContain('\nProfile researcher\'s permissions (all) are not set by an entry: what that harness does without asking is its own settings\'. konnect agent run sets them.\n');
}, 60_000);
