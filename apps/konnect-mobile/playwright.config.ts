import { defineConfig } from '@playwright/test';

/**
 * konnect in a browser, end to end (docs/plans/konnect-web.md): the web export, served as
 * konnect.konjir.com serves it (scripts/web-serve.mjs: the same paths, the same
 * Content-Security-Policy), against a Kolab on this machine (scripts/local-kolab.mts), in Chromium.
 *
 *   npx nx run @konjir/konnect-mobile:e2e-web
 *
 * builds the export first, for that Kolab. The page's origin is http://localhost:8081, the one a
 * Kolab that allows development builds takes for the app (APP_WEB_DEV_ORIGIN), so nothing else may
 * hold 127.0.0.1:8081. Needs Playwright's Chromium (`npx playwright install chromium`); CI doesn't
 * run it.
 */
export const KOLAB = 'http://127.0.0.1:7432';
export const HANDOFF = 'http://127.0.0.1:7433/spike';

export default defineConfig({
  testDir: 'e2e-web',
  globalSetup: './e2e-web/serve.mjs',
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL: 'http://localhost:8081', browserName: 'chromium', headless: true,
    // A phone's width, where the layout is the phone's; desk.spec.ts widens its own page.
    viewport: { width: 820, height: 900 },
    // The server listens on 127.0.0.1 alone: `localhost` must not go to ::1, where something else may be.
    launchOptions: { args: ['--host-resolver-rules=MAP localhost 127.0.0.1'] },
  },
  webServer: [
    // Node itself, not `npm run local-kolab` (the same script): the run ends by telling Kolab to stop, which npm wouldn't pass on.
    {
      command: 'node --conditions=@konjir/source --import tsx scripts/local-kolab.mts', env: { TSX_TSCONFIG_PATH: '../../tsconfig.json' },
      url: `${KOLAB}/healthz`, reuseExistingServer: false, timeout: 120_000, stdout: 'ignore', gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
  ],
});
