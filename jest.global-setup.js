/**
 * With KONJIR_TEST_POSTGRES=1, the suite runs on Postgres 18 in a container (Testcontainers),
 * and each test gets a database of its own on it (@konjir/engine/testing). Without it, the
 * tests use PGlite. KONJIR_TEST_DATABASE_URL points them at a server you run instead.
 *
 * The container's own user is a superuser, which skips every ownership and grant check. The
 * tests connect as `konnect` instead, a login with CREATEDB and CREATEROLE but not SUPERUSER:
 * the shape of the RDS master user that the test server runs as.
 */
export default async function globalSetup() {
  // Never a Konjir job's environment: run inside a job (W7.8), the suites would see its KONJIR_JOB,
  // under which the CLI refuses login, logout, connect, serve, import and work (but work deliver),
  // and its token and URL. Cleared here, before the workers start, so neither they nor anything they spawn
  // inherits them; a test that wants a job's environment sets it.
  for (const k of ['KONJIR_JOB', 'KONJIR_ITEM', 'KONJIR_JOB_KIND', 'KONJIR_TOKEN', 'KONJIR_URL']) delete process.env[k];
  // Names this run's databases, so jest.global-teardown.js drops exactly them. Always fresh,
  // never inherited: Nx runs the projects in parallel, and each must drop only its own. It
  // starts with the time in seconds, base 36, so the teardown can sweep old runs' leftovers.
  const { randomBytes } = await import('node:crypto');
  process.env.KONJIR_TEST_RUN = Math.floor(Date.now() / 1000).toString(36).padStart(7, '0') + randomBytes(2).toString('hex');
  if (process.env.KONJIR_TEST_POSTGRES !== '1' || process.env.KONJIR_TEST_DATABASE_URL) return;
  const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
  const { default: pg } = await import('pg');
  // A bigger /dev/shm than Docker's 64 MB: each test's database lives until the teardown, and
  // Postgres's shared stats grow with every table of every database, in segments that double (61 MB
  // held at about 500 databases). The next, of 32 MB, fails with "could not resize shared memory
  // segment" even on a first migration, or crashes the server into recovery.
  const container = await new PostgreSqlContainer('postgres:18-alpine').withSharedMemorySize(1024 * 1024 * 1024).start();
  globalThis.__konjirPostgres = container;

  const admin = new pg.Client({ connectionString: container.getConnectionUri() });
  await admin.connect();
  try {
    await admin.query(`create role konnect login password 'konnect' createdb createrole nosuperuser`);
  } finally {
    await admin.end();
  }
  const url = new URL(container.getConnectionUri());
  url.username = 'konnect';
  url.password = 'konnect';
  process.env.KONJIR_TEST_DATABASE_URL = url.toString();
}
