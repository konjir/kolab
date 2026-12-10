// Deals a project's test files out to CI's machines by how long each takes, so `jest --shard=<n>/<of>`
// (ci.yml) ends at about the same time on each. Jest's own way deals them by a hash of their paths,
// which puts several of the long ones together. tools/test-seconds.json holds the seconds each file
// took in CI, rounded, those of 10 s or more; a file it doesn't name counts as 5. It decides only
// which machine runs a file: every file runs on exactly one, whatever the numbers say.
// node tools/test-seconds.mjs writes it again from CI's newest run on main.
import { readFileSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const Base = createRequire(import.meta.url)('@jest/test-sequencer').default;
const root = dirname(fileURLToPath(import.meta.url));
const seconds = JSON.parse(readFileSync(new URL('./tools/test-seconds.json', import.meta.url), 'utf8'));
const UNKNOWN_S = 5;

/** Splits `files` into `count` lists: the longest first, each to the list with least to do. */
export function deal(files, count, takes) {
  const lists = Array.from({ length: count }, () => ({ files: [], s: 0 }));
  for (const f of [...files].sort((a, b) => takes(b) - takes(a) || (a < b ? -1 : 1))) {
    const least = lists.reduce((x, y) => (y.s < x.s ? y : x));
    least.files.push(f);
    least.s += takes(f);
  }
  return lists.map((l) => l.files);
}

export default class Sequencer extends Base {
  shard(tests, { shardIndex, shardCount }) {
    const takes = (path) => seconds[relative(root, path).split(sep).join('/')] ?? UNKNOWN_S;
    const mine = new Set(deal(tests.map((t) => t.path), shardCount, takes)[shardIndex - 1]);
    return tests.filter((t) => mine.has(t.path));
  }
}
