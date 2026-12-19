import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Only for the library's own tests: the apps compile its source with their own builds.
export default defineConfig({
  plugins: [svelte()],
  resolve: { conditions: ['@konjir/source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['@konjir/source', ...defaultServerConditions] } },
  test: { include: ['test/**/*.test.ts'] },
});
