// konjir_list_activity over MCP (docs/plans/konnect-activity-grid.md): a member's Activity, a row for
// each moment they were addressed, with windows of their conversations as the lists give them.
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

test('konjir_list_activity lists rows with windows the conversation lists read on from, and marks nothing read', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.grant('hub', 'bo', 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const bo = await konnect.openSession('bo', { team: 'hub' });
  const mcp = await serve(konnect);

  await konnect.sendChannelMessage(bo, 'general', 'long before');
  await konnect.sendChannelMessage(bo, 'general', 'before');
  const first = await konnect.sendChannelMessage(bo, 'general', 'ann, a look?', { mentions: ['ann'] });
  const second = await konnect.sendChannelMessage(bo, 'general', 'ann, and this', { mentions: ['ann'] });
  const dm = await konnect.sendMessage(bo, 'ann', 'lunch?');

  const r = (await tool(mcp, ann, 'konjir_list_activity', { context: { newer: 2, older: 1 } })).ok!;
  expect(r).toMatchObject({
    next: null,
    rows: [
      { id: dm.id, kind: 'turn', conversation: { kind: 'dm', with: 'bo' }, anchor: dm.id, marked: [dm.id], by: 'bo', message: { id: dm.id, to: 'ann', read_at: null }, window: { messages: [{ id: dm.id }], next: null, newer: null } },
      { id: first.id, kind: 'mention', conversation: { kind: 'channel', name: 'general' }, marked: [first.id, second.id], by: 'bo', message: first, window: { messages: [second, first, { message: 'before' }], next: expect.any(String), newer: null } },
    ],
  });
  const window = (r.rows as { window: { next: string } }[])[1].window;
  // The window's next is konjir_list_channel_messages's.
  expect((await tool(mcp, ann, 'konjir_list_channel_messages', { channel: 'general', cursor: window.next })).ok).toMatchObject({ messages: [{ message: 'long before' }], next: null });
  // Without context, no window; in pages of one.
  const p1 = (await tool(mcp, ann, 'konjir_list_activity', { limit: 1 })).ok!;
  expect(p1).toMatchObject({ rows: [{ id: dm.id }], next: expect.any(String) });
  expect((p1.rows as object[])[0]).not.toHaveProperty('window');
  expect((await tool(mcp, ann, 'konjir_list_activity', { limit: 1, cursor: p1.next })).ok).toMatchObject({ rows: [{ id: first.id }], next: null });
  expect((await tool(mcp, ann, 'konjir_list_activity', { context: { older: 13 } })).error).toMatch(/context.older is a whole number from 0 to 12/);
  // Nothing moved.
  expect((await konnect.channelsPage(ann)).items.find((c) => c.channel === 'general')).toMatchObject({ unread: 4, mentions: 2 });
  expect((await konnect.conversationsPage(ann)).items.map((c) => [c.with, c.unread])).toStrictEqual([['bo', 1]]);
});
