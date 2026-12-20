/**
 * Where artifacts' bytes are kept (docs/plans/konnect-artifacts.md, "Storage"): the installation's
 * store (@konjir/blob-store), an S3 bucket (KONJIR_ARTIFACT_BUCKET) or a folder in development,
 * which uploads share under keys of their own. Each version is one object, written once and never
 * changed, under `teams/<team>/artifacts/<id>/<object id>` (a ULID of its own, so two versions with
 * the same bytes are still two objects, and nothing is overwritten). The store knows nothing of
 * artifacts: the module checks its own keys (artifactKey) before it calls.
 */
import type { BlobStore } from '@konjir/blob-store';

export { FolderStore, S3Store, folderBeside, isStoreKey, type BlobStore, type S3Like } from '@konjir/blob-store';

/** The store artifacts are kept in: the installation's, which a fork may replace (BlobStore). */
export type ArtifactStore = BlobStore;

/** A version's key in the store. */
export const keyOf = (team: string, id: string, object: string) => `teams/${team}/artifacts/${id}/${object}`;

const KEY = /^teams\/[a-z0-9][a-z0-9-]{0,99}\/artifacts\/[0-9A-Z]{26}\/[0-9A-Z]{26}$/;

/** `key`, when it is an artifact version's; else refused, so the module never reads or writes another's. */
export const artifactKey = (key: string) => { if (!KEY.test(key)) throw new Error(`not an artifact's key: ${String(key).slice(0, 200)}`); return key; };
