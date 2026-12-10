#!/usr/bin/env node
// The steps of .github/workflows/release.yml, which releases every part together: run there, with
// Node's own modules and gh alone (nothing is installed). What each does is said at the workflow.
//
//   node tools/release-steps.mjs parts                         which parts changed since each was last released
//   node tools/release-steps.mjs start                         starts the parts' own workflows at this commit
//   node tools/release-steps.mjs checks                        waits for main's required checks on this commit
//   node tools/release-steps.mjs ready                         waits until every started part is built, or planned
//   node tools/release-steps.mjs finished <deploy|konnect|kolab>...   waits until those runs have succeeded
//   node tools/release-steps.mjs say <ready|live> <success|failure>   tells the started runs
//   node tools/release-steps.mjs stop                          cancels the started runs that wait, never a deploy under way
//   node tools/release-steps.mjs record                        tags the release and says what went out
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * What each published part is made of. A part none of whose files changed since its last release is
 * left as it is: publishing it again would give people an update with nothing in it. The server and
 * the web interface aren't here: every release deploys them, and Terraform changes only what differs.
 */
export const PARTS = {
  konnect: {
    tags: 'konnect@*',
    paths: ['apps/konnect/src', 'apps/konnect/man', 'apps/konnect/README.npm.md', 'apps/konnect/package.json', 'apps/konnect/scripts/package.mjs', 'apps/channel-bridge/src', 'libs/login/src', 'libs/brand/src', 'libs/types/src', 'tools/npm-bundle.mjs'],
  },
  kolab: {
    tags: 'kolab@*',
    paths: ['apps/cli/src', 'apps/cli/README.npm.md', 'apps/cli/package.json', 'apps/cli/scripts/package.mjs', 'apps/channel-bridge/src', 'libs/login/src', 'libs/brand/src', 'libs/types/src', 'tools/npm-bundle.mjs'],
  },
  app: {
    tags: 'app@*', // set by `record` when the app went out, so a release without it doesn't count
    paths: ['apps/konnect-mobile', 'libs/brand/src', 'libs/types/src'],
  },
};
/** Each started run: its workflow, and the job that says it is ready to ship. */
export const RUNS = {
  deploy: { workflow: 'deploy.yml', ready: 'Plan production' },
  konnect: { workflow: 'release-konnect.yml', ready: 'Build konnect release' },
  kolab: { workflow: 'release-cli.yml', ready: 'Build kolab release' },
};
const REQUIRED = ['Test on PGlite', 'Test on Postgres', 'Check Terraform'];
/** The commit status a started run waits on, by what it says: this release's alone. */
export const contextOf = (release, what) => `Release ${release}: ${what === 'ready' ? 'every part is ready' : 'the server is live'}`;

const env = process.env;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const api = (path, ...a) => JSON.parse(gh('api', `repos/${env.GITHUB_REPOSITORY}/${path}`, ...a) || 'null');
const out = (k, v) => { console.log(`${k}=${v}`); if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const summary = (line) => { console.log(line); if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); };
const fail = (why) => { console.log(`::error::${why}`); process.exit(1); };

/** Asks until `look` gives something, every 15 s. A question that fails is asked again: GitHub's API has bad minutes. */
async function until(what, look, hours) {
  const end = Date.now() + hours * 3_600_000;
  for (let said = 0; ; ) {
    let got;
    try { got = look(); } catch (e) { console.log(`asking again: ${String(e.message).split('\n')[0]}`); }
    if (got !== undefined) return got;
    if (Date.now() > end) fail(`${what}: waited ${hours} hours`);
    if (Date.now() - said > 300_000) { console.log(`waiting: ${what}`); said = Date.now(); }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

/** Whether a part's files differ from its newest tag's reachable from `head`; true when it was never released. */
export function changed({ tags, paths }, head = 'HEAD', run = git) {
  const last = run('tag', '--list', tags, '--merged', head, '--sort=-creatordate').split('\n').filter(Boolean)[0];
  return { last, changed: !last || run('diff', '--name-only', last, head, '--', ...paths) !== '' };
}

/** Where the required checks stand: undefined while any is to come, or the names that didn't pass. */
export function checksOf(runs) {
  const newest = REQUIRED.map((name) => runs.filter((r) => r.name === name).sort((a, b) => (a.started_at < b.started_at ? 1 : -1))[0]);
  const bad = newest.filter((r) => r?.status === 'completed' && r.conclusion !== 'success').map((r) => r.name);
  if (bad.length) return bad;
  return newest.every((r) => r?.status === 'completed') ? [] : undefined;
}

/**
 * What to do with a deploy's run when its release stops. Terraform cut short leaves its state
 * locked, and an apply leaves production half changed: so a plan under way is waited for, and a
 * deploy that has begun is left to end.
 */
export function stopping(jobs) {
  const at = (name) => jobs.find((j) => j.name === name)?.status;
  if (['in_progress', 'completed'].includes(at('Deploy production'))) return 'leave';
  return at('Plan production') === 'in_progress' ? 'wait' : 'cancel';
}

const started = () => Object.entries({ deploy: env.DEPLOY_RUN, konnect: env.KONNECT_RUN, kolab: env.KOLAB_RUN }).filter(([, id]) => id);

const steps = {
  parts() {
    for (const [name, part] of Object.entries(PARTS)) {
      const r = changed(part);
      const skipped = name === 'app' && env.WITHOUT_APP === 'true';
      out(name, String(r.changed && !skipped));
      summary(`- **${name}:** ${skipped ? 'left out, as asked' : r.changed ? `goes out (last released as ${r.last ?? 'nothing yet'})` : `unchanged since ${r.last}`}`);
    }
    summary('- **server and web:** go out');
  },

  async start() {
    const { GITHUB_RUN_ID: release, GITHUB_SHA: commit, BUMP: bump } = env;
    // A dry run's packages are dry runs of their own, which end once built; its deploy is stopped at its plan.
    const version = ['-f', `version=${bump}`, '-f', `dry-run=${env.DRY_RUN === 'true'}`];
    const want = [['deploy', []], ...(env.KONNECT === 'true' ? [['konnect', version]] : []), ...(env.KOLAB === 'true' ? [['kolab', version]] : [])];
    // Started again (a re-run): the runs of the first attempt are found by their name, not made twice.
    const find = (name) => api(`actions/workflows/${RUNS[name].workflow}/runs?event=workflow_dispatch&head_sha=${commit}&per_page=30`).workflow_runs.find((r) => r.display_title.endsWith(`for release ${release}`))?.id;
    for (const [name, inputs] of want) {
      if (!find(name)) gh('workflow', 'run', RUNS[name].workflow, '--repo', env.GITHUB_REPOSITORY, '--ref', 'main', '-f', `release=${release}`, '-f', `commit=${commit}`, ...inputs);
      const id = await until(`${RUNS[name].workflow} to start`, () => find(name), 0.1);
      out(name, id);
      summary(`- [${name}](https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${id})`);
    }
  },

  async checks() {
    const bad = await until('main\'s checks on this commit', () => checksOf(api(`commits/${env.GITHUB_SHA}/check-runs?per_page=100&filter=latest`).check_runs), 1.5);
    if (bad.length) fail(`${bad.join(', ')} didn't pass on ${env.GITHUB_SHA}: nothing is released`);
  },

  async ready() {
    for (const [name, id] of started()) {
      const job = RUNS[name].ready;
      const r = await until(`${name}: ${job}`, () => {
        const j = api(`actions/runs/${id}/jobs?per_page=100`).jobs.find((x) => x.name === job);
        if (j?.status === 'completed') return j.conclusion;
        // A job before it failed, so it never runs.
        return api(`actions/runs/${id}`).status === 'completed' ? 'never ran' : undefined;
      }, 4);
      if (r !== 'success') fail(`${name} isn't ready (${job}: ${r}): nothing is released. https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${id}`);
      console.log(`${name} is ready`);
    }
  },

  async finished(...names) {
    const runs = started().filter(([n]) => names.includes(n));
    // This job re-run: a package whose run failed gets its failed jobs again, which wait for the
    // server's status once more. Never the deploy: that takes its approvals, and a new release.
    if (Number(env.GITHUB_RUN_ATTEMPT) > 1) {
      for (const [name, id] of runs.filter(([n]) => n !== 'deploy')) {
        const was = api(`actions/runs/${id}`);
        if (was.status !== 'completed' || was.conclusion === 'success') continue;
        api(`actions/runs/${id}/rerun-failed-jobs`, '-X', 'POST');
        await until(`${name} to start again`, () => api(`actions/runs/${id}`).run_attempt > was.run_attempt || undefined, 0.1);
      }
    }
    for (const [name, id] of runs) {
      const r = await until(`${name} to finish`, () => { const x = api(`actions/runs/${id}`); return x.status === 'completed' ? x.conclusion : undefined; }, 5);
      if (r !== 'success') fail(`${name}'s run ended as ${r}. https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${id}`);
      summary(`- **${name}:** released`);
    }
  },

  async say(what, state) {
    const id = env.GITHUB_RUN_ID;
    await until('GitHub to take the status', () => api(`statuses/${env.GITHUB_SHA}`, '-X', 'POST', '-f', `state=${state}`, '-f', `context=${contextOf(id, what)}`, '-f', `target_url=https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${id}`), 0.1);
    console.log(`${contextOf(id, what)}: ${state}`);
  },

  async stop() {
    for (const [name, id] of started()) {
      if (await until(`${name}'s run`, () => api(`actions/runs/${id}`).status, 0.1) === 'completed') continue;
      // One approved after this looks is refused by its own check, which reads the failure said before.
      const to = name !== 'deploy' ? 'cancel' : await until('the plan to end', () => {
        const what = stopping(api(`actions/runs/${id}/jobs?per_page=100`).jobs);
        return what === 'wait' ? undefined : what;
      }, 0.6);
      if (to === 'leave') {
        console.log(`::warning::the deploy had begun to apply, so it goes on: https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${id}`);
        continue;
      }
      try { gh('api', '-X', 'POST', `repos/${env.GITHUB_REPOSITORY}/actions/runs/${id}/cancel`); console.log(`cancelled ${name}`); } catch (e) { console.log(`::warning::couldn't cancel ${name} (${id}): ${String(e.message).split('\n')[0]}`); }
    }
  },

  record() {
    const at = env.GITHUB_SHA;
    const newest = (tags) => git('tag', '--list', tags, '--points-at', at, '--sort=-v:refname').split('\n').filter(Boolean)[0];
    const previous = git('tag', '--list', 'release-*', '--sort=-creatordate').split('\n').filter(Boolean).find((t) => !t.endsWith(`.${env.GITHUB_RUN_NUMBER}`));
    const tag = `release-${new Date().toISOString().slice(0, 10)}.${env.GITHUB_RUN_NUMBER}`;
    const link = (t) => `[${t}](https://github.com/${env.GITHUB_REPOSITORY}/releases/tag/${encodeURIComponent(t)})`;
    const app = env.APP !== 'true' ? 'not in this release'
      : [env.NEW_IOS === 'true' ? 'iOS: a new build, in TestFlight' : 'iOS: an update over the air', ...(env.NEW_ANDROID === 'true' ? ['Android: a new build, on Play\'s internal track'] : [])].join('; ');
    const notes = [
      '| Part | |', '| --- | --- |', '| Server and web | live |',
      `| konnect | ${newest('konnect@*') ? link(newest('konnect@*')) : 'unchanged'} |`, `| kolab | ${newest('kolab@*') ? link(newest('kolab@*')) : 'unchanged'} |`, `| App | ${app} |`,
    ].join('\n');
    // Before the release, so a re-run finds neither half done; already there is as good as made.
    if (env.APP === 'true' && !git('ls-remote', '--tags', 'origin', `refs/tags/app@*.${env.GITHUB_RUN_NUMBER}`)) api('git/refs', '-X', 'POST', '-f', `ref=refs/tags/app@${tag.slice('release-'.length)}`, '-f', `sha=${at}`);
    // Not the repository's latest, which stays kolab's.
    gh('release', 'create', tag, '--repo', env.GITHUB_REPOSITORY, '--target', at, '--latest=false', '--title', env.MESSAGE, '--notes', notes, '--generate-notes', ...(previous ? ['--notes-start-tag', previous] : []));
    summary(`Released as ${link(tag)}`);
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [step, ...args] = process.argv.slice(2);
  if (!Object.hasOwn(steps, step ?? '')) { console.error(`usage: release-steps.mjs ${Object.keys(steps).join('|')}`); process.exit(2); }
  await steps[step](...args);
}
