import { defineConfig, devices } from '@playwright/test';

/**
 * Kolab's web app in a browser, against a local Kolab that serves it at kolab.konjir.localhost
 * (apps/server/scripts/konnect-local.ts: hub, owned by Ann, with Bo, Cy and Di; ops, Ed's, with Ann
 * in it; the stub identity signing Ann in). The app must be built first (the e2e target does).
 */
const PORT = Number(process.env.KONJIR_E2E_PORT ?? 7471);

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure' },
  webServer: {
    command: 'TSX_TSCONFIG_PATH=../../../tsconfig.json npx tsx --conditions=@konjir/source ../../server/scripts/konnect-local.ts',
    env: { PORT: String(PORT), KONJIR_KONNECT_HOST: 'konnect.konjir.localhost', KONJIR_SEED_MESSAGES: '3' },
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
  },
  metadata: { port: PORT },
});
