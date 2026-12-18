// The artifacts module on its own: a fake host stands in for the engine (who a session is, what it
// may read and send to), so these tests say what the module decides; the server's tests run it
// against the engine. The database is a real one, at the newest migration.
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, test } from '@jest/globals';
import { Settings } from '@konjir/engine';
import { openKonnect } from '@konjir/engine/testing';
import {
  ArtifactError, Artifacts, FolderStore, S3Store, artifactKey, keyOf, checkScriptSources, defineArtifactSettings, detect, framePolicy, framedHtml, artifactLinkIn,
  type ArtifactHost, type ConversationRef, type Who,
} from '../src/index.js';

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/**
 * Team hub: ann (owns it), bo, ann's agent ann-rev; team other: zed. Tokens are the actors' names.
 * Channels: #general (c1) in hub. Everyone in hub reads and sends in #general; a DM is read by the
 * two in it and the owner of an agent in it.
 */
function world(general: string, docs = '') {
  const who: Record<string, Who> = {
    ann: { team: 'hub', actor: 'ann', kind: 'person', owner: null, owns_team: true, admin: false },
    bo: { team: 'hub', actor: 'bo', kind: 'person', owner: null, owns_team: false, admin: false },
    'ann-rev': { team: 'hub', actor: 'ann-rev', kind: 'agent', owner: 'ann', owns_team: false, admin: false },
    cy: { team: 'hub', actor: 'cy', kind: 'person', owner: null, owns_team: false, admin: true },
    zed: { team: 'other', actor: 'zed', kind: 'person', owner: null, owns_team: true, admin: false },
  };
  const sent: { as: string; to: string; body: string; replyTo?: string }[] = [];
  const audit: string[] = [];
  const gone = new Set<string>();
  const host: ArtifactHost = {
    async whoIs(t) { if (!who[t]) throw new Error('no session'); return who[t]; },
    async conversationTo(t, to) {
      if (to === '#general') return { channel_id: general, channel: 'general' };
      if (to === '#docs' && docs) return { channel_id: docs, channel: 'docs' };
      const other = to.replace(/^@/, '');
      if (!who[other] || who[other].team !== who[t].team || other === t) throw new Error(`${to} is not a member`);
      return { dm: [t, other].sort() as [string, string] };
    },
    async conversationAccess(t, c: ConversationRef, team) {
      const me = who[t];
      if (me.team !== team) return { read: false, send: false, label: '', to: null };
      if ('channel_id' in c && c.channel_id === docs) return { read: true, send: true, label: '#docs', to: '#docs' };
      if ('channel_id' in c) return c.channel_id === general ? { read: true, send: true, label: '#general', to: '#general' } : { read: false, send: false, label: '', to: null };
      const [a, b] = c.dm;
      if (t === a || t === b) { const o = t === a ? b : a; return { read: true, send: true, label: `@${o}`, to: o }; }
      const read = [a, b].some((x) => who[x]?.owner === t);
      return { read, send: false, label: read ? `@${a} and @${b}` : '', to: null };
    },
    async send(t, to, body, opts) { sent.push({ as: t, to, body, ...opts }); return { id: `m${sent.length}` }; },
    async ownerOf(a) { return who[a]?.owner ?? null; },
    async teamLive(team) { return !gone.has(team) && team !== 'archived'; },
    async audit(e) { audit.push(`${e.actor} ${e.action} ${e.subject}`); },
    appLink: (team, id, v) => `https://konnect.example.com/${team}/artifacts/${id}${v ? `?v=${v}` : ''}`,
    publicLink: (token) => `https://konnect.example.com/a/${token}`,
  };
  return { host, sent, audit, gone };
}

async function setUp(o: { store?: 'none'; docs?: true } = {}) {
  const konnect = await openKonnect();
  // The rows the module's tables refer to: actors, teams and #general.
  for (const id of ['ann', 'bo', 'cy', 'zed']) await konnect.addActor(id);
  await konnect.addActor('ann-rev', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.createTeam('other', { owner: 'zed' });
  const general = (await konnect.db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = 'general'`)).rows[0].id;
  const settings = new Settings(konnect.db);
  const keys = defineArtifactSettings(settings);
  const dir = mkdtempSync(join(tmpdir(), 'konnect-artifacts-'));
  let docs = '';
  if (o.docs) {
    const s = await konnect.openSession('ann', { team: 'hub' });
    await konnect.makeChannel(s, 'docs');
    docs = (await konnect.db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = 'docs'`)).rows[0].id;
  }
  const w = world(general, docs);
  const artifacts = new Artifacts({ db: konnect.db, store: o.store === 'none' ? null : new FolderStore(dir), host: w.host, settings: { registry: settings, keys } });
  return { ...w, artifacts, settings, dir, konnect };
}

test('an agent publishes a page in #general: one message carries its card, and everyone in the team sees it', async () => {
  const { artifacts, sent, audit } = await setUp();
  const { artifact, message } = await artifacts.publish('ann-rev', { to: '#general', bytes: enc('<h1>Pricing</h1>'), fileName: 'pricing.html', message: 'Here is the page' });
  expect(artifact).toMatchObject({ title: 'pricing', kind: 'html', edit: 'maker', conversation: '#general', made_by: 'ann-rev', latest_version: 1, can_edit: true, can_manage: true, public: null });
  expect(artifact.version).toMatchObject({ n: 1, bytes: 16, content_type: 'text/html; charset=utf-8', file_name: 'pricing.html' });
  expect(message).toBe('m1');
  expect(sent[0]).toStrictEqual({ as: 'ann-rev', to: '#general', body: `Here is the page\n\n📎 pricing · page\n${artifact.link}` });
  expect(artifactLinkIn(sent[0].body)).toStrictEqual({ team: 'hub', id: artifact.id, version: null });
  expect(audit).toStrictEqual([`ann-rev artifact.made ${artifact.id}`]);
  // bo sees it, can't edit or manage it; zed, in another team, doesn't know it is there.
  expect(await artifacts.get('bo', artifact.id, { text: true })).toMatchObject({ text: '<h1>Pricing</h1>', can_edit: false, can_manage: false, versions: [expect.objectContaining({ n: 1 })] });
  await expect(artifacts.get('zed', artifact.id)).rejects.toThrow(/team other has no artifact .* you can see/);
  // Its owner and the team's owner manage it.
  expect((await artifacts.get('ann', artifact.id)).can_manage).toBe(true);
});

test('versions: only who may edit adds one, as a reply to its first message; edit members lets anyone who can send; Copy as new is the way otherwise', async () => {
  const { artifacts, sent } = await setUp();
  const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc('# Plan'), title: 'The plan', kind: 'markdown' });
  await expect(artifacts.addVersion('ann-rev', artifact.id, { bytes: enc('# Plan 2') })).rejects.toThrow(/only bo, its owner and the team's owner add versions of The plan/);
  // The team's owner may.
  const two = await artifacts.addVersion('ann', artifact.id, { bytes: enc('# Plan 2'), message: 'tightened' });
  expect(two.artifact).toMatchObject({ latest_version: 2, version: { n: 2, made_by: 'ann' } });
  expect(sent[1]).toStrictEqual({ as: 'ann', to: '#general', body: `tightened\n\n📎 Updated The plan to v2\n${two.artifact.link}`, replyTo: 'm1' });
  // bo opens it to anyone who can send there.
  await expect(artifacts.setEdit('ann-rev', artifact.id, 'members')).rejects.toThrow(/only bo, its owner and the team's owner change who edits/);
  expect((await artifacts.setEdit('bo', artifact.id, 'members')).edit).toBe('members');
  expect((await artifacts.addVersion('ann-rev', artifact.id, { bytes: enc('# Plan 3') })).artifact.latest_version).toBe(3);
  // Each version is kept, and read at its number.
  expect((await artifacts.get('bo', artifact.id, { version: 1, text: true })).text).toBe('# Plan');
  expect((await artifacts.get('bo', artifact.id, { text: true })).text).toBe('# Plan 3');
  await expect(artifacts.get('bo', artifact.id, { version: 9 })).rejects.toThrow(/has no version 9: it has 3/);
});

test('a direct conversation\'s artifact: the two in it see it, and an agent\'s owner too, who adds no message there', async () => {
  const { artifacts, sent } = await setUp();
  const { artifact } = await artifacts.publish('ann-rev', { to: 'bo', bytes: PNG, fileName: 'shot.png' });
  expect(artifact).toMatchObject({ kind: 'image', conversation: '@bo' });
  expect((await artifacts.get('bo', artifact.id)).conversation).toBe('@ann-rev');
  expect((await artifacts.get('ann', artifact.id)).conversation).toBe('@ann-rev and @bo');
  await expect(artifacts.get('cy', artifact.id)).rejects.toThrow(/no artifact/);
  // ann adds a version as its owner; she can't send in that conversation, so no message says so.
  const v2 = await artifacts.addVersion('ann', artifact.id, { bytes: PNG });
  expect(v2.message).toBeNull();
  expect(sent).toHaveLength(1);
  // cy lists none of it; bo lists it; listing in a conversation.
  expect((await artifacts.list('cy')).artifacts).toStrictEqual([]);
  expect((await artifacts.list('bo', { in: 'ann-rev' })).artifacts.map((a) => a.id)).toStrictEqual([artifact.id]);
  expect((await artifacts.list('bo', { in: '#general' })).artifacts).toStrictEqual([]);
  // Listing by words in the title, any case, past the newest that don't have them.
  const { artifact: plan } = await artifacts.publish('bo', { to: '#general', bytes: enc('# Old plan'), fileName: 'plan.md', title: 'The Old Plan' });
  for (let i = 0; i < 3; i++) await artifacts.publish('bo', { to: '#general', bytes: enc(`# n${i}`), fileName: `n${i}.md` });
  expect((await artifacts.list('bo', { query: ' old PLAN ', limit: 1 })).artifacts.map((a) => a.id)).toStrictEqual([plan.id]);
  expect((await artifacts.list('bo', { query: 'nothing like it' })).artifacts).toStrictEqual([]);
});

test('what is published is checked: its kind, its size, its text, its bytes; a team\'s quota when an admin sets one', async () => {
  const { artifacts, settings } = await setUp();
  await expect(artifacts.publish('bo', { to: '#general', bytes: enc('') })).rejects.toThrow(/needs some content/);
  await expect(artifacts.publish('bo', { to: '#general', bytes: new Uint8Array([0xff, 0xfe]), kind: 'markdown' })).rejects.toThrow(/is UTF-8 text, and this isn't: publish it as a file/);
  await expect(artifacts.publish('bo', { to: '#general', bytes: enc('<html>'), fileName: 'x.png' })).rejects.toThrow(/isn't a PNG, JPEG, GIF or WebP image/);
  await expect(artifacts.publish('bo', { to: '#general', bytes: enc('x'), kind: 'zip' })).rejects.toThrow(/kind is one of/);
  await expect(artifacts.publish('bo', { to: '#nope', bytes: enc('x') })).rejects.toThrow(/not a member/);
  await settings.set('artifacts.max_version_bytes', 2048);
  await expect(artifacts.publish('bo', { to: '#general', bytes: new Uint8Array(3000).fill(65), kind: 'code' })).rejects.toThrow(/at most 2 KB on this installation, and this is 3 KB/);
  await settings.set('artifacts.max_version_bytes', null);
  await settings.set('artifacts.team_quota_bytes', 1024 * 1024);
  await artifacts.publish('bo', { to: '#general', bytes: new Uint8Array(700 * 1024).fill(65), kind: 'file' });
  await expect(artifacts.publish('bo', { to: '#general', bytes: new Uint8Array(400 * 1024).fill(65), kind: 'file' })).rejects.toThrow(/team hub's artifacts may take 1.0 MB on this installation, and 700 KB is used/);
  // Uploads at once are counted one after another: of three that each fit alone, only one does.
  await settings.set('artifacts.team_quota_bytes', 2 * 1024 * 1024);
  const at = await Promise.allSettled([1, 2, 3].map(() => artifacts.publish('bo', { to: '#general', bytes: new Uint8Array(1000 * 1024).fill(65), kind: 'file' })));
  expect(at.map((r) => r.status).sort()).toStrictEqual(['fulfilled', 'rejected', 'rejected']);
  expect(at.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason.why === 'too_large')).toBe(true);
});

test('a public link shows the version published, until it is published again; taken down, it shows nothing; an admin setting limits its kinds', async () => {
  const { artifacts, settings } = await setUp();
  const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc('v1'), kind: 'markdown', title: 'Doc' });
  await expect(artifacts.share('ann-rev', artifact.id, { public: true })).rejects.toThrow(/only bo, its owner and the team's owner publish Doc/);
  const shared = await artifacts.share('bo', artifact.id, { public: true });
  const token = shared.public!.url.split('/').pop()!;
  expect(shared.public).toStrictEqual({ url: `https://konnect.example.com/a/${token}`, version: 1 });
  await artifacts.addVersion('bo', artifact.id, { bytes: enc('v2') });
  const seen = await artifacts.published(token);
  expect(seen).toMatchObject({ title: 'Doc', team: 'hub', made_by: 'bo', version: { n: 1 } });
  expect(new TextDecoder().decode(await seen.load())).toBe('v1');
  // Published again: the same link, now v2.
  expect((await artifacts.share('bo', artifact.id, { public: true })).public).toStrictEqual({ url: shared.public!.url, version: 2 });
  expect((await artifacts.published(token)).version.n).toBe(2);
  // Taken down: nothing there; published after, a new link.
  await artifacts.share('ann', artifact.id, { public: false });
  await expect(artifacts.published(token)).rejects.toThrow(/nothing at this link/);
  const again = await artifacts.share('bo', artifact.id, { public: true });
  expect(again.public!.url).not.toBe(shared.public!.url);
  // An admin leaves markdown out of the kinds that may be public: the link shows nothing, and none is made.
  await settings.set('artifacts.public_kinds', ['html', 'image']);
  await expect(artifacts.published(again.public!.url.split('/').pop()!)).rejects.toThrow(/nothing at this link/);
  await expect(artifacts.share('bo', artifact.id, { public: true })).rejects.toThrow(/a markdown artifact can't have a public link on this installation/);
});

test('a public link shows nothing while its channel is deleted, and again once it is restored', async () => {
  const { artifacts, konnect } = await setUp({ docs: true });
  const { artifact } = await artifacts.publish('bo', { to: '#docs', bytes: enc('v1'), kind: 'markdown', title: 'Doc' });
  const token = (await artifacts.share('bo', artifact.id, { public: true })).public!.url.split('/').pop()!;
  const dm = await artifacts.publish('bo', { to: '@ann', bytes: enc('d1'), kind: 'markdown', title: 'Direct' });
  const dmToken = (await artifacts.share('bo', dm.artifact.id, { public: true })).public!.url.split('/').pop()!;
  expect((await artifacts.published(token)).title).toBe('Doc');
  await konnect.db.query(`update channel set deleted_at = now(), deleted_by = 'ann', purge_after = now() + interval '7 days' where team_id = 'hub' and name = 'docs'`);
  await expect(artifacts.published(token)).rejects.toThrow(/nothing at this link/);
  // One in a direct conversation has no channel, and is still there.
  expect((await artifacts.published(dmToken)).title).toBe('Direct');
  await konnect.db.query(`update channel set deleted_at = null, deleted_by = null, purge_after = null where team_id = 'hub' and name = 'docs'`);
  expect((await artifacts.published(token)).title).toBe('Doc');
});

test('a live page is served in its frame with the installation\'s script sources; an admin adds one', async () => {
  const { artifacts, settings } = await setUp();
  const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc('<!DOCTYPE html><html><body>hi</body></html>'), kind: 'html' });
  const f = await artifacts.frame('bo', artifact.id);
  expect(f.policy).toMatch(/^sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: https:\/\/cdnjs\.cloudflare\.com https:\/\/cdn\.jsdelivr\.net https:\/\/unpkg\.com;/);
  expect(f.policy).not.toMatch(/allow-same-origin/);
  expect(f.html.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src \'none\';')).toBe(true);
  await expect(settings.set('artifacts.script_sources', ['http://cdn.example.com'])).rejects.toThrow(/artifacts.script_sources: http:\/\/cdn.example.com isn't an https origin/);
  await settings.set('artifacts.script_sources', ['https://cdn.jsdelivr.net', 'https://esm.sh']);
  expect((await artifacts.frame('bo', artifact.id)).policy).toMatch(/script-src 'unsafe-inline' 'unsafe-eval' blob: https:\/\/cdn\.jsdelivr\.net https:\/\/esm\.sh;/);
  // A diagram loads Mermaid whatever the list says; a document has no frame.
  await settings.set('artifacts.script_sources', []);
  const d = await artifacts.publish('bo', { to: '#general', bytes: enc('graph TD; A-->B'), fileName: 'flow.mmd' });
  expect((await artifacts.frame('bo', d.artifact.id)).policy).toMatch(/script-src 'unsafe-inline' 'unsafe-eval' blob: https:\/\/cdn\.jsdelivr\.net\/npm\/mermaid@11\/dist\/mermaid\.esm\.min\.mjs;/);
  const m = await artifacts.publish('bo', { to: '#general', bytes: enc('# hi'), kind: 'markdown' });
  await expect(artifacts.frame('bo', m.artifact.id)).rejects.toThrow(/a markdown artifact has no frame/);
});

test('deleted, an artifact is gone for everyone at once, and its bytes with the sweep; an erased team\'s go with their rows', async () => {
  const { artifacts, dir, konnect } = await setUp();
  const files = () => readdirSync(dir, { recursive: true }).filter((f) => /[0-9A-Z]{26}$/.test(String(f)) && String(f).split(/[\\/]/).length === 5);
  const a = await artifacts.publish('bo', { to: '#general', bytes: enc('a'), kind: 'code' });
  const b = await artifacts.publish('bo', { to: '#general', bytes: enc('b'), kind: 'code' });
  expect(files()).toHaveLength(2);
  await expect(artifacts.remove('ann-rev', a.artifact.id)).rejects.toThrow(/only bo, its owner, the team's owner and a Konjir admin delete/);
  await artifacts.remove('cy', a.artifact.id);
  await expect(artifacts.get('bo', a.artifact.id)).rejects.toThrow(/no artifact/);
  expect(await artifacts.sweep()).toBe(1);
  expect(files()).toHaveLength(1);
  // The team erased (the engine deletes its rows, ERASED_WITH_TEAM): its objects go with the next sweep.
  await konnect.db.query(`delete from artifact where team_id = 'hub'`);
  expect(files()).toHaveLength(1);
  expect(await artifacts.sweep()).toBe(1);
  expect(files()).toHaveLength(0);
  expect((await konnect.db.query(`select id from artifact where id = $1`, [b.artifact.id])).rows).toStrictEqual([]);
});

test('an object the store can\'t delete waits at the back of the queue, and never holds up the rest', async () => {
  const { konnect } = await setUp();
  const bad = 'teams/hub/artifacts/01JABCDEFGHJKMNPQRSTVWXYZ0/01JABCDEFGHJKMNPQRSTVWXYZ1';
  const good = 'teams/hub/artifacts/01JABCDEFGHJKMNPQRSTVWXYZ2/01JABCDEFGHJKMNPQRSTVWXYZ3';
  // Another module's key, queued here by mistake: never given to the shared store, and let go.
  const upload = 'teams/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ4';
  await konnect.db.query(`insert into artifact_purge(storage_key, queued_at) values ($1, now() - interval '1 hour'), ($2, now()), ($3, now())`, [bad, good, upload]);
  const deleted: string[] = [];
  const asked: string[] = [];
  const store = { where: 'test', put: async () => undefined, get: async () => new Uint8Array(), read: async () => Readable.from([]),
    delete: async (k: string[]) => { asked.push(...k); deleted.push(...k.filter((x) => x !== bad)); return k.filter((x) => x === bad); } };
  const s = new Settings(konnect.db);
  const artifacts = new Artifacts({ db: konnect.db, store, host: world('x').host, settings: { registry: s, keys: defineArtifactSettings(s) } });
  expect(await artifacts.sweep()).toBe(1);
  expect(deleted).toStrictEqual([good]);
  expect(asked).not.toContain(upload);
  const left = (await konnect.db.query<{ storage_key: string; recent: boolean }>(`select storage_key, queued_at > now() - interval '1 minute' as recent from artifact_purge`)).rows;
  expect(left).toStrictEqual([{ storage_key: bad, recent: true }]);
});

test('with no store, artifacts are off and every verb that needs one says so', async () => {
  const { artifacts } = await setUp({ store: 'none' });
  expect(artifacts.on).toBe(false);
  const off = artifacts.publish('bo', { to: '#general', bytes: enc('x') });
  await expect(off).rejects.toBeInstanceOf(ArtifactError);
  await expect(off).rejects.toThrow(/artifacts are off on this installation/);
  expect((await artifacts.list('bo')).artifacts).toStrictEqual([]);
});

test('kinds, links and sources, as the module reads them', () => {
  expect(detect({ fileName: 'a.ts' })).toStrictEqual({ kind: 'code', language: 'typescript' });
  expect(detect({ fileName: 'Dockerfile' })).toStrictEqual({ kind: 'code', language: 'dockerfile' });
  expect(detect({ contentType: 'text/markdown' })).toStrictEqual({ kind: 'markdown', language: null });
  expect(detect({ fileName: 'x.bin' })).toStrictEqual({ kind: 'file', language: null });
  expect(detect({ kind: 'code', language: 'Rust' })).toStrictEqual({ kind: 'code', language: 'rust' });
  expect(artifactLinkIn('see /hub/artifacts/01JABCDEFGHJKMNPQRSTVWXYZ0?v=3 there')).toStrictEqual({ team: 'hub', id: '01JABCDEFGHJKMNPQRSTVWXYZ0', version: 3 });
  expect(checkScriptSources(['https://a.example', 'https://a.example', 'https://b.example/lib/'])).toStrictEqual(['https://a.example', 'https://b.example/lib/']);
  expect(() => checkScriptSources(['https://a.example/x?y'])).toThrow(/isn't an https origin/);
  expect(framedHtml('<p>x</p>', framePolicy([]))).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src/);
});

test('the store is the installation\'s (@konjir/blob-store): artifacts read and write only keys of their own', async () => {
  const key = keyOf('hub', '01JABCDEFGHJKMNPQRSTVWXYZ0', '01JABCDEFGHJKMNPQRSTVWXYZ1');
  expect(artifactKey(key)).toBe(key);
  for (const k of ['teams/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0', '../etc/passwd']) expect(() => artifactKey(k)).toThrow(/not an artifact's key/);
  const store = new S3Store('konnect-artifacts', { client: { send: async () => ({}) } });
  expect(store.where).toBe('s3://konnect-artifacts');
  expect(() => new S3Store('Bad_Bucket')).toThrow(/KONJIR_ARTIFACT_BUCKET is an S3 bucket's name/);
});

describe('tables', () => {
  const CSV = 'item,qty\r\napples,3\r\npears,5\r\n';

  test('a .csv is a table, kept as CSV; one that isn\'t a table konnect keeps, unless called one, is code (csv)', async () => {
    const { artifacts } = await setUp();
    const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc(CSV), fileName: 'stock.csv' });
    expect(artifact).toMatchObject({ title: 'stock', kind: 'table', language: null, version: { content_type: 'text/csv; charset=utf-8' } });
    const open = enc('a,b\n"never closed\n');
    expect((await artifacts.publish('bo', { to: '#general', bytes: open, fileName: 'odd.csv' })).artifact).toMatchObject({ kind: 'code', language: 'csv' });
    await expect(artifacts.publish('bo', { to: '#general', bytes: open, kind: 'table' })).rejects.toThrow(/isn't a table konnect keeps: a quote opened in row 2 is never closed/);
    await expect(artifacts.addVersion('bo', artifact.id, { bytes: open })).rejects.toThrow(/isn't a table konnect keeps/);
  });

  test('an edit applies its ops to the latest version, as one new version; the first is said in the conversation, those soon after are quiet unless they give words', async () => {
    const { artifacts, sent, audit } = await setUp();
    const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc(CSV), title: 'Stock', kind: 'table', edit: 'members' });
    expect(sent).toHaveLength(1);
    // Published just now: an edit right after is quiet.
    const one = await artifacts.editTable('ann-rev', artifact.id, [{ op: 'set', row: 0, column: 'qty', value: '4', was: '3' }, { op: 'insert_row', values: { item: 'plums', qty: '7' } }]);
    expect(one).toMatchObject({ message: null, rows: 3, columns: ['item', 'qty'], artifact: { latest_version: 2, version: { n: 2, made_by: 'ann-rev' } } });
    expect(sent).toHaveLength(1);
    expect((await artifacts.get('bo', artifact.id, { text: true })).text).toBe('item,qty\r\napples,4\r\npears,5\r\nplums,7\r\n');
    expect(audit.at(-1)).toBe(`ann-rev artifact.version_added ${artifact.id}`);
    // Words: said, as a reply to its first message.
    const two = await artifacts.editTable('bo', artifact.id, [{ op: 'delete_row', row: 1, was: { item: 'pears', qty: '5' } }], { message: 'sold the pears' });
    expect(two.message).toBe('m2');
    expect(sent[1]).toStrictEqual({ as: 'bo', to: '#general', body: `sold the pears\n\n📎 Updated Stock to v3\n${two.artifact.link}`, replyTo: 'm1' });
    // Nothing said for a while: the next edit is.
    await artifacts['db'].query(`update artifact_version set made_at = now() - interval '11 minutes' where artifact_id = $1`, [artifact.id]);
    const three = await artifacts.editTable('bo', artifact.id, [{ op: 'add_column', name: 'price' }]);
    expect(three.message).toBe('m3');
    expect(sent[2].body).toBe(`📎 Updated Stock to v4\n${three.artifact.link}`);
    expect((await artifacts.editTable('bo', artifact.id, [{ op: 'rename_column', from: 'price', to: 'cost' }])).message).toBeNull();
  });

  test('a conflict: what the caller saw has changed; refused with what is there now, and nothing of the call applies', async () => {
    const { artifacts } = await setUp();
    const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc(CSV), title: 'Stock', kind: 'table' });
    await artifacts.editTable('bo', artifact.id, [{ op: 'set', row: 0, column: 'qty', value: '9', was: '3' }]);
    const e = await artifacts.editTable('ann', artifact.id, [{ op: 'insert_row', values: { item: 'figs' } }, { op: 'set', row: 0, column: 'qty', value: '4', was: '3' }]).then(() => undefined, (x: unknown) => x as ArtifactError);
    expect(e).toBeInstanceOf(ArtifactError);
    expect(e!.why).toBe('conflict');
    expect(e!.conflict).toStrictEqual({ op: 1, row: 0, column: 'qty', current: '9' });
    expect(await artifacts.readTable('bo', artifact.id)).toMatchObject({ version: 2, total: 2, rows: [{ row: 0, values: { item: 'apples', qty: '9' } }, { row: 1 }] });
  });

  test('edits at once: each applies to what the one before made, one version each; two that set the same cell from what they saw: the second is a conflict', async () => {
    const { artifacts } = await setUp();
    const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc(CSV), title: 'Stock', kind: 'table' });
    const rows = await Promise.all(Array.from({ length: 5 }, (_, i) => artifacts.editTable('bo', artifact.id, [{ op: 'insert_row', values: { item: `n${i}` } }])));
    expect(rows.map((r) => r.artifact.version.n).sort()).toStrictEqual([2, 3, 4, 5, 6]);
    expect((await artifacts.readTable('bo', artifact.id)).total).toBe(7);
    const both = await Promise.allSettled(['10', '11'].map((v) => artifacts.editTable('bo', artifact.id, [{ op: 'set', row: 0, column: 'qty', value: v, was: '3' }])));
    expect(both.map((r) => r.status).sort()).toStrictEqual(['fulfilled', 'rejected']);
    expect(((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason as ArtifactError).why).toBe('conflict');
  });

  test('its edit setting is respected; a table only; reading: filters, columns, a page, a version', async () => {
    const { artifacts } = await setUp();
    const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc(CSV), title: 'Stock', kind: 'table' });
    await expect(artifacts.editTable('ann-rev', artifact.id, [{ op: 'insert_row' }])).rejects.toThrow(/only bo, its owner and the team's owner edit Stock/);
    expect((await artifacts.readTable('ann-rev', artifact.id)).can_edit).toBe(false);
    await expect(artifacts.editTable('zed', artifact.id, [{ op: 'insert_row' }])).rejects.toThrow(/has no artifact/);
    const doc = (await artifacts.publish('bo', { to: '#general', bytes: enc('# x'), kind: 'markdown' })).artifact;
    await expect(artifacts.editTable('bo', doc.id, [{ op: 'insert_row' }])).rejects.toThrow(/is a document, not a table/);
    await expect(artifacts.editTable('bo', artifact.id, [{ op: 'delete_column', name: 'item' }, { op: 'delete_column', name: 'qty' }])).rejects.toThrow(/at least one column/);
    await artifacts.editTable('bo', artifact.id, [{ op: 'set', row: 1, column: 'qty', value: '3' }]);
    expect(await artifacts.readTable('bo', artifact.id, { where: { qty: '3' }, columns: ['item'] })).toStrictEqual({
      artifact: artifact.id, title: 'Stock', version: 2, latest_version: 2, can_edit: true, columns: ['item'],
      rows: [{ row: 0, values: { item: 'apples' } }, { row: 1, values: { item: 'pears' } }], total: 2, matched: 2, offset: 0,
    });
    expect((await artifacts.readTable('bo', artifact.id, { version: 1, where: { qty: '3' } })).rows.map((r) => r.row)).toStrictEqual([0]);
    await expect(artifacts.readTable('bo', artifact.id, { where: { colour: 'red' } })).rejects.toThrow(/no column "colour"/);
  });

  test('an edit past the version limit is refused', async () => {
    const { artifacts, settings } = await setUp();
    const { artifact } = await artifacts.publish('bo', { to: '#general', bytes: enc(CSV), title: 'Stock', kind: 'table' });
    await settings.set('artifacts.max_version_bytes', 1024);
    await expect(artifacts.editTable('bo', artifact.id, [{ op: 'set', row: 0, column: 'item', value: 'x'.repeat(2000) }])).rejects.toThrow(/at most 1 KB on this installation, and this edit makes 2 KB/);
  });
});
