// Drives the rig in Chromium (and WebKit, Playwright's build) for each domain and mode.
import { createRequire } from 'node:module';
const require = createRequire(process.env.REPO + '/package.json');
const pw = require('@playwright/test');
const port = 8443;
for (const name of (process.env.ENGINES ?? 'chromium,webkit').split(',')) {
  const browser = await pw[name].launch();
  for (const domain of (process.env.DOMAINS ?? 'localhost,konjir.localhost,localtest.me').split(',')) {
    for (const mode of ['nav', 'claim', 'oauth']) {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      await page.goto(`https://konnect.${domain}:${port}/`);
      await page.getByText(mode === 'nav' ? '(b) cookie by navigation' : mode === 'claim' ? '(b) cookie by claim fetch' : '(a) token').click();
      await page.waitForURL(/konnect.*\/back/, { timeout: 15000 });
      await page.waitForFunction(() => document.getElementById('out').textContent.includes('"kolab"'));
      const out = JSON.parse(await page.locator('#out').textContent());
      console.log(name, domain, mode, JSON.stringify({ cookies: out.kolab.cookies, site: out.kolab.secFetchSite, ss: !!out.ss, token: !!out.tokenLS, claimed: out.claimed, exchanged: out.exchanged }));
      await ctx.close();
    }
  }
  await browser.close();
}
