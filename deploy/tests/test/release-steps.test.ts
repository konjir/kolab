// The release of everything together (.github/workflows/release.yml): what its steps decide, and
// what the two workflows must agree on by their words, since nothing but a release runs them.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@jest/globals';
// @ts-expect-error a plain JavaScript file, which the workflow runs with nothing installed
import { PARTS, RUNS, changed, checksOf, contextOf, releaseName } from '../../../tools/release-steps.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const workflow = (name: string) => readFileSync(join(ROOT, '.github/workflows', name), 'utf8');

test('a part goes out when its files changed since its newest tag, or it was never released', () => {
  const git = (tags: string, diff: string) => (verb: string) => (verb === 'tag' ? tags : diff);
  expect(changed(PARTS.konnect, 'HEAD', git('konnect@0.11.0\nkonnect@0.10.0', 'apps/konnect/src/a.ts'))).toStrictEqual({ last: 'konnect@0.11.0', changed: true });
  expect(changed(PARTS.konnect, 'HEAD', git('konnect@0.11.0', ''))).toStrictEqual({ last: 'konnect@0.11.0', changed: false });
  expect(changed(PARTS.konnect, 'HEAD', git('', ''))).toStrictEqual({ last: undefined, changed: true });
});

test('main\'s checks: waited for while any is to come, refused by name, and the newest run of each counts', () => {
  const run = (name: string, conclusion: string | null, started_at = '2026-12-10T00:00:00Z') => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion, started_at });
  const ok = [run('Test on PGlite', 'success'), run('Test on Postgres', 'success'), run('Check Terraform', 'success')];
  expect(checksOf(ok)).toStrictEqual([]);
  expect(checksOf([])).toBeUndefined();
  expect(checksOf(ok.slice(1))).toBeUndefined();
  expect(checksOf([...ok.slice(1), run('Test on PGlite', null)])).toBeUndefined();
  expect(checksOf([...ok.slice(1), run('Test on PGlite', 'cancelled')])).toStrictEqual(['Test on PGlite']);
  expect(checksOf([...ok, run('Test on PGlite', 'failure', '2026-12-09T00:00:00Z')])).toStrictEqual([]);
});

test('the workflow it starts has the name, inputs, jobs and words it looks for', () => {
  for (const { workflow: file, ready } of Object.values(RUNS) as { workflow: string; ready: string }[]) {
    const w = workflow(file);
    expect(w).toContain(`    name: ${ready}\n`);
    expect(w).toMatch(/^run-name: .*format\(' for release \{0\}', inputs\.release\)/m);
    expect(w).toContain('[ "$COMMIT" = "$GITHUB_SHA" ]');
    // Only a release starts it: a merge publishes nothing.
    expect(w).toMatch(/^on:\n {2}workflow_dispatch:/m);
    expect(w).not.toMatch(/^ {2}(push|schedule|workflow_run):/m);
  }
  expect(workflow('release-konnect.yml')).toContain(`CONTEXT: "${contextOf('${{ inputs.release }}')}"`);
});

test('nothing is published before every part is ready: the package waits, the image and the record follow, and a release that stops says so', () => {
  const k = workflow('release-konnect.yml');
  expect(k).toMatch(/ {2}draft:\n {4}name: Draft GitHub release\n {4}needs: \[build, go\]\n/);
  expect(k).toMatch(/ {2}publish:\n {4}name: .*\n {4}needs: \[build, draft\]\n/);
  const r = workflow('release.yml');
  const job = (name: string) => r.slice(r.indexOf(`\n  ${name}:\n`), r.indexOf('\n\n', r.indexOf(`\n  ${name}:\n`) + 1));
  expect(job('ready').indexOf('release-steps.mjs ready')).toBeLessThan(job('ready').indexOf('say success'));
  for (const name of ['packages', 'image', 'record']) expect(job(name)).toContain("needs.ready.result == 'success' && !inputs.dry-run");
  expect(job('stop')).toMatch(/say failure[^]*mjs stop/);
  expect(job('stop')).toContain("needs.ready.result != 'success'");
  // The image role trusts release.yml alone (deploy/terraform/github-oidc/image.tf), so the image's job is here.
  expect(job('image')).toContain('role-to-assume: ${{ vars.KONNECT_IMAGE_ROLE }}');
  // Each release's image has a tag of its own, the release's name: the server's version doesn't rise
  // with a release, so its tag and latest move on to the next one's image.
  expect(job('parts')).toContain('name: ${{ steps.parts.outputs.name }}');
  for (const registry of ['public.ecr.aws/m9v6l3f8/konnect', 'ghcr.io/konjir/konnect']) expect(job('image')).toContain(`-t "${registry}:$NAME" -t "${registry}:$VERSION" -t ${registry}:latest`);
  expect(job('image')).toContain('smoke.sh docker "public.ecr.aws/m9v6l3f8/konnect:$NAME"');
  for (const name of ['image', 'record']) expect(job(name)).toContain('NAME: ${{ needs.parts.outputs.name }}');
  // A job reads another's output only if it needs it: without parts, the name would be empty.
  expect(job('image')).toContain('needs: [parts, ready]');
  expect(job('record')).toContain('needs: [parts, ready, packages, image]');
  // The name's day is the run's, asked of GitHub.
  expect(job('parts')).toContain('actions: read');
  expect(job('parts')).toContain('GH_TOKEN: ${{ github.token }}');
  // Nothing deploys: the workflow that did is gone, and no job waits for an approval.
  expect(r).not.toMatch(/deploy\.yml|environment:/);
});

test('a release is named once, by the day it started and its run: the tag of its GitHub release and of its image', () => {
  expect(releaseName('17', new Date('2026-12-29T23:59:59Z'))).toBe('release-2026-12-29.17');
  expect(releaseName(17, new Date('2026-12-30T00:00:00Z'))).toBe('release-2026-12-30.17');
  // No day of its own to fall back on: the day is the run's, and a name made without one is refused.
  expect(() => releaseName(3)).toThrow();
});
