#!/usr/bin/env node
// Kolab's Docker image's entry (docs/plans/konnect-pwa-self-hosting.md, part 5, deploy/image/Dockerfile).
// With no arguments it runs `kolab serve --quiet`, its settings all KONJIR_* environment variables
// (`kolab help`, and deploy/aws/README.md for the stack's); with arguments it is the kolab CLI
// (`docker run … kolab --version`, `docker run … kolab help`).
//
// One thing serve itself doesn't take: the database's URL in parts. Secrets Manager's secret for an
// RDS database (the stack's, managed by RDS) holds a username and a password, which ECS gives the
// task as two variables, and a password RDS makes may hold any punctuation, so it is encoded here:
//
//   KONJIR_DATABASE_HOST, KONJIR_DATABASE_PORT (5432), KONJIR_DATABASE_NAME (kolab),
//   KONJIR_DATABASE_USER, KONJIR_DATABASE_PASSWORD
//   KONJIR_DATABASE_SSLMODE (verify-full, say) and KONJIR_DATABASE_SSLROOTCERT (a CA bundle's path:
//   the image carries RDS's at /etc/ssl/certs/rds-global-bundle.pem)
//
// KONJIR_DATABASE_URL, when set, is used as it is, and the parts are refused beside it.
// Nothing here prints a password.
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The database URL `env` gives in parts, or undefined when it gives none. Exported for its test. */
export function databaseUrlFromParts(env) {
  const parts = ['HOST', 'PORT', 'NAME', 'USER', 'PASSWORD', 'SSLMODE', 'SSLROOTCERT'].filter((k) => env[`KONJIR_DATABASE_${k}`]?.trim());
  if (!parts.length) return undefined;
  if (env.KONJIR_DATABASE_URL?.trim()) throw new Error(`KONJIR_DATABASE_URL is set, and so is ${parts.map((k) => `KONJIR_DATABASE_${k}`).join(', ')}: give the URL or its parts, not both`);
  for (const k of ['HOST', 'USER', 'PASSWORD']) if (!env[`KONJIR_DATABASE_${k}`]?.trim()) throw new Error(`KONJIR_DATABASE_${k} is unset: the database's parts are KONJIR_DATABASE_HOST, KONJIR_DATABASE_USER and KONJIR_DATABASE_PASSWORD at least`);
  const port = env.KONJIR_DATABASE_PORT?.trim() || '5432';
  if (!/^[0-9]{1,5}$/.test(port)) throw new Error('KONJIR_DATABASE_PORT is a port number');
  const host = env.KONJIR_DATABASE_HOST.trim();
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new Error('KONJIR_DATABASE_HOST is a host name, with no scheme, port or path');
  const name = env.KONJIR_DATABASE_NAME?.trim() || 'kolab';
  const q = new URLSearchParams();
  if (env.KONJIR_DATABASE_SSLMODE?.trim()) q.set('sslmode', env.KONJIR_DATABASE_SSLMODE.trim());
  if (env.KONJIR_DATABASE_SSLROOTCERT?.trim()) q.set('sslrootcert', env.KONJIR_DATABASE_SSLROOTCERT.trim());
  const query = q.size ? `?${q}` : '';
  // The password as Secrets Manager holds it, untrimmed: every character of it counts.
  return `postgres://${encodeURIComponent(env.KONJIR_DATABASE_USER.trim())}:${encodeURIComponent(env.KONJIR_DATABASE_PASSWORD)}@${host}:${port}/${encodeURIComponent(name)}${query}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const url = databaseUrlFromParts(process.env);
    if (url) process.env.KONJIR_DATABASE_URL = url;
    // The parts aren't left for anything the server starts to read.
    delete process.env.KONJIR_DATABASE_PASSWORD;
  } catch (e) {
    // One of Kolab's JSON log lines (P11, D68).
    console.error(JSON.stringify({ time: new Date().toISOString(), level: 'error', message: String(e.message ?? e) }));
    process.exit(1);
  }
  const args = process.argv.slice(2);
  if (args[0] === 'kolab') args.shift();
  // The CLI reads its arguments from process.argv, as when it runs as kolab.
  process.argv = [process.argv[0], 'kolab', ...(args.length ? args : ['serve', '--quiet'])];
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  await import(pathToFileURL(join(root, 'apps/cli/dist/main.js')).href);
}
