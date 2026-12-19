// Deleting a channel and clearing a conversation over MCP (migration 0076;
// docs/plans/konnect-channel-and-chat-removal.md): a person's tools, an agent refused; what a
// deletion takes, counted by the modules' hooks; references to its artifacts and files read gone,
// then restored; Delete now purges the modules' rows and queues their bytes; the sweep's own.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { FolderStore } from '@konjir/blob-store';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

async function serve(konnect: Konnect) {
  const root = mkdtempSync(join(tmpdir(), 'channel-removal-'));
  roots.push(root);
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, artifactStore: new FolderStore(root) });
  closeAtEnd(server);
  return { mcp: server.url, base: new URL(server.url).origin };
}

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
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'ann-claude']) await konnect.grant('hub', id, 'write');
  return {
    konnect,
    ann: await konnect.openSession('ann', { team: 'hub' }),
    bo: await konnect.openSession('bo', { team: 'hub' }),
    agent: await konnect.openSession('ann-claude', { team: 'hub' }),
  };
}

test('an owner deletes a channel with its artifacts and files: counted first, gone from references, restored whole, then purged now with their rows and bytes queued', async () => {
  const { konnect, ann, bo, agent } = await world();
  const { mcp, base } = await serve(konnect);
  expect((await tool(mcp, bo, 'konjir_make_channel', { channel: 'deploy' })).ok).toBeDefined();
  expect((await tool(mcp, bo, 'konjir_check_channel_name', { channel: 'deploy' })).ok).toMatchObject({ free: false, taken: 'channel' });
  const art = (await tool(mcp, agent, 'konjir_publish_artifact', { to: '#deploy', title: 'Runbook', content: '# Steps', message: 'the runbook' })).ok!;
  const up = await (await fetch(`${base}/api/teams/hub/uploads`, {
    method: 'POST', headers: { authorization: `Bearer ${bo}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#deploy'), 'konnect-file-name': 'log.txt' }, body: 'hello',
  })).json() as { id: string; link: string };
  expect((await fetch(`${base}/api/teams/hub/uploads/send`, { method: 'POST', headers: { authorization: `Bearer ${bo}`, 'content-type': 'application/json' }, body: JSON.stringify({ to: '#deploy', uploads: [up.id], message: 'the log' }) })).status).toBe(201);
  const artLink = (art.artifact as { link: string }).link;
  // A pin in it, as anything else of a module's there.
  const runbook = (await konnect.channelMessagesPage(bo, 'deploy')).items.find((m) => m.message.includes('the runbook'))!;
  expect((await tool(mcp, bo, 'konjir_pin_message', { message: runbook.id, label: 'Runbook' })).ok).toMatchObject({ conversation: '#deploy' });
  expect((await tool(mcp, ann, 'konjir_read_items', { links: [artLink, up.link, '#deploy'] })).ok!.results.map((r: { state: string }) => r.state)).toStrictEqual(['ok', 'ok', 'ok']);

  // An agent has no part in it, whatever it holds: refused before the tool runs (PersonOnly).
  for (const [name, a] of [['konjir_delete_channel', { channel: 'deploy', confirm: 'deploy' }], ['konjir_restore_channel', { channel: 'deploy' }], ['konjir_purge_channel', { channel: 'deploy' }], ['konjir_list_deleted_channels', {}], ['konjir_clear_conversation', { with: 'ann' }]] as const) {
    expect((await tool(mcp, agent, name, a)).error).toMatch(/^403 .*insufficient_scope.*person/);
  }
  // Bo made it, but others wrote there: the team's now.
  expect((await tool(mcp, bo, 'konjir_delete_channel', { channel: 'deploy' })).error).toMatch(/AccessError: others have written in #deploy/);

  const preview = (await tool(mcp, ann, 'konjir_delete_channel', { channel: '#deploy' })).ok!;
  expect(preview).toMatchObject({ channel: 'deploy', deleted: false, at_once: false, messages: 2, holds: { artifacts: 1, files: 1, pins: 1 } });
  expect((await tool(mcp, ann, 'konjir_delete_channel', { channel: 'deploy', confirm: 'deploy' })).ok).toMatchObject({ deleted: true, holds: { artifacts: 1, files: 1, pins: 1 } });
  // Its pins are neither listed nor changed while it is deleted.
  expect((await tool(mcp, bo, 'konjir_list_pins', { to: '#deploy' })).error).toMatch(/#deploy was deleted/);
  expect((await tool(mcp, bo, 'konjir_change_pin', { message: runbook.id, label: 'Steps' })).error).toMatch(/isn't pinned in a conversation you can read/);
  expect((await tool(mcp, ann, 'konjir_unpin_message', { message: runbook.id })).error).toMatch(/isn't pinned in a conversation you can read/);
  expect((await tool(mcp, ann, 'konjir_pin_message', { message: runbook.id })).error).toMatch(/has no message .* you can read/);
  expect((await tool(mcp, ann, 'konjir_read_items', { links: [artLink, up.link, '#deploy'] })).ok!.results.map((r: { state: string }) => r.state)).toStrictEqual(['gone', 'gone', 'unknown']);
  expect((await tool(mcp, bo, 'konjir_list_channels')).ok!.channels.map((c: { channel: string }) => c.channel)).toStrictEqual(['general']);
  expect((await tool(mcp, bo, 'konjir_send_channel_message', { channel: 'deploy', message: 'hi' })).error).toMatch(/#deploy was deleted/);
  expect((await tool(mcp, bo, 'konjir_make_channel', { channel: 'deploy' })).error).toMatch(/#deploy was deleted, and its name is kept until/);
  expect((await tool(mcp, bo, 'konjir_list_deleted_channels')).error).toMatch(/AccessError/);
  expect((await tool(mcp, ann, 'konjir_list_deleted_channels')).ok!.channels).toMatchObject([{ channel: 'deploy', deleted_by: 'ann', messages: 2 }]);

  // Restored, whole.
  expect((await tool(mcp, ann, 'konjir_restore_channel', { channel: 'deploy' })).ok).toStrictEqual({ channel: 'deploy', restored: true });
  expect((await tool(mcp, ann, 'konjir_read_items', { links: [artLink, up.link] })).ok!.results.map((r: { state: string }) => r.state)).toStrictEqual(['ok', 'ok']);
  expect((await tool(mcp, bo, 'konjir_list_pins', { to: '#deploy' })).ok!.pins.map((p: { label: string }) => p.label)).toStrictEqual(['Runbook']);

  // Deleted again, and purged now: the modules' rows go, their bytes queued for their sweeps.
  await tool(mcp, ann, 'konjir_delete_channel', { channel: 'deploy', confirm: 'deploy' });
  expect((await tool(mcp, ann, 'konjir_purge_channel', { channel: 'deploy' })).ok).toStrictEqual({ channel: 'deploy', purged: true, messages: 2, holds: { artifacts: 1, files: 1, pins: 1 } });
  const left = (await konnect.db.query<{ a: number; u: number; ap: number; up: number; p: number }>(
    `select (select count(*)::int from artifact) as a, (select count(*)::int from upload) as u,
            (select count(*)::int from artifact_purge) as ap, (select count(*)::int from upload_purge) as up, (select count(*)::int from pin) as p`)).rows[0];
  expect(left).toStrictEqual({ a: 0, u: 0, ap: 1, up: 1, p: 0 });
  expect((await tool(mcp, ann, 'konjir_read_items', { links: [artLink, up.link] })).ok!.results.map((r: { state: string }) => r.state)).toStrictEqual(['unknown', 'unknown']);
  expect((await tool(mcp, bo, 'konjir_check_channel_name', { channel: 'deploy' })).ok).toStrictEqual({ channel: 'deploy', free: true });
});

test('a person clears a conversation with an agent; list_messages starts after the mark, and cleared=true shows what was before', async () => {
  const { konnect, ann, agent } = await world();
  const { mcp } = await serve(konnect);
  await tool(mcp, ann, 'konjir_send_message', { to: 'ann-claude', message: 'old question' });
  await tool(mcp, agent, 'konjir_send_message', { to: 'ann', message: 'old answer' });
  const cleared = (await tool(mcp, ann, 'konjir_clear_conversation', { with: 'ann/claude', agent_too: true })).ok!;
  expect(cleared).toMatchObject({ with: 'ann-claude', agent_too: true, cleared: { at: expect.any(String), before: expect.any(String) } });
  expect((await tool(mcp, ann, 'konjir_list_messages', { with: 'ann-claude' })).ok).toMatchObject({ messages: [], cleared: cleared.cleared });
  expect((await tool(mcp, ann, 'konjir_list_messages', { with: 'ann-claude', cleared: true })).ok!.messages.map((m: { message: string }) => m.message)).toStrictEqual(['old answer', 'old question']);
  expect((await tool(mcp, agent, 'konjir_list_messages', { with: 'ann' })).ok!.messages).toStrictEqual([]);
  expect((await tool(mcp, agent, 'konjir_read_messages')).ok!.messages).toStrictEqual([]);
});
