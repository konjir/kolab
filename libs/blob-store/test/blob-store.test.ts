// The store konnect's modules keep bytes in: a folder, and S3 against a client that stands in for
// it. It keeps any module's keys, and refuses only those that could climb out of its folder.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { text as streamText } from 'node:stream/consumers';
import { afterAll, expect, test } from '@jest/globals';
import { FolderStore, S3Store, folderBeside, isStoreKey } from '../src/index.js';

const enc = (s: string) => new TextEncoder().encode(s);
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const ARTIFACT = 'teams/hub/artifacts/01JABCDEFGHJKMNPQRSTVWXYZ0/01JABCDEFGHJKMNPQRSTVWXYZ1';
const UPLOAD = 'teams/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ2';

test('keys: words of a path, each starting with a letter or digit; nothing that climbs out', () => {
  for (const k of [ARTIFACT, UPLOAD, 'a', 'a/b.c_d-e']) expect([k, isStoreKey(k)]).toStrictEqual([k, true]);
  for (const k of ['', '/abs', '../etc/passwd', 'a/../b', 'a//b', 'a/.hidden', 'a/b/', 'a b', 'a\\b']) expect([k, isStoreKey(k)]).toStrictEqual([k, false]);
});

test('a folder keeps each module\'s objects under its keys, reads them, and deletes them; a bad key never touches the disk', async () => {
  const root = mkdtempSync(join(tmpdir(), 'blob-store-'));
  dirs.push(root);
  const store = new FolderStore(root);
  expect(store.where).toBe(root);
  await store.put(ARTIFACT, enc('one'), 'text/plain');
  await store.put(UPLOAD, enc('two'), 'image/png');
  expect(new TextDecoder().decode(await store.get(ARTIFACT))).toBe('one');
  expect(new TextDecoder().decode(await store.get(UPLOAD))).toBe('two');
  expect(readdirSync(join(root, 'teams', 'hub')).sort()).toStrictEqual(['artifacts', 'uploads']);
  // Streamed, whole or a range of it (both ends included), without reading the rest.
  expect(await streamText(await store.read(ARTIFACT))).toBe('one');
  expect(await streamText(await store.read(ARTIFACT, { start: 1, end: 1 }))).toBe('n');
  await expect(store.read('teams/hub/uploads/01JABCDEFGHJKMNPQRSTVWXYZ9')).rejects.toThrow(/ENOENT/);
  await expect(store.read(ARTIFACT, { start: 2, end: 1 })).rejects.toThrow(/not a range of bytes/);
  await expect(store.get('../etc/passwd')).rejects.toThrow(/not a key this store keeps/);
  await expect(store.put('a/../../x', enc('x'), 'text/plain')).rejects.toThrow(/not a key this store keeps/);
  // Deleting: one already gone is deleted; a bad key is one it couldn't.
  expect(await store.delete([UPLOAD, UPLOAD, '../x'])).toStrictEqual(['../x']);
  await expect(store.get(UPLOAD)).rejects.toThrow();
  expect(folderBeside('/data/konnect')).toBe('/data/konnect/artifacts');
});

test('S3 puts each object once, reads it, and deletes in batches; a bad key is refused', async () => {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const client = { async send(c: { constructor: { name: string }; input: Record<string, unknown> }) {
    calls.push({ name: c.constructor.name, input: c.input });
    if (c.constructor.name === 'GetObjectCommand') return { Body: c.input.Range ? Readable.from([Buffer.from('i')]) : { transformToByteArray: async () => enc('hi') } };
    return {};
  } };
  const store = new S3Store('konnect-artifacts', { client: client as never });
  expect(store.where).toBe('s3://konnect-artifacts');
  await store.put(UPLOAD, enc('hi'), 'text/plain');
  expect(new TextDecoder().decode(await store.get(UPLOAD))).toBe('hi');
  expect(await streamText(await store.read(UPLOAD, { start: 1, end: 1 }))).toBe('i');
  expect(calls[2].input).toMatchObject({ Key: UPLOAD, Range: 'bytes=1-1' });
  calls.splice(2, 1);
  expect(await store.delete([UPLOAD, ARTIFACT, '../etc/passwd'])).toStrictEqual(['../etc/passwd']);
  expect(calls.map((c) => c.name)).toStrictEqual(['PutObjectCommand', 'GetObjectCommand', 'DeleteObjectsCommand']);
  expect(calls[0].input).toMatchObject({ Bucket: 'konnect-artifacts', Key: UPLOAD, ContentType: 'text/plain', IfNoneMatch: '*' });
  expect(calls[2].input).toMatchObject({ Delete: { Objects: [{ Key: UPLOAD }, { Key: ARTIFACT }], Quiet: true } });
  await expect(store.get('../etc/passwd')).rejects.toThrow(/not a key this store keeps/);
  expect(() => new S3Store('Bad_Bucket')).toThrow(/KONJIR_ARTIFACT_BUCKET is an S3 bucket's name/);
});

test('what S3 couldn\'t delete is said, by its key; a failed batch is all of it', async () => {
  let fail = false;
  const client = { async send() { if (fail) throw new Error('down'); return { Errors: [{ Key: UPLOAD }] }; } };
  const store = new S3Store('konnect-artifacts', { client });
  expect(await store.delete([UPLOAD, ARTIFACT])).toStrictEqual([UPLOAD]);
  fail = true;
  expect(await store.delete([UPLOAD, ARTIFACT])).toStrictEqual([UPLOAD, ARTIFACT]);
});
