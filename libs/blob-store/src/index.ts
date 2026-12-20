/**
 * Where konnect's modules keep bytes (docs/plans/konnect-artifacts.md, "Storage";
 * docs/plans/konnect-uploads.md, "Storage"): an S3 bucket on an installation
 * (KONJIR_ARTIFACT_BUCKET), a folder in development. One store serves every module, each under keys
 * of its own (`teams/<team>/artifacts/…`, `teams/<team>/uploads/…`): the store knows nothing of
 * them, and each module checks its own keys before it calls. The store itself refuses only a key
 * that could leave its folder or bucket prefix: anything but `/`-separated words of letters,
 * digits, `.`, `_` and `-`, each starting with a letter or digit.
 *
 * Objects are written once and never changed. A fork that keeps its bytes elsewhere (another
 * cloud's store, a database) implements BlobStore and gives it to the server; nothing else changes.
 */
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { dirname, join, resolve, sep } from 'node:path';

export interface BlobStore {
  /** Says where bytes go, for the log and the admin verbs: `s3://bucket`, a folder's path. */
  readonly where: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /**
   * An object's bytes as a stream, read as they are sent: all of it, or `range`, from `start` to
   * `end`, both counted from 0 and included (as HTTP's Range says them), which the caller has checked
   * against the object's size. For a file served whole or seeked in, never held in memory.
   */
  read(key: string, range?: ByteRange): Promise<Readable>;
  /** Deletes these objects (one already gone is deleted), and says which it couldn't. */
  delete(keys: string[]): Promise<string[]>;
}

/** Bytes `start` to `end` of an object, both included. */
export interface ByteRange { start: number; end: number }

const checkRange = (r: ByteRange | undefined) => {
  if (r && !(Number.isSafeInteger(r.start) && Number.isSafeInteger(r.end) && r.start >= 0 && r.end >= r.start)) throw new Error(`not a range of bytes: ${JSON.stringify(r)}`);
  return r;
};

const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,199}){0,15}$/;

/** Whether a key is one the store keeps: words of a path, none of which can climb out of it. */
export const isStoreKey = (key: string) => typeof key === 'string' && KEY.test(key);

const checkKey = (key: string) => { if (!isStoreKey(key)) throw new Error(`not a key this store keeps: ${String(key).slice(0, 200)}`); return key; };

/** Bytes in a folder of this machine: for development, tests and a server on one machine with no bucket. */
export class FolderStore implements BlobStore {
  readonly root: string;
  constructor(root: string) { this.root = resolve(root); }
  get where() { return this.root; }

  private path(key: string) {
    const p = resolve(this.root, ...checkKey(key).split('/'));
    if (!p.startsWith(this.root + sep)) throw new Error(`not a key this store keeps: ${key}`);
    return p;
  }

  async put(key: string, bytes: Uint8Array, _contentType?: string) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true, mode: 0o700 });
    // Written whole, then moved into place, so a reader never sees half of one.
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, bytes, { mode: 0o600 });
    await rename(tmp, p);
  }

  async get(key: string) { return new Uint8Array(await readFile(this.path(key))); }

  async read(key: string, range?: ByteRange) {
    const r = checkRange(range);
    // Opened first, so a missing object is refused here, before anything is sent.
    const file = await open(this.path(key), 'r');
    return file.createReadStream(r ? { start: r.start, end: r.end } : {});
  }

  async delete(keys: string[]) {
    const failed: string[] = [];
    for (const k of keys) {
      try { await rm(this.path(k), { force: true }); } catch { failed.push(k); }
    }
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
export class S3Store implements BlobStore {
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

  async read(key: string, range?: ByteRange) {
    const r = checkRange(range);
    const { client, sdk } = await this.s3();
    const got = await client.send(new sdk.GetObjectCommand({ Bucket: this.bucket, Key: checkKey(key), ...(r ? { Range: `bytes=${r.start}-${r.end}` } : {}) })) as { Body?: unknown };
    if (!got.Body) throw new Error(`the store has nothing at ${key}`);
    // In Node the SDK's body is a Readable already (an IncomingMessage); a web stream is adapted.
    if (got.Body instanceof Readable) return got.Body;
    const body = got.Body as { transformToWebStream?: () => ReadableStream<Uint8Array> };
    if (typeof body.transformToWebStream === 'function') return Readable.fromWeb(body.transformToWebStream() as never);
    throw new Error(`the store's answer for ${key} isn't a stream`);
  }

  async delete(keys: string[]) {
    const failed = keys.filter((k) => !isStoreKey(k));
    const good = keys.filter((k) => isStoreKey(k));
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

/**
 * The folder a server on one machine keeps its modules' bytes in, beside its data. Named
 * `artifacts` since artifacts came first; uploads share it, under their own keys.
 */
export const folderBeside = (dataDir: string) => join(dataDir, 'artifacts');
