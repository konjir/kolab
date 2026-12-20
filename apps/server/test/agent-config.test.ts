// konnect's store of a person's instructions, profiles and memory, over MCP (migrations 0062 and
// 0081; docs/plans/konnect-agent-config.md): the tools, as a person's session and their agent's call
// them; what an agent is refused, as a tool error that says why; and words that say konnect and
// "your team", never the server's name.
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const TOOLS = [
  'konjir_read_agent_config', 'konjir_list_profiles', 'konjir_set_profile', 'konjir_remove_profile', 'konjir_list_notes', 'konjir_read_note', 'konjir_write_note',
  'konjir_remove_note', 'konjir_list_config_versions', 'konjir_revert_config', 'konjir_ran_schedule', 'konjir_set_agent_profile', 'konjir_copy_agent_config',
  'konjir_set_team_guidance',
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
  expect(await call(agent, 'konjir_read_agent_config', { profile: 'researcher' })).toStrictEqual({ owner: 'ann', team: 'hub', kolab: 'hub', instructions: { text: '', version: 0 }, profile: null, notes: [], guidance: { text: '', version: 0, set_by: null, set_at: null } });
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
  expect(await call(bo, 'konjir_read_agent_config', { profile: 'researcher' })).toStrictEqual({ owner: 'bo', team: 'hub', kolab: 'hub', instructions: { text: '', version: 0 }, profile: null, notes: [], guidance: { text: '', version: 0, set_by: null, set_at: null } });
  expect(await call(bo, 'konjir_list_config_versions')).toStrictEqual({ versions: [] });
});

test('what installed konnect releases send for layers is read as this team, and what there is no longer is refused, saying why', async () => {
  const { call, ann, agent } = await world();
  // layer, base or team, or none: the same one copy, in this team.
  await call(ann, 'konjir_set_profile', { name: '', instructions: 'Be brief.', layer: 'base' });
  await call(ann, 'konjir_set_profile', { name: 'researcher', purpose: 'Papers', wake_on: ['papers'] });
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', version: 1, wake_on: [], layer: 'team' })).toMatchObject({ profile: { version: 2, wake_on: [] } });
  expect(await call(agent, 'konjir_write_note', { name: 'learned', summary: 's', text: 't', layer: 'base' })).toMatchObject({ note: { version: 1 } });
  expect(await call(agent, 'konjir_write_note', { name: 'learned', summary: 's', text: 'again', version: 1, layer: 'team' })).toMatchObject({ note: { version: 2 } });
  const config = await call(agent, 'konjir_read_agent_config', { profile: 'researcher', layer: 'team' });
  expect(config).toMatchObject({ team: 'hub', instructions: { text: 'Be brief.', version: 1 }, profile: { purpose: 'Papers', wake_on: [], version: 2 }, notes: [{ name: 'learned', version: 2 }] });
  // Neither from nor team_instructions is sent, so an installed konnect reads it as from before layers.
  expect(Object.keys(config)).not.toContain('team_instructions');
  expect(Object.keys((config as { profile: object }).profile)).not.toContain('from');
  expect(await call(ann, 'konjir_list_profiles', { layer: 'base' })).toMatchObject({ profiles: [{ name: 'researcher' }] });
  expect(await call(ann, 'konjir_list_config_versions', { profile: 'researcher', layer: 'team' })).toMatchObject({ versions: [{ version: 2 }, { version: 1 }] });
  expect(await call(ann, 'konjir_read_note', { name: 'learned', layer: 'base' })).toMatchObject({ note: { text: 'again' } });
  expect(await call(ann, 'konjir_read_note', { name: 'learned', layer: 'other' })).toStrictEqual({ error: expect.any(String) });

  // What there is no longer.
  expect(await call(ann, 'konjir_set_profile', { name: 'researcher', version: 2, layer: 'team', use_base: ['wake_on'] }))
    .toStrictEqual({ error: expect.stringContaining('there is one copy now: set the field to what you want') });
  // konnect instructions --here read no team_instructions, so its write names no version.
  expect(await call(ann, 'konjir_set_profile', { name: '', instructions: 'In hub, ask Bo.', layer: 'team' }))
    .toStrictEqual({ error: expect.stringContaining('there is one copy of your instructions now: run it without --here') });
  for (const permissions of [{ level: 'tools', allow: ['Bash(git log:*)'] }, { level: 'all', allow: ['WebFetch'] }]) {
    expect(await call(ann, 'konjir_set_profile', { name: 'researcher', version: 2, permissions })).toStrictEqual({ error: expect.stringContaining('the levels are ask, edits and all') });
  }
  expect(await call(ann, 'konjir_remove_note', { name: 'learned', layer: 'team' })).toStrictEqual({ removed: true });
  expect(await call(ann, 'konjir_remove_profile', { name: 'researcher', layer: 'base' })).toStrictEqual({ removed: true });
});

test('what an agent may not do, and a stale or oversized write, come back as tool errors that say why', async () => {
  const { call, ann, agent } = await world();
  await call(ann, 'konjir_set_profile', { name: 'researcher', instructions: 'One.' });
  expect(await call(agent, 'konjir_set_profile', { name: 'researcher', version: 1, act_for: 'team' }))
    .toStrictEqual({ error: expect.stringContaining('ann-claude is an agent: only ann sets whom a profile\'s agent obeys, what it does unasked, and its MCP servers and models (act_for)') });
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

test('konjir_set_team_guidance is listed for a person and not for an agent: the team\'s owner writes the guidance every member and agent reads; a member, an agent and a stale version are refused, each saying why', async () => {
  const { rpc, call, ann, bo, agent } = await world();
  const names = async (token: string) => (await rpc(token, 'tools/list', {})).tools!.map((t) => t.name);
  // A person's tool (PersonOnly): on each person's list, the owner's and a member's, and on no agent's.
  expect((await names(ann)).includes('konjir_set_team_guidance')).toBe(true);
  expect((await names(bo)).includes('konjir_set_team_guidance')).toBe(true);
  expect((await names(agent)).includes('konjir_set_team_guidance')).toBe(false);
  expect((await names(agent)).includes('konjir_read_agent_config')).toBe(true);

  // The owner writes it; the answer is what a read then gives everyone.
  const wrote = await call(ann, 'konjir_set_team_guidance', { text: 'Open a pull request for every change.' });
  expect(wrote).toStrictEqual({ team: 'hub', kolab: 'hub', changed: true, guidance: { text: 'Open a pull request for every change.', version: 1, set_by: 'ann', set_at: expect.any(String) } });
  for (const who of [ann, bo, agent]) expect((await call(who, 'konjir_read_agent_config') as { guidance: unknown }).guidance).toStrictEqual((wrote as { guidance: unknown }).guidance);

  // An agent is refused before the tool runs, the owner's own too; a member, the team's Admin, by konnect.
  expect((await call(agent, 'konjir_set_team_guidance', { text: 'Mine.', version: 1 })).error).toMatch(/^403 .*insufficient_scope/);
  expect(await call(bo, 'konjir_set_team_guidance', { text: 'Mine.', version: 1 })).toStrictEqual({ error: expect.stringContaining('bo does not own team hub: only its owner writes its guidance') });
  // A stale version, and none, in the words a stale profile's write is refused in.
  expect(await call(ann, 'konjir_set_team_guidance', { text: 'Two.', version: 0 })).toStrictEqual({ error: expect.stringContaining('the guidance of hub is at version 1 now, and this write read version 0: read it again, then write what you mean over what is there') });
  expect(await call(ann, 'konjir_set_team_guidance', { text: 'Two.' })).toStrictEqual({ error: expect.stringContaining('the guidance of hub is at version 1: name the version you read') });
  expect(await call(ann, 'konjir_set_team_guidance', { text: 'x'.repeat(16_001), version: 1 })).toStrictEqual({ error: expect.stringContaining('guidance is at most 16,000 characters') });
  expect(await call(ann, 'konjir_set_team_guidance', { version: 1 })).toStrictEqual({ error: expect.any(String) });
  // Empty text clears it.
  expect(await call(ann, 'konjir_set_team_guidance', { text: '', version: 1 })).toMatchObject({ changed: true, guidance: { text: '', version: 2, set_by: 'ann' } });
  expect((await call(agent, 'konjir_read_agent_config') as { guidance: unknown }).guidance).toMatchObject({ text: '', version: 2 });
});
