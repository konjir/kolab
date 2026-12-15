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

test('konjir_list_mentions lists what mentions the caller, newest first, read or not: channel messages that mention them, every channel, and direct messages to them; in pages', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await konnect.addActor(id);
  await konnect.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy']) await konnect.grant('hub', id, 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const bo = await konnect.openSession('bo', { team: 'hub' });
  const cy = await konnect.openSession('cy', { team: 'hub' });
  const mcp = await serve(konnect);
  await konnect.makeChannel(bo, 'ops');

  const first = await konnect.sendChannelMessage(bo, 'general', 'Ann, a look?', { mentions: ['ann'] });
  await konnect.sendChannelMessage(bo, 'general', 'Cy only', { mentions: ['cy'] });
  await konnect.sendChannelMessage(bo, 'general', 'Nobody');
  await konnect.markChannelRead(ann, 'general', first.id);
  const dmRead = await konnect.sendMessage(cy, 'ann', 'Read this one');
  await konnect.markMessagesRead(ann, 'cy', dmRead.id);
  const second = await konnect.sendChannelMessage(bo, 'ops', 'Ann and Cy', { mentions: ['ann', 'cy'] });
  await konnect.sendMessage(ann, 'bo', 'From Ann: not hers to be told of');
  await konnect.sendMessage(bo, 'cy', 'Between Bo and Cy');
  const dm = await konnect.sendMessage(bo, 'ann', 'Ann, lunch?');

  const all = (await tool(mcp, ann, 'konjir_list_mentions')).ok!;
  expect(all).toMatchObject({ next: null });
  expect((all.mentions as { kind: string; id: string; unread: boolean }[]).map((m) => [m.kind, m.id, m.unread])).toStrictEqual([
    ['dm', dm.id, true], ['channel', second.id, true], ['dm', dmRead.id, false], ['channel', first.id, false],
  ]);
  expect((all.mentions as unknown[])[1]).toStrictEqual({ kind: 'channel', ...second, unread: true });
  expect((all.mentions as unknown[])[0]).toMatchObject({ kind: 'dm', id: dm.id, from: 'bo', to: 'ann', message: 'Ann, lunch?', read_at: null, unread: true });
  // In pages, across both kinds.
  const seen: string[] = [];
  let cursor: unknown;
  do {
    const p = (await tool(mcp, ann, 'konjir_list_mentions', { limit: 1, ...(cursor ? { cursor } : {}) })).ok!;
    seen.push(...(p.mentions as { id: string }[]).map((m) => m.id));
    cursor = p.next;
  } while (cursor);
  expect(seen).toStrictEqual([dm.id, second.id, dmRead.id, first.id]);
  // Nothing moved: the DM to Ann and ops's mention still unread.
  expect(((await tool(mcp, ann, 'konjir_list_mentions')).ok!.mentions as { unread: boolean }[]).map((m) => m.unread)).toStrictEqual([true, true, false, false]);
  expect((await tool(mcp, bo, 'konjir_list_mentions')).ok).toMatchObject({ mentions: [{ kind: 'dm', message: 'From Ann: not hers to be told of' }], next: null });
  expect((await tool(mcp, ann, 'konjir_list_mentions', { cursor: 'nope' })).error).toMatch(/invalid cursor/);
});
