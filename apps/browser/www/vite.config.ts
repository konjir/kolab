import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';
import { siteSources } from './site-sources.ts';

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

/**
 * www.konjir.com (docs/plans/konnect-pwa-self-hosting.md): every page prerendered into dist/, no
 * fallback, no JavaScript but the header's (csr = false in the root layout). Its sources are read
 * from site/src/ for now (site-sources.ts). Every asset is named from the root, so 404.html works at
 * any depth, and the prerender fails on a link to a page or an #id that isn't there.
 */
const licences = Object.keys((JSON.parse(readFileSync(repo('deploy/site/fonts/source.json'), 'utf8')) as { files: Record<string, string> }).files).some((f) => f.endsWith('-OFL.txt'));

export default defineConfig({
  plugins: [
    siteSources({ content: repo('site/src'), fonts: repo('deploy/site/fonts'), favicon: repo('brand/konjir-mark-tile.svg'), skip: ['konnect-app'] }),
    sveltekit({
      adapter: adapter({ pages: 'dist', assets: 'dist' }),
      paths: { relative: false },
      prerender: {
        entries: ['*', '/404.html'],
        handleHttpError: 'fail',
        handleMissingId: 'fail',
        // The fonts' licences have no page while no font is vendored (deploy/site/fonts holds none
        // today): only then may the prerender not meet their route. Any other is a fault, and so
        // is theirs once a licence is vendored.
        handleUnseenRoutes: ({ routes, message }) => { if (routes.some((r) => r !== '/assets/fonts/[name]' || licences)) throw new Error(message); },
      },
    }),
  ],
  resolve: {
    conditions: ['@konjir/source', ...defaultClientConditions],
    alias: [{ find: /^#fonts\//, replacement: `${repo('deploy/site/fonts')}/` }],
  },
  // Nothing inlined as a data: URL: the CSP allows scripts, styles and fonts from the site alone.
  build: { assetsInlineLimit: 0 },
  ssr: { resolve: { conditions: ['@konjir/source', ...defaultServerConditions] } },
  test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
});
