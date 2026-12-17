/**
 * Where artifacts' bytes are kept (docs/plans/konnect-artifacts.md, "Storage"): an S3 bucket on an
 * installation (KONJIR_ARTIFACT_BUCKET), a folder in development. Each version is one object, written
 * once and never changed, under `teams/<team>/artifacts/<id>/<object id>` (a ULID of its own, so two
 * versions with the same bytes are still two objects, and nothing is overwritten).
 *
 * A fork that keeps its bytes elsewhere (another cloud's store, a database) implements ArtifactStore
 * and gives it to the server; nothing else changes.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

export interface ArtifactStore {
  /** Says where bytes go, for the log and the admin verbs: `s3://bucket`, a folder's path. */
  readonly where: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** Removes these objects; one already gone is no error. */
  /** Deletes these objects (one already gone is deleted), and says which it couldn't. */
  delete(keys: string[]): Promise<string[]>;
}

/** A version's key in the store. */
export const keyOf = (team: string, id: string, object: string) => `teams/${team}/artifacts/${id}/${object}`;

const KEY = /^teams\/[a-z0-9][a-z0-9-]{0,99}\/artifacts\/[0-9A-Z]{26}\/[0-9A-Z]{26}$/;
const checkKey = (key: string) => { if (!KEY.test(key)) throw new Error(`not an artifact's key: ${key}`); return key; };

/** Bytes in a folder of this machine: for development, tests and a server on one machine with no bucket. */
export class FolderStore implements ArtifactStore {
  readonly root: string;
  constructor(root: string) { this.root = resolve(root); }
  get where() { return this.root; }

  private path(key: string) {
    const p = resolve(this.root, ...checkKey(key).split('/'));
    if (!p.startsWith(this.root + sep)) throw new Error(`not an artifact's key: ${key}`);
    return p;
  }

  async put(key: string, bytes: Uint8Array) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true, mode: 0o700 });
    // Written whole, then moved into place, so a reader never sees half of one.
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, bytes, { mode: 0o600 });
    const { rename } = await import('node:fs/promises');
    await rename(tmp, p);
  }

  async get(key: string) { return new Uint8Array(await readFile(this.path(key))); }

  async delete(keys: string[]) {
    const failed: string[] = [];
    for (const k of keys) await rm(this.path(k), { force: true }).catch(() => failed.push(k));
    return failed;
  }
}

/** A part of the S3 client: what the store calls, so a test can stand in for it. */
export interface S3Like {
  send(command: unknown): Promise<unknown>;
}

/**
 * Bytes in an S3 bucket, through the AWS SDK with the credentials and region it finds (the task
 * role, AWS_REGION). Objects are private; encryption is the bucket's own (SSE-S3, or SSE-KMS with a
 * key the task role may use).
 */
export class S3Store implements ArtifactStore {
  private client?: S3Like;
  constructor(readonly bucket: string, private readonly opts: { region?: string; client?: S3Like } = {}) {
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error(`KONJIR_ARTIFACT_BUCKET is an S3 bucket's name, not ${JSON.stringify(bucket)}`);
    this.client = opts.client;
  }
  get where() { return `s3://${this.bucket}`; }

  private async s3() {
    if (this.client) return { client: this.client, sdk: await import('@aws-sdk/client-s3') };
    const sdk = await import('@aws-sdk/client-s3');
    this.client = new sdk.S3Client(this.opts.region ? { region: this.opts.region } : {}) as unknown as S3Like;
    return { client: this.client, sdk };
  }

  async put(key: string, bytes: Uint8Array, contentType: string) {
    const { client, sdk } = await this.s3();
    await client.send(new sdk.PutObjectCommand({ Bucket: this.bucket, Key: checkKey(key), Body: bytes, ContentType: contentType, IfNoneMatch: '*' }));
  }

  async get(key: string) {
    const { client, sdk } = await this.s3();
    const r = await client.send(new sdk.GetObjectCommand({ Bucket: this.bucket, Key: checkKey(key) })) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
    if (!r.Body) throw new Error(`the store has nothing at ${key}`);
    return r.Body.transformToByteArray();
  }

  async delete(keys: string[]) {
    const failed = keys.filter((k) => !KEY.test(k));
    const good = keys.filter((k) => KEY.test(k));
    if (!good.length) return failed;
    const { client, sdk } = await this.s3();
    for (let i = 0; i < good.length; i += 1000) {
      const part = good.slice(i, i + 1000);
      try {
        const r = await client.send(new sdk.DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: part.map((Key) => ({ Key })), Quiet: true } })) as { Errors?: { Key?: string }[] };
        for (const e of r.Errors ?? []) failed.push(e.Key ?? '');
      } catch {
        failed.push(...part);
      }
    }
    return failed;
  }
}

/** The folder a server on one machine keeps artifacts in, beside its data. */
export const folderBeside = (dataDir: string) => join(dataDir, 'artifacts');
