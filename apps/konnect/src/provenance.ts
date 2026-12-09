/**
 * Where a release of konnect was built: checked before konnect installs one (update.ts).
 *
 * npm keeps, beside each release published with provenance, a statement signed through Sigstore:
 * these bytes (the tarball's sha512) were built by this workflow, in this repository, on this
 * branch. The signing certificate is one Sigstore's certificate authority gave to that workflow's
 * run and to nothing else, and the signature is in a public log. konnect takes a release only
 * when that statement verifies against Sigstore's trusted root, which konnect carries
 * (trusted-root.ts), names konnect's own release workflow on main, and is about the very bytes
 * konnect downloaded. So a release someone published with a stolen login, or from a fork or
 * another workflow, isn't installed, and the check asks no service but npm's registry for the
 * statement itself.
 */
import { bundleFromJSON } from '@sigstore/bundle';
import { TrustedRoot } from '@sigstore/protobuf-specs';
import { Verifier, toSignedEntity, toTrustMaterial } from '@sigstore/verify';
import { SAMPLE } from './provenance-sample.js';
import { TRUSTED_ROOT } from './trusted-root.js';
import { PACKAGE, type Fetch, type Release } from './update.js';

/** Who builds konnect's releases: the certificate's identity, and who vouched for it. */
export const BUILT_BY = {
  repository: 'https://github.com/konjir/kolab',
  path: '.github/workflows/release-konnect.yml',
  ref: 'refs/heads/main',
  issuer: 'https://token.actions.githubusercontent.com',
};
/**
 * The certificate's identity, whole: the verifier matches it as a pattern, so it is anchored at
 * both ends and its dots are dots, or a branch named main-x, or a workflow named
 * release-konnect-yml, would pass.
 */
export const BUILT_BY_IDENTITY = new RegExp(`^${`${BUILT_BY.repository}/${BUILT_BY.path}@${BUILT_BY.ref}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
const SLSA = 'https://slsa.dev/provenance/v1';
const STATEMENT = 'https://in-toto.io/Statement/v1';

/** What npm's registry keeps of a release's provenance: asked for, never trusted until checked. */
export async function attestations(release: Release, fetcher: Fetch = fetch, timeout = 20_000): Promise<unknown> {
  const r = await fetcher(`https://registry.npmjs.org/-/npm/v1/attestations/${PACKAGE.replace('/', '%2f')}@${release.version}`, { signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json' } });
  if (r.status === 404) throw new Error(`konnect ${release.version} was published without provenance`);
  if (!r.ok) throw new Error(`npm's registry answered ${r.status} for konnect ${release.version}'s provenance`);
  return r.json();
}

/**
 * Throws unless `doc` (attestations' answer) holds a provenance statement that Sigstore's root
 * verifies, signed by konnect's release workflow on main, about a package of version `v` whose
 * sha512 (in hex) is the one given. Gives when the statement was signed (ms): the latest of the
 * times the verifier itself holds to a signature, the transparency log's promise or a timestamp
 * authority's, and never a field of the bundle that nothing signs.
 */
export function checkStatement(doc: unknown, v: string, sha512: string, root: unknown = TRUSTED_ROOT): number {
  const list = (doc as { attestations?: unknown })?.attestations;
  const found = Array.isArray(list) ? list.filter((a) => (a as { predicateType?: unknown })?.predicateType === SLSA) : [];
  if (found.length !== 1) throw new Error(`konnect ${v} has ${found.length ? 'more than one provenance statement' : 'no provenance statement'}`);
  let payload: Buffer;
  let signed: number;
  try {
    const bundle = bundleFromJSON((found[0] as { bundle?: unknown }).bundle);
    if (bundle.content.$case !== 'dsseEnvelope' || bundle.content.dsseEnvelope.payloadType !== 'application/vnd.in-toto+json') throw new Error('it isn\'t a signed statement');
    // One entry in the transparency log, one in the certificate log, and a time konnect can trust for when it was signed.
    const verifier = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(root)), { tlogThreshold: 1, ctlogThreshold: 1, timestampThreshold: 1 });
    const entity = toSignedEntity(bundle);
    verifier.verify(entity, { subjectAlternativeName: BUILT_BY_IDENTITY, extensions: { issuer: BUILT_BY.issuer } });
    payload = bundle.content.dsseEnvelope.payload;
    // The verifier's own list of the times it checked (it keeps the method to itself, and verify gives none of them):
    // a log entry's time counts only with the log's signed promise, and an entry with a proof alone carries a time nobody signed.
    const times = (verifier as unknown as { verifyTimestamps(e: typeof entity): Date[] }).verifyTimestamps(entity);
    signed = Math.max(...times.map((t) => t.getTime()));
  } catch (e) {
    throw new Error(`konnect ${v}'s provenance doesn't verify (${String((e as Error)?.message ?? e)})`);
  }
  let statement: { _type?: unknown; predicateType?: unknown; subject?: unknown; predicate?: { buildDefinition?: { externalParameters?: { workflow?: { repository?: unknown; path?: unknown; ref?: unknown } } } } };
  try { statement = JSON.parse(payload.toString('utf8')); } catch { throw new Error(`konnect ${v}'s provenance isn't a statement`); }
  const subjects = Array.isArray(statement?.subject) ? statement.subject as { name?: unknown; digest?: { sha512?: unknown } }[] : [];
  if (statement._type !== STATEMENT || statement.predicateType !== SLSA || subjects.length !== 1) throw new Error(`konnect ${v}'s provenance isn't a statement about one package`);
  if (subjects[0]?.name !== `pkg:npm/${PACKAGE.replace('@', '%40')}@${v}`) throw new Error(`konnect ${v}'s provenance is about ${String(subjects[0]?.name)}`);
  if (subjects[0].digest?.sha512 !== sha512) throw new Error(`konnect ${v}'s provenance is about other bytes than the package's`);
  // What the statement itself says built it: the same workflow, repository and branch the certificate names.
  const by = statement.predicate?.buildDefinition?.externalParameters?.workflow;
  if (by?.repository !== BUILT_BY.repository || by.path !== BUILT_BY.path || by.ref !== BUILT_BY.ref) throw new Error(`konnect ${v}'s provenance names another builder`);
  if (!Number.isFinite(signed) || signed <= 0) throw new Error(`konnect ${v}'s provenance doesn't say when it was signed`);
  return signed;
}

/**
 * Whether this konnect can check a release at all: it verifies a real statement it carries
 * (konnect 0.9.0's), and must refuse the same statement for other bytes. Says what failed, or nothing.
 */
export function canCheck(): string | undefined {
  try { checkStatement(SAMPLE.attestations, SAMPLE.version, SAMPLE.sha512); } catch (e) { return String((e as Error)?.message ?? e); }
  try { checkStatement(SAMPLE.attestations, SAMPLE.version, '0'.repeat(128)); } catch { return undefined; }
  return 'it took a statement about other bytes';
}
