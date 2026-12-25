// konjir_list_replies over MCP: the messages that answer one, oldest first, paged; and has_replies,
// which the conversation's list gives a message that has some, and only then.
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

test('konjir_list_replies lists a message\'s replies, oldest first, a page at a time, and the channel\'s list says which have some', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.grant('hub', 'bo', 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const bo = await konnect.openSession('bo', { team: 'hub' });
  const mcp = await serve(konnect);
  const asked = await konnect.sendChannelMessage(ann, 'general', 'ship it?');
  const yes = await konnect.sendChannelMessage(bo, 'general', 'yes', { replyTo: asked.id });
  const go = await konnect.sendChannelMessage(bo, 'general', 'go', { replyTo: asked.id });

  const p1 = (await tool(mcp, ann, 'konjir_list_replies', { message: asked.id, limit: 1 })).ok!;
  expect(p1).toStrictEqual({ message: asked.id, replies: [yes], next: expect.any(String) });
  expect((await tool(mcp, ann, 'konjir_list_replies', { message: asked.id, limit: 1, cursor: p1.next })).ok).toStrictEqual({ message: asked.id, replies: [go], next: null });
  expect((await tool(mcp, ann, 'konjir_list_replies', { message: 'nope' })).error).toMatch(/names no message you read in team hub/);
  expect((await tool(mcp, ann, 'konjir_list_channel_messages', { channel: 'general' })).ok).toStrictEqual({ channel: 'general', messages: [go, yes, { ...asked, has_replies: true }], next: null });
});
