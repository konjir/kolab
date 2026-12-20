import { defineConfig, devices } from '@playwright/test';

/** The built site (npm run build, or KONJIR_WWW_DIR) served under its CSP by scripts/serve.mjs, in Chrome. */
const PORT = Number(process.env.KONJIR_WWW_PORT ?? 7471);

export default defineConfig({
  testDir: 'e2e',
  reporter: 'list',
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  webServer: {
    command: `node scripts/serve.mjs ${process.env.KONJIR_WWW_DIR ?? 'dist'} ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
