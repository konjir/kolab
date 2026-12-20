import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Only for the library's own tests, as the other browser libraries' are: its sibling packages
// (@konjir/types, @konjir/items) from their source, so the tests need none of them built first,
// as a CI shard that runs these alone doesn't build them. The app compiles its source with its own build.
export default defineConfig({
  resolve: { conditions: ['@konjir/source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['@konjir/source', ...defaultServerConditions] } },
  test: { include: ['test/**/*.test.ts'] },
});
