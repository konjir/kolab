// The release of everything together (.github/workflows/release.yml): what its steps decide, and
// what the three workflows must agree on by their words, since nothing but a release runs them.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@jest/globals';
// @ts-expect-error a plain JavaScript file, which the workflow runs with nothing installed
import { PARTS, RUNS, changed, checksOf, contextOf, stopping } from '../../../tools/release-steps.mjs';
// @ts-expect-error a plain JavaScript file, run from a machine with gh signed in
import { snapshotStep } from '../../../tools/release.mjs';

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

test('the workflows it starts have the names, inputs, jobs and words it looks for', () => {
  for (const { workflow: file, ready } of Object.values(RUNS) as { workflow: string; ready: string }[]) {
    const w = workflow(file);
    expect(w).toContain(`    name: ${ready}\n`);
    expect(w).toMatch(/^run-name: .*format\(' for release \{0\}', inputs\.release\)/m);
    expect(w).toContain('[ "$COMMIT" = "$GITHUB_SHA" ]');
    // Only a release starts them: a merge publishes and deploys nothing.
    expect(w).toMatch(/^on:\n {2}workflow_dispatch:/m);
    expect(w).not.toMatch(/^ {2}(push|schedule|workflow_run):/m);
  }
  const words = (what: string) => `CONTEXT: "${contextOf('${{ inputs.release }}', what)}"`;
  expect(workflow('deploy.yml')).toContain(words('ready'));
  expect(workflow('release-konnect.yml')).toContain(words('live'));
});

test('nothing is published before the server is live: each package waits, and a release that stops says so', () => {
  for (const file of ['release-konnect.yml']) {
    const w = workflow(file);
    expect(w).toMatch(/ {2}draft:\n {4}name: Draft GitHub release\n {4}needs: \[build, go\]\n/);
    expect(w).toMatch(/ {2}publish:\n {4}name: .*\n {4}needs: \[build, draft\]\n/);
  }
  const r = workflow('release.yml');
  const job = (name: string) => r.slice(r.indexOf(`\n  ${name}:\n`), r.indexOf('\n\n', r.indexOf(`\n  ${name}:\n`) + 1));
  expect(job('packages')).toContain("needs.server.result == 'success'");
  expect(job('server').indexOf('finished deploy')).toBeLessThan(job('server').indexOf('say live success'));
  expect(job('stop')).toMatch(/say ready failure[^]*say live failure[^]*mjs stop/);
  expect(job('stop')).toContain("needs.server.result != 'success'");
});

test('a release that stops cancels a deploy that waits, lets a plan end, and leaves one that has begun to apply', () => {
  const jobs = (plan: string, deploy?: string) => [{ name: 'Plan production', status: plan }, ...(deploy ? [{ name: 'Deploy production', status: deploy }] : [])];
  expect(stopping([])).toBe('cancel');
  expect(stopping(jobs('waiting'))).toBe('cancel');
  expect(stopping(jobs('in_progress'))).toBe('wait');
  for (const status of ['queued', 'waiting', 'pending']) expect(stopping(jobs('completed', status))).toBe('cancel');
  for (const status of ['in_progress', 'completed']) expect(stopping(jobs('completed', status))).toBe('leave');
});

test('ship and a snapshot: one checked before new migrations, or skipped when said; refused with neither, with both, and skipped with nothing to skip', () => {
  const files = ['libs/db/src/migrations/0079_pin_no_end_date.sql'];
  expect(snapshotStep(files, { snapshot: 'before-0079' })).toStrictEqual({ check: 'before-0079' });
  expect(snapshotStep(files, { skip: true })).toStrictEqual({ skip: true });
  expect(snapshotStep(files, {}).refused).toMatch(/^this release has new migrations \(libs\/db\/src\/migrations\/0079_pin_no_end_date\.sql\): take a database snapshot first, and pass --snapshot <id> \(or --no-snapshot/);
  expect(snapshotStep(files, { snapshot: 'x', skip: true }).refused).toMatch(/not both/);
  expect(snapshotStep([], {})).toStrictEqual({ none: true });
  expect(snapshotStep([], { skip: true }).refused).toMatch(/no new migration/);
});
