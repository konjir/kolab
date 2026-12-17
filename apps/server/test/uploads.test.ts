// Uploads over HTTP and MCP (docs/plans/konnect-uploads.md; apps/server/src/uploads): a file
// uploaded pending, then sent with a message whose body links it; downloads with their headers;
// who sees a pending one and a sent one; the person's cookie; the limits; the tool that reads one.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { FolderStore } from '@konjir/blob-store';
import { appSignIn, closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { webMachine } from '@konjir/engine';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

async function serve(konnect: Konnect, o: { off?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'uploads-'));
  roots.push(root);
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, artifactStore: o.off ? null : new FolderStore(root) });
  closeAtEnd(server);
  return { mcp: server.url, base: new URL(server.url).origin, root };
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
const enc = (s: string) => new TextEncoder().encode(s);

function client(base: string) {
  const upload = (token: string, bytes: Uint8Array, name: string, o: { to?: string; type?: string; team?: string } = {}) => fetch(`${base}/api/teams/${o.team ?? 'hub'}/uploads`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent(o.to ?? '#general'), 'konnect-file-name': encodeURIComponent(name), ...(o.type ? { 'konnect-content-type': o.type } : {}) },
    body: Buffer.from(bytes),
  });
  const send = (token: string, b: Record<string, unknown>) => fetch(`${base}/api/teams/hub/uploads/send`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const get = (token: string, path: string, headers: Record<string, string> = {}) => fetch(`${base}/api/teams/hub/uploads${path}`, { headers: { authorization: `Bearer ${token}`, ...headers } });
  return { upload, send, get };
}

test('a file is uploaded pending, sent with a message that links it, and served to whoever reads the conversation: nosniff, sandboxed, inline only for images, video and sound', async () => {
  const { konnect, ann, bo, cy } = await world();
  const { base } = await serve(konnect);
  const c = client(base);

  const res = await c.upload(bo, PNG, 'dot.png', { type: 'image/png' });
  expect(res.status).toBe(201);
  const dot = await res.json() as { id: string; link: string; file_name: string; content_type: string; message_id: string | null };
  expect(dot).toMatchObject({ file_name: 'dot.png', content_type: 'image/png', message_id: null, conversation: '#general' });
  expect(dot.link).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/hub/uploads/${dot.id}/dot\\.png$`));
  const page = await (await c.upload(bo, enc('<!doctype html><script>alert(1)</script>'), 'page.html')).json() as { id: string; link: string; content_type: string };
  expect(page.content_type).toBe('text/html');

  // Pending: its sender alone sees it.
  expect((await c.get(ann, `/${dot.id}`)).status).toBe(404);
  expect(await (await c.get(ann, `?ids=${dot.id},${page.id}`)).json()).toStrictEqual({ uploads: [] });
  expect((await c.get(bo, `/${dot.id}`)).status).toBe(200);

  const sent = await c.send(bo, { to: '#general', message: 'look', uploads: [dot.id, page.id], mentions: ['ann'] });
  expect(sent.status).toBe(201);
  const { message } = await sent.json() as { message: string };
  const said = (await konnect.readChannel(ann, 'general')).messages.at(-1)!;
  expect([said.id, said.from, said.message]).toStrictEqual([message, 'bo', `look\n\n📎 dot.png · 29 B\n${dot.link}\n📎 page.html · 40 B\n${page.link}`]);
  expect((await konnect.db.query(`select action, subject from audit_event where action like 'upload.%'`)).rows).toStrictEqual([{ action: 'upload.sent', subject: message }]);

  // Sent: Ann reads both; an image inline, kept a year, its range for a player; the page only as an attachment.
  const list = await (await c.get(ann, `?ids=${dot.id},${page.id}`)).json() as { uploads: { id: string; message_id: string; can_delete: boolean }[] };
  expect(list.uploads.map((u) => [u.id, u.message_id, u.can_delete])).toStrictEqual([[dot.id, message, true], [page.id, message, true]]);
  const img = await c.get(ann, `/${dot.id}/dot.png`);
  expect(img.status).toBe(200);
  expect(new Uint8Array(await img.arrayBuffer())).toStrictEqual(PNG);
  expect(img.headers.get('content-type')).toBe('image/png');
  expect(img.headers.get('x-content-type-options')).toBe('nosniff');
  expect(img.headers.get('content-security-policy')).toMatch(/^sandbox; default-src 'none'/);
  expect(img.headers.get('x-robots-tag')).toBe('noindex');
  expect(img.headers.get('content-disposition')).toMatch(/^inline; filename="dot.png"/);
  expect(img.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect((await c.get(ann, `/${dot.id}?download=1`)).headers.get('content-disposition')).toMatch(/^attachment; filename="dot.png"/);
  const part = await c.get(ann, `/${dot.id}`, { range: 'bytes=0-3' });
  expect([part.status, part.headers.get('content-range'), [...new Uint8Array(await part.arrayBuffer())]]).toStrictEqual([206, `bytes 0-3/${PNG.length}`, [0x89, 0x50, 0x4e, 0x47]]);
  expect((await c.get(ann, `/${dot.id}`, { range: 'bytes=999-' })).status).toBe(416);
  const html = await c.get(ann, `/${page.id}/page.html`);
  expect(html.headers.get('content-disposition')).toMatch(/^attachment; filename="page.html"/);
  expect(html.headers.get('content-security-policy')).toMatch(/^sandbox;/);
  // Another team's member, the break-glass token, and no token at all: nothing.
  expect((await c.get(cy, `/${dot.id}`)).status).toBe(403);
  expect((await c.get('admin-token', `/${dot.id}`)).status).toBe(403);
  expect((await fetch(`${base}/api/teams/hub/uploads/${dot.id}`)).status).toBe(401);
});

test('sending: only the session\'s own pending uploads, to their conversation, at most uploads.per_message; a retry gives the same message', async () => {
  const { konnect, ann, bo, agent } = await world();
  const { base, mcp } = await serve(konnect);
  const c = client(base);
  const a = await (await c.upload(bo, enc('a'), 'a.txt')).json() as { id: string };
  const b = await (await c.upload(bo, enc('b'), 'b.txt', { to: 'ann' })).json() as { id: string };
  expect((await c.send(ann, { to: '#general', uploads: [a.id] })).status).toBe(404);
  const wrong = await c.send(bo, { to: '#general', uploads: [b.id] });
  expect([wrong.status, (await wrong.json() as { message: string }).message]).toStrictEqual([403, 'an upload goes only to the conversation it was uploaded for, not #general']);
  expect((await c.send(bo, { uploads: [a.id] })).status).toBe(400);
  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'uploads.per_message', value: 1 })).ok).toMatchObject({ value: 1 });
  const many = await c.send(bo, { to: '#general', uploads: [a.id, b.id] });
  expect([many.status, (await many.json() as { message: string }).message]).toStrictEqual([400, 'a message carries at most 1 files on this installation, and this names 2']);
  const first = await (await c.send(bo, { to: '#general', uploads: [a.id], nonce: 'n-1' })).json() as { message: string };
  expect(await (await c.send(bo, { to: '#general', uploads: [a.id], nonce: 'n-1' })).json()).toMatchObject({ message: first.message });
  expect((await konnect.readChannel(ann, 'general')).messages.filter((m) => m.message.includes(a.id))).toHaveLength(1);
  // A DM's: sent to Ann, whose agent can't read it.
  const toAnn = await (await c.send(bo, { to: 'ann', uploads: [b.id] })).json() as { message: string };
  expect(toAnn.message).toBeTruthy();
  expect((await c.get(ann, `/${b.id}`)).status).toBe(200);
  expect((await c.get(agent, `/${b.id}`)).status).toBe(404);
});

test('limits: a file past uploads.max_bytes, as declared and as read; the team\'s quota; bytes as anything but octet-stream', async () => {
  const { konnect, bo, ann } = await world();
  const { base, mcp } = await serve(konnect);
  const c = client(base);
  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'uploads.max_bytes', value: 1024 })).ok).toMatchObject({ value: 1024 });
  const big = await c.upload(bo, new Uint8Array(2048), 'big.bin');
  expect([big.status, (await big.json() as { message: string }).message]).toStrictEqual([413, 'a file is at most 1024 bytes on this installation; this is 2048']);
  expect((await fetch(`${base}/api/teams/hub/uploads`, { method: 'POST', headers: { authorization: `Bearer ${bo}`, 'content-type': 'application/json' }, body: '{}' })).status).toBe(400);
  expect((await c.upload(bo, enc('x'), '')).status).toBe(400);
  await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'uploads.max_bytes', value: 2 * 1024 * 1024 });
  await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'uploads.team_quota_bytes', value: 1024 * 1024 });
  expect((await c.upload(bo, new Uint8Array(1024 * 1024), 'one.bin')).status).toBe(201);
  const over = await c.upload(ann, new Uint8Array(1), 'two.bin');
  expect([over.status, (await over.json() as { message: string }).message]).toStrictEqual([413, expect.stringMatching(/^team hub's uploads may take 1\.0 MB on this installation/)]);
});

test('deleting: its sender, their owner or the team\'s owner; then the message\'s upload says it was deleted, and its bytes go with the sweep', async () => {
  const { konnect, ann, bo, agent } = await world();
  const { base, root } = await serve(konnect);
  const c = client(base);
  const a = await (await c.upload(agent, enc('notes'), 'notes.md')).json() as { id: string };
  await c.send(agent, { to: '#general', uploads: [a.id] });
  expect((await fetch(`${base}/api/teams/hub/uploads/${a.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${bo}` } })).status).toBe(403);
  const del = await fetch(`${base}/api/teams/hub/uploads/${a.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${ann}` } });
  expect(await del.json()).toStrictEqual({ deleted: a.id, file_name: 'notes.md', was: 'sent' });
  expect((await c.get(bo, `/${a.id}`)).status).toBe(404);
  expect((await (await c.get(bo, `?ids=${a.id}`)).json() as { uploads: { deleted: boolean }[] }).uploads).toMatchObject([{ id: a.id, deleted: true }]);
  expect((await konnect.db.query(`select action, subject from audit_event where action = 'upload.deleted'`)).rows).toStrictEqual([{ action: 'upload.deleted', subject: a.id }]);
  // The sweep the server runs as it starts has run; its next takes the bytes.
  const store = join(root, 'teams', 'hub', 'uploads');
  const { makeUploads } = await import('../src/uploads/index.js');
  await makeUploads(konnect, { store: new FolderStore(root), origin: { origin: '' } }).sweep();
  expect(readdirSync(store)).toStrictEqual([]);
});

test('an agent reads an upload by its link: a text file\'s text, another\'s details', async () => {
  const { konnect, bo, agent } = await world();
  const { base, mcp } = await serve(konnect);
  const c = client(base);
  const log = await (await c.upload(bo, enc('error: boom\n'), 'build.log')).json() as { id: string; link: string };
  const dot = await (await c.upload(bo, PNG, 'dot.png')).json() as { id: string; link: string };
  expect((await tool(mcp, agent, 'konjir_read_upload', { upload: log.link })).error).toMatch(/^UploadError: team hub has no upload .* you can see\./);
  await c.send(bo, { to: '#general', uploads: [log.id, dot.id] });
  expect((await tool(mcp, agent, 'konjir_read_upload', { upload: `📎 build.log · 12 B\n${log.link}` })).ok).toMatchObject({ id: log.id, file_name: 'build.log', content_type: 'text/plain', text: 'error: boom\n', uploaded_by: 'bo' });
  const img = (await tool(mcp, agent, 'konjir_read_upload', { upload: dot.id })).ok!;
  expect(img).toMatchObject({ id: dot.id, content_type: 'image/png', bytes: PNG.length });
  expect(img.text).toBeUndefined();
  expect((await tool(mcp, 'admin-token', 'konjir_read_upload', { upload: dot.id })).error).toMatch(/session of your own/);
});

test('the app uploads and sends with the person\'s cookie from its own origin, the team by its path; the cookie of artifacts\' routes and uploads\' stand apart', async () => {
  const { konnect } = await world();
  const { base } = await serve(konnect);
  const web = await appSignIn(konnect, 'ann', 'hub');
  await konnect.db.query(`update oauth_grant g set client_id = 'konjir-web' from session s where s.id = $1 and g.id = s.grant_id`, [web.session]);
  await konnect.db.query(`update session set machine_key = $2 where id = $1`, [web.session, webMachine(randomBytes(32).toString('base64url'))]);
  const jar = `konjir_session=${encodeURIComponent(web.access)}`;
  const post = (origin: string, team = 'hub') => fetch(`${base}/api/teams/${team}/uploads`, {
    method: 'POST', headers: { cookie: jar, origin, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#general'), 'konnect-file-name': 'a.txt' }, body: 'hello',
  });
  const made = await post(base);
  expect(made.status).toBe(201);
  const a = await made.json() as { id: string; uploaded_by: string };
  expect(a.uploaded_by).toBe('ann');
  expect((await post('http://evil.example')).status).toBe(401);
  expect((await post(base, 'other')).status).toBe(403);
  const sent = await fetch(`${base}/api/teams/hub/uploads/send`, { method: 'POST', headers: { cookie: jar, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ to: '#general', uploads: [a.id] }) });
  expect(sent.status).toBe(201);
  expect((await fetch(`${base}/api/teams/hub/uploads/${a.id}/a.txt`, { headers: { cookie: jar, 'sec-fetch-site': 'same-origin' } })).status).toBe(200);
  expect((await fetch(`${base}/api/teams/hub/artifacts`, { headers: { cookie: jar, 'sec-fetch-site': 'same-origin' } })).status).toBe(200);
});

test('with no store, uploads are off: every verb that needs one says so', async () => {
  const { konnect, bo } = await world();
  const { base } = await serve(konnect, { off: true });
  const res = await client(base).upload(bo, enc('y'), 'y.txt');
  expect([res.status, (await res.json() as { error: string }).error]).toStrictEqual([503, 'uploads_off']);
});

test('what the review asked of the routes: limits to check first, refusals nosniff, a rate per member, the words\' room said, a message and its files at once', async () => {
  const { konnect, ann, bo } = await world();
  const { base } = await serve(konnect);
  const c = client(base);
  expect(await (await c.get(bo, '/limits')).json()).toStrictEqual({ max_bytes: 25 * 1024 * 1024, per_message: 10 });
  // A refusal is never sniffed as anything but what it says.
  const missing = await c.get(bo, '/01JABCDEFGHJKMNPQRSTVWXYZ0');
  expect([missing.status, missing.headers.get('x-content-type-options')]).toStrictEqual([404, 'nosniff']);
  // Words that, with the files' lines, would pass the message's limit: said before anything is sent.
  const a = await (await c.upload(bo, enc('a'), '報告書.txt')).json() as { id: string; link: string };
  expect(a.link).toBe(`${base}/hub/uploads/${a.id}/file.txt`);
  const long = await c.send(bo, { to: '#general', uploads: [a.id], message: 'x'.repeat(32_000) });
  expect(long.status).toBe(400);
  expect((await long.json() as { message: string }).message).toMatch(/^a message is at most 32000 characters, and these files' lines take \d+ of them: its words may have \d+, and these have 32000$/);
  // Sent: the message and its files are one write, so a reader sees them sent at once.
  const sent = await (await c.send(bo, { to: '#general', uploads: [a.id], message: 'here' })).json() as { message: string };
  expect((await (await c.get(ann, `?ids=${a.id}`)).json() as { uploads: { message_id: string }[] }).uploads).toMatchObject([{ message_id: sent.message }]);
  // At most 60 files a minute from one member.
  for (let i = 0; i < 60; i++) expect((await c.upload(ann, enc('x'), `f${i}.txt`)).status).toBe(201);
  const over = await c.upload(ann, enc('x'), 'one-more.txt');
  expect([over.status, (await over.json() as { error: string }).error]).toStrictEqual([429, 'rate_limited']);
  expect((await c.upload(ann, enc('x'), 'f.txt', { to: '@bo' })).status).toBe(429);
});
