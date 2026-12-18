// How far an agent goes without asking (allowance.ts): the level a harness is held to, from
// --permissions typed here, from another machine's request, or from the agent's profile; the
// machine's allowance, which caps the last two and which only its person raises, here; and a
// request of version 2, which names a profile and a level and nothing more, against a server started
// here. The rest of hosting is in hosts.test.ts.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from '@jest/globals';
import { TeamClient, allowance, allowanceFile, answerBound, bounded, boundedRules, fingerprint, keepAllowance, keyOf, levelFor, levelLines, newCode, requestBound, seal, teamFile, toolCommand, toolRules, unseal, type Profile } from '../src/konnect.js';
import { browse, exitOf, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
const soon = () => new Promise<void>((r) => { setTimeout(r, 10); });
const until = async (what: () => Promise<boolean>, why: string) => {
  for (let i = 0; i < 400; i++) { if (await what()) return; await soon(); }
  throw new Error(`never happened: ${why}`);
};
const hex = () => randomBytes(16).toString('hex');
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

test('the level an agent starts at: typed here as given; a request\'s or a profile\'s never above the machine\'s allowance; tools only with a profile\'s own rules; and a harness that can\'t be held to a level never runs wider', () => {
  // Typed where the agent starts, it is the person's own word, and the allowance doesn't bear on it.
  expect(levelFor({ tool: 'claude', typed: 'all', profile: profile({ level: 'ask' }), allowed: 'ask' })).toStrictEqual({ level: 'all', from: 'typed' });
  expect(levelFor({ tool: 'claude', typed: 'ask', profile: profile({ level: 'all' }), allowed: 'all' })).toStrictEqual({ level: 'ask', from: 'typed' });
  // No level anywhere: konnect sets none, and the harness runs as it is set up.
  expect(levelFor({ tool: 'claude', profile: profile(null), allowed: 'all' })).toStrictEqual({});
  expect(levelFor({ tool: 'claude', profile: null, allowed: 'all' })).toStrictEqual({});

  // A profile's level, and a request's, are capped: every pair of what is asked and what is allowed gives the narrower.
  const order = ['ask', 'edits', 'tools', 'all'] as const;
  const rules = { level: 'tools' as const, allow: ['Bash(npm test:*)'] };
  for (const asked of order) {
    for (const allowed of order) {
      const p = profile(asked === 'tools' ? rules : { level: asked });
      const fromProfile = levelFor({ tool: 'claude', profile: p, allowed });
      const fromRequest = levelFor({ tool: 'claude', requested: asked, profile: profile(rules), allowed });
      for (const r of [fromProfile, fromRequest]) {
        expect(order.indexOf(r.level!)).toBeLessThanOrEqual(Math.min(order.indexOf(asked), order.indexOf(allowed)));
        if (order.indexOf(asked) > order.indexOf(allowed)) expect(r).toMatchObject({ asked, allowed });
        else expect(r).not.toHaveProperty('asked');
        expect(r.allow).toStrictEqual(r.level === 'tools' ? ['Bash(npm test:*)'] : undefined);
      }
      expect(fromProfile.from).toBe('profile');
      expect(fromRequest.from).toBe('request');
    }
  }
  expect(levelFor({ tool: 'claude', profile: profile({ level: 'all' }), allowed: 'edits' })).toStrictEqual({ level: 'edits', from: 'profile', asked: 'all', allowed: 'edits' });
  // A request wins over the profile's own level, and is capped the same.
  expect(levelFor({ tool: 'claude', requested: 'ask', profile: profile({ level: 'all' }), allowed: 'all' })).toStrictEqual({ level: 'ask', from: 'request' });
  expect(levelFor({ tool: 'claude', requested: 'all', profile: profile({ level: 'ask' }), allowed: 'edits' })).toStrictEqual({ level: 'edits', from: 'request', asked: 'all', allowed: 'edits' });

  // tools: the rules are the profile's alone. With none to name them, a typed or requested tools is refused by name, and all capped at tools is edits.
  expect(() => levelFor({ tool: 'claude', typed: 'tools', profile: profile({ level: 'all' }), allowed: 'all' })).toThrow('--permissions tools allows the tools a profile names, and profile researcher names none');
  expect(() => levelFor({ tool: 'claude', requested: 'tools', profile: null, allowed: 'all' })).toThrow('and this agent runs with no profile');
  expect(levelFor({ tool: 'claude', typed: 'tools', profile: profile(rules), allowed: 'ask' })).toStrictEqual({ level: 'tools', from: 'typed', allow: ['Bash(npm test:*)'] });
  expect(levelFor({ tool: 'claude', profile: profile({ level: 'all' }), allowed: 'tools' })).toStrictEqual({ level: 'edits', from: 'profile', asked: 'all', allowed: 'tools' });
  // Only rules that are a line of text, as the service keeps them, are passed on; anything else in their place names nothing.
  expect(toolRules(profile({ level: 'tools', allow: ['Read(docs/**)', 'Read(docs/**)', '', 'Bash(a\nb)', `Bash(${'x'.repeat(201)})`, 7 as never] }))).toStrictEqual(['Read(docs/**)']);

  // A rule must name a bound, or tools would be all: a tool and, in parentheses, what of it. Each of these is dropped, and said to be.
  const unbound = ['*', 'Bash', 'Bash()', 'Bash( )', 'Bash(*)', 'Bash(:*)', 'Bash(**)', 'Bash(* *)', 'Bash(*:*)', 'Bash(*test)', 'Bash(?)', 'Bash(:*test)', ' Bash ', 'bash', 'WebFetch', 'WebFetch(*)', 'WebFetch(domain:*)', 'WebSearch', 'Task', 'Agent(*)', 'mcp__files', 'mcp__files__write', 'mcp__files(*)', 'Read', 'Edit', 'Write', 'Read(*)', 'Read(**)', 'Read(/**)', 'Read(//**)', 'Read(~/**)', 'Read(./**)', 'Edit(**/*)', 'Unknown(*x)', 'Bash(npm test:*) Bash', 'Bash(npm test:*', '(npm test)', 'Bash(*)x'];
  for (const r of unbound) expect([r, bounded(r)]).toStrictEqual([r, false]);
  const bound = ['Bash(npm test:*)', 'Bash(npm run build)', 'Bash(git diff:*)', 'Read(docs/**)', 'Edit(src/**/*.ts)', 'Read(*.md)', 'WebFetch(domain:docs.example.com)', 'mcp__files(read_file)'];
  for (const r of bound) expect([r, bounded(r)]).toStrictEqual([r, true]);
  expect(boundedRules(profile({ level: 'tools', allow: [...unbound, ...bound] }))).toStrictEqual({ rules: bound, dropped: unbound });
  // What is left runs, and what was dropped is said; with none left, tools is edits, whoever asked the profile's tools.
  const mixed = profile({ level: 'tools', allow: ['Bash', '*', 'Bash(npm test:*)'] });
  expect(levelFor({ tool: 'claude', profile: mixed, allowed: 'tools' })).toStrictEqual({ level: 'tools', from: 'profile', allow: ['Bash(npm test:*)'], dropped: ['Bash', '*'] });
  expect(levelFor({ tool: 'claude', typed: 'tools', profile: mixed, allowed: 'ask' })).toStrictEqual({ level: 'tools', from: 'typed', allow: ['Bash(npm test:*)'], dropped: ['Bash', '*'] });
  const wide = profile({ level: 'tools', allow: ['Bash', 'Bash(*)', 'Bash(:*)', '*'] });
  expect(levelFor({ tool: 'claude', profile: wide, allowed: 'tools' })).toStrictEqual({ level: 'edits', from: 'profile', dropped: ['Bash', 'Bash(*)', 'Bash(:*)', '*'] });
  expect(levelFor({ tool: 'claude', profile: wide, allowed: 'all' })).toStrictEqual({ level: 'edits', from: 'profile', dropped: ['Bash', 'Bash(*)', 'Bash(:*)', '*'] });
  expect(levelFor({ tool: 'claude', profile: wide, allowed: 'edits' })).toStrictEqual({ level: 'edits', from: 'profile', asked: 'tools', allowed: 'edits' });
  expect(() => levelFor({ tool: 'claude', typed: 'tools', profile: wide, allowed: 'all' })).toThrow('--permissions tools allows the tools a profile names, and profile researcher names none with a bound (Bash, Bash(*), Bash(:*), *): each rule names a tool and, in parentheses, what of it, such as Bash(npm test:*)');
  expect(() => levelFor({ tool: 'claude', requested: 'tools', profile: wide, allowed: 'all' })).toThrow('names none with a bound');
  expect(levelLines({ level: 'edits', from: 'profile', dropped: ['Bash', '*'] }, { tool: 'claude', profile: 'researcher' })).toStrictEqual([
    'Not allowed, as they name no bound: Bash, *. A rule names a tool and, in parentheses, what of it, such as Bash(npm test:*). None of profile researcher\'s rules is left, so it runs at edits.',
    'It runs at edits: it edits files in its folder without asking.',
  ]);
  expect(levelLines({ level: 'tools', from: 'profile', allow: ['Bash(npm test:*)'], dropped: ['Bash'] }, { tool: 'claude', profile: 'researcher' })[0]).toBe('Not allowed, as it names no bound: Bash. A rule names a tool and, in parentheses, what of it, such as Bash(npm test:*).');
  // A rule is shown as text, whatever the service kept in it.
  expect(boundedRules(profile({ level: 'tools', allow: ['Bash\u001b[2J', 'Ba\u202esh'] })).dropped).toStrictEqual(['Bash?[2J', 'Ba?sh']);
  expect(toolRules(profile({ level: 'all', allow: ['Bash'] }))).toBeUndefined();
  expect(toolRules(profile({ level: 'tools', allow: 'Bash(ls)' as never }))).toBeUndefined();
  expect(levelFor({ tool: 'claude', profile: profile({ level: 'tools', allow: [] }), allowed: 'all' })).toMatchObject({ level: 'edits' });
  // A level that isn't one of konnect's words is no level.
  expect(levelFor({ tool: 'claude', profile: profile({ level: 'root' as never }), allowed: 'all' })).toStrictEqual({});
  expect(levelFor({ tool: 'claude', profile: profile({ level: 'constructor' as never }), allowed: 'all' })).toStrictEqual({});

  // Codex has no named tools: a profile's tools runs at edits there, which is less. OpenCode is held to nothing by konnect, and that is said.
  expect(levelFor({ tool: 'codex', profile: profile(rules), allowed: 'all' })).toStrictEqual({ level: 'edits', from: 'profile', narrowed: 'tools' });
  expect(levelFor({ tool: 'codex', profile: profile({ level: 'all' }), allowed: 'all' })).toStrictEqual({ level: 'all', from: 'profile' });
  expect(levelFor({ tool: 'opencode', profile: profile({ level: 'edits' }), allowed: 'all' })).toStrictEqual({ unset: 'edits' });
  // Typed or requested, a level the harness can't be held to is refused where its command line is made.
  const entry = { command: 'node', args: ['k.mjs', 'mcp'], env: {} };
  expect(() => toolCommand('codex', 'konnect-a', entry, [], undefined, undefined, 'tools', ['Bash(ls)'])).toThrow('konnect can\'t set --permissions tools for Codex');
  expect(() => toolCommand('opencode', 'konnect-a', entry, [], undefined, undefined, 'ask')).toThrow('konnect can\'t set --permissions for OpenCode yet');
  expect(() => toolCommand('claude', 'konnect-a', entry, [], undefined, undefined, 'tools')).toThrow('and none is named');
  // Claude Code at tools: edits accepted, and the profile's rules beside konnect's own in its allow rules; at any other level, konnect's own alone.
  const tools = toolCommand('claude', 'konnect-a', entry, [], undefined, undefined, 'tools', ['Bash(npm test:*)']);
  expect(modeOf(tools)).toBe('acceptEdits');
  expect(allowOf(tools)).toStrictEqual(['mcp__konnect-a', 'Bash(npm test:*)']);
  expect(allowOf(toolCommand('claude', 'konnect-a', entry, [], undefined, undefined, 'edits', ['Bash(npm test:*)']))).toStrictEqual(['mcp__konnect-a']);
  // The person's own flag for the mode stands in place of konnect's: the level isn't set, and none of its rules is added.
  for (const own of [['--permission-mode', 'plan'], ['--permission-mode=default'], ['--dangerously-skip-permissions']]) {
    const theirs = toolCommand('claude', 'konnect-a', entry, own, undefined, undefined, 'tools', ['Bash(npm test:*)']);
    expect(allowOf(theirs)).toStrictEqual(['mcp__konnect-a']);
    expect(theirs.args.filter((w) => w === 'acceptEdits')).toStrictEqual([]);
  }

  // What konnect says: nothing of a level typed here; the level, and why it is less than was asked.
  expect(levelLines({ level: 'all', from: 'typed' }, { tool: 'claude' })).toStrictEqual([]);
  expect(levelLines({}, { tool: 'claude' })).toStrictEqual([]);
  expect(levelLines({ level: 'edits', from: 'profile', asked: 'all', allowed: 'edits' }, { tool: 'claude', profile: 'researcher' })).toStrictEqual([
    'Profile researcher asks for all; this machine allows edits: running at edits. konnect host allow all raises it.',
    'It runs at edits: it edits files in its folder without asking.',
  ]);
  expect(levelLines({ level: 'ask', from: 'request', asked: 'all', allowed: 'ask' }, { tool: 'claude', where: 'desk' })[0]).toBe('The request asks for all; desk allows ask: running at ask. konnect host allow all, run on desk, raises it.');
  expect(levelLines({ level: 'all', from: 'profile' }, { tool: 'claude', profile: 'researcher', several: true })).toStrictEqual(['Each runs at all, as profile researcher says: it asks nothing, and does whatever its harness can.']);
  expect(levelLines({ unset: 'edits' }, { tool: 'opencode', profile: 'researcher' })).toStrictEqual(['Profile researcher\'s permissions (edits) are not set for OpenCode, which konnect can\'t hold to a level yet: it runs as it is set up here.']);
});

test('the machine\'s allowance is ask until its person sets it, here: konnect host allow; anything else kept in its place reads as ask, and an agent can\'t set it', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  // Before anyone is logged in, and before konnect has kept anything: ask.
  expect(allowance(ann.env)).toBe('ask');
  expect(await ann.run(['host', 'allow'])).toBe('This machine accepts up to ask from a profile or from another machine\'s request: at that level, an agent asks before it changes anything, but for what its harness\'s own settings already allow. --permissions typed here is used as given.\n  konnect host allow <level>     change it: ask, edits, tools or all');
  expect(JSON.parse(await ann.run(['host', 'allow', '--json']))).toStrictEqual({ allowance: 'ask' });
  expect(await ann.run(['host', 'allow', 'edits'])).toMatch(/^This machine accepts up to edits from a profile or from another machine's request: at that level, an agent edits files in its folder without asking\. --permissions typed here is used as given\.\nAn agent that is running keeps the level it started at\.$/);
  expect(allowance(ann.env)).toBe('edits');
  expect(JSON.parse(await ann.run(['host', 'allow', 'all', '--json']))).toStrictEqual({ allowance: 'all', was: 'edits' });
  // The person's alone, in konnect's own folder.
  expect(allowanceFile(ann.env)).toBe(join(ann.env.KONNECT_CONFIG_DIR, 'allowance.json'));
  expect(statSync(allowanceFile(ann.env)).mode & 0o777).toBe(0o600);
  expect(await fails(ann.run(['host', 'allow', 'everything']))).toBe('konnect host allow <level>: the level is ask, edits, tools or all (everything isn\'t one)');
  expect(await exitOf(ann.run(['host', 'allow', 'everything']))).toBe(2);
  expect(await fails(ann.run(['host', 'allow', 'all', 'now']))).toBe('konnect host allow [<level>]: unknown now');
  expect(allowance(ann.env)).toBe('all');

  // What isn't a level konnect wrote reads as ask: another word, another shape, not JSON, a file others may write.
  for (const kept of ['{"level":"root"}', '{"level":["all"]}', '{"level":"constructor"}', '"all"', '["all"]', 'all', '', '{"level":"ALL"}', '{"allowance":"all"}', '{"level":"all","x":1}', '{"level":"all","allow":["*"]}', '{"x":1,"level":"all"}', '{"level":"all","level ":"all"}', '[{"level":"all"}]', 'null', '{}']) {
    writeFileSync(allowanceFile(ann.env), kept, { mode: 0o600 });
    expect([kept, allowance(ann.env)]).toStrictEqual([kept, 'ask']);
  }
  keepAllowance('all', ann.env);
  expect(allowance(ann.env)).toBe('all');
  chmodSync(allowanceFile(ann.env), 0o666);
  expect(allowance(ann.env)).toBe('ask');
  keepAllowance('edits', ann.env);
  expect(statSync(allowanceFile(ann.env)).mode & 0o777).toBe(0o600);
  // A config folder that is a link, or that others may write, holds no allowance: reading says ask, and writing is refused.
  const real = ann.env.KONNECT_CONFIG_DIR;
  chmodSync(real, 0o777);
  expect(allowance(ann.env)).toBe('ask');
  expect(() => keepAllowance('all', ann.env)).toThrow('must be a folder of your own that nobody else may write, and no link to one');
  chmodSync(real, 0o700);
  expect(allowance(ann.env)).toBe('edits');
  const elsewhere = `${real}-elsewhere`;
  renameSync(real, elsewhere);
  symlinkSync(elsewhere, real);
  expect(allowance(ann.env)).toBe('ask');
  expect(() => keepAllowance('all', ann.env)).toThrow('no link to one');
  expect(await fails(ann.run(['host', 'allow', 'all']))).toContain('so the allowance stays ask');
  renameSync(elsewhere, `${real}-moved`);
  mkdirSync(`${real}-moved`, { recursive: true });
  renameSync(real, `${real}-link`);
  renameSync(`${real}-moved`, real);
  expect(allowance(ann.env)).toBe('edits');
  // At tools, and above, what accepting it means is said plainly.
  expect(await ann.run(['host', 'allow', 'tools'])).toBe('This machine accepts up to tools from a profile or from another machine\'s request: at that level, an agent edits files in its folder and uses the tools its profile names without asking. --permissions typed here is used as given.\nAt tools, this machine runs the commands your profile\'s rules name without asking. The rules come from your profile as the service holds it, so anyone who can edit your profile chooses them.\nAn agent that is running keeps the level it started at.');
  expect(await ann.run(['host', 'allow', 'edits'])).not.toContain('At tools');
  // Nothing in the environment says it: only the file does.
  expect(allowance({ ...ann.env, KONNECT_ALLOWANCE: 'all', KONNECT_PERMISSIONS: 'all', KONNECT_ALLOW: 'all' })).toBe('edits');

  // An agent's command line, as its harness's shell is, can't set it (4), and nothing changes.
  await signIn(ann, annId, 'hub');
  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self });
  expect(await fails(ann.run(['--agent', 'helper', 'host', 'allow', 'all']))).toMatch(/^konnect host allow is a person's to run, and this command line is acting as agent helper \(--agent\)/);
  expect(await exitOf(ann.run(['--agent', 'helper', 'host', 'allow', 'all']))).toBe(4);
  const asAgent = machine(server.url, 'ann-as-agent');
  Object.assign(asAgent.env, ann.env, { KONNECT_AGENT: 'helper', KONNECT_TEAM: 'hub' });
  expect(await exitOf(asAgent.run(['host', 'allow', 'all']))).toBe(4);
  expect(await exitOf(asAgent.run(['host', 'allow']))).toBe(4);
  expect(allowance(ann.env)).toBe('edits');
  // konnect host list, on a machine that hosts, and konnect doctor say it.
  expect(await ann.run(['doctor'], { exec: tmux().exec }).catch(() => ann.out.join('\n'))).toContain('--  this machine accepts up to edits from a profile or another machine\'s request (konnect host allow)');
});

test('konnect agent run holds the harness to its profile\'s level, up to the machine\'s allowance, and says so; --permissions typed here is used as given; a profile\'s tools are its rules among Claude Code\'s own', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  const started: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
  const start = async (c: { cmd: string; args: string[]; env: Record<string, string> }) => { started.push(c); return 0; };
  const noWake = async () => async () => undefined;
  await ann.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources.', '--permissions', 'all']);
  await ann.run(['profile', 'set', 'tester', '--instructions', 'Run the tests.', '--permissions', 'tools', '--allow', 'Bash(npm test:*)', '--allow', 'Read(docs/**)', '--allow', 'Bash']);
  await ann.run(['profile', 'set', 'plain', '--instructions', 'Nothing more.']);
  await ann.run(['agent', 'add', 'researcher', 'tester', 'plain'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self });
  const run = async (argv: string[]) => { await ann.run(['agent', 'run', ...argv], { self, start, wakeOpenCode: noWake, port: async () => 4999, openCodeVersion: async () => 1 }); return { c: started.at(-1)!, said: ann.err.join('\n') }; };

  // The profile asks for all; a machine nobody has said anything on allows ask.
  let r = await run(['researcher', 'claude']);
  expect(modeOf(r.c)).toBe('default');
  expect(r.said).toBe('Your agent @ann/researcher is in team hub, and runs with your profile researcher.\nProfile researcher asks for all; this machine allows ask: running at ask. konnect host allow all raises it.\nIt runs at ask: it asks before it changes anything, but for what its harness\'s own settings already allow.');
  // Raised, here, by the person: the next start runs at the narrower of the two.
  await ann.run(['host', 'allow', 'edits']);
  r = await run(['researcher', 'claude']);
  expect(modeOf(r.c)).toBe('acceptEdits');
  expect(r.said).toContain('Profile researcher asks for all; this machine allows edits: running at edits. konnect host allow all raises it.');
  r = await run(['researcher', 'codex']);
  expect(r.c.args).toEqual(expect.arrayContaining(['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request']));
  expect(r.c.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  await ann.run(['host', 'allow', 'all']);
  r = await run(['researcher', 'claude']);
  expect(modeOf(r.c)).toBe('bypassPermissions');
  expect(r.said).toBe('Your agent @ann/researcher is in team hub, and runs with your profile researcher.\nIt runs at all, as profile researcher says: it asks nothing, and does whatever its harness can.');
  // A profile with no permissions sets none: the harness runs as it is set up.
  r = await run(['plain', 'claude']);
  expect(modeOf(r.c)).toBeUndefined();
  expect(r.said).toBe('Your agent @ann/plain is in team hub, and runs with your profile plain.');

  // tools: edits accepted, and the profile's rules in Claude Code's allow rules, beside konnect's own.
  r = await run(['tester', 'claude']);
  expect(modeOf(r.c)).toBe('acceptEdits');
  expect(allowOf(r.c)).toStrictEqual(['mcp__konnect-tester', 'Bash(npm test:*)', 'Read(docs/**)']);
  expect(r.said).toContain('Not allowed, as it names no bound: Bash. A rule names a tool and, in parentheses, what of it, such as Bash(npm test:*).\nIt runs at tools, as profile tester says: it edits files in its folder and uses the tools its profile names without asking.');
  // Under an allowance of edits the rules don't go: tools is more than this machine accepts.
  await ann.run(['host', 'allow', 'edits']);
  r = await run(['tester', 'claude']);
  expect(modeOf(r.c)).toBe('acceptEdits');
  expect(allowOf(r.c)).toStrictEqual(['mcp__konnect-tester']);
  expect(r.said).toContain('Profile tester asks for tools; this machine allows edits: running at edits. konnect host allow tools raises it.');
  // Typed here it is used as given, the rules still the profile's: and for another profile's agent, with none to name, refused (2).
  r = await run(['--permissions', 'tools', 'tester', 'claude']);
  expect(allowOf(r.c)).toStrictEqual(['mcp__konnect-tester', 'Bash(npm test:*)', 'Read(docs/**)']);
  r = await run(['--permissions', 'all', 'tester', 'claude']);
  expect(modeOf(r.c)).toBe('bypassPermissions');
  expect(r.said).toBe('Your agent @ann/tester is in team hub, and runs with your profile tester.');
  const sofar = started.length;
  expect(await fails(ann.run(['agent', 'run', '--permissions', 'tools', 'researcher', 'claude'], { self, start }))).toBe('--permissions tools allows the tools a profile names, and profile researcher names none: konnect profile set <name> --permissions tools --allow <rule> names them');
  expect(await exitOf(ann.run(['agent', 'run', '--permissions', 'tools', 'plain', 'claude'], { self, start }))).toBe(2);
  expect(started).toHaveLength(sofar);
  // A flag of the harness's own, after its name, stands in place of the profile's level, and konnect says so.
  await ann.run(['host', 'allow', 'all']);
  r = await run(['researcher', 'claude', '--permission-mode', 'plan']);
  expect(r.c.args.filter((w) => w === '--permission-mode')).toHaveLength(1);
  expect(modeOf(r.c)).toBe('plan');
  expect(r.said).toContain('Profile researcher\'s permissions (all) were not set: the flag you gave claude for the same thing stands.');
  await ann.run(['host', 'allow', 'tools']);
  r = await run(['tester', 'claude', '--permission-mode', 'plan']);
  expect(modeOf(r.c)).toBe('plan');
  expect(allowOf(r.c)).toStrictEqual(['mcp__konnect-tester']);
  expect(r.said).toContain('Profile tester\'s permissions (tools) were not set: the flag you gave claude for the same thing stands.');
  // A profile whose every rule is unbounded gives no unasked shell at tools: it runs at edits, and konnect says which were dropped.
  await ann.run(['profile', 'set', 'wide', '--instructions', 'Anything.', '--permissions', 'tools', '--allow', 'Bash', '--allow', 'Bash(*)', '--allow', '*']);
  await ann.run(['agent', 'add', 'wide'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self });
  r = await run(['wide', 'claude']);
  expect(modeOf(r.c)).toBe('acceptEdits');
  expect(allowOf(r.c)).toStrictEqual(['mcp__konnect-wide']);
  expect(r.said).toBe('Your agent @ann/wide is in team hub, and runs with your profile wide.\nNot allowed, as they name no bound: Bash, Bash(*), *. A rule names a tool and, in parentheses, what of it, such as Bash(npm test:*). None of profile wide\'s rules is left, so it runs at edits.\nIt runs at edits: it edits files in its folder without asking.');
  await ann.run(['host', 'allow', 'all']);

  // Codex has no named tools: the profile's tools runs at edits there. OpenCode is held to nothing, and konnect says so.
  r = await run(['tester', 'codex']);
  expect(r.c.args).toEqual(expect.arrayContaining(['--sandbox', 'workspace-write']));
  expect(r.said).toContain('Codex can\'t be held to tools, so it runs at edits, which is less.\nIt runs at edits, as profile tester says: it edits files in its folder without asking.');
  r = await run(['researcher', 'opencode']);
  expect(r.c.cmd).toBe('opencode');
  expect(r.said).toContain('Profile researcher\'s permissions (all) are not set for OpenCode, which konnect can\'t hold to a level yet: it runs as it is set up here.');

  // In the background, where nobody watches the terminal, the level is in what konnect prints, and in its JSON.
  const mux = tmux();
  await ann.run(['host', 'allow', 'edits']);
  const out = await ann.run(['agent', 'run', '--background', 'researcher', 'claude'], { self, exec: mux.exec, pause: async () => undefined });
  expect(out).toContain('\nIt runs with your profile researcher.\nProfile researcher asks for all; this machine allows edits: running at edits. konnect host allow all raises it.\nIt runs at edits: it edits files in its folder without asking.\n');
  expect(modeOf(mux.kept.get('konnect_hub_researcher')!)).toBe('acceptEdits');
  mux.sessions.clear();
  expect(JSON.parse(await ann.run(['agent', 'run', '--background', '--json', 'researcher', 'claude'], { self, exec: mux.exec, pause: async () => undefined }))).toMatchObject({ agent: 'ann/researcher', permissions: 'edits' });

  // An entry is for a harness konnect doesn't start: no level is set there, and konnect says so.
  expect(await ann.run(['agent', 'add', 'researcher'], { self })).toContain('\nProfile researcher\'s permissions (all) are not set by an entry: what that harness does without asking is its own settings\'. konnect agent run sets them.\n');
}, 60_000);

test('a request from another machine names a profile and a level, and nothing of a harness\'s own: the machine that hosts reads the profile itself, as it is then, and never runs above its own allowance; a machine with an earlier konnect is said to need updating, and still takes a request that names neither', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const laptop = machine(server.url, 'ann-laptop');
  const desk = machine(server.url, 'ann-desk');
  await signIn(laptop, annId, 'hub');
  await signIn(desk, annId, 'hub');
  const allow = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  const there = tmux();
  (desk.env as Record<string, string>).HOME = desk.root;
  writeFileSync(join(desk.root, '.claude.json'), JSON.stringify({ projects: { [desk.cwd]: { hasTrustDialogAccepted: true } } }));
  await laptop.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources.', '--act-for', 'team', '--permissions', 'all']);
  await laptop.run(['profile', 'set', 'tester', '--instructions', 'Run the tests.', '--permissions', 'tools', '--allow', 'Bash(npm test:*)']);

  const deskErr: string[] = [];
  const hosting = desk.run(['host', 'run', 'desk'], { exec: there.exec, self, pause: soon, err: (l) => deskErr.push(l) });
  await until(async () => /^desk\s+hosting/.test(await laptop.run(['host', 'list'])) && deskErr.length > 0, 'the desk hosts, and says so');
  const code = /konnect host pair desk (\S+)/.exec(deskErr[0])![1];
  await laptop.run(['host', 'pair', 'desk', code]);
  expect(await desk.run(['host', 'list'])).toMatch(/\nThis machine accepts up to ask from a profile or a request: konnect host allow <level> changes it\.\ndesk hosts while konnect host run runs: konnect host install desk starts it at login\.$/);
  // Stopped, and listed so: what runs there is as the desk last said, at its next beat, and a start before it is refused as running already.
  const stop = async (name: string) => {
    await laptop.run(['agent', 'stop', '--on', 'desk', name], { pause: soon });
    await until(async () => !/running: /.test(await laptop.run(['host', 'list'])), `the desk says ${name} no longer runs`);
  };
  const waiting = (name: string) => there.kept.get(`konnect_hub_${name}`)!;
  const promptOf = (c: { args: string[] }) => c.args[c.args.indexOf('--append-system-prompt') + 1];

  // --profile, to a machine that allows ask: the desk reads the profile with the agent's own login, and holds Claude Code to ask.
  let out = await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'researcher', 'helper', 'claude'], { open: allow, pause: soon });
  expect(out).toBe('Your agent @ann/helper is added to team hub, and claude is running as it on desk, in ~/work.\nProfile researcher asks for all; desk allows ask: running at ask. konnect host allow all, run on desk, raises it.\nIt runs at ask: it asks before it changes anything, but for what its harness\'s own settings already allow.\n  konnect agent stop --on desk helper     end it\nTo look in on it, on desk: konnect agent attach helper');
  expect(modeOf(waiting('helper'))).toBe('default');
  expect(waiting('helper').env).toMatchObject({ KONNECT_AGENT: 'helper', KONNECT_PROFILE: 'researcher', KONNECT_ACT_FOR: 'team' });
  expect(promptOf(waiting('helper'))).toContain('The instructions of your profile researcher:\n\nCite sources.');
  expect(deskErr.join('\n')).toMatch(/started helper in claude \(tmux session konnect_hub_helper\), with profile researcher, at ask \(all was asked; this machine allows ask\)/);
  await stop('helper');

  // The desk's person raises it there; nothing the laptop sends does. --permissions is asked of the desk, and capped.
  await desk.run(['host', 'allow', 'edits']);
  out = await laptop.run(['agent', 'run', '--on', 'desk', '--permissions', 'all', '--json', 'helper', 'claude'], { pause: soon });
  expect(JSON.parse(out)).toMatchObject({ on: 'desk', agents: [{ agent: 'ann/helper', session: 'konnect_hub_helper', permissions: 'edits' }] });
  expect(modeOf(waiting('helper'))).toBe('acceptEdits');
  await stop('helper');
  out = await laptop.run(['agent', 'run', '--on', 'desk', '--permissions', 'ask', '--profile', 'researcher', 'helper', 'claude'], { pause: soon });
  expect(out).toContain('\nIt runs at ask, as the request says: ');
  expect(modeOf(waiting('helper'))).toBe('default');
  await stop('helper');
  // tools: the rules are the profile's, read on the desk; with no profile that names any, nothing starts.
  out = await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'tester', 'helper', 'claude'], { pause: soon });
  expect(out).toContain('Profile tester asks for tools; desk allows edits: running at edits. konnect host allow tools, run on desk, raises it.');
  expect(allowOf(waiting('helper'))).toStrictEqual(['mcp__konnect-helper']);
  await stop('helper');
  await desk.run(['host', 'allow', 'all']);
  await laptop.run(['agent', 'run', '--on', 'desk', '--permissions', 'tools', '--profile', 'tester', 'helper', 'claude'], { pause: soon });
  expect(modeOf(waiting('helper'))).toBe('acceptEdits');
  expect(allowOf(waiting('helper'))).toStrictEqual(['mcp__konnect-helper', 'Bash(npm test:*)']);
  await stop('helper');
  expect(await fails(laptop.run(['agent', 'run', '--on', 'desk', '--permissions', 'tools', '--profile', 'researcher', 'helper', 'claude'], { pause: soon })))
    .toBe('desk didn\'t start helper (helper: --permissions tools allows the tools a profile names, and profile researcher names none: konnect profile set <name> --permissions tools --allow <rule> names them).');
  expect(await fails(laptop.run(['agent', 'run', '--on', 'desk', '--permissions', 'edits', 'helper', 'opencode'], { pause: soon }))).toBe('konnect can\'t set --permissions for OpenCode yet: what it does without asking is set in OpenCode\'s own configuration');
  expect(there.sessions.size).toBe(0);
  // Arguments for the harness are still never sent, whatever else is.
  expect(await exitOf(laptop.run(['agent', 'run', '--on', 'desk', '--permissions', 'all', 'helper', 'claude', '--dangerously-skip-permissions'], { pause: soon }))).toBe(2);

  // Requests written by hand, sealed with the desk's code, as a paired machine that isn't konnect could write them.
  const asAnn = await TeamClient.open('hub', server.url, teamFile('hub', laptop.env));
  const key = keyOf(code, 'hub', 'desk');
  type Answer = { ok?: boolean; why?: string; word?: string; allowance?: string; started?: { name: string; session: string; profile?: string; level?: string }[]; failed?: { name: string; why: string }[] };
  const send = async (kind: 'hello' | 'start', body: string, id: string): Promise<Answer> => {
    const { request } = await asAnn.askHost('desk', kind, body);
    let q = await asAnn.hostRequest(request);
    for (let i = 0; i < 400 && q.state !== 'done'; i++) { await soon(); q = await asAnn.hostRequest(request); }
    return JSON.parse(unseal(key, q.result ?? '', answerBound('hub', 'desk', id))) as Answer;
  };
  const word = async () => { const id = hex(); return (await send('hello', seal(key, JSON.stringify({ v: 1, id }), requestBound('hello', 'hub', 'desk')), id)).word!; };
  const sealed = async (more: Record<string, unknown>) => { const id = hex(); return { id, body: seal(key, JSON.stringify({ v: 2, id, word: await word(), harness: 'claude', agents: [{ name: 'helper' }], ...more }), requestBound('start', 'hub', 'desk')) }; };
  const start = async (more: Record<string, unknown>) => { const q = await sealed(more); return send('start', q.body, q.id); };

  // Nothing in a request says how far the desk goes: no rules, no flags, no allowance, no profile but by its name.
  await desk.run(['host', 'allow', 'ask']);
  for (const more of [{ allow: ['Bash'] }, { permissions: 'all', rules: ['Bash'] }, { allowance: 'all' }, { permissions: 'bypassPermissions' }, { permissions: { level: 'all' } }, { profile: { name: 'x', permissions: { level: 'all' } } }, { args: ['--dangerously-skip-permissions'] }, { permission_mode: 'bypassPermissions' }]) {
    expect([more, (await start(more)).ok]).toStrictEqual([more, false]);
  }
  expect(there.sessions.size).toBe(0);
  // A level above the allowance runs at the allowance; the answer says which, and what the desk allows.
  expect(await start({ permissions: 'all' })).toMatchObject({ ok: true, allowance: 'ask', started: [{ name: 'helper', level: 'ask' }] });
  expect(modeOf(waiting('helper'))).toBe('default');
  await stop('helper');
  // A profile that isn't the person's starts nothing.
  expect(await start({ profile: 'nobody' })).toMatchObject({ ok: false, failed: [{ name: 'helper', why: 'you have no profile nobody: konnect profile list shows yours' }] });

  // A profile changed after a request was sealed: what the desk reads when it carries the request out is what runs.
  await desk.run(['host', 'allow', 'all']);
  const before = await sealed({ profile: 'researcher' });
  await laptop.run(['profile', 'set', 'researcher', '--instructions', 'Cite nothing.', '--permissions', 'edits']);
  expect(await send('start', before.body, before.id)).toMatchObject({ ok: true, started: [{ name: 'helper', profile: 'researcher', level: 'edits' }] });
  expect(modeOf(waiting('helper'))).toBe('acceptEdits');
  expect(promptOf(waiting('helper'))).toContain('Cite nothing.');
  expect(promptOf(waiting('helper'))).not.toContain('Cite sources.');
  await stop('helper');
  // Sent again, it does nothing: its word is taken, as any request's is.
  const again = await asAnn.askHost('desk', 'start', before.body);
  let q = await asAnn.hostRequest(again.request);
  for (let i = 0; i < 400 && q.state !== 'done'; i++) { await soon(); q = await asAnn.hostRequest(again.request); }
  expect(there.sessions.size).toBe(0);
  // A request that names neither is carried out as it always was; an agent named as a profile is, runs with it, under the allowance.
  await laptop.run(['agent', 'run', '--on', 'desk', 'helper', 'claude'], { pause: soon });
  expect(modeOf(waiting('helper'))).toBeUndefined();
  await stop('helper');
  await desk.run(['host', 'allow', 'ask']);
  out = await laptop.run(['agent', 'run', '--on', 'desk', 'researcher', 'claude'], { open: allow, pause: soon });
  expect(out).toContain('Profile researcher asks for edits; desk allows ask: running at ask.');
  expect(modeOf(waiting('researcher'))).toBe('default');
  await stop('researcher');

  // An agent on the desk can't raise what the desk allows.
  expect(await exitOf(desk.run(['--agent', 'helper', 'host', 'allow', 'all']))).toBe(4);
  expect(allowance(desk.env)).toBe('ask');
  await laptop.run(['host', 'stop', 'desk'], { pause: soon, exec: tmux().exec });
  await hosting;

  // A machine whose konnect is from before: played here by hand, answering as 0.10.0 does. A request that names
  // a profile or a level is refused whole there, and the laptop says to update that machine; one that names
  // neither is written as it always was, and taken.
  const old = await TeamClient.open('hub', server.url, teamFile('hub', desk.env));
  const oldCode = newCode();
  const oldKey = keyOf(oldCode, 'hub', 'attic');
  const instance = hex();
  const took: Record<string, unknown>[] = [];
  let over = false;
  const serve = (async () => {
    while (!over) {
      const { requests } = await old.serveHost({ name: 'attic', instance, public_key: fingerprint(oldKey, 'hub', 'attic'), folder: '~/old', agents: ['helper'], running: [] });
      for (const req of requests) {
        const b = JSON.parse(unseal(oldKey, req.body, requestBound(req.kind, 'hub', 'attic'))) as Record<string, unknown> & { id: string };
        const known = ['v', 'id', 'word', 'harness', 'agents', 'act_for', 'wake_on', 'system_prompt'];
        const more = Object.keys(b).filter((k) => !known.includes(k));
        const a = req.kind === 'hello' ? { v: 1, ok: true, word: hex() }
          : b.v !== 1 ? { v: 1, ok: false, why: 'the request is from a newer konnect than this machine\'s: update konnect on this machine', started: [], failed: [], needs_login: [], kept: [] }
          : more.length ? { v: 1, ok: false, why: `the request holds ${more.join(', ')}, which this konnect doesn't know: update konnect on this machine`, started: [], failed: [], needs_login: [], kept: [] }
          : { v: 1, ok: true, in: 'tmux', folder: '~/old', started: (b.agents as { name: string }[]).map((x) => ({ name: x.name, session: `konnect_hub_${x.name}` })), failed: [], needs_login: [], kept: [] };
        if (req.kind === 'start') took.push(b);
        await old.answerHost(req.id, true, seal(oldKey, JSON.stringify(a), answerBound('hub', 'attic', b.id)));
      }
      await soon();
    }
  })();
  await until(async () => /^attic\s+hosting/m.test(await laptop.run(['host', 'list'])), 'the attic hosts');
  await laptop.run(['host', 'pair', 'attic', oldCode]);
  expect(await fails(laptop.run(['agent', 'run', '--on', 'attic', '--profile', 'researcher', 'helper', 'claude'], { pause: soon })))
    .toBe('attic runs an earlier konnect, which takes no --profile from another machine: update konnect on attic (konnect update, there), or leave it out. Nothing was started.');
  expect(await exitOf(laptop.run(['agent', 'run', '--on', 'attic', '--permissions', 'edits', 'helper', 'claude'], { pause: soon }))).toBe(4);
  expect(await fails(laptop.run(['agent', 'run', '--on', 'attic', '--permissions', 'edits', '--profile', 'researcher', 'helper', 'claude'], { pause: soon }))).toMatch(/^attic runs an earlier konnect, which takes no --profile or --permissions from another machine: .* or leave them out\. Nothing was started\.$/);
  expect(await laptop.run(['agent', 'run', '--on', 'attic', '--act-for', 'me', 'helper', 'claude'], { pause: soon })).toMatch(/^Your agent @ann\/helper is in team hub, and claude is running as it on attic, in ~\/old\.\n {2}konnect agent stop/);
  expect(took.map((b) => [b.v, Object.keys(b).sort().join(',')])).toStrictEqual([
    [2, 'act_for,agents,harness,id,profile,v,word'], [2, 'act_for,agents,harness,id,permissions,v,word'], [2, 'act_for,agents,harness,id,permissions,profile,v,word'], [1, 'act_for,agents,harness,id,v,word'],
  ]);
  // What travelled of the profile and the level: a name and one word.
  expect(took.slice(0, 3).map((b) => [b.profile, b.permissions])).toStrictEqual([['researcher', undefined], [undefined, 'edits'], ['researcher', 'edits']]);
  over = true;
  await serve;
  await old.close();
  await asAnn.close();
}, 120_000);
