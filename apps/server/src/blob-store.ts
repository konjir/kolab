import { join } from 'node:path';
import { FolderStore, S3Store, folderBeside, type BlobStore } from '@konjir/blob-store';

/**
 * Where this installation keeps its modules' bytes (artifacts' versions, uploads; @konjir/blob-store):
 * the S3 bucket KONJIR_ARTIFACT_BUCKET names (the stack's, deploy/aws); else, on a server with no
 * public host (development, konnect-local), a folder beside its data (KONJIR_ARTIFACT_DIR, or
 * `artifacts/` beside it, or a temporary one); else nowhere, and what needs a store is off. One
 * store serves every module, each under keys of its own.
 */
export function blobStoreFromEnv(o: { env?: Record<string, string | undefined>; publicHost?: string; dataDir?: string; tmpDir?: string }): BlobStore | null {
  const env = o.env ?? process.env;
  const bucket = env.KONJIR_ARTIFACT_BUCKET?.trim();
  if (bucket) return new S3Store(bucket, { region: env.AWS_REGION ?? env.AWS_DEFAULT_REGION });
  if (!o.publicHost) {
    const root = env.KONJIR_ARTIFACT_DIR?.trim() || (o.dataDir ? folderBeside(o.dataDir) : join(o.tmpDir ?? process.env.TMPDIR ?? '/tmp', `konnect-artifacts-${process.pid}`));
    return new FolderStore(root);
  }
  return null;
}

/**
 * Where links to the installation's own pages lead (an artifact's, an upload's): its own origin
 * (https://<public host>), or, on a server with no public host, its address once it listens. Until
 * then a link is the path alone, which konnect's app opens all the same.
 */
export class Origin {
  constructor(public origin = '') {}
}
