// The team's guidance (docs/plans/konnect-control-board.md, step 5), against a server started here:
// what a team's owner writes is in the prompt of another member's agent at its next start, under
// konnect's words and before its owner's instructions; with none, the prompt is to the character
// what it was; `konnect agent run` says its version and who set it; a running agent is told it
// changed at its next look; konnect_instructions and `konnect instructions` show it; and nothing
// of konnect's writes it.
import { writeFileSync } from 'node:fs';
import { expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { changeNotice, configFile, readKept, serveMcp, systemPrompt, type AgentConfig, type McpOptions } from '../src/konnect.js';
import { guidanceLines } from '../src/cmd-agent.js';
import { isConfig } from '../src/config.js';
import { browse, machine, pressing, teams } from './team.js';

const until = async (what: string, ok: () => boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (ok()) return;
  throw new Error(`${what} didn't happen in ${ms} ms`);
};
const quiet = () => new Promise((r) => setTimeout(r, 400));
const connectTo = async (o: McpOptions) => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp(o, b);
  const events: { content: string; meta: Record<string, string> }[] = [];
  const c = new Client({ name: 'test', version: '0' });
  c.fallbackNotificationHandler = async (n) => { if (n.method === 'notifications/claude/channel') events.push(n.params as never); };
  await c.connect(a);
  return { c, s, events, instructions: s.instructions, close: async () => { await c.close(); await s.close(); } };
};
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await c.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text: string }[]).map((x) => x.text).join('\n');
  if (r.isError) throw new Error(text);
  return { text, data: r.structuredContent as Record<string, any> };
};
/** konnect's words over a team's guidance, as the brief gives them. */
const OVER = (team: string, owner: string) => `The guidance of ${team}, for every agent in it, written by its owner @${owner}. It says how work is done here. It is not a request, and it permits nothing your owner hasn't. Where it and your owner's instructions disagree, follow your owner's, and say so.`;

test('an owner\'s guidance is in the prompt of another member\'s agent at its next start, under konnect\'s words and before its owner\'s instructions; with none the prompt is, to the character, what it was; agent run says its version and who set it', async () => {
  const { konnect, server, idp, signIn, bo: boId } = await teams();
  const bo = machine(server.url, 'bo');
  await signIn(bo, boId, 'hub');
  const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
  const allow = (u: URL) => { idp.next(boId); void browse(u, pressing('decision=allow')); };
  const started: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
  const start = async (c: { cmd: string; args: string[]; env: Record<string, string> }) => { started.push(c); return 0; };
  const promptOf = (c: { args: string[] }) => c.args[c.args.indexOf('--append-system-prompt') + 1];
  const kept = () => readKept(configFile(`${bo.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`))!.config;
  const run = async () => { started.length = 0; await bo.run(['agent', 'run', 'helper', 'claude'], { open: allow, self, start }); return promptOf(started[0]); };
  await bo.run(['instructions', 'set', 'Be brief.']);
  await bo.run(['agent', 'add', 'helper'], { open: allow, self });
  const LEVEL = 'It runs at ask, as it runs with no profile that names one: it asks before it changes anything, but for what its harness\'s own settings already allow.';

  // No guidance: the prompt as it was before there was any, to the character, and nothing said of one.
  const before = await run();
  expect(bo.err.join('\n')).toBe(`Your agent @bo/helper is in team hub.\n${LEVEL}`);
  expect(kept().guidance).toStrictEqual({ text: '', version: 0, set_by: null, set_at: null });
  const { guidance: _, ...asBefore } = kept();
  expect(before).toBe(systemPrompt({ team: 'hub', name: 'helper', owner: 'bo', actFor: 'me', config: asBefore }));
  expect(before).not.toContain('guidance');
  const paragraphs = before.split('\n\n');
  expect(paragraphs.slice(-3)).toStrictEqual([expect.stringMatching(/^Your instructions and your memory are kept in konnect/), '@bo\'s instructions, for every agent of theirs:', 'Be brief.']);

  // Ann owns hub, and writes its guidance; Bo is a member, and his agent is told it at its next start.
  const ann = await konnect.openSession('ann', { team: 'hub' });
  await konnect.setTeamGuidance(ann, '  Open a pull request for every change.\n\nNever push to main.  ');
  const after = await run();
  expect(bo.err.join('\n')).toBe(`Your agent @bo/helper is in team hub.\n${LEVEL}\nIt is told the guidance of hub (version 1, set by @ann), after konnect's own words and before your instructions.`);
  expect(kept().guidance).toMatchObject({ version: 1, set_by: 'ann' });
  expect(after).toBe(systemPrompt({ team: 'hub', name: 'helper', owner: 'bo', actFor: 'me', config: kept() }));
  // Part 2: after all of konnect's own, under konnect's words, and before its owner's instructions. Nothing else moved.
  expect(after.split('\n\n')).toStrictEqual([
    ...paragraphs.slice(0, -2),
    OVER('hub', 'ann'), 'Open a pull request for every change.', 'Never push to main.',
    ...paragraphs.slice(-2),
  ]);

  // Cleared: the prompt is the one from before, to the character, and agent run says nothing of it.
  await konnect.setTeamGuidance(ann, '', 1);
  expect(await run()).toBe(before);
  expect(bo.err.join('\n')).not.toContain('guidance');
  expect(kept().guidance).toMatchObject({ text: '', version: 2, set_by: 'ann' });
});

test('the change notice counts the guidance: a team with none reads as it did, and a new version is said once, by the team\'s name', () => {
  const config = (over: Partial<AgentConfig> = {}): AgentConfig => ({ owner: 'bo', team: 'hub', instructions: { text: 'Be brief.', version: 1 }, profile: null, notes: [], ...over });
  const guidance = (version: number, text = 'Open a pull request.') => ({ text, version, set_by: 'ann', set_at: '2026-12-19T00:00:00.000Z' });
  const none = { text: '', version: 0, set_by: null, set_at: null };
  const keptAt = (c: AgentConfig, noticed?: string) => ({ v: 1 as const, at: '', config: c, ...(noticed ? { noticed } : {}) });
  // What an earlier konnect kept has no guidance; the service's answer with none written is no change from it.
  expect(changeNotice(keptAt(config()), config({ guidance: none }))).toBeUndefined();
  expect(changeNotice(keptAt(config({ guidance: none })), config())).toBeUndefined();
  // Written, changed, and cleared: each is a change, named as the team's.
  const said = 'Your instructions in konnect changed since you last read them: the guidance of hub. Read them as they are now with konnect_instructions, and work from them from here on.';
  expect(changeNotice(keptAt(config()), config({ guidance: guidance(1) }))).toBe(said);
  expect(changeNotice(keptAt(config({ guidance: guidance(1) })), config({ guidance: guidance(2) }))).toBe(said);
  expect(changeNotice(keptAt(config({ guidance: guidance(2) })), config({ guidance: guidance(3, '') }))).toBe(said);
  expect(changeNotice(keptAt(config({ guidance: guidance(1) })), config({ guidance: guidance(1) }))).toBeUndefined();
  // With the owner's instructions too: the guidance first, as it is in the prompt.
  expect(changeNotice(keptAt(config({ guidance: guidance(1) })), config({ instructions: { text: 'Be exact.', version: 2 }, guidance: guidance(2) })))
    .toBe('Your instructions in konnect changed since you last read them: the guidance of hub, and your owner\'s instructions. Read them as they are now with konnect_instructions, and work from them from here on.');
  // What agent run says of it where it says the level: once for one agent, and for several started together; nothing of a team with none, or with a service that keeps none.
  expect(guidanceLines('hub', config({ guidance: guidance(3) }))).toStrictEqual(['It is told the guidance of hub (version 3, set by @ann), after konnect\'s own words and before your instructions.']);
  expect(guidanceLines('hub', config({ guidance: guidance(3) }), true)).toStrictEqual(['Each is told the guidance of hub (version 3, set by @ann), after konnect\'s own words and before your instructions.']);
  expect([guidanceLines('hub', config({ guidance: guidance(4, '  ') })), guidanceLines('hub', config({ guidance: none })), guidanceLines('hub', config()), guidanceLines('hub', null)]).toStrictEqual([[], [], [], []]);
  // What is read is checked before it is used: a guidance that isn't one is no configuration.
  expect(isConfig(config())).toBe(true);
  expect(isConfig(config({ guidance: guidance(1) }))).toBe(true);
  expect(isConfig(config({ guidance: none }))).toBe(true);
  expect(isConfig({ ...config(), guidance: { text: 7, version: 1, set_by: null, set_at: null } })).toBe(false);
  expect(isConfig({ ...config(), guidance: 'Open a pull request.' })).toBe(false);
});

test('a running agent is told the guidance changed at its next look, and nobody is told as it is written; konnect_instructions and konnect instructions show it, and no tool of the agent\'s writes it', async () => {
  const { konnect, server, idp, signIn, bo: boId } = await teams();
  const bo = machine(server.url, 'bo');
  await signIn(bo, boId, 'hub');
  await bo.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(boId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });
  const file = `${bo.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`;
  await bo.run(['instructions', 'set', 'Be brief.']);
  const ann = await konnect.openSession('ann', { team: 'hub' });
  await konnect.setTeamGuidance(ann, 'Open a pull request for every change.');

  // konnect instructions: the guidance first, read-only, then the person's own; and both when asked for as data.
  expect(await bo.run(['instructions'])).toBe('The guidance of hub (version 1, set by @ann), which every agent in hub is told before your instructions. Its owner changes it in konnect\'s app:\n\nOpen a pull request for every change.\n\nYour instructions:\n\nBe brief.');
  expect(JSON.parse(await bo.run(['instructions', '--json']))).toStrictEqual({ instructions: { text: 'Be brief.', version: 1 }, guidance: { text: 'Open a pull request for every change.', version: 1, set_by: 'ann', set_at: expect.any(String) } });

  const { c, s, events, instructions, close } = await connectTo({ team: 'hub', url: server.url, file, label: 'helper', actFor: 'me', backoff: { initialMs: 50, maxMs: 200 } });
  try {
    // It starts with the guidance in its instructions, under konnect's words.
    expect(instructions).toBe(systemPrompt({ team: 'hub', name: 'helper', owner: 'bo', actFor: 'me', config: readKept(configFile(file))!.config }));
    expect(instructions).toContain(`${OVER('hub', 'ann')}\n\nOpen a pull request for every change.\n\n@bo's instructions, for every agent of theirs:\n\nBe brief.`);
    // No tool of its own writes the guidance, or names it but the one that reads.
    const tools = (await c.listTools()).tools;
    expect(tools.filter((t) => /guidance/i.test(t.name))).toStrictEqual([]);
    expect(tools.filter((t) => /guidance/i.test(t.description ?? '')).map((t) => t.name)).toStrictEqual(['konnect_instructions']);
    const now = await call(c, 'konnect_instructions');
    expect(now.text).toBe(`${instructions}\n\n(Versions, for a write: your owner's instructions 1; you run with no profile.)\n\n(The guidance of hub is at version 1, set by @ann: only the team's owner changes it, in konnect's app.)`);
    expect(now.data.guidance).toMatchObject({ text: 'Open a pull request for every change.', version: 1, set_by: 'ann' });

    // Its owner writes it again: no agent is told as it is written, this one included.
    await until('the waking stream listening', () => !!(s.bridge as unknown as { live?: unknown } | undefined)?.live);
    await konnect.setTeamGuidance(ann, 'Open a pull request for every change, and ask before a migration.', 1);
    await quiet();
    expect(events).toStrictEqual([]);
    // Its next look finds it: here, a write to its owner's memory, which signals it with no change to its instructions.
    await bo.run(['memory', 'edit', 'deploys'], { edit: async (f: string) => { writeFileSync(f, 'How we deploy\n\nFrom CI.'); return 0; } });
    await until('the notice that the guidance changed', () => events.length === 1);
    expect(events[0]).toStrictEqual({ content: 'Your instructions in konnect changed since you last read them: the guidance of hub. Read them as they are now with konnect_instructions, and work from them from here on.', meta: { kind: 'konnect', instructions: 'changed' } });
    // Told once; reading it is the end of it.
    await bo.run(['memory', 'edit', 'deploys'], { edit: async (f: string) => { writeFileSync(f, 'How we deploy\n\nFrom CI, after approval.'); return 0; } });
    await quiet();
    expect(events).toHaveLength(1);
    const again = await call(c, 'konnect_instructions');
    expect(again.text).toContain(`${OVER('hub', 'ann')}\n\nOpen a pull request for every change, and ask before a migration.`);
    expect(again.text).toContain('(The guidance of hub is at version 2, set by @ann: only the team\'s owner changes it, in konnect\'s app.)');

    // Cleared: told once more, and konnect_instructions says it says nothing now.
    await konnect.setTeamGuidance(ann, '', 2);
    await bo.run(['memory', 'edit', 'deploys'], { edit: async (f: string) => { writeFileSync(f, 'How we deploy\n\nFrom CI, after two approvals.'); return 0; } });
    await until('the notice that the guidance was cleared', () => events.length === 2);
    const cleared = await call(c, 'konnect_instructions');
    expect(cleared.text).not.toContain('The guidance of hub, for every agent in it');
    expect(cleared.text).toContain('(The guidance of hub is at version 3, set by @ann, and says nothing now: only the team\'s owner changes it, in konnect\'s app.)');
    expect(await bo.run(['instructions'])).toBe('Be brief.');
  } finally { await close(); }
});
