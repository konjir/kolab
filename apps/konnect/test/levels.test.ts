// How far an agent goes without asking (levels.ts; docs/plans/konnect-agent-config.md, 8): ask,
// edits or all, the profile's; ask with none; ask for a start asked from another machine, whatever
// the profile says; and a request of version 2, which names a profile and nothing more (an earlier
// konnect's level is read and not followed), against a server started here. The rest of hosting is
// in hosts.test.ts.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from '@jest/globals';
import { TeamClient, answerBound, fingerprint, keyOf, levelFor, levelLines, newCode, requestBound, seal, teamFile, toolCommand, unseal, type Profile } from '../src/konnect.js';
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

test('the level an agent starts at: its profile\'s, ask with none, and ask for a start asked from elsewhere, in every harness; the harness\'s own flags win', () => {
  for (const level of ['ask', 'edits', 'all'] as const) {
    expect(levelFor({ tool: 'claude', profile: profile({ level }) })).toStrictEqual({ level, from: 'profile' });
    expect(levelFor({ tool: 'codex', profile: profile({ level }) })).toStrictEqual({ level, from: 'profile' });
  }
  // No profile, a profile with no level, or a level konnect doesn't know (an earlier service's tools): ask.
  for (const p of [null, undefined, profile(null), profile({ level: 'tools' as never }), profile({ level: 'constructor' as never })]) {
    expect(levelFor({ tool: 'claude', profile: p })).toStrictEqual({ level: 'ask', from: 'none' });
  }
  // Asked from elsewhere: ask, whatever the profile says, and what it says is kept to be said.
  expect(levelFor({ tool: 'claude', profile: profile({ level: 'all' }), elsewhere: true })).toStrictEqual({ level: 'ask', from: 'elsewhere', wanted: 'all' });
  expect(levelFor({ tool: 'codex', profile: profile({ level: 'ask' }), elsewhere: true })).toStrictEqual({ level: 'ask', from: 'elsewhere' });
  expect(levelFor({ tool: 'claude', profile: null, elsewhere: true })).toStrictEqual({ level: 'ask', from: 'elsewhere' });
  // OpenCode as the others.
  expect(levelFor({ tool: 'opencode', profile: profile({ level: 'edits' }) })).toStrictEqual({ level: 'edits', from: 'profile' });
  expect(levelFor({ tool: 'opencode', profile: null })).toStrictEqual({ level: 'ask', from: 'none' });
  expect(levelFor({ tool: 'opencode', profile: profile({ level: 'all' }), elsewhere: true })).toStrictEqual({ level: 'ask', from: 'elsewhere', wanted: 'all' });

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
  expect(levelLines({ level: 'ask', from: 'elsewhere', wanted: 'all' }, { tool: 'claude', profile: 'researcher', where: 'desk' })[0]).toMatch(/^It runs at ask, as an agent started from another machine does \(profile researcher says all, which applies when it is started on its machine\): /);
  expect(levelLines({ level: 'edits', from: 'profile' }, { tool: 'opencode', profile: 'researcher' })).toStrictEqual(['It runs at edits, as profile researcher says: it edits files in its folder without asking.']);
});

test('what set a level on this machine, or another way, is gone, and says so: konnect host allow, --permissions on agent run, --allow, and tools', async () => {
  const { server, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  expect(await fails(ann.run(['host', 'allow']))).toBe('konnect host allow is gone: how far an agent goes unasked is its profile\'s level (konnect profile set <name> --permissions ask|edits|all), and an agent started from another machine runs at ask');
  expect(await exitOf(ann.run(['host', 'allow', 'all']))).toBe(2);
  expect(await fails(ann.run(['agent', 'run', '--permissions', 'all', 'helper', 'claude'], { self }))).toBe('konnect agent run takes no --permissions: the level is the profile\'s the agent runs with (konnect profile set <name> --permissions <level>), and ask without one');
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

test('a request from another machine names a profile and nothing of a harness\'s own: the machine that hosts reads the profile itself, as it is then, and runs the agent at ask; an earlier konnect\'s level is read and not followed', async () => {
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

  const deskErr: string[] = [];
  const hosting = desk.run(['host', 'run', 'desk'], { exec: there.exec, self, pause: soon, err: (l) => deskErr.push(l) });
  await until(async () => /^desk\s+hosting/.test(await laptop.run(['host', 'list'])) && deskErr.length > 0, 'the desk hosts, and says so');
  expect(deskErr[0]).toContain('\nAn agent started here from another machine runs at ask, whatever its profile says.');
  const code = /konnect host pair desk (\S+)/.exec(deskErr[0])![1];
  await laptop.run(['host', 'pair', 'desk', code]);
  expect(await desk.run(['host', 'list'])).toMatch(/\ndesk hosts while konnect host run runs: konnect host install desk starts it at login\.$/);
  const stop = async (name: string) => {
    await laptop.run(['agent', 'stop', '--on', 'desk', name], { pause: soon });
    await until(async () => !/running: /.test(await laptop.run(['host', 'list'])), `the desk says ${name} no longer runs`);
  };
  const waiting = (name: string) => there.kept.get(`konnect_hub_${name}`)!;
  const promptOf = (c: { args: string[] }) => c.args[c.args.indexOf('--append-system-prompt') + 1];

  // --profile: the desk reads the profile with the agent's own login, and holds Claude Code to ask.
  let out = await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'researcher', 'helper', 'claude'], { open: allow, pause: soon });
  expect(out).toBe('Your agent @ann/helper is added to team hub, and claude is running as it on desk, in ~/work.\nIt runs at ask, as an agent started from another machine does (profile researcher says all, which applies when it is started on its machine): it asks before it changes anything, but for what its harness\'s own settings already allow.\n  konnect agent stop --on desk helper     end it\nTo look in on it, on desk: konnect agent attach helper');
  expect(modeOf(waiting('helper'))).toBe('default');
  expect(waiting('helper').env).toMatchObject({ KONNECT_AGENT: 'helper', KONNECT_PROFILE: 'researcher', KONNECT_ACT_FOR: 'team' });
  expect(promptOf(waiting('helper'))).toContain('The instructions of your profile researcher:\n\nCite sources.');
  expect(deskErr.join('\n')).toMatch(/started helper in claude \(tmux session konnect_hub_helper\), with profile researcher, at ask/);
  await stop('helper');
  // A request that names no profile (version 1) runs at ask too.
  out = await laptop.run(['agent', 'run', '--on', 'desk', '--json', 'helper', 'claude'], { pause: soon });
  expect(JSON.parse(out)).toMatchObject({ on: 'desk', agents: [{ agent: 'ann/helper', session: 'konnect_hub_helper', permissions: 'ask' }] });
  expect(modeOf(waiting('helper'))).toBe('default');
  await stop('helper');
  // Arguments for the harness are still never sent.
  expect(await exitOf(laptop.run(['agent', 'run', '--on', 'desk', 'helper', 'claude', '--dangerously-skip-permissions'], { pause: soon }))).toBe(2);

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

  // Nothing in a request says how far the desk goes: no rules, no flags, no profile but by its name.
  for (const more of [{ allow: ['Bash'] }, { permissions: 'all', rules: ['Bash'] }, { allowance: 'all' }, { permissions: 'bypassPermissions' }, { permissions: { level: 'all' } }, { profile: { name: 'x', permissions: { level: 'all' } } }, { args: ['--dangerously-skip-permissions'] }, { permission_mode: 'bypassPermissions' }]) {
    expect([more, (await start(more)).ok]).toStrictEqual([more, false]);
  }
  expect(there.sessions.size).toBe(0);
  // An earlier konnect's level, any it knew, is taken and not followed: the agent runs at ask.
  for (const permissions of ['all', 'tools']) {
    const a = await start({ permissions });
    expect(a).toMatchObject({ ok: true, started: [{ name: 'helper', level: 'ask' }] });
    expect(Object.keys(a)).not.toContain('allowance');
    expect(modeOf(waiting('helper'))).toBe('default');
    await stop('helper');
  }
  // A profile that isn't the person's starts nothing.
  expect(await start({ profile: 'nobody' })).toMatchObject({ ok: false, failed: [{ name: 'helper', why: 'you have no profile nobody: konnect profile list shows yours' }] });

  // A profile changed after a request was sealed: what the desk reads when it carries the request out is what runs.
  const before = await sealed({ profile: 'researcher' });
  await laptop.run(['profile', 'set', 'researcher', '--instructions', 'Cite nothing.', '--permissions', 'edits']);
  expect(await send('start', before.body, before.id)).toMatchObject({ ok: true, started: [{ name: 'helper', profile: 'researcher', level: 'ask' }] });
  expect(promptOf(waiting('helper'))).toContain('Cite nothing.');
  expect(promptOf(waiting('helper'))).not.toContain('Cite sources.');
  await stop('helper');
  // Sent again, it does nothing: its word is taken, as any request's is.
  const again = await asAnn.askHost('desk', 'start', before.body);
  let q = await asAnn.hostRequest(again.request);
  for (let i = 0; i < 400 && q.state !== 'done'; i++) { await soon(); q = await asAnn.hostRequest(again.request); }
  expect(there.sessions.size).toBe(0);
  await laptop.run(['host', 'stop', 'desk'], { pause: soon, exec: tmux().exec });
  await hosting;

  // A machine whose konnect is from before: played here by hand, answering as 0.10.0 does. A request that names
  // a profile is refused whole there, and the laptop says to update that machine; one that names none is taken.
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
        const a = req.kind === 'hello' ? { v: 1, ok: true, word: hex() }
          : b.v !== 1 ? { v: 1, ok: false, why: 'the request is from a newer konnect than this machine\'s: update konnect on this machine', started: [], failed: [], needs_login: [], kept: [] }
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
  expect(await laptop.run(['agent', 'run', '--on', 'attic', '--act-for', 'me', 'helper', 'claude'], { pause: soon })).toMatch(/^Your agent @ann\/helper is in team hub, and claude is running as it on attic, in ~\/old\.\n {2}konnect agent stop/);
  expect(took.map((b) => [b.v, Object.keys(b).sort().join(',')])).toStrictEqual([[2, 'act_for,agents,harness,id,profile,v,word'], [1, 'act_for,agents,harness,id,v,word']]);
  over = true;
  await serve;
  await old.close();
  await asAnn.close();
}, 120_000);
