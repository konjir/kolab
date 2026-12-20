import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * konnect in a browser against local servers that serve it at their root, on localhost (a secure
 * context, as push and the service worker need). The app must be built first (the e2e target does).
 *
 * - On PORT, apps/server/scripts/konnect-local.ts: hub seeded with Ann, Bo, Cy and Di and 300
 *   messages, the stub identity signing Ann in, web push on (a mock push service on this machine
 *   allowed). Its seed reaches the tests through KONJIR_E2E_SEED_FILE.
 * - On SIGNIN_PORT, konnect-server with the stub identity signing in someone new, and short-lived
 *   tokens (KONJIR_STUB_TOKEN_TTL_S: access 3 s, grant 12 s), for sign-in's own tests.
 */
const PORT = Number(process.env.KONJIR_E2E_PORT ?? 7461);
const SIGNIN_PORT = Number(process.env.KONJIR_E2E_SIGNIN_PORT ?? PORT + 1);
// Set once, in the runner, and inherited by its workers.
process.env.KONJIR_E2E_SEED_FILE ??= join(tmpdir(), `konnect-e2e-seed-${process.pid}-${Date.now()}.json`);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure' },
  webServer: [{
    command: `TSX_TSCONFIG_PATH=../../../tsconfig.json ../../../node_modules/.bin/tsx --conditions=@konjir/source ../../server/scripts/konnect-local.ts`,
    env: { PORT: String(PORT), KONJIR_E2E_SEED_FILE: process.env.KONJIR_E2E_SEED_FILE },
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
  }, {
    command: `KONJIR_STUB_IDENTITY=ada-e2e KONJIR_INITIAL_ADMIN=ada-e2e KONJIR_STUB_TOKEN_TTL_S=3:12 ../../../bin/konnect-server --port ${SIGNIN_PORT} --data "$(mktemp -d)" --quiet`,
    url: `http://127.0.0.1:${SIGNIN_PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
  }],
  metadata: { port: PORT, signinPort: SIGNIN_PORT },
});
