// References to the team's items (docs/plans/konnect-references.md; apps/server/src/items, and each
// module's provider): konjir_find_items over channels, artifacts and uploads, what each session can
// open, those of `in` first; konjir_read_items, whose forbidden says nothing of what it hides; and
// an artifact made from an upload (konjir_artifact_from_upload, and its route for the app).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from '@jest/globals';
import { LimitError, type Konnect } from '@konjir/engine';
import type { Artifacts } from '@konjir/artifacts';
import type { Uploads } from '@konjir/uploads';
import { FolderStore } from '@konjir/blob-store';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';
import { artifactFromUpload } from '../src/artifact-from-upload/from-upload.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

async function serve(konnect: Konnect) {
  const root = mkdtempSync(join(tmpdir(), 'items-'));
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

/** Team hub: ann owns it; bo and cy are members; ann's agent ann-claude. Team other: zed. */
async function world() {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo', 'cy', 'zed']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.createTeam('other', { owner: 'zed' });
  for (const id of ['bo', 'cy', 'ann-claude']) await konnect.grant('hub', id, 'write');
  return {
    konnect,
    ann: await konnect.openSession('ann', { team: 'hub' }),
    bo: await konnect.openSession('bo', { team: 'hub' }),
    cy: await konnect.openSession('cy', { team: 'hub' }),
    agent: await konnect.openSession('ann-claude', { team: 'hub' }),
    zed: await konnect.openSession('zed', { team: 'other' }),
  };
}

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = Uint8Array.from(Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'));

/** Uploads a file to `to` and sends it there; gives the upload and its message. */
async function sendFile(base: string, token: string, to: string, name: string, bytes: Uint8Array, o: { team?: string; send?: boolean } = {}) {
  const team = o.team ?? 'hub';
  const up = await (await fetch(`${base}/api/teams/${team}/uploads`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent(to), 'konnect-file-name': encodeURIComponent(name) }, body: Buffer.from(bytes),
  })).json() as { id: string; link: string };
  if (o.send === false) return { ...up, message: null };
  const sent = await (await fetch(`${base}/api/teams/${team}/uploads/send`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ to, uploads: [up.id] }),
  })).json() as { message: string };
  return { ...up, message: sent.message };
}

async function publish(mcp: string, token: string, to: string, title: string, content = `# ${title}\n`) {
  const r = await tool(mcp, token, 'konjir_publish_artifact', { to, title, content, file_name: 'doc.md' });
  if (!r.ok) throw new Error(r.error);
  return r.ok.artifact as { id: string; link: string };
}

test('konjir_find_items finds what the session can open whose titles have the words: channels, artifacts and files, those in `in` first, each with the ref a message carries', async () => {
  const { konnect, ann, bo, cy } = await world();
  const { mcp, base } = await serve(konnect);
  await konnect.makeChannel(bo, 'deploy');
  await konnect.makeChannel(bo, 'redeploys');
  const inDeploy = await publish(mcp, bo, '#deploy', 'Deploy notes');
  const runbook = await publish(mcp, bo, '#general', 'Deploy runbook');
  await publish(mcp, bo, 'cy', 'Deploy secrets');
  const log = await sendFile(base, bo, '#general', 'deploy-1214.log', enc('ok\n'));
  await sendFile(base, bo, 'cy', 'deploy-keys.txt', enc('k\n'));
  await sendFile(base, bo, '#general', 'deploy-pending.txt', enc('p\n'), { send: false });

  const found = (await tool(mcp, ann, 'konjir_find_items', { query: '#Deploy' })).ok!;
  expect(found.kinds).toStrictEqual(['channel', 'artifact', 'upload']);
  // Neither bo and cy's DM, nor bo's pending file.
  expect(found.items.map((i: { kind: string; title: string }) => `${i.kind}:${i.title}`)).toStrictEqual([
    'channel:deploy', 'channel:redeploys', 'artifact:Deploy runbook', 'artifact:Deploy notes', 'upload:deploy-1214.log',
  ]);
  const [channel, , artifact, , file] = found.items;
  expect(channel).toStrictEqual({ kind: 'channel', id: 'deploy', title: 'deploy', href: `${base}/hub/c/channel/deploy`, ref: '#deploy', where: null, by: 'bo', at: expect.any(String), glyph: 'channel' });
  expect(artifact).toStrictEqual({
    kind: 'artifact', id: runbook.id, title: 'Deploy runbook', href: `${base}/hub/artifacts/${runbook.id}`, ref: `[Deploy runbook](${base}/hub/artifacts/${runbook.id})`,
    where: { label: '#general', to: '#general' }, by: 'bo', at: expect.any(String), glyph: 'markdown', detail: 'Document · v1',
  });
  expect(file).toStrictEqual({
    kind: 'upload', id: log.id, title: 'deploy-1214.log', href: log.link, ref: `[deploy-1214.log](${log.link})`,
    where: { label: '#general', to: '#general' }, by: 'bo', at: expect.any(String), glyph: 'file', detail: '3 B',
  });

  // In #deploy, its own come first; a DM's to the two in it.
  const here = (await tool(mcp, ann, 'konjir_find_items', { query: 'deploy', in: '#deploy', kinds: ['artifact', 'channel'], limit: 1 })).ok!;
  expect(here.items.map((i: { kind: string; id: string }) => `${i.kind}:${i.id}`)).toStrictEqual(['channel:deploy', `artifact:${inDeploy.id}`]);
  const cys = (await tool(mcp, cy, 'konjir_find_items', { query: 'deploy', in: 'bo', kinds: ['artifact', 'upload'] })).ok!;
  expect(cys.items.map((i: { title: string; where: { label: string } }) => `${i.title} ${i.where.label}`)).toStrictEqual([
    'Deploy secrets @bo', 'Deploy runbook #general', 'Deploy notes #deploy', 'deploy-keys.txt @bo', 'deploy-1214.log #general',
  ]);
  // Nothing typed: the newest. A kind this installation doesn't have: none.
  expect((await tool(mcp, ann, 'konjir_find_items', { query: '', kinds: ['upload', 'poll'] })).ok!.items.map((i: { title: string }) => i.title)).toStrictEqual(['deploy-1214.log']);
  // The sent files ann can see, a page at a time (the app's Files list).
  const list = async (q: string) => await (await fetch(`${base}/api/teams/hub/uploads?list=1&${q}`, { headers: { authorization: `Bearer ${ann}` } })).json() as { uploads: { file_name: string; id: string }[]; next: string | null };
  const page = await list('limit=1');
  expect([page.uploads.map((u) => u.file_name), page.next]).toStrictEqual([['deploy-1214.log'], null]);
  expect(await list(`before=${log.id}`)).toStrictEqual({ uploads: [], next: null });
  expect((await list('q=KEYS&in=bo')).uploads).toStrictEqual([]);
  // `in` a conversation the session hasn't (no such channel, someone not a member): nothing first, no failure.
  const anywhere = (await tool(mcp, ann, 'konjir_find_items', { query: 'deploy', kinds: ['artifact'] })).ok!.items;
  expect((await tool(mcp, ann, 'konjir_find_items', { query: 'deploy', in: '#nowhere', kinds: ['artifact'] })).ok!.items).toStrictEqual(anywhere);
  expect((await tool(mcp, ann, 'konjir_find_items', { query: 'deploy', in: 'gone-member', kinds: ['artifact'] })).ok!.items).toStrictEqual(anywhere);
  expect((await tool(mcp, 'admin-token', 'konjir_find_items', { query: 'x' })).error).toMatch(/session of your own/);
});

test('konjir_read_items reads every reference at once: ok with the live item, forbidden with nothing else, gone once deleted, unknown for another team\'s, another host\'s or nonsense', async () => {
  const { konnect, ann, bo, cy, zed } = await world();
  const { mcp, base } = await serve(konnect);
  const runbook = await publish(mcp, bo, '#general', 'Deploy runbook');
  const secret = await publish(mcp, bo, 'cy', 'Secret plan');
  const old = await publish(mcp, bo, '#general', 'Old plan');
  const dot = await sendFile(base, bo, '#general', 'dot.png', PNG);
  const keys = await sendFile(base, bo, 'cy', 'keys.txt', enc('hunter2\n'));
  const gone = await sendFile(base, bo, '#general', 'gone.txt', enc('x\n'));
  const pending = await sendFile(base, bo, '#general', 'pending.txt', enc('x\n'), { send: false });
  const theirs = await sendFile(base, zed, '#general', 'theirs.txt', enc('x\n'), { team: 'other' });
  await tool(mcp, bo, 'konjir_delete_artifact', { artifact: old.id });
  await fetch(`${base}/api/teams/hub/uploads/${gone.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${bo}` } });
  await konnect.makeChannel(bo, 'deploy');
  // Renamed since it was linked: read live.
  await konnect.db.query(`update artifact set title = 'Deploy runbook v2' where id = $1`, [runbook.id]);

  const links = [
    `${runbook.link}?v=1`, secret.link, old.link, dot.link, keys.link, gone.link, pending.link, theirs.link,
    `https://evil.example.com/hub/artifacts/${runbook.id}`, `/hub/artifacts/${runbook.id}`, `${base}/other/artifacts/${runbook.id}`,
    '#deploy', `${base}/hub/c/channel/deploy`, '#nowhere', 'nonsense',
  ];
  const { results } = (await tool(mcp, ann, 'konjir_read_items', { links })).ok!;
  expect(results.map((r: { state: string }) => r.state)).toStrictEqual([
    'ok', 'forbidden', 'gone', 'ok', 'forbidden', 'gone', 'forbidden', 'unknown',
    'unknown', 'unknown', 'unknown',
    'ok', 'ok', 'unknown', 'unknown',
  ]);
  expect(results[0]).toMatchObject({ link: links[0], item: { kind: 'artifact', id: runbook.id, title: 'Deploy runbook v2', detail: 'Document · v1' } });
  expect(results[3].item).toMatchObject({ kind: 'upload', id: dot.id, glyph: 'image', thumb: `/api/teams/hub/uploads/${dot.id}`, title: 'dot.png' });
  expect(results[11].item).toMatchObject({ kind: 'channel', id: 'deploy', ref: '#deploy' });
  // What ann can't open, she's told no more of: no title, name, size, conversation or maker.
  for (const i of [1, 2, 4, 5, 6, 7, 8]) expect(Object.keys(results[i]).sort()).toStrictEqual(['link', 'state']);
  // Beyond the link she gave, which is all she knew.
  const said = JSON.stringify([results[1], results[4], results[6]].map(({ link: _link, ...rest }: { link: string }) => rest));
  for (const hidden of ['Secret', 'keys', 'pending', 'hunter2', '@bo', 'cy', 'bytes', '"by"']) expect(said.includes(hidden)).toBe(false);

  // Those in the DM read them; bo reads his own pending file, which says so.
  const theirsNow = (await tool(mcp, cy, 'konjir_read_items', { links: [secret.link, keys.link] })).ok!.results;
  expect(theirsNow.map((r: { state: string; item?: { where: { label: string } } }) => [r.state, r.item?.where.label])).toStrictEqual([['ok', '@bo'], ['ok', '@bo']]);
  expect((await tool(mcp, bo, 'konjir_read_items', { links: [pending.link] })).ok!.results[0].item).toMatchObject({ id: pending.id, pending: true });
  // An owner reads their agent's DMs, but sends in none: where.to says so.
  const viaAgent = await publish(mcp, cy, 'ann-claude', 'For the agent');
  expect((await tool(mcp, ann, 'konjir_read_items', { links: [viaAgent.link] })).ok!.results[0].item.where).toStrictEqual({ label: '@ann-claude and @cy', to: null });
  expect((await tool(mcp, ann, 'konjir_read_items', { links: Array(201).fill('x') })).error).toBeTruthy();
  // One link too long to be a reference is unknown; the rest of the read is answered as ever.
  const long = `${base}/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0/${'x'.repeat(3000)}.log`;
  expect((await tool(mcp, ann, 'konjir_read_items', { links: [long, viaAgent.link] })).ok!.results.map((r: { state: string }) => r.state)).toStrictEqual(['unknown', 'ok']);
});

test('konjir_artifact_from_upload copies a file into a new artifact in its conversation, posted in reply to its message; the upload stays; only whoever can read it and send there', async () => {
  const { konnect, ann, bo, cy } = await world();
  const { mcp, base } = await serve(konnect);
  const notes = await sendFile(base, bo, '#general', 'notes.md', enc('# Notes\n\nhello\n'));
  const made = (await tool(mcp, ann, 'konjir_artifact_from_upload', { upload: notes.link })).ok!;
  expect(made.artifact).toMatchObject({ title: 'notes', kind: 'markdown', conversation: '#general', made_by: 'ann', latest_version: 1 });
  expect(made.artifact.version).toMatchObject({ n: 1, bytes: 15, file_name: 'notes.md' });
  const card = (await konnect.readChannel(bo, 'general')).messages.at(-1)!;
  expect([card.id, card.from, card.reply_to, card.message]).toStrictEqual([made.message, 'ann', notes.message, `📎 notes · document\n${base}/hub/artifacts/${made.artifact.id}`]);
  expect((await tool(mcp, bo, 'konjir_read_artifact', { artifact: made.artifact.id })).ok!.text).toBe('# Notes\n\nhello\n');
  const audit = (await konnect.db.query<{ detail: Record<string, unknown> }>(`select detail from audit_event where action = 'artifact.made' and subject = $1`, [made.artifact.id])).rows;
  expect(audit[0]!.detail).toMatchObject({ from_upload: notes.id, kind: 'markdown' });
  // The upload is as it was.
  expect((await tool(mcp, bo, 'konjir_read_upload', { upload: notes.id })).ok).toMatchObject({ id: notes.id, message_id: notes.message, deleted: false });

  // Kinds by name and type: code with its language, an image; a title given.
  const code = await sendFile(base, bo, '#general', 'main.py', enc('print(1)\n'));
  expect((await tool(mcp, bo, 'konjir_artifact_from_upload', { upload: code.id, title: 'The script' })).ok!.artifact).toMatchObject({ title: 'The script', kind: 'code', language: 'python' });
  const dot = await sendFile(base, bo, '#general', 'dot.png', PNG);
  expect((await tool(mcp, bo, 'konjir_artifact_from_upload', { upload: dot.id })).ok!.artifact).toMatchObject({ kind: 'image', title: 'dot' });

  // A DM's file: those in it make one there; anyone else is told it isn't there; an owner reading their agent's can't send there.
  const keys = await sendFile(base, bo, 'cy', 'keys.txt', enc('k\n'));
  expect((await tool(mcp, ann, 'konjir_artifact_from_upload', { upload: keys.id })).error).toMatch(/^UploadError: team hub has no upload .* you can see/);
  expect((await tool(mcp, cy, 'konjir_artifact_from_upload', { upload: keys.id })).ok!.artifact).toMatchObject({ conversation: '@bo', kind: 'code' });
  const forAgent = await sendFile(base, cy, 'ann-claude', 'brief.md', enc('# hi\n'));
  expect((await tool(mcp, ann, 'konjir_artifact_from_upload', { upload: forAgent.id })).error).toMatch(/^ArtifactError: you can't send in @ann-claude and @cy, so you can't make an artifact there/);

  // Artifacts' limits hold.
  expect((await tool(mcp, 'admin-token', 'konjir_admin_set_setting', { key: 'artifacts.max_version_bytes', value: 1024 })).ok).toMatchObject({ value: 1024 });
  const big = await sendFile(base, bo, '#general', 'big.log', enc('x'.repeat(2048)));
  expect((await tool(mcp, bo, 'konjir_artifact_from_upload', { upload: big.id })).error).toMatch(/^ArtifactError: a version of an artifact is at most 1 KB on this installation, and big\.log is 2 KB\. Nothing was written/);
});

test('an upload not yet sent is refused, not copied; publishing is tried again without the reply only when the reply\'s message is gone', async () => {
  const { konnect, bo } = await world();
  const { mcp, base } = await serve(konnect);
  const pending = await sendFile(base, bo, '#general', 'draft.md', enc('# draft\n'), { send: false });
  expect((await tool(mcp, bo, 'konjir_artifact_from_upload', { upload: pending.id })).error).toMatch(/^UploadError: draft\.md isn't sent yet/);

  const tries: Record<string, unknown>[] = [];
  const fakeUploads = {
    forCopy: async () => ({ upload: { id: 'u1', file_name: 'a.md', content_type: 'text/markdown', bytes: 3, message_id: 'm1', conversation: '#general' }, to: '#general', read: async () => enc('# a') }),
  } as unknown as Uploads;
  const artifactsFailing = (first: Error) => ({
    maxVersionBytes: async () => 1024,
    publish: async (_t: string, input: Record<string, unknown>) => {
      tries.push(input);
      if (tries.length === 1) throw first;
      return { artifact: { id: 'a1' }, message: 'm2' };
    },
  }) as unknown as Artifacts;
  // Another failure (one that may have come after the card was posted) isn't tried again.
  await expect(artifactFromUpload(artifactsFailing(new Error('the database went away')), fakeUploads, 't', { upload: 'u1' })).rejects.toThrow('the database went away');
  expect(tries).toHaveLength(1);
  tries.length = 0;
  const made = await artifactFromUpload(artifactsFailing(new LimitError('reply_to names no message of #general in team hub: give the id of one, or leave it out')), fakeUploads, 't', { upload: 'u1' });
  expect(made.message).toBe('m2');
  expect(tries.map((t) => t.replyTo)).toStrictEqual(['m1', undefined]);
});

test('the app makes an artifact of a file at POST /api/teams/:team/uploads/:id/artifact', async () => {
  const { konnect, bo, ann } = await world();
  const { base } = await serve(konnect);
  const page = await sendFile(base, bo, '#general', 'page.html', enc('<!doctype html><p>hi</p>'));
  const post = (token: string, id: string, body: unknown, team = 'hub') => fetch(`${base}/api/teams/${team}/uploads/${id}/artifact`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = await post(ann, page.id, { title: 'The page' });
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({ artifact: { title: 'The page', kind: 'html', made_by: 'ann' }, message: expect.any(String) });
  expect((await post(ann, '01JABCDEFGHJKMNPQRSTVWXYZ0', {})).status).toBe(404);
  expect((await post(ann, page.id, { title: 3 })).status).toBe(400);
  expect((await post(ann, page.id, {}, 'other')).status).toBe(403);
  expect((await fetch(`${base}/api/teams/hub/uploads/${page.id}/artifact`, { method: 'POST' })).status).toBe(401);
});
