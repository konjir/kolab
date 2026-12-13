import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Kolab's web app, a single-page app (docs/plans/konnect-pwa-self-hosting.md): `vite build` writes dist/,
 * which Kolab's server serves at its public host's root, beside /mcp, /api and /oauth (apps/server/src/web/static.ts), every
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
  // Nothing inlined as a data: URL (the fonts above all): Kolab's CSP takes fonts and images from its own origin.
  build: { assetsInlineLimit: 0 },
  // The workspace's TypeScript libraries are read from their source, as the rest of the workspace reads them.
  resolve: { conditions: ['@konjir/source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['@konjir/source', ...defaultServerConditions] } },
  test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
});
