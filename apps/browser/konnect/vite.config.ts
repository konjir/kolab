import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * `vite dev` for design work, with hot reload: konnect's calls go on to the local server
 * (apps/server/scripts/konnect-local.ts, its seeded teams and stub sign-in) at KONNECT_DEV_SERVER,
 * http://127.0.0.1:7470 by default (clear of the browser tests' ports). The Host header is kept, so the server signs in and redirects
 * back to the dev server's origin. `npm run dev:local` at the workspace's root runs both.
 */
const devServer = process.env.KONNECT_DEV_SERVER ?? 'http://127.0.0.1:7470';
const toServer = { target: devServer, changeOrigin: false, ws: true };

/**
 * konnect, a single-page app (docs/plans/konnect-pwa-self-hosting.md): `vite build` writes dist/,
 * which konnect's server serves at its root (apps/server/src/web/static.ts), every
 * address the fallback page's (index.html), which routes it in the browser.
 */
export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter({ pages: 'dist', assets: 'dist', fallback: 'index.html' }),
      // Checked on tab focus, on navigation, and every minute here (Kit 3's default is an hour).
      version: { pollInterval: 60_000 },
    }),
  ],
  server: {
    port: 5173,
    strictPort: true,
    proxy: Object.fromEntries(['/api', '/mcp', '/oauth', '/.well-known', '/healthz'].map((p) => [p, toServer])),
  },
  // The workspace's TypeScript libraries are read from their source, as the rest of the workspace reads them.
  resolve: { conditions: ['@konjir/source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['@konjir/source', ...defaultServerConditions] } },
  test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
});
