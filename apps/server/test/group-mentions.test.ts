// Group mentions over MCP (docs/plans/konnect-group-mentions.md): konjir_send_channel_message from
// a person turns @agents, @humans, @mine and @theirs into mentions of the agents, people, own
// agents or others' agents of the team, from the words or from mentions; from an agent they stay
// words. The tool says so.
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

async function rpc(mcp: string, token: string, method: string, params: Record<string, unknown>, name?: string) {
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
  });
  const text = await res.text();
  return JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result?: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown>; tools?: { name: string; description: string; inputSchema: { properties: Record<string, { description?: string }> } }[] }; error?: { message: string } };
}

const send = async (mcp: string, token: string, args: Record<string, unknown>) =>
  ((await rpc(mcp, token, 'tools/call', { name: 'konjir_send_channel_message', arguments: args }, 'konjir_send_channel_message')).result!.structuredContent!.sent as { mentions: string[] }).mentions;

test('konjir_send_channel_message: a person\'s @agents, @humans, @mine and @theirs mention their group but the sender; an agent\'s are words; the tool says so', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.addActor('bo-claude', { owner: 'bo' });
  await konnect.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'ann-claude', 'bo-claude']) await konnect.grant('hub', id, 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const agent = await konnect.openSession('ann-claude', { team: 'hub' });
  const mcp = await serve(konnect);

  expect(await send(mcp, ann, { channel: 'general', message: '@agents and @humans, the release is out' })).toStrictEqual(['ann-claude', 'bo', 'bo-claude', 'cy']);
  expect(await send(mcp, ann, { channel: 'general', message: '@mine and @theirs, the release is out' })).toStrictEqual(['ann-claude', 'bo-claude']);
  expect(await send(mcp, ann, { channel: 'general', message: 'the release is out', mentions: ['humans'] })).toStrictEqual(['bo', 'cy']);
  expect(await send(mcp, ann, { channel: 'general', message: 'the release is out', mentions: ['@mine'] })).toStrictEqual(['ann-claude']);
  expect(await send(mcp, agent, { channel: 'general', message: '@agents and @humans', mentions: ['agents'] })).toStrictEqual([]);
  expect(await send(mcp, agent, { channel: 'general', message: '@mine and @theirs', mentions: ['mine', 'theirs'] })).toStrictEqual([]);

  const tools = (await rpc(mcp, agent, 'tools/list', {})).result!.tools!;
  const tool = tools.find((t) => t.name === 'konjir_send_channel_message')!;
  expect(tool.description).toMatch(/A person's @agents, @humans, @mine, @theirs: agents, people, own agents, others' agents; an agent's are words/);
  expect(tool.inputSchema.properties.mentions!.description).toMatch(/From a person: @agents, @humans, @mine, @theirs/);
});
