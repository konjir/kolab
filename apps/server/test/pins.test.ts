// Pins over MCP (docs/plans/konnect-pins.md; apps/server/src/pins): the four tools' answers and
// refusals, the conversation's people told of a change (and not its agents), and the audit log.
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import * as pinsFolder from '../src/pins/index.js';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

async function tool(mcp: string, token: string, name: string, args: Record<string, unknown> = {}): Promise<{ ok?: Record<string, any>; error?: string }> {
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

async function world() {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.createTeam('other', { owner: 'cy' });
  for (const id of ['bo', 'ann-claude']) await konnect.grant('hub', id, 'write');
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, artifactStore: null });
  closeAtEnd(server);
  return {
    konnect, mcp: server.url,
    ann: await konnect.openSession('ann', { team: 'hub' }),
    bo: await konnect.openSession('bo', { team: 'hub' }),
    agent: await konnect.openSession('ann-claude', { team: 'hub' }),
    cy: await konnect.openSession('cy', { team: 'other' }),
  };
}

const told = (konnect: Konnect) => {
  const actors: string[] = [];
  konnect.onEvent((e) => { if ('inbox' in e) actors.push(e.actor); });
  return actors;
};

test('a message is pinned, listed, changed and unpinned over MCP; the channel\'s people are told, its agents aren\'t, and nothing is posted', async () => {
  const { konnect, mcp, ann, bo, agent } = await world();
  const m = await konnect.sendChannelMessage(bo, 'general', 'deploy: make ship, then watch the dashboard');
  const heard = told(konnect);

  const pinned = await tool(mcp, agent, 'konjir_pin_message', { message: m.id, to: '#general', label: 'Deploy runbook' });
  expect(pinned.ok).toMatchObject({ conversation: '#general', message_id: m.id, label: 'Deploy runbook', pinned_by: 'ann-claude', message: { id: m.id, from: 'bo', message: m.message, channel: 'general' } });
  expect(heard.sort()).toStrictEqual(['ann', 'bo']);

  const listed = await tool(mcp, bo, 'konjir_list_pins', { to: '#general' });
  expect(listed.ok).toMatchObject({ team: 'hub', conversation: '#general', to: '#general', can_pin: true, max: 50 });
  expect(listed.ok!.pins.map((p: { label: string }) => p.label)).toStrictEqual(['Deploy runbook']);
  const version = await tool(mcp, agent, 'konjir_list_pins', { to: '#general', version_only: true });
  expect(version.ok).toStrictEqual({ team: 'hub', kolab: 'hub', conversation: '#general', version: listed.ok!.version, count: 1 });

  const changed = await tool(mcp, ann, 'konjir_change_pin', { message: m.id, label: null });
  expect(changed.ok).toMatchObject({ label: null, changed_by: 'ann' });
  expect(changed.ok).not.toHaveProperty('until');
  expect((await tool(mcp, ann, 'konjir_list_pins', { to: '#general', version_only: true })).ok!.version).not.toBe(listed.ok!.version);

  expect((await tool(mcp, bo, 'konjir_unpin_message', { message: m.id })).ok).toStrictEqual({ unpinned: m.id, conversation: '#general', label: null, pinned_by: 'ann-claude' });
  expect((await tool(mcp, bo, 'konjir_list_pins', { to: '#general' })).ok!.pins).toStrictEqual([]);
  // Nothing was posted; the audit log says who did what.
  expect((await konnect.channelMessagesPage(ann, 'general')).items.map((x) => x.id)).toStrictEqual([m.id]);
  expect((await konnect.db.query(`select action, done_by from audit_event where action like 'pin.%' order by id`)).rows)
    .toStrictEqual([{ action: 'pin.added', done_by: 'ann-claude' }, { action: 'pin.changed', done_by: 'ann' }, { action: 'pin.removed', done_by: 'bo' }]);
});

test('the tools\' refusals say why and what to do', async () => {
  const { konnect, mcp, ann, bo, cy } = await world();
  const m = await konnect.sendChannelMessage(bo, 'general', 'hello');
  await konnect.makeChannel(bo, 'ops');
  expect((await tool(mcp, bo, 'konjir_pin_message', { message: m.id })).ok).toBeDefined();
  expect((await tool(mcp, ann, 'konjir_pin_message', { message: m.id })).error).toMatch(/^PinError: message \S+ is pinned already in #general: change its label instead\. Nothing was written: konjir_change_pin changes its label\./);
  expect((await tool(mcp, bo, 'konjir_pin_message', { message: (await konnect.sendChannelMessage(bo, 'general', 'b')).id, to: '#ops' })).error).toMatch(/^PinError: message \S+ is in #general, not #ops/);
  expect((await tool(mcp, bo, 'konjir_pin_message', { message: '01KZZZZZZZZZZZZZZZZZZZZZZZ' })).error).toMatch(/^PinError: team hub has no message \S+ you can read\. konjir_list_pins/);
  expect((await tool(mcp, cy, 'konjir_unpin_message', { message: m.id })).error).toMatch(/^PinError: message \S+ isn't pinned in a conversation you can read/);
  expect((await tool(mcp, bo, 'konjir_change_pin', { message: m.id, label: 'x'.repeat(81) })).error).toMatch(/^PinError: a label is at most 80 characters, and this one is 81\. Nothing was written/);
  expect((await tool(mcp, bo, 'konjir_change_pin', { message: m.id, until: 'tuesday' })).error).toMatch(/unknown argument until/);
  expect((await tool(mcp, bo, 'konjir_change_pin', { message: m.id })).error).toMatch(/label/);
  expect((await tool(mcp, bo, 'konjir_list_pins', { to: '#nowhere' })).error).toMatch(/nowhere/);
  expect((await tool(mcp, bo, 'konjir_pin_message', { message: m.id, colour: 'red' })).error).toMatch(/unknown argument colour/);
  expect((await tool(mcp, 'admin-token', 'konjir_list_pins', { to: '#general' })).error).toMatch(/pins need a session of your own/);
});

test('a direct conversation\'s pins: its two people and an agent\'s owner are told; the owner reads them and can\'t change them', async () => {
  const { konnect, mcp, ann, bo, agent } = await world();
  const m = await konnect.sendMessage(agent, 'bo', 'the build log is in #ops');
  const heard = told(konnect);
  expect((await tool(mcp, bo, 'konjir_pin_message', { message: m.id, label: 'Build log' })).ok).toMatchObject({ conversation: '@ann-claude', message: { from: 'ann-claude', to: 'bo' } });
  expect(heard.sort()).toStrictEqual(['ann', 'bo']);
  expect((await tool(mcp, agent, 'konjir_list_pins', { to: 'bo' })).ok!.pins.map((p: { label: string }) => p.label)).toStrictEqual(['Build log']);
  expect((await tool(mcp, ann, 'konjir_unpin_message', { message: m.id })).error).toMatch(/^PinError: you can't send in @ann-claude and @bo, so you can't unpin there\. Do not retry unchanged/);
});

test('a pin has no end date: neither tool takes until, konjir_change_pin changes a label alone, and nothing sweeps pins', async () => {
  const { mcp, ann } = await world();
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${ann}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/list' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }),
  });
  const text = await res.text();
  const tools = (JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result: { tools: { name: string; description: string; inputSchema: { properties: Record<string, unknown>; required?: string[] } }[] } }).result.tools;
  const pin = tools.find((t) => t.name === 'konjir_pin_message')!;
  const change = tools.find((t) => t.name === 'konjir_change_pin')!;
  expect(Object.keys(pin.inputSchema.properties).sort()).toStrictEqual(['label', 'message', 'to']);
  expect(Object.keys(change.inputSchema.properties).sort()).toStrictEqual(['label', 'message']);
  expect(change.inputSchema.required?.sort()).toStrictEqual(['label', 'message']);
  for (const t of [pin, change, tools.find((x) => x.name === 'konjir_list_pins')!]) expect(t.description).not.toMatch(/until=|end date|when it ends/);
  expect(Object.keys(pinsFolder)).not.toContain('startPinSweep');
});
