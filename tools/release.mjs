#!/usr/bin/env node
// Runs a release of everything (.github/workflows/release.yml) from a machine with gh signed in, and
// gives its approvals, which are Claude's or Lee's (CLAUDE.md). The same steps every time:
//
//   node tools/release.mjs start --message "<what it ships>" [--bump patch|minor|major] [--without-app] [--dry-run]
//   node tools/release.mjs status            where the newest release is
//   node tools/release.mjs plan              approves planning, and prints what the deploy would change
//   node tools/release.mjs ship [--snapshot <id>]   once every part is ready and the plan is read:
//                                            approves the deploy, then the app, and follows it to the end
//
// `plan` and `ship` can each be run again if interrupted: they go on from where the release is.
// `ship` refuses a release with a migration production doesn't have until --snapshot names a
// database snapshot that is available and newer than the last release (README, "Take a database
// snapshot"). Never ship while a recovery is under way (docs/recovery.md).
import { execFileSync } from 'node:child_process';

const REPO = 'konjir/kolab';
const DATABASE = 'konjir-test-db'; // production's (README, "Deploying to AWS")
const run = (cmd, ...a) => execFileSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** Reads GitHub's API, and asks again up to five times: a release is followed for an hour, and it has bad minutes. */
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
const deployOf = (release) => api(`actions/workflows/deploy.yml/runs?event=workflow_dispatch&head_sha=${release.head_sha}&per_page=30`).workflow_runs.find((r) => r.display_title.endsWith(`for release ${release.id}`));
const jobsOf = (id) => api(`actions/runs/${id}/jobs?per_page=100`).jobs;
const said = (j) => (j.status === 'completed' ? j.conclusion : j.status);

/**
 * Approves `job` of `runId`, once that job waits for `environment`; does nothing if it has gone on
 * already. By the job and not the environment alone: a deploy's plan and its apply wait for the same one.
 */
async function approve(runId, environment, job, comment) {
  for (;;) {
    const j = jobsOf(runId).find((x) => x.name === job);
    if (j && ['in_progress', 'completed'].includes(j.status)) return;
    const waiting = j?.status === 'waiting' && api(`actions/runs/${runId}/pending_deployments`).find((d) => d.environment.name === environment);
    if (waiting) return give(runId, waiting, comment);
    if (api(`actions/runs/${runId}`).status === 'completed') stop(`run ${runId} ended before ${job}: https://github.com/${REPO}/actions/runs/${runId}`);
    await sleep(10);
  }
}
function give(runId, waiting, comment) {
  run('gh', 'api', `repos/${REPO}/actions/runs/${runId}/pending_deployments`, '-X', 'POST', '-F', `environment_ids[]=${waiting.environment.id}`, '-f', 'state=approved', '-f', `comment=${comment}`);
  console.log(`approved ${waiting.environment.name}: ${comment}`);
}
async function done(runId, job) {
  for (;;) {
    const j = jobsOf(runId).find((x) => x.name === job);
    if (j?.status === 'completed') return j;
    if (api(`actions/runs/${runId}`).status === 'completed') stop(`run ${runId} ended before ${job}: https://github.com/${REPO}/actions/runs/${runId}`);
    await sleep(10);
  }
}
/** The migrations `commit` has and the last deployed release of the server hasn't. */
function migrations(commit) {
  const last = api('actions/workflows/deploy.yml/runs?status=success&per_page=1').workflow_runs[0];
  run('git', 'fetch', '-q', 'origin', commit, last.head_sha);
  return { since: last.updated_at, files: run('git', 'diff', '--name-only', last.head_sha, commit, '--', ':(top)libs/db/src/migrations/*.sql').split('\n').filter(Boolean) };
}

const verbs = {
  async start() {
    const message = opt('message');
    if (!message) stop('say what it ships: --message "<one line>"');
    const before = api('actions/workflows/release.yml/runs?per_page=1').workflow_runs[0]?.id;
    run('gh', 'workflow', 'run', 'release.yml', '--repo', REPO, '--ref', 'main', '-f', `message=${message}`, '-f', `bump=${opt('bump') ?? 'minor'}`, '-f', `without-app=${has('without-app')}`, '-f', `dry-run=${has('dry-run')}`);
    let r;
    do { await sleep(3); r = newest(); } while (r.id === before);
    console.log(`${r.html_url} at ${r.head_sha.slice(0, 8)}\nnext: node tools/release.mjs plan`);
  },

  status() {
    const r = newest();
    console.log(`${r.display_title}\n${r.html_url} at ${r.head_sha.slice(0, 8)}: ${said(r)}`);
    for (const j of jobsOf(r.id)) if (j.conclusion !== 'skipped') console.log(`  ${said(j).padEnd(12)}${j.name}`);
    const d = deployOf(r);
    if (d) for (const j of jobsOf(d.id)) console.log(`  ${said(j).padEnd(12)}deploy: ${j.name}`);
  },

  async plan() {
    const r = newest();
    let d;
    while (!(d = deployOf(r))) { if (newest().status === 'completed') stop('the release ended before its deploy started'); await sleep(5); }
    await approve(d.id, 'production', 'Plan production', 'Plan only.');
    const j = await done(d.id, 'Plan production');
    const lines = run('gh', 'api', '--allow-escape-sequences', `repos/${REPO}/actions/jobs/${j.id}/logs`).replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.replace(/^\S+ /, '')); // eslint-disable-line no-control-regex
    const counts = new Map();
    for (const l of lines) if (/^Plan:|^ {2}(create|delete|update|replace)|^No changes|##\[(error|warning)/.test(l)) { const k = l.replace(/\["[^"]*"\]/g, '[..]'); counts.set(k, (counts.get(k) ?? 0) + 1); }
    console.log(`Plan production: ${j.conclusion}`);
    for (const [l, n] of counts) console.log(`${String(n).padStart(4)} ${l}`);
    const m = migrations(r.head_sha);
    console.log(m.files.length ? `NEW MIGRATIONS, so take a snapshot and pass it to ship:\n  ${m.files.join('\n  ')}` : 'no new migration');
    if (j.conclusion !== 'success') process.exit(1);
  },

  async ship() {
    const r = newest();
    const d = deployOf(r) ?? stop('the release has started no deploy yet');
    const m = migrations(r.head_sha);
    const snapshot = opt('snapshot');
    if (m.files.length) {
      if (!snapshot) stop(`this release has new migrations (${m.files.join(', ')}): take a database snapshot first, and pass --snapshot <id>`);
      const s = JSON.parse(run('aws', 'rds', 'describe-db-snapshots', '--profile', process.env.AWS_PROFILE ?? 'icedlee337', '--region', 'us-east-1', '--db-snapshot-identifier', snapshot, '--query', 'DBSnapshots[0]', '--output', 'json'));
      if (s.DBInstanceIdentifier !== DATABASE) stop(`snapshot ${snapshot} is of ${s.DBInstanceIdentifier}, not ${DATABASE}`);
      if (s.Status !== 'available') stop(`snapshot ${snapshot} is ${s.Status}`);
      if (new Date(s.SnapshotCreateTime) < new Date(m.since)) stop(`snapshot ${snapshot} is from ${s.SnapshotCreateTime}, before the last deploy`);
    }
    const ready = await done(r.id, 'Ready');
    if (ready.conclusion !== 'success') stop(`not every part is ready (${ready.conclusion}): nothing is approved`);
    // A package that gave up waiting, or failed, wouldn't follow the server out.
    const live = jobsOf(d.id).some((j) => j.name === 'Deploy production' && j.conclusion === 'success');
    for (const file of live ? [] : ['release-konnect.yml', 'release-cli.yml']) {
      const p = api(`actions/workflows/${file}/runs?event=workflow_dispatch&head_sha=${r.head_sha}&per_page=30`).workflow_runs.find((x) => x.display_title.endsWith(`for release ${r.id}`));
      if (p?.status === 'completed' && p.conclusion !== 'success') stop(`${file} ended as ${p.conclusion}, so nothing is approved: start the release again. ${p.html_url}`);
    }
    await approve(d.id, 'production', 'Deploy production', `Plan read${snapshot ? `; snapshot ${snapshot} is available` : '; no migration'}. Every part of the release is ready.`);
    const server = await done(r.id, 'Server and web');
    if (server.conclusion !== 'success') stop(`the server didn't go live (${server.conclusion}): nothing else ships. ${r.html_url}`);
    // The app's jobs wait for the server alone, so whatever of them waits now may go.
    while (api(`actions/runs/${r.id}`).status !== 'completed') {
      const waiting = api(`actions/runs/${r.id}/pending_deployments`).find((x) => x.environment.name === 'app-stores');
      if (waiting) give(r.id, waiting, 'The server this app talks to is live.');
      await sleep(15);
    }
    verbs.status();
    if (api(`actions/runs/${r.id}`).conclusion !== 'success') process.exit(1);
  },
};

if (!Object.hasOwn(verbs, verb ?? '')) { console.error('usage: release.mjs start|status|plan|ship (its header says how)'); process.exit(2); }
try { await verbs[verb](); } catch (e) { stop(String(e.stderr || e.message).trim()); }
