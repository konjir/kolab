// What a client from before migration 0070 sends and reads still works (README.md, "Older konnect
// keeps working"): the tools by their older names, a `kolab` argument for `team`, and `kolab` beside
// `team` in what they answer.
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { olderArguments } from '../src/older-names.js';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const ADMIN = 'admin-token';

async function serve(konnect: Konnect) {
  const server = await startServer({ adminToken: ADMIN, konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  return server.url;
}

/** A JSON-RPC request to /mcp, and the body of its answer. */
async function rpc(mcp: string, token: string, method: string, params: Record<string, unknown>, name?: string) {
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
  });
  const text = await res.text();
  return JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result?: Record<string, unknown>; error?: { message: string } };
}

/** A tool's structured result, or its error's text. */
async function tool(mcp: string, token: string, name: string, args: Record<string, unknown> = {}): Promise<{ ok?: Record<string, unknown>; error?: string }> {
  const body = await rpc(mcp, token, 'tools/call', { name, arguments: args }, name);
  if (body.error) return { error: body.error.message };
  const r = body.result as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
  return r.isError ? { error: r.content[0].text } : { ok: r.structuredContent };
}

test("olderArguments takes a tools/call's kolab as team, and leaves everything else as it is", () => {
  const call = (args: unknown, method = 'tools/call') => { const b = { jsonrpc: '2.0', method, params: { name: 'x', arguments: args } }; olderArguments(b); return b.params.arguments; };
  expect(call({ kolab: 'hub', limit: 3 })).toStrictEqual({ team: 'hub', limit: 3 });
  // Both named: left for the tool to refuse.
  expect(call({ kolab: 'hub', team: 'ops' })).toStrictEqual({ kolab: 'hub', team: 'ops' });
  expect(call({ team: 'ops' })).toStrictEqual({ team: 'ops' });
  expect(call({ kolab: 'hub' }, 'resources/read')).toStrictEqual({ kolab: 'hub' });
  for (const odd of [undefined, null, 'kolab', ['kolab']]) expect(call(odd)).toStrictEqual(odd);
  for (const odd of [undefined, null, 'x', [], { method: 'tools/call' }, { method: 'tools/call', params: 'x' }]) expect(() => olderArguments(odd)).not.toThrow();
});

test("the tools' older names answer as the new ones, with a kolab argument, and say kolab beside team", async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  const mcp = await serve(konnect);

  // Both names are listed, the older one saying what it stands for: an admin's tools to the admin, a person's to a person (PersonOnly).
  const bothListed = async (token: string, pairs: string[][]) => {
    const listed = (((await rpc(mcp, token, 'tools/list', {})).result!.tools) as { name: string; description: string }[]);
    const names = listed.map((t) => t.name);
    for (const [older, now] of pairs) {
      expect(names).toContain(older);
      expect(names).toContain(now);
      expect(listed.find((t) => t.name === older)!.description).toContain(now);
    }
  };
  await bothListed(ADMIN, [['konjir_admin_add_kolab', 'konjir_admin_add_team'], ['konjir_admin_list_kolabs', 'konjir_admin_list_teams']]);

  // An admin's older client: the teams made and listed by their older names, the list as kolabs too.
  for (const name of ['hub', 'lab', 'ops']) expect((await tool(mcp, ADMIN, 'konjir_admin_add_kolab', { name, owner: 'ann' })).error).toBeUndefined();
  const list = (await tool(mcp, ADMIN, 'konjir_admin_list_kolabs', { owner: 'ann' })).ok!;
  expect((list.teams as { id: string }[]).map((t) => t.id).sort()).toStrictEqual(['hub', 'lab', 'ops']);
  expect(list.kolabs).toStrictEqual(list.teams);
  // And archiving by `kolab`: with_kolabs beside with_teams.
  expect((await tool(mcp, ADMIN, 'konjir_admin_archive', { kolab: 'ops' })).ok).toMatchObject({ archived: { team: 'ops', kolab: 'ops' } });
  expect((await tool(mcp, ADMIN, 'konjir_admin_unarchive', { kolab: 'ops' })).ok).toMatchObject({ unarchived: { team: 'ops', kolab: 'ops' }, with_teams: [], with_kolabs: [] });

  await konnect.grant('hub', 'bo', 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const bo = await konnect.openSession('bo', { team: 'hub' });
  expect((await tool(mcp, ann, 'konjir_whoami')).ok).toMatchObject({ actor: 'ann', team: 'hub', kolab: 'hub' });
  await bothListed(ann, [['konjir_leave_kolab', 'konjir_leave_team'], ['konjir_archive_kolab', 'konjir_archive_team'], ['konjir_erase_kolab', 'konjir_erase_team']]);

  // Bo leaves by the older name; Ann archives hub and erases lab by theirs, naming each as `kolab`.
  expect((await tool(mcp, bo, 'konjir_leave_kolab')).error).toBeUndefined();
  expect((await tool(mcp, ann, 'konjir_archive_kolab', { kolab: 'lab' })).error).toMatch(/this session is in team hub, and it can archive only that one/);
  expect((await tool(mcp, ann, 'konjir_archive_kolab', { kolab: 'hub' })).ok).toMatchObject({ archived: 'hub' });
  const lab = await konnect.openSession('ann', { team: 'lab' });
  expect((await tool(mcp, lab, 'konjir_erase_kolab', { kolab: 'lab' })).ok).toMatchObject({ erased: 'lab' });
  expect(((await tool(mcp, ADMIN, 'konjir_admin_list_teams', { owner: 'ann' })).ok!.teams as { id: string }[]).map((t) => t.id)).toStrictEqual(['ops']);
});

test('a role, which migration 0071 removed, is still said where older clients read it, and accepted and ignored where they send it', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  await konnect.addActor('ann-pm', { owner: 'ann' });
  const mcp = await serve(konnect);
  expect((await tool(mcp, ADMIN, 'konjir_admin_add_team', { name: 'hub', owner: 'ann' })).error).toBeUndefined();

  // An admin's older client sends a role to open a session, and layers with a grant: both ignored.
  expect((await tool(mcp, ADMIN, 'konjir_admin_grant', { team: 'hub', to: 'bo', level: 'write', layers: ['functional'] })).ok)
    .toStrictEqual({ team: 'hub', kolab: 'hub', to: 'bo', level: 'write', ended_sessions: 0 });
  expect(await konnect.access('bo', 'hub')).toStrictEqual({ level: 'write' });
  expect((await tool(mcp, ADMIN, 'konjir_admin_grant', { team: 'hub', to: 'ann-pm', level: 'write', layers: ['technical'] })).error).toBeUndefined();
  const opened = (await tool(mcp, ADMIN, 'konjir_admin_open_session', { actor: 'bo', role: 'engineer', team: 'hub' })).ok!;
  expect(opened).not.toHaveProperty('role');
  const agent = (await tool(mcp, ADMIN, 'konjir_admin_open_session', { actor: 'ann-pm', role: 'product', team: 'hub' })).ok!;

  // whoami says a role, as konnect's channel bridge before 0.13.0 logs it and the installed app shows
  // it: product for a person, engineer for an agent, whatever the older client sent.
  expect((await tool(mcp, opened.token as string, 'konjir_whoami')).ok).toMatchObject({ actor: 'bo', team: 'hub', role: 'product' });
  const me = (await tool(mcp, agent.token as string, 'konjir_whoami')).ok!;
  expect(me).toMatchObject({ actor: 'ann-pm', team: 'hub', role: 'engineer' });
  expect(me).not.toHaveProperty('layer');
  // The team tools the installed app reads it from say it too (switch-team.test.ts).
});
