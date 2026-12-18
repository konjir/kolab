// konnect's store of a person's instructions, profiles and memory, over MCP (migration 0062;
// docs/plans/konnect-feature-gaps.md): the ten tools, as a person's session and their agent's call
// them; what an agent is refused, as a tool error that says why; and words that say konnect and
// "your team", never the server's name.
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const TOOLS = [
  'konjir_read_agent_config', 'konjir_list_profiles', 'konjir_set_profile', 'konjir_remove_profile', 'konjir_list_notes', 'konjir_read_note', 'konjir_write_note',
  'konjir_remove_note', 'konjir_list_config_versions', 'konjir_revert_config', 'konjir_ran_schedule',
];

async function world() {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.grant('hub', 'bo', 'admin');
  await konnect.grant('hub', 'ann-claude', 'write');
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null });
  closeAtEnd(server);
  const rpc = async (token: string, method: string, params: Record<string, unknown>) => {
    const r = await fetch(server.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
    });
    // A tool only a person can use refuses an agent before it runs (PersonOnly), with a 403.
    if (!r.ok) return { isError: true, content: [{ text: `${r.status} ${await r.text()}` }] } as { isError?: boolean; structuredContent?: unknown; content?: { text: string }[]; tools?: { name: string; description: string; inputSchema: unknown }[] };
    return (await r.json() as { result: { isError?: boolean; structuredContent?: unknown; content?: { text: string }[]; tools?: { name: string; description: string; inputSchema: unknown }[] } }).result;
  };
  const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc(token, 'tools/call', { name, arguments: args });
    return r.isError ? { error: r.content?.map((c) => c.text).join('\n') ?? '' } : r.structuredContent as Record<string, unknown>;
  };
  const open = (who: string) => konnect.openSession(who, { team: 'hub' });
  return { rpc, call, ann: await open('ann'), bo: await open('bo'), agent: await open('ann-claude') };
}

test('the tools are listed, and say konnect and your team, never kolab', async () => {
  const { rpc, ann } = await world();
  const tools = (await rpc(ann, 'tools/list', {})).tools!;
  const ours = tools.filter((t) => TOOLS.includes(t.name));
  expect(ours.map((t) => t.name).sort()).toStrictEqual([...TOOLS].sort());
  for (const t of ours) expect([t.name, /kolab/i.test(`${t.description} ${JSON.stringify(t.inputSchema)}`)]).toStrictEqual([t.name, false]);
});

test('a person and their agent read and write the person\'s own, over MCP; another person, the team\'s Admin, reads none of it', async () => {
  const { call, ann, bo, agent } = await world();
  expect(await call(agent, 'konjir_read_agent_config', { profile: 'researcher' })).toStrictEqual({ owner: 'ann', team: 'hub', kolab: 'hub', instructions: { text: '', version: 0 }, team_instructions: { text: '', version: 0 }, profile: null, notes: [] });
  expect(await call(ann, 'konjir_set_profile', { name: '', instructions: 'Be brief.' })).toMatchObject({ changed: true, profile: { name: '', instructions: 'Be brief.', version: 1, updated_by: 'ann' } });
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', purpose: 'Papers', instructions: 'Cite.', act_for: 'me', permissions: { level: 'edits' } }))
    .toMatchObject({ profile: { name: 'researcher', act_for: 'me', permissions: { level: 'edits' }, version: 1 } });
  expect(await call(agent, 'konjir_write_note', { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv.' }))
    .toMatchObject({ changed: true, note: { profile: 'researcher', name: 'sources', version: 1, updated_by: 'ann-claude' } });
  expect(await call(agent, 'konjir_set_profile', { name: 'researcher', version: 1, instructions: 'Cite, with page numbers.' })).toMatchObject({ profile: { version: 2, updated_by: 'ann-claude', act_for: 'me' } });

  expect(await call(agent, 'konjir_read_agent_config', { profile: 'researcher' })).toMatchObject({
    owner: 'ann', instructions: { text: 'Be brief.', version: 1 }, profile: { name: 'researcher', instructions: 'Cite, with page numbers.', version: 2 },
    notes: [{ profile: 'researcher', name: 'sources', summary: 'Where to look' }],
  });
  expect(await call(ann, 'konjir_list_profiles')).toMatchObject({ profiles: [{ name: 'researcher', purpose: 'Papers', instructions_chars: 24, notes: 1 }] });
  expect(await call(ann, 'konjir_list_notes', { profile: 'researcher' })).toMatchObject({ notes: [{ name: 'sources' }] });
  expect(await call(agent, 'konjir_read_note', { profile: 'researcher', name: 'sources' })).toMatchObject({ note: { text: 'arXiv.', summary: 'Where to look' } });
  expect(await call(ann, 'konjir_list_config_versions', { profile: 'researcher' })).toMatchObject({ versions: [{ version: 2, written_by: 'ann-claude', by_agent: true }, { version: 1, written_by: 'ann', by_agent: false }] });
  expect(await call(ann, 'konjir_list_config_versions', { profile: 'researcher', version: 1 })).toMatchObject({ versions: [{ content: { instructions: 'Cite.', act_for: 'me' } }] });
  expect(await call(ann, 'konjir_revert_config', { profile: 'researcher', version: 1 })).toMatchObject({ profile: { instructions: 'Cite.', version: 3, updated_by: 'ann' } });
  expect(await call(agent, 'konjir_remove_note', { profile: 'researcher', name: 'sources' })).toStrictEqual({ removed: true });
  expect(await call(ann, 'konjir_revert_config', { profile: 'researcher', note: 'sources', version: 1 })).toMatchObject({ note: { name: 'sources', version: 3 } });
  expect(await call(ann, 'konjir_remove_profile', { name: 'researcher' })).toStrictEqual({ removed: true });
  expect(await call(ann, 'konjir_list_profiles')).toStrictEqual({ profiles: [] });

  // Bo, the team's Admin, has only his own, which is nothing.
  expect(await call(bo, 'konjir_read_agent_config', { profile: 'researcher' })).toStrictEqual({ owner: 'bo', team: 'hub', kolab: 'hub', instructions: { text: '', version: 0 }, team_instructions: { text: '', version: 0 }, profile: null, notes: [] });
  expect(await call(bo, 'konjir_list_config_versions')).toStrictEqual({ versions: [] });
});

test('each verb names a layer, the base or the team\'s, or reads both merged; an agent\'s new note goes to the team\'s layer, and everywhere to the base', async () => {
  const { call, ann, agent } = await world();
  await call(ann, 'konjir_set_profile', { name: '', instructions: 'Be brief.' });
  await call(ann, 'konjir_set_profile', { name: '', instructions: 'In hub, ask Bo.', layer: 'team' });
  await call(ann, 'konjir_set_profile', { name: 'researcher', purpose: 'Papers', instructions: 'Cite.', wake_on: ['papers'] });
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', wake_on: [], layer: 'team' })).toMatchObject({ profile: { version: 1, sets: ['wake_on'] } });
  expect(await call(agent, 'konjir_write_note', { name: 'learned', summary: 's', text: 't' })).toMatchObject({ note: { from: 'hub' } });
  expect(await call(agent, 'konjir_write_note', { name: 'tone', summary: 's', text: 't', layer: 'base' })).toMatchObject({ note: { from: 'base' } });
  expect(await call(agent, 'konjir_read_agent_config', { profile: 'researcher' })).toMatchObject({
    team: 'hub', instructions: { text: 'Be brief.' }, team_instructions: { text: 'In hub, ask Bo.' },
    profile: { purpose: 'Papers', wake_on: [], version: 1, team_version: 1, from: { purpose: 'base', wake_on: 'hub' } },
    notes: [{ name: 'learned', from: 'hub' }, { name: 'tone', from: 'base' }],
  });
  expect(await call(ann, 'konjir_read_agent_config', { profile: 'researcher', layer: 'base' })).toMatchObject({ profile: { wake_on: ['papers'] }, notes: [{ name: 'tone' }] });
  expect(await call(ann, 'konjir_list_profiles', { layer: 'team' })).toMatchObject({ profiles: [{ name: 'researcher', sets: ['wake_on'] }] });
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', version: 1, layer: 'team', use_base: ['wake_on'] })).toMatchObject({ profile: { version: 2, sets: [] } });
  expect(await call(ann, 'konjir_list_config_versions', { profile: 'researcher', layer: 'team' })).toMatchObject({ versions: [{ from: 'hub', version: 2 }, { from: 'hub', version: 1 }] });
  expect(await call(ann, 'konjir_revert_config', { profile: 'researcher', version: 1, layer: 'team' })).toMatchObject({ profile: { version: 3, sets: ['wake_on'] } });
  expect(await call(ann, 'konjir_remove_note', { name: 'learned', layer: 'base' })).toStrictEqual({ removed: false });
  expect(await call(ann, 'konjir_remove_profile', { name: 'researcher', layer: 'team' })).toStrictEqual({ removed: true });
  expect(await call(ann, 'konjir_read_note', { name: 'tone', layer: 'other' })).toStrictEqual({ error: expect.any(String) });
});

test('what an agent may not do, and a stale or oversized write, come back as tool errors that say why', async () => {
  const { call, ann, agent } = await world();
  await call(ann, 'konjir_set_profile', { name: 'researcher', instructions: 'One.' });
  expect(await call(agent, 'konjir_set_profile', { name: 'researcher', version: 1, act_for: 'team' }))
    .toStrictEqual({ error: expect.stringContaining('ann-claude is an agent: only ann sets whom a profile\'s agent obeys and what it does unasked (act_for)') });
  expect(await call(agent, 'konjir_set_profile', { name: 'researcher', version: 1, permissions: { level: 'all' } })).toStrictEqual({ error: expect.stringContaining('(permissions)') });
  expect(await call(agent, 'konjir_remove_profile', { name: 'researcher' })).toStrictEqual({ error: expect.stringContaining('insufficient_scope') }); // PersonOnly
  expect(await call(agent, 'konjir_revert_config', { profile: 'researcher', version: 1 })).toStrictEqual({ error: expect.stringContaining('insufficient_scope') }); // PersonOnly
  expect(await call(agent, 'konjir_set_profile', { name: 'researcher', version: 0, instructions: 'Two.' })).toStrictEqual({ error: expect.stringContaining('profile researcher is at version 1 now, and this write read version 0') });
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', version: 1, instructions: 'x'.repeat(16_001) })).toStrictEqual({ error: expect.stringContaining('instructions is at most 16,000 characters') });
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', version: 1, act_for: 'everyone' })).toStrictEqual({ error: expect.any(String) });
  expect(await call(ann, 'konjir_read_agent_config', { profile: 'researcher' })).toMatchObject({ profile: { instructions: 'One.', act_for: null, permissions: null, version: 1 } });
});

test('a profile\'s schedules over MCP: written whole by the person or their agent, read with the profile, refused by name when malformed; and that one fired, the row\'s alone', async () => {
  const { call, ann, bo, agent } = await world();
  const morning = { name: 'morning-ci', cron: '0 9 * * 1-5', tz: 'Europe/Paris', words: 'Look at CI.' };
  const beat = { name: 'heartbeat', every: '30m', while_idle: true, words: 'Look at #ops.' };
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', instructions: 'Cite.', schedules: [morning] })).toMatchObject({ changed: true, profile: { version: 1, schedules: [morning] } });
  expect(await call(agent, 'konjir_set_profile', { name: 'researcher', version: 1, schedules: [morning, beat] })).toMatchObject({ profile: { version: 2, updated_by: 'ann-claude', schedules: [morning, beat] } });
  expect(await call(ann, 'konjir_list_profiles')).toMatchObject({ profiles: [{ name: 'researcher', schedules: 2 }] });
  const ran = await call(agent, 'konjir_ran_schedule', { profile: 'researcher', name: 'heartbeat' }) as { last_run: string };
  expect(ran).toStrictEqual({ last_run: expect.any(String) });
  expect(await call(ann, 'konjir_read_agent_config', { profile: 'researcher' })).toMatchObject({ profile: { version: 2, schedules: [morning, { ...beat, last_run: ran.last_run }] } });
  expect(await call(ann, 'konjir_list_config_versions', { profile: 'researcher' })).toMatchObject({ versions: [{ version: 2 }, { version: 1 }] });
  expect(await call(ann, 'konjir_list_config_versions', { profile: 'researcher', version: 2 })).toMatchObject({ versions: [{ content: { schedules: [morning, beat] } }] });
  // Refusals say what is wrong, and never the server's name.
  for (const [args, why] of [
    [{ name: 'researcher', version: 2, schedules: [{ name: 's', every: '1m', words: 'w' }] }, 'five minutes is the least'],
    [{ name: 'researcher', version: 2, schedules: [{ name: 's', cron: '0 25 * * *', tz: 'UTC', words: 'w' }] }, 'cron has a hour konnect can\'t read'],
    [{ name: 'researcher', version: 2, schedules: [{ name: 's', cron: '0 9 * * *', tz: 'Nowhere/None', words: 'w' }] }, 'is no time zone konnect knows'],
    [{ name: 'researcher', version: 2, schedules: [{ name: 's', every: '1h', cron: '0 9 * * *', tz: 'UTC', words: 'w' }] }, 'has one time'],
    [{ name: '', schedules: [beat] }, 'your own instructions are words alone'],
  ] as const) {
    const r = await call(ann, 'konjir_set_profile', args) as { error?: string };
    expect([why, r.error?.includes(why), /kolab/i.test(r.error ?? '')]).toStrictEqual([why, true, false]);
  }
  expect(await call(ann, 'konjir_ran_schedule', { profile: 'researcher', name: 'heartbeat' })).toStrictEqual({ error: expect.stringContaining('a schedule fires five minutes apart at least') });
  expect(await call(agent, 'konjir_ran_schedule', { profile: 'researcher', name: 'none' })).toStrictEqual({ error: expect.stringContaining('profile researcher has no schedule none') });
  // Bo, the team's Admin, reaches none of it.
  expect(await call(bo, 'konjir_ran_schedule', { profile: 'researcher', name: 'heartbeat' })).toStrictEqual({ error: expect.stringContaining('bo has no profile researcher') });
  expect(await call(bo, 'konjir_read_agent_config', { profile: 'researcher' })).toMatchObject({ profile: null });
});
