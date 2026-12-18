// Artifacts over MCP and HTTP (docs/plans/konnect-artifacts.md; apps/server/src/artifacts): the
// konjir_*_artifact tools, uploads and downloads with their headers, the sandboxed frame, public
// links, the person's cookie, and the installation's settings.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { FolderStore } from '@konjir/artifacts';
import { appSignIn, closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { webMachine } from '@konjir/engine';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

async function serve(konnect: Konnect, o: { off?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'artifacts-'));
  roots.push(root);
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, artifactStore: o.off ? null : new FolderStore(root) });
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
  // Refused before MCP (a verb its scope doesn't reach): the HTTP error.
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
  return {
    konnect,
    ann: await konnect.openSession('ann', { team: 'hub' }),
    bo: await konnect.openSession('bo', { team: 'hub' }),
    agent: await konnect.openSession('ann-claude', { team: 'hub' }),
    cy: await konnect.openSession('cy', { team: 'other' }),
  };
}

const PNG = Uint8Array.from(Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'));

test('an agent publishes, reads, lists and updates an artifact; its card is a message; who may add versions is its own setting', async () => {
  const { konnect, agent, bo } = await world();
  const { mcp } = await serve(konnect);

  const made = await tool(mcp, agent, 'konjir_publish_artifact', { to: '#general', title: 'Plan', content: '# Plan\n\nShip it.', message: 'The plan' });
  const a = made.ok!.artifact;
  expect(a).toMatchObject({ team: 'hub', title: 'Plan', kind: 'markdown', conversation: '#general', made_by: 'ann-claude', latest_version: 1, edit: 'maker', public: null });
  expect(a.link).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/hub/artifacts/${a.id}$`));
  const said = (await konnect.readChannel(bo, 'general')).messages.at(-1)!;
  expect([said.from, said.message]).toStrictEqual(["ann-claude", `The plan\n\n📎 Plan · document\n${a.link}`]);

  expect((await tool(mcp, bo, 'konjir_read_artifact', { artifact: a.link })).ok).toMatchObject({ id: a.id, text: '# Plan\n\nShip it.', can_edit: false });
  // Bo can't add a version until the maker lets members.
  expect((await tool(mcp, bo, 'konjir_update_artifact', { artifact: a.id, content: 'mine' })).error).toMatch(/ArtifactError: .*/);
  expect((await tool(mcp, agent, 'konjir_set_artifact_edit', { artifact: a.id, edit: 'members' })).ok).toStrictEqual({ artifact: a.id, edit: 'members' });
  const v2 = await tool(mcp, bo, 'konjir_update_artifact', { artifact: a.id, content: '# Plan\n\nShip it Friday.', message: 'moved the date' });
  expect(v2.ok!.artifact).toMatchObject({ latest_version: 2, version: { n: 2, made_by: 'bo' } });

  expect((await tool(mcp, bo, 'konjir_list_artifacts', { in: '#general' })).ok).toMatchObject({ artifacts: [{ id: a.id, latest_version: 2 }], next: null });
  expect((await tool(mcp, agent, 'konjir_read_artifact', { artifact: a.id, version: 1 })).ok).toMatchObject({ text: '# Plan\n\nShip it.', version: { n: 1 } });
  // Neither content nor content_base64, or both: refused.
  expect((await tool(mcp, agent, 'konjir_publish_artifact', { to: '#general', title: 'x' })).error).toMatch(/give content \(text\) or content_base64/);
  // The admin token is no one's session.
  expect((await tool(mcp, 'admin-token', 'konjir_list_artifacts')).error).toMatch(/a session of your own/);
});

test('uploads take raw bytes with what they are in headers, by the version limit; downloads are nosniff, sandboxed, and inline only for images', async () => {
  const { konnect, ann, bo, cy } = await world();
  const { mcp, base } = await serve(konnect);
  const upload = (token: string, bytes: Uint8Array, headers: Record<string, string>, path = '/api/teams/hub/artifacts') => fetch(`${base}${path}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', ...headers }, body: Buffer.from(bytes),
  });

  const res = await upload(bo, PNG, { 'konnect-to': encodeURIComponent('#general'), 'konnect-file-name': 'dot.png', 'konnect-message': encodeURIComponent('a dot') });
  expect(res.status).toBe(201);
  const { artifact } = await res.json() as { artifact: { id: string; kind: string; title: string } };
  expect(artifact).toMatchObject({ kind: 'image', title: 'dot' });

  const got = await fetch(`${base}/api/teams/hub/artifacts/${artifact.id}/content?v=1`, { headers: { authorization: `Bearer ${ann}` } });
  expect(got.status).toBe(200);
  expect(new Uint8Array(await got.arrayBuffer())).toStrictEqual(PNG);
  expect(got.headers.get('content-type')).toBe('image/png');
  expect(got.headers.get('x-content-type-options')).toBe('nosniff');
  expect(got.headers.get('content-security-policy')).toMatch(/^sandbox; default-src 'none'/);
  expect(got.headers.get('content-disposition')).toMatch(/^inline; filename="dot.png"/);
  expect(got.headers.get('cache-control')).toMatch(/immutable/);
  const down = await fetch(`${base}/api/teams/hub/artifacts/${artifact.id}/content?download=1`, { headers: { authorization: `Bearer ${ann}` } });
  expect(down.headers.get('content-disposition')).toMatch(/^attachment; filename="dot.png"/);

  // HTML: its bytes are an attachment, and it runs only in its frame, sandboxed, framed by konnect alone.
  const html = await upload(bo, new TextEncoder().encode('<!doctype html><h1>Hi</h1><script>document.title="x"</script>'), { 'konnect-to': encodeURIComponent('#general'), 'konnect-title': 'Page', 'konnect-kind': 'html' });
  const page = (await html.json() as { artifact: { id: string } }).artifact;
  const raw = await fetch(`${base}/api/teams/hub/artifacts/${page.id}/content`, { headers: { authorization: `Bearer ${ann}` } });
  expect(raw.headers.get('content-disposition')).toMatch(/^attachment; filename="Page.html"/);
  // Opened on its own, at konnect's address, a frame is nothing: only an <iframe> loads it.
  expect((await fetch(`${base}/api/teams/hub/artifacts/${page.id}/frame`, { headers: { authorization: `Bearer ${ann}` } })).status).toBe(404);
  const frame = await fetch(`${base}/api/teams/hub/artifacts/${page.id}/frame`, { headers: { authorization: `Bearer ${ann}`, 'sec-fetch-dest': 'iframe' } });
  expect(frame.headers.get('cache-control')).toBe('private, no-cache');
  expect(frame.status).toBe(200);
  const policy = frame.headers.get('content-security-policy')!;
  expect(policy).toMatch(/^sandbox allow-scripts /);
  expect(policy).not.toMatch(/allow-same-origin/);
  expect(policy).toMatch(/script-src 'unsafe-inline' 'unsafe-eval' blob: https:\/\/cdnjs\.cloudflare\.com https:\/\/cdn\.jsdelivr\.net https:\/\/unpkg\.com;/);
  expect(policy).toMatch(/frame-ancestors 'self'$/);
  expect(await frame.text()).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  // A PNG has no frame.
  expect((await fetch(`${base}/api/teams/hub/artifacts/${artifact.id}/frame`, { headers: { authorization: `Bearer ${ann}`, 'sec-fetch-dest': 'iframe' } })).status).toBe(404);

  // A version over the limit is refused, as declared and as read; the admin sets the limit.
  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'artifacts.max_version_bytes', value: 1024 })).ok).toMatchObject({ key: 'artifacts.max_version_bytes', value: 1024 });
  const big = await upload(bo, new Uint8Array(2048), { 'konnect-to': encodeURIComponent('#general'), 'konnect-title': 'Big', 'konnect-kind': 'file' });
  expect(big.status).toBe(413);
  expect((await big.json() as { message: string }).message).toMatch(/at most 1024 bytes/);
  // A title too long is a refusal, not too large.
  expect((await upload(bo, new Uint8Array(8), { 'konnect-to': encodeURIComponent('#general'), 'konnect-title': 'x'.repeat(201), 'konnect-kind': 'file' })).status).toBe(400);

  // Bytes sent as anything but octet-stream are refused, as are a missing token, a stranger's and another team's.
  expect((await fetch(`${base}/api/teams/hub/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${bo}`, 'content-type': 'application/json' }, body: '{}' })).status).toBe(400);
  expect((await fetch(`${base}/api/teams/hub/artifacts`)).status).toBe(401);
  expect((await fetch(`${base}/api/teams/hub/artifacts`, { headers: { authorization: 'Bearer nonsense' } })).status).toBe(401);
  expect((await fetch(`${base}/api/teams/hub/artifacts`, { headers: { authorization: `Bearer ${cy}` } })).status).toBe(403);
  expect((await fetch(`${base}/api/teams/hub/artifacts`, { headers: { authorization: 'Bearer admin-token' } })).status).toBe(403);
  // Deleted, gone for everyone.
  expect((await fetch(`${base}/api/teams/hub/artifacts/${artifact.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${bo}` } })).status).toBe(200);
  expect((await fetch(`${base}/api/teams/hub/artifacts/${artifact.id}/content`, { headers: { authorization: `Bearer ${ann}` } })).status).toBe(404);
});

test('a public link shows the version published, to anyone, until it is published again; taken down, it is a 404', async () => {
  const { konnect, agent } = await world();
  const { mcp, base } = await serve(konnect);
  const a = (await tool(mcp, agent, 'konjir_publish_artifact', { to: '#general', title: 'Notes', content: 'one' })).ok!.artifact;
  const shared = (await tool(mcp, agent, 'konjir_share_artifact', { artifact: a.id, public: true })).ok!;
  expect(shared).toMatchObject({ artifact: a.id, public: { version: 1 }, latest_version: 1 });
  const token = /\/a\/([A-Za-z0-9_-]{22})$/.exec(shared.public.url)![1];
  const open = () => fetch(`${base}/api/public/artifacts/${token}`);

  expect(await (await open()).json()).toMatchObject({ id: a.id, title: 'Notes', kind: 'markdown', made_by: 'ann-claude', version: { n: 1 }, text: 'one' });
  await tool(mcp, agent, 'konjir_update_artifact', { artifact: a.id, content: 'two' });
  expect(await (await open()).json()).toMatchObject({ version: { n: 1 }, text: 'one' });
  expect((await tool(mcp, agent, 'konjir_share_artifact', { artifact: a.id, public: true })).ok!.public).toStrictEqual({ url: shared.public.url, version: 2 });
  expect(await (await open()).json()).toMatchObject({ version: { n: 2 }, text: 'two' });
  const content = await fetch(`${base}/api/public/artifacts/${token}/content`);
  expect(content.headers.get('content-security-policy')).toMatch(/^sandbox;/);
  expect(await content.text()).toBe('two');

  await tool(mcp, agent, 'konjir_share_artifact', { artifact: a.id, public: false });
  const gone = await open();
  expect(gone.status).toBe(404);
  expect(await gone.json()).toStrictEqual({ error: 'not_found', message: 'there is nothing at this link' });
  expect((await fetch(`${base}/api/public/artifacts/nonsense`)).status).toBe(404);
});

test('the app uploads with the person\'s cookie from its own origin, the team by its path, and from no other origin', async () => {
  const { konnect } = await world();
  const { base } = await serve(konnect);
  // Ann's sign-in to konnect's app, as its callback leaves one: a grant of konjir-web, on a browser's machine.
  const web = await appSignIn(konnect, 'ann', 'hub');
  await konnect.db.query(`update oauth_grant g set client_id = 'konjir-web' from session s where s.id = $1 and g.id = s.grant_id`, [web.session]);
  await konnect.db.query(`update session set machine_key = $2 where id = $1`, [web.session, webMachine(randomBytes(32).toString('base64url'))]);
  const jar = `konjir_session=${encodeURIComponent(web.access)}`;
  const post = (origin: string, team = 'hub') => fetch(`${base}/api/teams/${team}/artifacts`, {
    method: 'POST', headers: { cookie: jar, origin, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#general'), 'konnect-title': 'Note', 'konnect-kind': 'markdown' }, body: 'hello',
  });
  const made = await post(base);
  expect(made.status).toBe(201);
  expect((await made.json() as { artifact: { made_by: string } }).artifact.made_by).toBe('ann');
  expect((await post('http://evil.example')).status).toBe(401);
  // A team she isn't in: refused, and she stays signed in.
  expect((await post(base, 'other')).status).toBe(403);
  expect((await fetch(`${base}/api/teams/hub/artifacts`, { headers: { cookie: jar, 'sec-fetch-site': 'same-origin' } })).status).toBe(200);
});

test('admins list and set the installation\'s settings, checked by their keys, and each change is audited; others see no such verbs', async () => {
  const { konnect, bo } = await world();
  const { mcp } = await serve(konnect);
  const list = (await tool(mcp, 'admin-token', 'konjir_admin_settings')).ok!;
  expect(list.settings.map((s: { key: string }) => s.key)).toStrictEqual(['artifacts.max_version_bytes', 'artifacts.public_kinds', 'artifacts.script_sources', 'artifacts.team_quota_bytes', 'pins.per_conversation', 'uploads.max_bytes', 'uploads.per_message', 'uploads.team_quota_bytes']);
  expect(list.settings.find((s: { key: string }) => s.key === 'artifacts.max_version_bytes')).toMatchObject({ value: 25 * 1024 * 1024, default: 25 * 1024 * 1024, set_at: null });

  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'artifacts.script_sources', value: ['http://insecure.example'] })).error).toMatch(/https/);
  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'artifacts.script_sources', value: ['https://esm.sh'] })).ok)
    .toMatchObject({ value: ['https://esm.sh'], was: ['https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com'] });
  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'artifacts.script_sources', value: null })).ok).toMatchObject({ value: ['https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com'] });
  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'nothing.here', value: 1 })).error).toMatch(/no setting nothing\.here/);
  const audited = (await konnect.db.query<{ action: string; subject: string }>(`select action, subject from audit_event where action = 'setting.changed' order by id`)).rows;
  expect(audited).toStrictEqual([{ action: 'setting.changed', subject: 'artifacts.script_sources' }, { action: 'setting.changed', subject: 'artifacts.script_sources' }]);
  expect((await tool(mcp, bo, 'konjir_admin_settings')).error).toMatch(/^403 .*Missing required scopes: admin/);
});

test('with no store, artifacts are off: every verb says so', async () => {
  const { konnect, agent } = await world();
  const { mcp, base } = await serve(konnect, { off: true });
  expect((await tool(mcp, agent, 'konjir_publish_artifact', { to: '#general', title: 'x', content: 'y' })).error).toMatch(/artifacts are off on this installation/);
  const res = await fetch(`${base}/api/teams/hub/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${agent}`, 'content-type': 'application/octet-stream', 'konnect-to': '%23general', 'konnect-title': 'x' }, body: 'y' });
  expect(res.status).toBe(503);
});

test('a table: an agent publishes one, reads its rows and edits them with konjir_edit_table; a person edits too; quiet in the conversation after the card', async () => {
  const { konnect, agent, bo, ann } = await world();
  const { mcp, base } = await serve(konnect);
  const made = await tool(mcp, agent, 'konjir_publish_artifact', { to: '#general', file_name: 'stock.csv', content: 'item,qty\napples,3\npears,5\n', edit: 'members' });
  const a = made.ok!.artifact;
  expect(a).toMatchObject({ title: 'stock', kind: 'table', latest_version: 1 });
  const count = async () => (await konnect.channelMessagesPage(bo, 'general', { limit: 100 })).items.length;
  const before = await count();

  expect((await tool(mcp, bo, 'konjir_read_table', { artifact: a.link, where: { item: 'pears' } })).ok).toStrictEqual({
    artifact: a.id, title: 'stock', version: 1, latest_version: 1, can_edit: true, columns: ['item', 'qty'], rows: [{ row: 1, values: { item: 'pears', qty: '5' } }], total: 2, matched: 1, offset: 0,
  });
  const edited = await tool(mcp, agent, 'konjir_edit_table', { artifact: a.id, ops: [{ op: 'set', row: 1, column: 'qty', value: 6, was: '5' }, { op: 'insert_row', values: { item: 'plums', qty: '1' } }, { op: 'add_column', name: 'aisle' }] });
  expect(edited.ok).toMatchObject({ message: null, rows: 3, columns: ['item', 'qty', 'aisle'], artifact: { id: a.id, latest_version: 2, version: { n: 2, made_by: 'ann-claude', content_type: 'text/csv; charset=utf-8' } } });
  expect(edited.ok!.artifact.versions).toBeUndefined();

  // A person, over the app's route, as the grid does.
  const post = (token: string, body: unknown) => fetch(`${base}/api/teams/hub/artifacts/${a.id}/table`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const byBo = await post(bo, { ops: [{ op: 'set', row: 0, column: 'aisle', value: '4', was: '' }] });
  expect(byBo.status).toBe(200);
  expect(await byBo.json()).toMatchObject({ artifact: { latest_version: 3, version: { made_by: 'bo' } }, rows: 3 });
  const rows = await fetch(`${base}/api/teams/hub/artifacts/${a.id}/table?where=${encodeURIComponent('{"aisle":"4"}')}`, { headers: { authorization: `Bearer ${ann}` } });
  expect((await rows.json() as { rows: unknown[] }).rows).toStrictEqual([{ row: 0, values: { item: 'apples', qty: '3', aisle: '4' } }]);
  const csv = await fetch(`${base}/api/teams/hub/artifacts/${a.id}/content?v=3&download=1`, { headers: { authorization: `Bearer ${ann}` } });
  expect(csv.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  expect(await csv.text()).toBe('item,qty,aisle\r\napples,3,4\r\npears,6,\r\nplums,1,\r\n');
  // Edits just after the card: no new messages.
  expect(await count()).toBe(before);
  // Words given: said, in the card's thread.
  const said = await tool(mcp, bo, 'konjir_edit_table', { artifact: a.id, ops: [{ op: 'delete_column', name: 'aisle' }], message: 'aisles moved' });
  expect(said.ok!.message).toEqual(expect.any(String));
  expect(await count()).toBe(before + 1);
});

test('a table: edits at once from what each saw conflict, the second refused with what is there, as a tool\'s error and as a 409; the edit setting is respected', async () => {
  const { konnect, agent, bo } = await world();
  const { mcp, base } = await serve(konnect);
  const a = (await tool(mcp, agent, 'konjir_publish_artifact', { to: '#general', title: 'Rota', kind: 'table', content: 'day,who\nmon,ann\ntue,bo\n' })).ok!.artifact;
  // Edit 'maker': Bo can read it, not edit it.
  expect((await tool(mcp, bo, 'konjir_read_table', { artifact: a.id })).ok).toMatchObject({ can_edit: false, total: 2 });
  expect((await tool(mcp, bo, 'konjir_edit_table', { artifact: a.id, ops: [{ op: 'insert_row' }] })).error).toMatch(/ArtifactError: only ann-claude, its owner and the team's owner edit Rota.*Do not retry unchanged/);
  expect((await fetch(`${base}/api/teams/hub/artifacts/${a.id}/table`, { method: 'POST', headers: { authorization: `Bearer ${bo}`, 'content-type': 'application/json' }, body: '{"ops":[{"op":"insert_row"}]}' })).status).toBe(403);
  await tool(mcp, agent, 'konjir_set_artifact_edit', { artifact: a.id, edit: 'members' });

  const set = (token: string, value: string) => tool(mcp, token, 'konjir_edit_table', { artifact: a.id, ops: [{ op: 'set', row: 0, column: 'who', value, was: 'ann' }] });
  const both = await Promise.all([set(agent, 'cy'), set(bo, 'di')]);
  const lost = both.find((r) => r.error)!;
  const won = both.find((r) => r.ok)!;
  expect(lost.error).toMatch(/ArtifactError: operation 1: row 0's who is now "(cy|di)", not "ann" as you saw it\. Nothing in this call was applied: what is there now is "(cy|di)"\. Read the table again \(konjir_read_table\)/);
  expect(won.ok!.artifact.latest_version).toBe(2);

  const res = await fetch(`${base}/api/teams/hub/artifacts/${a.id}/table`, { method: 'POST', headers: { authorization: `Bearer ${bo}`, 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'delete_row', row: 1, was: { day: 'tue', who: 'cy' } }] }) });
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: 'conflict', conflict: { op: 0, row: 1, current: { day: 'tue', who: 'bo' } } });
  // A row that isn't there, without was: refused as a request to change; a document isn't a table.
  expect((await tool(mcp, bo, 'konjir_edit_table', { artifact: a.id, ops: [{ op: 'delete_row', row: 9 }] })).error).toMatch(/no row 9.*Nothing was written/);
  expect((await tool(mcp, bo, 'konjir_edit_table', { artifact: a.id, ops: [{ op: 'explode' }] })).error).toBeDefined();
  const doc = (await tool(mcp, agent, 'konjir_publish_artifact', { to: '#general', title: 'Doc', content: '# Doc' })).ok!.artifact;
  expect((await tool(mcp, agent, 'konjir_read_table', { artifact: doc.id })).error).toMatch(/is a document, not a table/);
});
