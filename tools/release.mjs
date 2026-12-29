#!/usr/bin/env node
// Runs a release of everything (.github/workflows/release.yml) from a machine with gh signed in.
// Claude or Lee starts one (CLAUDE.md).
//
//   node tools/release.mjs start --message "<what it ships>" [--bump patch|minor|major] [--dry-run]
//   node tools/release.mjs status            where the newest release is
//
// A release takes no approval: it publishes konnect to npm and konnect's image to its registries
// once main's checks have passed on the commit and the package is built and tested, and deploys
// nothing. Until 2026-12-28 it also deployed Konjir's own production, behind two approvals (`plan`
// and `ship`, with a database snapshot before a new migration); that production is deleted, and
// those went with it. Whoever runs a konnect stack takes their own snapshot before updating it to
// a release with a new migration (deploy/aws/README.md).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const REPO = 'konjir/kolab';
const run = (cmd, ...a) => execFileSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** Reads GitHub's API, and asks again up to five times: it has bad minutes. */
function api(path) {
  for (let left = 5; ; left--) {
    try { return JSON.parse(run('gh', 'api', `repos/${REPO}/${path}`) || 'null'); } catch (e) {
      if (!left) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
    }
  }
}
const stop = (why) => { console.error(`error: ${why}`); process.exit(1); };
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const [verb, ...args] = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args[i + 1]; };
const has = (name) => args.includes(`--${name}`);

const newest = () => api('actions/workflows/release.yml/runs?per_page=1').workflow_runs[0] ?? stop('no release has been started');
const konnectOf = (release) => api(`actions/workflows/release-konnect.yml/runs?event=workflow_dispatch&head_sha=${release.head_sha}&per_page=30`).workflow_runs.find((r) => r.display_title.endsWith(`for release ${release.id}`));
const jobsOf = (id) => api(`actions/runs/${id}/jobs?per_page=100`).jobs;
const said = (j) => (j.status === 'completed' ? j.conclusion : j.status);

const verbs = {
  async start() {
    const message = opt('message');
    if (!message) stop('say what it ships: --message "<one line>"');
    const before = api('actions/workflows/release.yml/runs?per_page=1').workflow_runs[0]?.id;
    run('gh', 'workflow', 'run', 'release.yml', '--repo', REPO, '--ref', 'main', '-f', `message=${message}`, '-f', `bump=${opt('bump') ?? 'minor'}`, '-f', `dry-run=${has('dry-run')}`);
    let r;
    do { await sleep(3); r = newest(); } while (r.id === before);
    console.log(`${r.html_url} at ${r.head_sha.slice(0, 8)}\nnext: node tools/release.mjs status`);
  },

  status() {
    const r = newest();
    console.log(`${r.display_title}\n${r.html_url} at ${r.head_sha.slice(0, 8)}: ${said(r)}`);
    for (const j of jobsOf(r.id)) if (j.conclusion !== 'skipped') console.log(`  ${said(j).padEnd(12)}${j.name}`);
    const k = konnectOf(r);
    if (k) for (const j of jobsOf(k.id)) if (j.conclusion !== 'skipped') console.log(`  ${said(j).padEnd(12)}konnect: ${j.name}`);
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!Object.hasOwn(verbs, verb ?? '')) { console.error('usage: release.mjs start|status (its header says how)'); process.exit(2); }
  try { await verbs[verb](); } catch (e) { stop(String(e.stderr || e.message).trim()); }
}
