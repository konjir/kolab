#!/usr/bin/env node
// Writes tools/test-seconds.json, the seconds each test file takes in CI, which jest.sequencer.js
// deals the files out by: node tools/test-seconds.mjs [<run id>], with gh signed in. Reads the logs
// of that CI run, or of the newest on main that passed, and takes each file's longer time of the
// two databases. A run where Nx skipped projects (affected) names only some files: the rest keep
// the number they had, and a file that is gone is dropped.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 1 << 30 });
const repo = 'repos/konjir/kolab/actions';
const run = process.argv[2] ?? JSON.parse(gh('run', 'list', '--workflow', 'ci.yml', '--branch', 'main', '--status', 'success', '--limit', '1', '--json', 'databaseId'))[0].databaseId;
const jobs = JSON.parse(gh('api', `${repo}/runs/${run}/jobs?per_page=100`)).jobs.filter((j) => /^(PGlite|Postgres) /.test(j.name));
const roots = Object.fromEntries(execFileSync('git', ['ls-files', 'apps/*/package.json', 'libs/*/package.json'], { encoding: 'utf8' }).trim().split('\n')
  .map((f) => [JSON.parse(readFileSync(f, 'utf8')).name, f.replace(/\/package\.json$/, '')]));
const file = 'tools/test-seconds.json';
const was = JSON.parse(readFileSync(file, 'utf8'));
const now = {};
for (const job of jobs) {
  let root;
  // eslint-disable-next-line no-control-regex
  for (const line of gh('api', '--allow-escape-sequences', `${repo}/jobs/${job.id}/logs`).replace(/\x1b\[[0-9;]*m/g, '').split('\n')) {
    const project = /> nx run ([^:\s]+):test/.exec(line);
    if (project) { root = roots[project[1]]; continue; }
    const suite = /\b(?:PASS|FAIL)\s+(test\/\S+\.test\.tsx?)(?: \(([\d.]+) s\))?/.exec(line);
    if (root && suite) now[`${root}/${suite[1]}`] = Math.max(now[`${root}/${suite[1]}`] ?? 0, Math.round(Number(suite[2] ?? 0)));
  }
}
if (!Object.keys(now).length) throw new Error(`run ${run}'s logs name no test file`);
const all = Object.entries({ ...was, ...now }).filter(([f, s]) => s >= 10 && existsSync(f)).sort(([a], [b]) => (a < b ? -1 : 1));
writeFileSync(file, `${JSON.stringify(Object.fromEntries(all), null, 2)}\n`);
console.log(`${file}: ${Object.keys(now).length} files from run ${run}`);
