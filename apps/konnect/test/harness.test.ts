// What an agent's harness says that needs its owner (cmd-harness.ts): the hook that keeps it
// (`konnect _harness`), what takes it away, how `konnect mcp` says it to the service as the agent's
// state (blocked, failed, with a note), and where the owner then reads it: `konnect status`,
// `konnect agent list`, and what a sender is told.
import { expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { existsSync, readFileSync } from 'node:fs';
import { agentsNeeding, harnessFile, harnessSaid, noteOf, readHook, serveMcp } from '../src/konnect.js';
import { browse, fails, machine, pressing, teams } from './team.js';

test('a hook\'s input: Claude Code\'s notifications that its turn waits are blocked, with its words; an error that ended the turn is failed; an answer clears; anything else says nothing', () => {
  const notification = (notification_type: string, message = 'Claude needs your permission to use Bash') => JSON.stringify({ session_id: 's', hook_event_name: 'Notification', notification_type, message });
  expect(readHook(notification('permission_prompt'))).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Bash', leave: true });
  expect(readHook(notification('elicitation_dialog', ''))).toStrictEqual({ state: 'blocked' });
  expect(readHook(notification('agent_needs_input', 'a\nquestion\u0007'))).toStrictEqual({ state: 'blocked', note: 'a question' });
  // Waiting for a prompt is not waiting on its person: that harness has ended its turn, and a message starts another.
  expect(readHook(notification('idle_prompt'))).toBeUndefined();
  expect(readHook(notification('auth_success'))).toBeUndefined();
  expect(readHook(notification('elicitation_response'))).toBe('clear');
  expect(readHook(notification('elicitation_complete'))).toBe('clear');
  // Before it asks, it names the tool, and only a tool's name is ever taken.
  const asked = readHook(JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } })) as { asks: string; call: string };
  expect(asked).toStrictEqual({ asks: 'Bash', call: expect.stringMatching(/^[0-9a-f]{32}$/) });
  expect(readHook(JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'not a tool; rm' }))).toBeUndefined();
  // A tool call's end names the same call as the question about it did, and another call another.
  expect(readHook(JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, tool_use_id: 't1' }))).toStrictEqual({ ended: asked.call, sub: false });
  expect(readHook(JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } }))).toStrictEqual({ ended: asked.call, sub: false });
  expect(readHook(JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }))).not.toMatchObject({ ended: asked.call });
  expect(readHook(JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { command: 'rm -rf /' } }))).not.toMatchObject({ ended: asked.call });
  // Claude Code names the subagent on a hook that fires inside one: its tool call's end is told apart, and its beginning says nothing.
  expect(readHook(JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, agent_id: 'a1' }))).toStrictEqual({ ended: asked.call, sub: true });
  expect(readHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' } }))).toStrictEqual({ started: asked.call });
  expect(readHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf /' }, agent_id: 'a1' }))).toBeUndefined();
  expect(readHook(JSON.stringify({ hook_event_name: 'PostToolUse' }))).toBeUndefined();
  expect(readHook(JSON.stringify({ hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429 Too Many Requests' }))).toStrictEqual({ state: 'failed', note: 'the model\'s service is at its rate limit' });
  expect(readHook(JSON.stringify({ hook_event_name: 'StopFailure', error: 'something_new' }))).toStrictEqual({ state: 'failed', note: 'something new' });
  expect(readHook(JSON.stringify({ hook_event_name: 'StopFailure' }))).toStrictEqual({ state: 'failed' });
  for (const other of ['', 'not json', 'null', '[]', '{"hook_event_name":"Stop"}', '{"hook_event_name":"Notification"}']) expect(readHook(other)).toBeUndefined();
  // A note is one line of at most 200 characters, counted as the service counts them.
  expect(noteOf('  ')).toBeUndefined();
  expect(noteOf(7)).toBeUndefined();
  expect([...noteOf('é'.repeat(300))!]).toHaveLength(200);
  expect(noteOf('é'.repeat(300))!.endsWith('…')).toBe(true);
});

test('agentsNeeding: only the agents that need their owner, each with why, the harness first, and its note said once', () => {
  const needs = (over: object) => ({ mentioned_unread: 0, capped: 0, not_running_with_unread: 0, ...over });
  const agent = (label: string, needs_you: ReturnType<typeof needs>, over: object = {}) => ({ agent: `ann-${label}`, label, state: 'idle' as const, here: true, unread: 0, needs_you, ...over });
  expect(agentsNeeding([agent('fine', needs({})), agent('old', needs({}))], 'ann')).toStrictEqual([]);
  const out = agentsNeeding([
    agent('asks', needs({ blocked: 1, mentioned_unread: 2 }), { state: 'blocked', note: 'Claude needs your permission to use Bash' }),
    agent('both', needs({ blocked: 1, failed: 1 }), { note: 'a question' }),
    agent('broke', needs({ failed: 1 }), { state: 'failed', note: null }),
    agent('stuck', needs({ capped: 3, not_running_with_unread: 4 }), { state: null }),
  ], 'ann');
  expect(out.map((a) => [a.name, a.words])).toStrictEqual([
    ['ann/asks', ['waiting on you in its harness: Claude needs your permission to use Bash', '2 unread for you']],
    ['ann/both', ['waiting on you in its harness: a question', 'its last turn failed']],
    ['ann/broke', ['its last turn failed']],
    ['ann/stuck', ['at the reply cap', 'not running, 4 unread']],
  ]);
  expect(out[0]).toMatchObject({ state: 'blocked', blocked: 1, failed: 0, mentioned_unread: 2, note: 'Claude needs your permission to use Bash' });
});

test('konnect _harness keeps what the harness waits for, and konnect mcp says it: the owner reads it in konnect status and agent list, a sender is told, and it goes when the turn moves on', async () => {
  const { server, idp, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');
  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });
  const file = `${ann.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`;
  const kept = harnessFile('hub', 'helper', ann.env);
  const hook = (input: object) => ann.run(['_harness'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'helper' }, hookInput: async () => JSON.stringify(input) });

  // Plumbing: an agent's harness runs it, never a person.
  expect(await fails(ann.run(['_harness'], { hookInput: async () => '{}' }))).toBe('konnect _harness is plumbing: an agent\'s harness runs it as a hook, and KONNECT_AGENT names the agent');
  // A notification that isn't a question keeps nothing.
  expect(await hook({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' })).toBe('');
  expect(existsSync(kept)).toBe(false);
  expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();

  // konnect mcp, as `konnect agent run helper claude` starts it: it reads what the hooks keep.
  let turn: 'idle' | 'working' = 'working';
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp({ team: 'hub', url: server.url, file, label: 'helper', wake: false, state: () => harnessSaid('hub', 'helper', ann.env) ?? turn, stateEveryMs: 60 }, b);
  const c = new Client({ name: 'harness-stand-in', version: '0' });
  await c.connect(a);
  const helperLine = async () => (await bo.run(['team', 'list'])).split('\n').find((l) => l.startsWith('@ann/helper'));
  const reads = async (line: string) => { for (let i = 0; i < 100 && await helperLine() !== line; i++) await new Promise((r) => setTimeout(r, 50)); expect(await helperLine()).toBe(line); };
  try {
    await reads('@ann/helper    agent   working');
    expect(await ann.run(['status'])).toBe('hub, as @ann\n\n  Nothing unread.');

    // Its turn is about to ask leave to use a tool: which one is kept, and nothing is said yet, as
    // a question answered at once never is. Then the question has waited: the hook keeps it, in
    // the harness's own words, with the tool's name and never what it was to run.
    expect(await hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'cat SECRET' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();
    expect(readFileSync(kept, 'utf8')).not.toContain('SECRET');
    expect(await hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Bash' });
    await reads('@ann/helper    agent   blocked');
    expect(await ann.run(['status'])).toBe([
      'hub, as @ann', '', '  Nothing unread.', '',
      'Your agents need you:',
      '  @ann/helper   waiting on you in its harness: Claude needs your permission to use Bash',
    ].join('\n'));
    expect(JSON.parse(await ann.run(['status', '--json'])).agents).toStrictEqual([
      { name: 'ann/helper', state: 'blocked', blocked: 1, failed: 0, mentioned_unread: 0, capped: 0, not_running_with_unread: 0, note: 'Claude needs your permission to use Bash' },
    ]);
    expect(await ann.run(['agent', 'list'])).toMatch(/^helper\s+blocked\s+set up here$/m);
    // A teammate sees that it waits on its owner, never what for; and no agents of their own.
    expect(JSON.parse(await bo.run(['team', 'list', '--json'])).members).toContainEqual({ name: 'ann/helper', kind: 'agent', owner: 'ann', connected: true, state: 'blocked' });
    expect(JSON.stringify(JSON.parse(await bo.run(['team', 'list', '--json'])))).not.toContain('permission');
    expect(await bo.run(['status'])).toBe('hub, as @bo\n\n  Nothing unread.');
    expect(await bo.run(['send', '@ann/helper', 'are you there?'])).toBe('Sent to @ann/helper. Its turn is waiting on its owner, in its harness: it sees the message once they have answered there and the turn ends.');

    // Another tool call ends meanwhile (a subagent's, or one that ran beside it): the question still waits.
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'a' } })).toBe('');
    expect(await hook({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'ls' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Bash' });
    // A harness whose words name the tool already has it said once.
    expect(await hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Bash' });
    // The call that asked ends: it was answered, and the agent is in its turn again.
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'cat SECRET' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();
    await reads('@ann/helper    agent   working');
    // The hook that says a question waits can finish after the one that says its call ended: it is heeded no more.
    expect(await hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();
    // The next question is its own: asked, it waits, whatever was answered before.
    expect(await hook({ hook_event_name: 'PermissionRequest', tool_name: 'Write', tool_input: { file_path: 'b' } })).toBe('');
    expect(await hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Write' });
    // Said no, with what to do instead: no hook says so, but the turn's next tool call shows it has gone on. A subagent's doesn't.
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'c' }, agent_id: 'a1' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Write' });
    expect(await hook({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: 'b' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Write' });
    expect(await hook({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'c' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();
    // Two calls ask: the turn waits until both have ended, whichever is answered first.
    expect(await hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'one' } })).toBe('');
    expect(await hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })).toBe('');
    expect(await hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'two' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Bash' });
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'two' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Bash' });
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'one' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();
    // Leave to start a subagent was given once the subagent runs a tool, long before its own call ends.
    expect(await hook({ hook_event_name: 'PermissionRequest', tool_name: 'Agent', tool_input: { prompt: 'look' } })).toBe('');
    expect(await hook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Claude needs your permission to use Agent' });
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'c' }, agent_id: 'a1' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();
    // A question that isn't leave to use a tool takes no tool's name, and any tool call's end answers it.
    expect(await hook({ hook_event_name: 'Notification', notification_type: 'agent_needs_input', message: 'Which branch?' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toStrictEqual({ state: 'blocked', note: 'Which branch?' });
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'a' } })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)).toBeUndefined();

    // The turn ends in an error instead: said as failed, with how.
    expect(await hook({ hook_event_name: 'StopFailure', error: 'rate_limit' })).toBe('');
    await reads('@ann/helper    agent   failed');
    expect(await ann.run(['status'])).toContain('  @ann/helper   its last turn failed: the model\'s service is at its rate limit');
    expect(await bo.run(['send', '@ann/helper', 'still there?'])).toBe('Sent to @ann/helper. Its last turn failed, so the message waits until its owner looks in on it.');
    // A subagent still running says nothing of it; a turn that goes on after it (its own tool call shows one) has failed no more.
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'a' }, agent_id: 'a1' })).toBe('');
    expect(harnessSaid('hub', 'helper', ann.env)?.state).toBe('failed');
    expect(await hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'a' } })).toBe('');
    expect(existsSync(kept)).toBe(false);
    expect(await hook({ hook_event_name: 'StopFailure', error: 'rate_limit' })).toBe('');
    await reads('@ann/helper    agent   failed');

    // The next turn's end, or a session's start, runs konnect wake, which takes it away before it waits.
    turn = 'idle';
    const waking = ann.run(['wake'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'helper' }, hookInput: async () => '{"session_id":"one"}', waking: (end: () => void) => setTimeout(end, 1_500) });
    await reads('@ann/helper    agent   idle');
    expect(existsSync(kept)).toBe(false);
    await waking.catch(() => undefined);
    // The agent has two unread from Bo and isn't blocked: nothing of its harness needs Ann.
    expect(JSON.parse(await ann.run(['status', '--json'])).agents).toStrictEqual([]);
  } finally { await c.close(); await s.close(); }
});

test('a refusal that isn\'t an older konnect\'s (a note past the limit, say) is of that one say: the next is said in full', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });
  const file = `${ann.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`;
  let said: { state: 'blocked'; note: string } = { state: 'blocked', note: 'x'.repeat(201) };
  // How many says carried the note that is too long: the refusal is only tested once one has.
  let long = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (typeof init?.body === 'string' && init.body.includes('"name":"konjir_say_state"') && init.body.includes('x'.repeat(201))) { const r = await realFetch(input, init); long++; return r; }
    return realFetch(input, init);
  }) as typeof fetch;
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp({ team: 'hub', url: server.url, file, label: 'helper', wake: false, state: () => said, stateEveryMs: 60 }, b);
  const c = new Client({ name: 'harness-stand-in', version: '0' });
  await c.connect(a);
  try {
    for (let i = 0; i < 100 && long < 2; i++) await new Promise((r) => setTimeout(r, 50));
    expect(long).toBeGreaterThanOrEqual(2);
    expect(await ann.run(['agent', 'list'])).not.toMatch(/^helper\s+(blocked|working)/m);
    said = { state: 'blocked', note: 'Claude needs your permission to use Bash' };
    for (let i = 0; i < 100 && !/^helper\s+blocked/m.test(await ann.run(['agent', 'list'])); i++) await new Promise((r) => setTimeout(r, 50));
    expect(await ann.run(['status'])).toContain('waiting on you in its harness: Claude needs your permission to use Bash');
  } finally { await c.close(); await s.close(); globalThis.fetch = realFetch; }
});

test('a server older than blocked and failed refuses them: konnect then says working in their place, so the agent still reads as running', async () => {
  const { server, idp, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');
  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });
  const file = `${ann.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`;
  const helperLine = async () => (await bo.run(['team', 'list'])).split('\n').find((l) => l.startsWith('@ann/helper'));
  const reads = async (line: string) => { for (let i = 0; i < 100 && await helperLine() !== line; i++) await new Promise((r) => setTimeout(r, 50)); expect(await helperLine()).toBe(line); };
  // The older service: it knows neither state, nor a note, and refuses them as this one refuses a state it doesn't know.
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (typeof init?.body === 'string' && init.body.includes('"name":"konjir_say_state"')) {
      const state = /"state":"([a-z]+)"/.exec(init.body)?.[1] ?? '';
      asked.push(`${state}${init.body.includes('"note"') ? '+note' : ''}`);
      if (state === 'blocked' || state === 'failed') return realFetch(input, { ...init, body: init.body.replace(`"state":"${state}"`, `"state":"${state}-unknown"`) });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  try {
    let said: { state: 'blocked' | 'failed'; note?: string } = { state: 'blocked', note: 'Claude needs your permission to use Bash' };
    const [a, b] = InMemoryTransport.createLinkedPair();
    const s = await serveMcp({ team: 'hub', url: server.url, file, label: 'helper', wake: false, state: () => said, stateEveryMs: 60 }, b);
    const c = new Client({ name: 'harness-stand-in', version: '0' });
    await c.connect(a);
    try {
      await reads('@ann/helper    agent   working');
      said = { state: 'failed' };
      // Failed reads as working too: a message to it waits, and idle would promise a turn at once.
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 50));
      expect(await helperLine()).toBe('@ann/helper    agent   working');
      // Asked once what it doesn't know, with the note; from then on only what it does, and never a note.
      expect(asked[0]).toBe('blocked+note');
      expect(asked.slice(1).filter((x) => x !== 'working')).toStrictEqual([]);
    } finally { await c.close(); await s.close(); }
  } finally { globalThis.fetch = realFetch; }
});
