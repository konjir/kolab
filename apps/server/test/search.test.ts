// Searching messages over MCP (migration 0064; docs/plans/konnect-links-search-layers.md, "Search"):
// konjir_search_messages finds what the caller can read, by its words, with where each was said and
// its excerpt; and the conversation lists open at a result's message (around), paging both ways.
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
  const body = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result?: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> }; error?: { message: string } };
  if (body.error) return { error: body.error.message };
  return body.result!.isError ? { error: body.result!.content[0].text } : { ok: body.result!.structuredContent };
}

test('konjir_search_messages finds what the caller reads, with where it was said and its excerpt; in narrows it; a blank query is refused; and a list opens at a result', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'ann-claude']) await konnect.grant('hub', id, 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const bo = await konnect.openSession('bo', { team: 'hub' });
  const agent = await konnect.openSession('ann-claude', { team: 'hub' });
  const mcp = await serve(konnect);

  const said = await konnect.sendChannelMessage(bo, 'general', 'The deploy failed');
  await konnect.sendChannelMessage(bo, 'general', 'Lunch?');
  const dm = await konnect.sendMessage(agent, 'bo', 'I will deploy after lunch');
  await konnect.sendMessage(bo, 'cy', 'deploy between us');

  const r = await tool(mcp, ann, 'konjir_search_messages', { query: 'depl' });
  expect(r.ok).toStrictEqual({
    query: 'depl',
    results: [
      { ...dm, read_at: null, readable_by: ['ann'], conversation: { kind: 'dm', name: 'bo', as: 'ann-claude' }, excerpt: 'I will deploy after lunch', marks: [[7, 13]] },
      { ...said, conversation: { kind: 'channel', name: 'general' }, excerpt: 'The deploy failed', marks: [[4, 10]] },
    ],
    next: null,
  });
  expect((await tool(mcp, ann, 'konjir_search_messages', { query: 'deploy', in: '#general', limit: 1 })).ok).toMatchObject({ results: [{ id: said.id }], next: null });
  expect((await tool(mcp, ann, 'konjir_search_messages', { query: '  ' })).error).toMatch(/give query: the words to search for/);
  expect((await tool(mcp, ann, 'konjir_search_messages', { query: 'deploy', in: 'general' })).error).toMatch(/in is #<channel> or @<member>/);

  // Opened at a result: the channel around it, and the agent's conversation, with cursors both ways.
  expect((await tool(mcp, ann, 'konjir_list_channel_messages', { channel: 'general', around: said.id, limit: 1 })).ok)
    .toMatchObject({ channel: 'general', messages: [{ id: said.id }], next: null, newer: expect.any(String) });
  expect((await tool(mcp, ann, 'konjir_list_agent_messages', { agent: 'claude', with: 'bo', around: dm.id })).ok)
    .toMatchObject({ agent: 'ann-claude', with: 'bo', messages: [{ id: dm.id }], next: null, newer: null });
  expect((await tool(mcp, bo, 'konjir_list_messages', { with: 'ann/claude', around: dm.id })).ok).toMatchObject({ messages: [{ id: dm.id }], next: null, newer: null });
  // Without around, as before: no newer.
  expect(Object.keys((await tool(mcp, ann, 'konjir_list_channel_messages', { channel: 'general' })).ok!).sort()).toStrictEqual(['channel', 'messages', 'next']);
});

test('tools/list has no konjir_list_mentions: Activity lists what it listed (konjir_list_activity), and calling it is refused', async () => {
  const konnect = await openKonnect();
  await konnect.addActor('ann');
  await konnect.createTeam('hub', { owner: 'ann' });
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const mcp = await serve(konnect);
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${ann}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/list' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }),
  });
  const text = await res.text();
  const names = (JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
  expect(names).toContain('konjir_list_activity');
  expect(names).not.toContain('konjir_list_mentions');
  expect((await tool(mcp, ann, 'konjir_list_mentions')).ok).toBeUndefined();
});
