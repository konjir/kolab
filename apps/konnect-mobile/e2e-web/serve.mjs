// Serves the web export for the run (playwright.config.ts's globalSetup), as konnect.konjir.com
// serves it. Started here and not as a webServer: Playwright first asks a webServer's URL whether
// something is there already, and on a machine where another project's Expo holds *:8081 that
// question goes to it.
import { fileURLToPath } from 'node:url';
import { serve } from '../scripts/web-serve.mjs';

export default async function setup() {
  const { close } = await serve({ dir: fileURLToPath(new URL('../dist/web', import.meta.url)) });
  return close;
}
