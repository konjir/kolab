// A person reads their own agents' messages over MCP (Lee, 2026-11-22, PR #211): the four tools,
// the agent's state from what it said (konjir_say_state) feeding not_running_with_unread, the
// disclosure on the DM tools (readable_by, owner_reads), and the per-agent push prefs.
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

async function serve(konnect: Konnect) {
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  return server.url;
}

/** A tool's structured result, or its error's text. */
async function tool(mcp: string, token: string, name: string, args: Record<string, unknown> = {}): Promise<{ ok?: Record<string, unknown>; error?: string }> {
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': name },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: META } }),
  });
  const text = await res.text();
  if (!res.ok) return { error: `${res.status} ${text}` };
  const body = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result?: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> }; error?: { message: string } };
  if (body.error) return { error: body.error.message };
  return body.result!.isError ? { error: body.result!.content[0].text } : { ok: body.result!.structuredContent };
}

test('the owner reads their agent over MCP: its conversations, its messages, the activity and its status, with state from what it said; an agent and another person are refused; the DM tools say who else reads', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'ann-claude']) await konnect.grant('hub', id, 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const bo = await konnect.openSession('bo', { team: 'hub' });
  const agent = await konnect.openSession('ann-claude', { team: 'hub' });
  const mcp = await serve(konnect);

  // Bo writes to Ann's agent; the send says Ann reads it, and so does the members list.
  const sent = await tool(mcp, bo, 'konjir_send_message', { to: 'ann-claude', message: 'can you take the importer?' });
  expect(sent.ok!.sent).toMatchObject({ to: 'ann-claude', readable_by: ['ann'] });
  const members = (await tool(mcp, bo, 'konjir_list_members')).ok!.members as { actor: string; owner_reads?: true }[];
  expect(members.find((m) => m.actor === 'ann-claude')).toMatchObject({ owner_reads: true });
  expect((await tool(mcp, bo, 'konjir_list_messages', { with: 'ann/claude' })).ok!.messages).toMatchObject([{ readable_by: ['ann'] }]);
  expect((await tool(mcp, bo, 'konjir_list_conversations')).ok!.conversations).toMatchObject([{ with: 'ann-claude', readable_by: ['ann'] }]);

  expect((await tool(mcp, ann, 'konjir_list_agent_conversations', { agent: 'claude' })).ok).toMatchObject({ agent: 'ann-claude', conversations: [{ with: 'bo', unread: 1, readable_by: ['ann'] }], next: null });
  expect((await tool(mcp, ann, 'konjir_list_agent_messages', { agent: 'ann/claude', with: 'bo' })).ok).toMatchObject({ agent: 'ann-claude', with: 'bo', messages: [{ message: 'can you take the importer?', read_at: null }], next: null });
  expect((await tool(mcp, ann, 'konjir_agent_activity')).ok).toMatchObject({ items: [{ kind: 'dm', agent: 'ann-claude', from: 'bo', to: 'ann-claude' }], next: null });

  // Nothing runs as it (it said nothing, and no stream of it listens): it has unread, so it needs Ann.
  const status = async () => ((await tool(mcp, ann, 'konjir_list_my_agents_status')).ok!.agents as { state: string | null; needs_you: { not_running_with_unread: number } }[])[0];
  expect(await status()).toMatchObject({ agent: 'ann-claude', label: 'claude', state: null, here: true, unread: 1, needs_you: { mentioned_unread: 0, capped: 0, not_running_with_unread: 1 } });
  expect(await status()).toMatchObject({ profile: null, runs: null });
  // Once it says it is idle, it runs; with its first state it says what it started with, for Ann alone.
  const runs = { profile: 'researcher', profile_version: 4, harness: 'opencode', harness_version: '2.6.3', level: 'edits', machine: 'build-box', konnect: '0.12.0' };
  expect((await tool(mcp, agent, 'konjir_say_state', { state: 'idle', runs })).error).toBeUndefined();
  expect(await status()).toMatchObject({ state: 'idle', note: null, runs, needs_you: { not_running_with_unread: 0, blocked: 0, failed: 0 } });
  expect(JSON.stringify((await tool(mcp, bo, 'konjir_list_members')).ok)).not.toContain('build-box');
  expect((await tool(mcp, agent, 'konjir_say_state', { state: 'idle', runs: { level: 'tools' } })).error).toMatch(/level/);
  expect((await tool(mcp, agent, 'konjir_say_state', { state: 'idle', runs: { colour: 'red' } })).error).toBeDefined();
  // Ann chooses the profile it runs with from its next start; an agent chooses none.
  await konnect.setProfile(ann, 'researcher', { instructions: 'Cite.' });
  expect((await tool(mcp, ann, 'konjir_set_agent_profile', { agent: 'claude', profile: 'researcher' })).ok).toStrictEqual({ agent: 'claude', profile: 'researcher', changed: true });
  expect((await tool(mcp, agent, 'konjir_set_agent_profile', { agent: 'claude', profile: '' })).error).toMatch(/^403 .*insufficient_scope/);
  expect((await tool(mcp, agent, 'konjir_read_agent_config', { agent: 'claude' })).ok).toMatchObject({ agent: { name: 'claude', profile: 'researcher' }, profile: { name: 'researcher' } });
  // Copying from another team is the person's own: an agent is refused before the engine is asked.
  expect((await tool(mcp, agent, 'konjir_copy_agent_config', { from: 'other', profile: 'researcher' })).error).toMatch(/^403 .*insufficient_scope/);
  expect((await tool(mcp, ann, 'konjir_copy_agent_config', { from: 'nowhere' })).error).toMatch(/you aren't a member of a team nowhere/);
  // Its turn stops at a question for Ann: counted for her, with what its harness said. Bo's list shows the state, never the note.
  expect((await tool(mcp, agent, 'konjir_say_state', { state: 'blocked', note: 'Claude needs your permission to use Bash' })).error).toBeUndefined();
  expect(await status()).toMatchObject({ state: 'blocked', note: 'Claude needs your permission to use Bash', profile: 'researcher', runs, needs_you: { not_running_with_unread: 0, blocked: 1, failed: 0 } });
  const seenByBo = JSON.stringify((await tool(mcp, bo, 'konjir_list_members')).ok);
  expect(seenByBo).toContain('"state":"blocked"');
  expect(seenByBo).not.toContain('permission');
  expect((await tool(mcp, agent, 'konjir_say_state', { state: 'failed' })).error).toBeUndefined();
  expect(await status()).toMatchObject({ state: 'failed', note: null, needs_you: { blocked: 0, failed: 1 } });
  expect((await tool(mcp, agent, 'konjir_say_state', { state: 'idle' })).error).toBeUndefined();
  expect(await status()).toMatchObject({ state: 'idle', note: null, needs_you: { blocked: 0, failed: 0 } });
  // Reading left it unread.
  expect((await tool(mcp, agent, 'konjir_read_messages')).ok!.messages).toMatchObject([{ from: 'bo', readable_by: ['ann'] }]);

  for (const [who, token, name, args] of [
    ['agent', agent, 'konjir_list_agent_conversations', { agent: 'ann/claude' }], ['agent', agent, 'konjir_list_my_agents_status', {}],
    ['bo', bo, 'konjir_list_agent_messages', { agent: 'ann/claude', with: 'bo' }], ['bo', bo, 'konjir_agent_activity', { agent: 'ann/claude' }],
  ] as const) {
    // An agent's is refused before the tool runs (PersonOnly); another person's by the engine.
    expect([who, name, (await tool(mcp, token, name, args)).error]).toStrictEqual([who, name, expect.stringMatching(who === 'agent' ? /^403 .*insufficient_scope.*person/ : /names no agent of yours/)]);
  }
  // Bo's own status lists no agent.
  expect((await tool(mcp, bo, 'konjir_list_my_agents_status')).ok).toStrictEqual({ team: 'hub', kolab: 'hub', agents: [] });
});
