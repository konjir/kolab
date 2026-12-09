#!/usr/bin/env node
// Writes src/trusted-root.ts: Sigstore's trusted root (Fulcio's certificate authorities, and the
// transparency logs' keys), which konnect checks a release's provenance against before it
// installs one by itself (src/provenance.ts). konnect carries it, so that check asks no service.
//
//   node apps/konnect/scripts/trusted-root.mjs
//
// It is fetched through Sigstore's TUF repository (@sigstore/tuf, which starts from the root
// keys that package carries and checks every step from them), into a cache folder made for this
// run. Run it when Sigstore changes its root: `konnect doctor` then says konnect can't check
// releases, and test/provenance.test.ts fails on a release konnect can no longer verify.
// The change is reviewed like any other: the file is what konnect trusts to say who built a release.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TrustedRoot } from '@sigstore/protobuf-specs';
import { getTrustedRoot } from '@sigstore/tuf';

const cache = mkdtempSync(join(tmpdir(), 'konnect-tuf-'));
try {
  const root = await getTrustedRoot({ cachePath: cache, force: true });
  const file = join(dirname(fileURLToPath(import.meta.url)), '../src/trusted-root.ts');
  writeFileSync(file, `// Sigstore's trusted root, as scripts/trusted-root.mjs fetched it. Not edited by hand.\nexport const TRUSTED_ROOT: unknown = ${JSON.stringify(TrustedRoot.toJSON(root), null, 2)};\n`);
  console.log(`wrote ${file}: ${root.certificateAuthorities.length} certificate authorities, ${root.tlogs.length} transparency logs, ${root.ctlogs.length} certificate logs, ${root.timestampAuthorities.length} timestamp authorities`);
} finally {
  rmSync(cache, { recursive: true, force: true });
}
