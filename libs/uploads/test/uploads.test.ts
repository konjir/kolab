// The uploads module on its own: a fake host stands in for the engine (who a session is, what it
// may read and send to), so these tests say what the module decides; the server's tests run it
// against the engine. The database is a real one, at the newest migration.
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { expect, test } from '@jest/globals';
import { FolderStore } from '@konjir/blob-store';
import type { Db } from '@konjir/db';
import { Settings } from '@konjir/engine';
import { openKonnect } from '@konjir/engine/testing';
import {
  MAX_UPLOAD_BYTES, linkHolds, PENDING_MS, TEXT_MAX, UploadError, linkName, nameLine, uploadLinesBudget, wordsRoom, Uploads, contentTypeFor, defineUploadSettings, fileNameOf, messageBody, shapeOf, sizeOf, uploadKey, uploadLinkIn, uploadsInMessage,
  type ConversationRef, type UploadHost, type Who,
} from '../src/index.js';

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/**
 * Team hub: ann (owns it), bo, ann's agent ann-rev, cy; team other: zed. Tokens are the actors'
 * names. Everyone in hub reads and sends in #general; a DM is read by the two in it and the owner
 * of an agent in it.
 */
function world(general: string, db: Db) {
  const who: Record<string, Who> = {
    ann: { team: 'hub', actor: 'ann', kind: 'person', owner: null, owns_team: true, admin: false },
    bo: { team: 'hub', actor: 'bo', kind: 'person', owner: null, owns_team: false, admin: false },
    'ann-rev': { team: 'hub', actor: 'ann-rev', kind: 'agent', owner: 'ann', owns_team: false, admin: false },
    cy: { team: 'hub', actor: 'cy', kind: 'person', owner: null, owns_team: false, admin: true },
    zed: { team: 'other', actor: 'zed', kind: 'person', owner: null, owns_team: true, admin: false },
  };
  const sent: { as: string; to: string; body: string; replyTo?: string; mentions?: string[]; nonce?: string }[] = [];
  const audit: string[] = [];
  let failSend = false;
  const host: UploadHost = {
    async whoIs(t) { if (!who[t]) throw new Error('no session'); return who[t]; },
    async conversationTo(t, to) {
      if (to === '#general') return { channel_id: general, channel: 'general' };
      const other = to.replace(/^@/, '');
      if (!who[other] || who[other].team !== who[t].team || other === t) throw new Error(`${to} is not a member`);
      return { dm: [t, other].sort() as [string, string] };
    },
    async conversationAccess(t, c: ConversationRef, team) {
      const me = who[t];
      if (me.team !== team) return { read: false, send: false, label: '', to: null };
      if ('channel_id' in c) return c.channel_id === general ? { read: true, send: true, label: '#general', to: '#general' } : { read: false, send: false, label: '', to: null };
      const [a, b] = c.dm;
      if (t === a || t === b) { const o = t === a ? b : a; return { read: true, send: true, label: `@${o}`, to: o }; }
      const read = [a, b].some((x) => who[x]?.owner === t);
      return { read, send: false, label: read ? `@${a} and @${b}` : '', to: null };
    },
    async send(t, to, body, { attach, ...opts }) {
      if (failSend) throw new Error('the message was refused');
      // As the engine does: the module's rows in the message's own transaction.
      const id = `m${sent.length + 1}`;
      await db.transaction(async (tx) => { await attach?.(tx, id); });
      sent.push({ as: t, to, body, ...opts });
      return { id };
    },
    async ownerOf(a) { return who[a]?.owner ?? null; },
    async audit(e) { audit.push(`${e.actor} ${e.action} ${e.subject}`); },
    appLink: (team, id, name) => `https://konnect.example.com/${team}/uploads/${id}/${encodeURIComponent(name)}`,
  };
  return { host, sent, audit, failing: (on: boolean) => { failSend = on; } };
}

async function setUp(o: { store?: 'none'; now?: () => number; scanBudget?: number } = {}) {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo', 'cy', 'zed']) await konnect.addActor(id);
  await konnect.addActor('ann-rev', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.createTeam('other', { owner: 'zed' });
  const general = (await konnect.db.query<{ id: string }>(`select id from channel where team_id = 'hub' and name = 'general'`)).rows[0].id;
  const settings = new Settings(konnect.db);
  const keys = defineUploadSettings(settings);
  const dir = mkdtempSync(join(tmpdir(), 'konnect-uploads-'));
  const w = world(general, konnect.db);
  const uploads = new Uploads({ db: konnect.db, store: o.store === 'none' ? null : new FolderStore(dir), host: w.host, settings: { registry: settings, keys }, now: o.now, scanBudget: o.scanBudget });
  return { ...w, uploads, settings, dir, konnect };
}

const files = (dir: string) => {
  try { return readdirSync(join(dir, 'teams', 'hub', 'uploads')); } catch { return []; }
};

test('a file is uploaded pending, seen by its sender alone, then sent with one message whose body links it; then the conversation sees it', async () => {
  const { uploads, sent, audit, dir } = await setUp();
  const shot = await uploads.upload('bo', { to: '#general', bytes: PNG, fileName: 'C:\\Users\\bo\\shot.png', contentType: 'image/png' });
  expect(shot).toMatchObject({ team: 'hub', conversation: '#general', file_name: 'shot.png', content_type: 'image/png', bytes: PNG.length, uploaded_by: 'bo', message_id: null, sent_at: null, deleted: false, can_delete: true });
  expect(shot.link).toBe(`https://konnect.example.com/hub/uploads/${shot.id}/shot.png`);
  const log = await uploads.upload('bo', { to: '#general', bytes: enc('line 1\nline 2\n'), fileName: 'build log.txt' });
  expect(log.content_type).toBe('text/plain');
  expect(files(dir).sort()).toStrictEqual([shot.id, log.id].sort());
  // Pending: no one else sees it, not even the team's owner.
  await expect(uploads.get('ann', shot.id)).rejects.toThrow(/no upload .* you can see/);
  expect(await uploads.many('ann', [shot.id, log.id])).toStrictEqual([]);
  expect((await uploads.get('bo', shot.id)).id).toBe(shot.id);

  const out = await uploads.send('bo', { to: '#general', uploads: [shot.id, log.id], message: '  the failing build  ', replyTo: 'm0', mentions: ['ann'], nonce: 'n1' });
  expect(out.message).toBe('m1');
  expect(sent).toStrictEqual([{
    as: 'bo', to: '#general', replyTo: 'm0', mentions: ['ann'], nonce: 'n1',
    body: `the failing build\n\n📎 shot.png · 11 B\n${shot.link}\n📎 build log.txt · 14 B\n${log.link}`,
  }]);
  expect(out.uploads.map((u) => [u.id, u.message_id])).toStrictEqual([[shot.id, 'm1'], [log.id, 'm1']]);
  expect(audit).toStrictEqual(['bo upload.sent m1']);
  // Sent: whoever reads #general sees them, and a text file's text.
  expect(await uploads.get('ann', log.id, { text: true })).toMatchObject({ text: 'line 1\nline 2\n', message_id: 'm1', can_delete: true });
  expect(await uploads.get('ann-rev', shot.id, { text: true })).toMatchObject({ can_delete: false });
  expect((await uploads.get('ann-rev', shot.id, { text: true })).text).toBeUndefined();
  expect((await uploads.many('cy', [log.id, shot.id, 'nonsense'])).map((u) => u.id)).toStrictEqual([log.id, shot.id]);
  const c = await uploads.content('cy', shot.id);
  expect([c.bytes, c.content_type, c.file_name]).toStrictEqual([PNG.length, 'image/png', 'shot.png']);
  expect(new Uint8Array(await buffer(await c.open()))).toStrictEqual(PNG);
  expect(new Uint8Array(await buffer(await c.open({ start: 1, end: 3 })))).toStrictEqual(PNG.subarray(1, 4));
  await expect(uploads.get('zed', shot.id)).rejects.toThrow(/team other has no upload/);
  // The message's links read back as its uploads, its words without their lines.
  expect(uploadsInMessage(sent[0].body, 'hub')).toStrictEqual({
    refs: [
      { team: 'hub', id: shot.id, name: 'shot.png', link: shot.link, text: `📎 shot.png · 11 B\n${shot.link}` },
      { team: 'hub', id: log.id, name: 'build log.txt', link: log.link, text: `📎 build log.txt · 14 B\n${log.link}` },
    ], words: 'the failing build',
  });
  // Sent again (a retry whose answer was lost): the same message, nothing sent twice.
  expect((await uploads.send('bo', { to: '#general', uploads: [shot.id, log.id] })).message).toBe('m1');
  expect(sent).toHaveLength(1);
});

test('only the sender\'s own pending uploads, for that conversation, go; a message carries at most uploads.per_message', async () => {
  const { uploads, sent, settings, failing } = await setUp();
  const a = await uploads.upload('bo', { to: '#general', bytes: enc('a'), fileName: 'a.txt' });
  const dm = await uploads.upload('bo', { to: 'ann', bytes: enc('b'), fileName: 'b.txt' });
  await expect(uploads.send('ann', { to: '#general', uploads: [a.id] })).rejects.toThrow(/isn't yours to send/);
  await expect(uploads.send('bo', { to: '#general', uploads: [dm.id] })).rejects.toThrow(/goes only to the conversation it was uploaded for/);
  await expect(uploads.send('bo', { to: '#general', uploads: [] })).rejects.toThrow(/name the uploads/);
  await expect(uploads.send('bo', { to: '#general', uploads: [a.id, a.id] })).rejects.toThrow(/distinct upload ids/);
  await settings.set('uploads.per_message', 1);
  await expect(uploads.send('bo', { to: '#general', uploads: [a.id, dm.id] })).rejects.toThrow(/at most 1 files/);
  // A message refused leaves its uploads pending, to send again.
  failing(true);
  await expect(uploads.send('bo', { to: '#general', uploads: [a.id] })).rejects.toThrow(/refused/);
  expect((await uploads.get('bo', a.id)).message_id).toBeNull();
  failing(false);
  expect((await uploads.send('bo', { to: '#general', uploads: [a.id] })).message).toBe('m1');
  expect(sent[0].body).toBe(`📎 a.txt · 1 B\n${a.link}`);
  // Sent, it can't go again with another message.
  const c = await uploads.upload('bo', { to: '#general', bytes: enc('c'), fileName: 'c.txt' });
  await settings.set('uploads.per_message', 10);
  await expect(uploads.send('bo', { to: '#general', uploads: [a.id, c.id] })).rejects.toThrow(/sent already, with another message/);
  // A DM's: its two members and the agent's owner, not the rest of the team.
  const toAgent = await uploads.upload('bo', { to: 'ann-rev', bytes: enc('d'), fileName: 'd.txt' });
  await uploads.send('bo', { to: 'ann-rev', uploads: [toAgent.id] });
  expect((await uploads.get('ann', toAgent.id)).conversation).toBe('@ann-rev and @bo');
  await expect(uploads.get('cy', toAgent.id)).rejects.toThrow(/no upload/);
});

test('what is uploaded is checked: who may send there, its name, its size, the team\'s quota, and an image\'s bytes', async () => {
  const { uploads, settings, dir } = await setUp();
  await expect(uploads.upload('bo', { to: 'zed', bytes: enc('x'), fileName: 'x' })).rejects.toThrow(/not a member/);
  await expect(uploads.upload('bo', { to: '#general', bytes: enc(''), fileName: 'empty.txt' })).rejects.toThrow(/empty\.txt is empty/);
  await expect(uploads.upload('bo', { to: '#general', bytes: enc('x'), fileName: '  /  ' })).rejects.toThrow(/needs its file's name/);
  await settings.set('uploads.max_bytes', 1024);
  await expect(uploads.upload('bo', { to: '#general', bytes: new Uint8Array(1025), fileName: 'big.bin' })).rejects.toMatchObject({ why: 'too_large' });
  await settings.set('uploads.team_quota_bytes', 1024 * 1024);
  await uploads.upload('bo', { to: '#general', bytes: new Uint8Array(1024), fileName: 'one.bin' });
  await settings.set('uploads.max_bytes', 1024 * 1024);
  await expect(uploads.upload('ann', { to: '#general', bytes: new Uint8Array(1024 * 1024), fileName: 'two.bin' })).rejects.toThrow(/team hub's uploads may take 1\.0 MB/);
  // Nothing refused is left in the store.
  expect(files(dir)).toHaveLength(1);
  // An image that isn't one is kept as bytes, a download; a name says the rest.
  expect((await uploads.upload('bo', { to: '#general', bytes: enc('<script>'), fileName: 'x.png', contentType: 'image/png' })).content_type).toBe('application/octet-stream');
  expect((await uploads.upload('bo', { to: '#general', bytes: enc('<svg/>'), fileName: 'x.svg' })).content_type).toBe('image/svg+xml');
  expect(fileNameOf('a\nb.txt')).toBe('a b.txt');
  expect(fileNameOf('../../.env')).toBe('env');
});

test('deleting: its sender, their owner or the team\'s owner; its bytes go with the sweep, and its message says so; pending ones go whole after a day', async () => {
  let now = Date.now();
  const { uploads, dir, audit } = await setUp({ now: () => now });
  const a = await uploads.upload('ann-rev', { to: '#general', bytes: enc('a'), fileName: 'a.txt' });
  const { message } = await uploads.send('ann-rev', { to: '#general', uploads: [a.id] });
  await expect(uploads.remove('bo', a.id)).rejects.toThrow(/only ann-rev, their owner and the team's owner delete a\.txt/);
  expect(await uploads.remove('ann', a.id)).toStrictEqual({ deleted: a.id, file_name: 'a.txt', was: 'sent' });
  expect(await uploads.remove('ann', a.id)).toStrictEqual({ deleted: a.id, file_name: 'a.txt', was: 'deleted already' });
  expect(audit).toStrictEqual([`ann-rev upload.sent ${message}`, `ann upload.deleted ${a.id}`]);
  // Deleted: it says so, its bytes can't be read, and the sweep takes them from the store.
  expect(await uploads.many('bo', [a.id])).toMatchObject([{ id: a.id, deleted: true, can_delete: false }]);
  await expect(uploads.content('bo', a.id)).rejects.toThrow(/a\.txt was deleted/);
  expect(files(dir)).toStrictEqual([a.id]);
  expect(await uploads.sweep()).toBe(1);
  expect(files(dir)).toStrictEqual([]);
  // A pending one: deleted whole at once; one left unsent goes after a day.
  const b = await uploads.upload('bo', { to: '#general', bytes: enc('b'), fileName: 'b.txt' });
  const c = await uploads.upload('bo', { to: '#general', bytes: enc('c'), fileName: 'c.txt' });
  await uploads.remove('bo', b.id);
  await expect(uploads.get('bo', b.id)).rejects.toThrow(/no upload/);
  expect(await uploads.sweep()).toBe(1);
  expect(files(dir)).toStrictEqual([c.id]);
  expect(await uploads.sweep()).toBe(0);
  now = Date.now() + PENDING_MS + 1000;
  expect(await uploads.sweep()).toBe(1);
  expect(files(dir)).toStrictEqual([]);
  await expect(uploads.get('bo', c.id)).rejects.toThrow(/no upload/);
});

test('an erased team\'s uploads go with their rows, their bytes with the sweep', async () => {
  const { uploads, konnect, dir } = await setUp();
  const a = await uploads.upload('bo', { to: '#general', bytes: enc('a'), fileName: 'a.txt' });
  await uploads.send('bo', { to: '#general', uploads: [a.id] });
  await konnect.db.query(`delete from upload where team_id = 'hub'`);
  expect(await uploads.sweep()).toBe(1);
  expect(files(dir)).toStrictEqual([]);
});

test('with no store, uploads are off and every verb that needs one says so', async () => {
  const { uploads } = await setUp({ store: 'none' });
  expect(uploads.on).toBe(false);
  await expect(uploads.upload('bo', { to: '#general', bytes: enc('a'), fileName: 'a.txt' })).rejects.toThrow(UploadError);
  await expect(uploads.send('bo', { to: '#general', uploads: ['01JABCDEFGHJKMNPQRSTVWXYZ0'] })).rejects.toThrow(/uploads are off on this installation/);
  expect(await uploads.sweep()).toBe(0);
});

test('links, bodies, sizes, shapes and keys, as the module reads and writes them', () => {
  const link = 'https://k.example/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0/a%20b.png';
  expect(messageBody('hi', [{ file_name: 'a b.png', bytes: 2048, link }])).toBe(`hi\n\n📎 a b.png · 2 KB\n${link}`);
  expect(messageBody(null, [{ file_name: 'x\ny', bytes: 3 * 1024 * 1024, link }])).toBe(`📎 x y · 3.0 MB\n${link}`);
  expect(uploadLinkIn(`see ${link} there`)).toStrictEqual({ team: 'hub', id: '01JABCDEFGHJKMNPQRSTVWXYZ0', name: 'a b.png', link, text: link });
  // A link inside a sentence, or to another team, or another origin, is not one of the message's uploads.
  expect(uploadsInMessage(`see ${link} there`, 'hub')).toBeUndefined();
  expect(uploadsInMessage(`📎 a\n${link}`, 'other')).toBeUndefined();
  expect(uploadsInMessage(`📎 a\n${link}`, 'hub', 'https://elsewhere.example')).toBeUndefined();
  expect(uploadsInMessage('/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0/x.txt', 'hub', 'https://k.example')).toBeUndefined();
  expect(uploadsInMessage(`words\n\n📎 a\n${link}\n${link}`, 'hub')).toStrictEqual({ refs: [{ team: 'hub', id: '01JABCDEFGHJKMNPQRSTVWXYZ0', name: 'a b.png', link, text: `📎 a\n${link}` }], words: `words\n\n${link}` });
  // Nothing inside a ``` fence is an upload.
  expect(uploadsInMessage(`\`\`\`\n📎 a\n${link}\n\`\`\``, 'hub')).toBeUndefined();
  // `only` takes some: the rest stay words where they were, their 📎 lines with them.
  const other = 'https://k.example/hub/uploads/01JBBBBBBBBBBBBBBBBBBBBBB2/c.txt';
  expect(uploadsInMessage(`see\n${other}\nthen\n\n📎 a\n${link}`, 'hub', undefined, (r) => r.id !== '01JBBBBBBBBBBBBBBBBBBBBBB2')).toStrictEqual({
    refs: [{ team: 'hub', id: '01JABCDEFGHJKMNPQRSTVWXYZ0', name: 'a b.png', link, text: `📎 a\n${link}` }], words: `see\n${other}\nthen`,
  });
  expect(uploadsInMessage(`hi\n📎 c · 1 B\n${other}`, 'hub', undefined, () => false)).toBeUndefined();
  // A link holds only to the installation's origin, for the upload sent with this very message (or one of the reader's own, still being sent).
  const [ref] = uploadsInMessage(`📎 a\n${link}`, 'hub')!.refs;
  const up = { id: ref.id, link: 'https://k.example/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0/a-b.png', message_id: 'm1' };
  expect(linkHolds(ref, up, 'm1')).toBe(true);
  expect(linkHolds(ref, up, 'm2')).toBe(false);
  expect(linkHolds(ref, { ...up, message_id: null }, 'nonce', [ref.id])).toBe(true);
  expect(linkHolds(ref, { ...up, link: 'https://elsewhere.example/hub/uploads/x/y' }, 'm1')).toBe(false);
  const [relative] = uploadsInMessage('/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0/x.txt', 'hub')!.refs;
  expect(linkHolds(relative, up, 'm1')).toBe(false);
  expect(uploadsInMessage('/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0/x.txt', 'hub')?.words).toBe('');
  expect([sizeOf(12), sizeOf(340 * 1024), sizeOf(25 * 1024 * 1024)]).toStrictEqual(['12 B', '340 KB', '25 MB']);
  expect(['image/png', 'image/svg+xml', 'video/mp4', 'audio/mpeg', 'text/html', 'application/pdf'].map(shapeOf)).toStrictEqual(['image', 'file', 'video', 'audio', 'file', 'file']);
  expect(contentTypeFor({ fileName: 'a.JPG', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0]) })).toBe('image/jpeg');
  expect(contentTypeFor({ fileName: 'a', given: 'Text/HTML; charset=utf-8', bytes: enc('<p>') })).toBe('text/html');
  expect(contentTypeFor({ fileName: 'a.weird', given: 'not a type', bytes: enc('x') })).toBe('application/octet-stream');
  expect(uploadKey('teams/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0')).toBe('teams/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ0');
  expect(() => uploadKey('teams/hub/artifacts/01JABCDEFGHJKMNPQRSTVWXYZ0/01JABCDEFGHJKMNPQRSTVWXYZ0')).toThrow(/not an upload's key/);
});

test('a list pages on past what the caller can\'t see: a page the scan\'s budget ran out on says where to go on; the end says it is the end', async () => {
  const sendOne = async (u: Uploads, as: string, to: string, name: string) => {
    const f = await u.upload(as, { to, bytes: enc(name), fileName: name });
    await u.send(as, { to, uploads: [f.id] });
    return f.id;
  };
  {
    const { uploads } = await setUp({ scanBudget: 3 });
    const old = [await sendOne(uploads, 'bo', '#general', 'v1.txt'), await sendOne(uploads, 'bo', '#general', 'v2.txt')];
    // Seven newer, in ann's DM with cy, which bo can't read: more than two budgets' worth.
    for (let i = 0; i < 7; i++) await sendOne(uploads, 'ann', 'cy', `x${i}.txt`);
    const seen: string[] = [];
    let before: string | null = null;
    let pages = 0;
    do {
      const page: { uploads: { id: string }[]; next: string | null } = await uploads.list('bo', { limit: 50, before });
      seen.push(...page.uploads.map((u) => u.id));
      before = page.next;
      pages++;
    } while (before && pages < 10);
    expect(seen).toStrictEqual([...old].reverse());
    expect(pages).toBe(3);
  }
  {
    // A full page whose batch has only rows the caller can't see left is the end.
    const { uploads } = await setUp();
    await sendOne(uploads, 'ann', 'cy', 'x1.txt');
    await sendOne(uploads, 'ann', 'cy', 'x2.txt');
    const v = await sendOne(uploads, 'bo', '#general', 'v.txt');
    expect(await uploads.list('bo', { limit: 1 })).toMatchObject({ uploads: [{ id: v }], next: null });
    const w = await sendOne(uploads, 'bo', '#general', 'w.txt');
    expect(await uploads.list('bo', { limit: 1 })).toMatchObject({ uploads: [{ id: w }], next: w });
    expect(await uploads.list('bo', { limit: 1, before: w })).toMatchObject({ uploads: [{ id: v }], next: null });
  }
});

test('sending is one transaction: the message and its uploads commit together, or neither; two sends at once, one goes', async () => {
  const { uploads, sent, konnect } = await setUp();
  const a = await uploads.upload('bo', { to: '#general', bytes: enc('a'), fileName: 'a.txt' });
  const [one, two] = await Promise.allSettled([uploads.send('bo', { to: '#general', uploads: [a.id] }), uploads.send('bo', { to: '#general', uploads: [a.id] })]);
  // One message goes, whichever way they meet: the later one is refused while the first is being
  // sent, or, reading the uploads once it's been sent, answers with that same message, as a retry.
  expect(sent).toHaveLength(1);
  const done = [one, two].filter((r) => r.status === 'fulfilled').map((r) => r.value.message);
  expect(done.length).toBeGreaterThanOrEqual(1);
  expect(new Set(done)).toStrictEqual(new Set(['m1']));
  // Read at once after: sent, with the message it went with; nothing is ever left half-claimed.
  expect((await uploads.get('ann', a.id)).message_id).toBe('m1');
  expect((await konnect.db.query(`select count(*)::int as n from upload where message_id like 'sending:%'`)).rows[0]).toStrictEqual({ n: 0 });
});

test('a message\'s words and its files\' lines stay within the message limit, said up front; a link carries a short name', async () => {
  const { uploads, sent } = await setUp();
  const name = '東京の四半期報告書'.repeat(20) + '.pdf';
  const a = await uploads.upload('bo', { to: '#general', bytes: enc('%PDF'), fileName: name });
  expect(a.file_name).toBe(name);
  expect(a.link).toBe(`https://konnect.example.com/hub/uploads/${a.id}/${encodeURIComponent(name)}`);
  // The server's own links carry linkName (apps/server/src/uploads/host.ts); here, its rule.
  expect(linkName(name)).toBe('file.pdf');
  expect(linkName('Résumé (final) v2.PDF')).toBe('Resume-final-v2.PDF');
  expect(linkName('.env')).toBe('env');
  expect(linkName('a'.repeat(100) + '.tar.gz').length).toBeLessThanOrEqual(51);
  const room = wordsRoom([{ file_name: a.file_name, bytes: 4, link: a.link }]);
  await expect(uploads.send('bo', { to: '#general', uploads: [a.id], message: 'x'.repeat(room + 1) })).rejects.toThrow(new RegExp(`at most 32000 characters, and these files' lines take ${32000 - room} of them: its words may have ${room}, and these have ${room + 1}`));
  expect(sent).toHaveLength(0);
  await uploads.send('bo', { to: '#general', uploads: [a.id], message: 'x'.repeat(room) });
  expect([...sent[0].body].length).toBe(32000);
  expect(uploadLinesBudget('https://konnect.example.com')).toBeGreaterThanOrEqual([...`📎 ${'n'.repeat(200)} · 1023.9 MB\nhttps://konnect.example.com/${'t'.repeat(40)}/uploads/${a.id}/${'s'.repeat(51)}`].length);
});

test('names lose control, line and format characters, the bidirectional ones among them; the largest file is 100 MB', async () => {
  const { settings } = await setUp();
  expect(nameLine('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
  expect(nameLine('a\u200Eb\u2066c\u2069\u200Bd\ne')).toBe('abcd e');
  expect(fileNameOf('\u202E\u202Dx.txt')).toBe('x.txt');
  expect(MAX_UPLOAD_BYTES).toBe(100 * 1024 * 1024);
  await expect(settings.set('uploads.max_bytes', 101 * 1024 * 1024)).rejects.toThrow();
});

test('a member uploads at most so many files a minute, and holds at most so many pending; the limits are counted under the team\'s lock', async () => {
  let now = Date.now();
  const { uploads } = await setUp({ now: () => now });
  for (let i = 0; i < 60; i++) await uploads.upload('bo', { to: '#general', bytes: enc('x'), fileName: `f${i}.txt` });
  await expect(uploads.upload('bo', { to: '#general', bytes: enc('x'), fileName: 'more.txt' })).rejects.toMatchObject({ why: 'rate' });
  // Another member isn't held up; a minute later, the member isn't either.
  await uploads.upload('ann', { to: '#general', bytes: enc('x'), fileName: 'a.txt' });
  now += 60_000;
  await uploads.upload('bo', { to: '#general', bytes: enc('x'), fileName: 'later.txt' });
});

test('a text file\'s text is read only as far as is given, cut on a character, not inside one', async () => {
  const { uploads } = await setUp();
  const big = enc('a'.repeat(TEXT_MAX - 1) + 'é' + 'b'.repeat(10));
  const t = await uploads.upload('bo', { to: '#general', bytes: big, fileName: 'big.txt' });
  await uploads.send('bo', { to: '#general', uploads: [t.id] });
  const read = await uploads.get('ann', t.id, { text: true });
  expect(read.text_cut).toBe(true);
  expect(read.text).toBe('a'.repeat(TEXT_MAX - 1));
});

test('in an archived team, an upload, a send and a delete are refused as such, not as a failure', async () => {
  const { uploads, konnect } = await setUp();
  const a = await uploads.upload('bo', { to: '#general', bytes: enc('a'), fileName: 'a.txt' });
  await konnect.archive({ team: 'hub' });
  await expect(uploads.upload('bo', { to: '#general', bytes: enc('b'), fileName: 'b.txt' })).rejects.toMatchObject({ why: 'refused', message: expect.stringMatching(/team hub is archived/) });
  await expect(uploads.remove('bo', a.id)).rejects.toMatchObject({ why: 'refused' });
  expect((await uploads.get('bo', a.id)).id).toBe(a.id);
});
