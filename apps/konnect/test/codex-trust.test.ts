// Codex's question whether a folder is trusted (codex-trust.ts): which folder it is about, asked of
// Codex itself; and konnect agent run --background, which asks the person before it starts Codex
// where nobody could answer, starts nothing without a yes, and never asks twice.
import { expect, test } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexSettings, codexWouldAsk, keepTrusted, keyWord, trustFolders, type CodexSettings } from '../src/codex-trust.js';
import { browse, exitOf, fails, machine, pressing, teams } from './team.js';

const run = async (cmd: string, args: string[], cwd: string) => {
  try { return { code: 0, out: execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) }; } catch { return { code: 1, out: '' }; }
};
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@b.c', ...args], { cwd, stdio: 'ignore' });
const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'konnect-trust-')));
/** Codex's settings, in memory. */
const memory = (held: Record<string, string | undefined> | undefined): CodexSettings & { held: typeof held } => ({
  held,
  async folders() { return this.held; },
  async trust(folder) { (this.held ??= {})[folder] = 'trusted'; },
});

test('the folder asked about is the repository\'s own, which stands for its folders and its worktrees; outside one, the folder itself', async () => {
  const plain = temp();
  expect(await trustFolders(plain, run)).toStrictEqual([plain]);
  const repo = temp();
  git(repo, 'init', '-q');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  mkdirSync(join(repo, 'sub'));
  expect(await trustFolders(join(repo, 'sub'), run)).toStrictEqual([join(repo, 'sub'), repo]);
  const tree = join(temp(), 'tree');
  git(repo, 'worktree', 'add', '-q', tree);
  expect((await trustFolders(tree, run)).at(-1)).toBe(repo);

  expect(await codexWouldAsk(tree, memory({}), run)).toBe(repo);
  expect(await codexWouldAsk(tree, memory({ [repo]: 'trusted' }), run)).toBeNull();
  // An answer of no is an answer: Codex doesn't ask again, and neither does konnect.
  expect(await codexWouldAsk(tree, memory({ [tree]: 'untrusted' }), run)).toBeNull();
  expect(await codexWouldAsk(tree, memory(undefined), run)).toBeUndefined();
});

test('Codex reads and writes its own settings, over its app server; one that isn\'t there, or ends, can\'t be asked', async () => {
  const dir = temp();
  // A stand-in for codex app-server: a folder's trust kept in a file, and everything it was asked.
  const fake = join(dir, 'codex');
  writeFileSync(fake, `#!${process.execPath}
const fs = require('node:fs'), kept = ${JSON.stringify(join(dir, 'kept.json'))};
const read = () => { try { return JSON.parse(fs.readFileSync(kept, 'utf8')); } catch { return {}; } };
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  let result = {};
  if (m.method === 'config/read') result = { config: { model: 'x', projects: Object.keys(read()).length ? read() : null } };
  // A key's path as Codex reads one: between the quotes a backslash makes the next character itself, and that is all.
  if (m.method === 'config/value/write') { const folder = /^projects\\."(.*)"\\.trust_level$/s.exec(m.params.keyPath)[1].replace(/\\\\(.)/gs, '$1'); fs.writeFileSync(kept, JSON.stringify({ ...read(), [folder]: { trust_level: m.params.value } })); }
  process.stdout.write('not json\\n' + JSON.stringify({ id: m.id, result }) + '\\n');
});
`);
  chmodSync(fake, 0o755);
  const settings = codexSettings({ PATH: dir }, dir);
  expect(await settings.folders()).toStrictEqual({});
  await settings.trust('/a "b".c');
  expect(JSON.parse(readFileSync(join(dir, 'kept.json'), 'utf8'))).toStrictEqual({ '/a "b".c': { trust_level: 'trusted' } });
  expect(await settings.folders()).toStrictEqual({ '/a "b".c': 'trusted' });
  // A name quoted as JSON would have another folder trusted: from "\t" Codex reads a t.
  const odd = '/tab\tand\nline\\back"quote\u0001';
  expect(keyWord(odd)).toBe('"/tab\tand\nline\\\\back\\"quote\u0001"');
  await settings.trust(odd);
  expect(await settings.folders()).toStrictEqual({ '/a "b".c': 'trusted', [odd]: 'trusted' });

  expect(await codexSettings({ PATH: temp() }, dir).folders()).toBeUndefined();
  writeFileSync(fake, `#!${process.execPath}\nprocess.exit(1);\n`);
  expect(await settings.folders()).toBeUndefined();
  await expect(settings.trust('/x')).rejects.toThrow();
});

test('a folder\'s trust is read back after it is written, and written again when another write took its place', async () => {
  // Codex puts its whole settings file back with nothing held: a write at the same moment can undo this one, and both succeed.
  const losing = (lost: number) => {
    const settings = memory({});
    let writes = 0;
    return { settings: { ...settings, folders: async () => settings.held, trust: async (folder: string) => { if (++writes > lost) await settings.trust(folder); } }, held: () => settings.held, writes: () => writes };
  };
  const once = losing(1);
  expect(await keepTrusted(once.settings, '/a')).toBe(true);
  expect([once.held(), once.writes()]).toStrictEqual([{ '/a': 'trusted' }, 2]);
  const always = losing(Infinity);
  await expect(keepTrusted(always.settings, '/a')).rejects.toThrow('it wasn\'t in Codex\'s settings after 3 writes');
  expect([always.held(), always.writes()]).toStrictEqual([{}, 3]);
  // Codex gone after the write: not known to be kept, and not an error.
  const gone = memory({});
  expect(await keepTrusted({ folders: async () => undefined, trust: (f) => gone.trust(f) }, '/a')).toBe(false);
});

test('konnect agent run --background codex asks about the folder first, keeps a yes, starts nothing on a no, and refuses where there is nobody to ask', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
  const open = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  const sessions = new Set<string>();
  const exec = async (cmd: string, args: string[], cwd: string) => {
    // git is the real one: it says which repository a folder is in.
    if (cmd === 'git') return run(cmd, args, cwd);
    if (cmd !== 'tmux') return { code: -1, out: '' };
    if (args[0] === 'has-session') return { code: sessions.has(args[2].slice(1)) ? 0 : 1, out: '' };
    if (args[0] === 'new-session') sessions.add(args[3]);
    return { code: 0, out: '' };
  };
  const io = { self, open, exec, pause: async () => undefined };
  const settings = memory({});
  const codexSettings = () => settings;
  const asked: string[] = [];
  const answer = (said: string) => async (q: string) => { asked.push(q); return said; };
  const start = (o: object, ...args: string[]) => ann.run(['agent', 'run', '--background', ...args], { ...io, codexSettings, ...o });
  const folder = realpathSync(ann.cwd);

  // No: nothing is kept, no agent is added, nothing runs.
  expect(await fails(start({ answer: answer('no') }, 'helper', 'codex'))).toBe(`${folder} isn't trusted, so nothing was started`);
  expect(asked[0]).toContain(`Codex hasn't been told whether you trust ${folder}, and in the background nobody is there to be asked.`);
  expect(settings.held).toStrictEqual({});
  expect(sessions.size).toBe(0);
  expect(await ann.run(['agent', 'list'], io)).not.toContain('helper');
  // With no terminal to ask at: refused, with both ways to answer. Said here, so that running this in a terminal asks nobody.
  expect(await fails(start({ terminal: false }, 'helper', 'codex'))).toMatch(/so nothing was started\. Run this again in a terminal to answer here, or add --trust-folder if you trust it$/);

  // Yes: kept by Codex, and the agent starts; the next one isn't asked about.
  // What was trusted is said as soon as it is kept, whatever comes of starting the agent after.
  await start({ answer: answer('yes') }, 'helper', 'codex');
  expect(ann.err).toContain(`Codex now trusts ${folder}, and keeps that in its own settings.`);
  expect(settings.held).toStrictEqual({ [folder]: 'trusted' });
  expect(sessions).toStrictEqual(new Set(['konnect_hub_helper']));
  await start({ answer: async () => { throw new Error('asked again'); } }, 'second', 'codex');

  // Said beforehand, for a machine nobody is at; and -C names the folder Codex works in.
  settings.held = {};
  const other = temp();
  await start({}, '--trust-folder', 'third', 'codex', '-C', other);
  expect(ann.err).toContain(`Codex now trusts ${other}, and keeps that in its own settings.`);
  expect(settings.held).toStrictEqual({ [other]: 'trusted' });
  // -C and its folder as one word, which Codex takes too: that folder, never the one this runs in.
  const third = (o: object, ...args: string[]) => { sessions.clear(); return start(o, '--trust-folder', 'third', 'codex', ...args); };
  for (const word of [`-C${other}`, `-C=${other}`, `--cd=${other}`]) {
    settings.held = {};
    await third({}, word);
    expect(settings.held).toStrictEqual({ [other]: 'trusted' });
  }
  // A repository is trusted whole, from any folder in it, and that is said: in the question, and after --trust-folder, which asks nothing.
  const repo = temp();
  git(repo, 'init', '-q');
  mkdirSync(join(repo, 'sub'));
  settings.held = {};
  sessions.clear();
  expect(await fails(start({ answer: answer('no') }, 'third', 'codex', '-C', join(repo, 'sub')))).toBe(`${repo} isn't trusted, so nothing was started`);
  expect(asked.at(-1)).toContain('It is a git repository, so the answer is for the folders in it, and its worktrees. A repository inside it, a submodule say, is asked about on its own.');
  await third({}, '-C', join(repo, 'sub'));
  expect(ann.err).toContain(`Codex now trusts the repository ${repo}: the folders in it, and its worktrees. It keeps that in its own settings.`);
  expect(settings.held).toStrictEqual({ [repo]: 'trusted' });
  // A worktree of a repository kept elsewhere stands for itself alone: its sibling worktrees aren't claimed.
  const bare = join(temp(), 'bare.git');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'one');
  git(repo, 'clone', '-q', '--bare', repo, bare);
  const tree = join(temp(), 'tree');
  git(bare, 'worktree', 'add', '-q', tree);
  settings.held = {};
  await third({}, '-C', tree);
  expect(ann.err).toContain(`Codex now trusts the repository ${tree}: the folders in it. It keeps that in its own settings.`);
  expect(settings.held).toStrictEqual({ [tree]: 'trusted' });
  // ~ at the folder's start is the person's home, as Codex reads it where the shell left it alone.
  const home = temp();
  mkdirSync(join(home, 'proj'));
  for (const word of ['-C~/proj', '--cd=~/proj']) {
    settings.held = {};
    await third({ env: { ...ann.env, HOME: home } }, word);
    expect(settings.held).toStrictEqual({ [join(home, 'proj')]: 'trusted' });
  }
  // Named twice, Codex would start nothing: neither does konnect, and nothing is trusted.
  settings.held = {};
  sessions.clear();
  expect(await exitOf(start({}, '--trust-folder', 'third', 'codex', `-C${other}`, '--cd', repo))).toBe(2);
  expect(await fails(start({}, '--trust-folder', 'third', 'codex', '-C', other, `--cd=${repo}`))).toBe('Codex takes the folder it works in (-C, --cd) once, and it is named more than once here: name one');
  expect([settings.held, sessions.size]).toStrictEqual([{}, 0]);
  // Written, and Codex can't be asked after: said as that, never as trusted, and the agent starts with the note to look in.
  let asks = 0;
  const after = await third({ codexSettings: () => ({ folders: async () => (asks++ ? undefined : {}), trust: (f: string) => settings.trust(f) }) }, '-C', other);
  expect(ann.err).toContain(`konnect had Codex keep that you trust ${other}, and then couldn't ask it whether it did.`);
  expect(ann.err.join('\n')).not.toContain('Codex now trusts');
  expect(after).toContain('konnect couldn\'t ask Codex whether this folder is trusted.');
  // Another write took this one's place: written again, and the agent starts.
  settings.held = {};
  let writes = 0;
  await third({ codexSettings: () => ({ folders: async () => settings.held, trust: async (f: string) => { if (++writes > 1) await settings.trust(f); } }) }, '-C', other);
  expect([settings.held, writes]).toStrictEqual([{ [other]: 'trusted' }, 2]);

  // Codex can't say: the agent starts as it always did, and the person is told to look in on it.
  settings.held = undefined;
  sessions.clear();
  expect(await start({}, 'helper', 'codex')).toContain('konnect couldn\'t ask Codex whether this folder is trusted. The first time in a folder, Codex asks: attach once and answer.');
  // Codex didn't keep it: said, and nothing runs.
  settings.held = {};
  expect(await fails(start({ codexSettings: () => ({ folders: async () => ({}), trust: async () => { throw new Error('read only'); } }), answer: answer('y') }, 'second', 'codex'))).toMatch(/Codex didn't keep that you trust .* \(read only\), so nothing was started/);
  expect(sessions.has('konnect_hub_second')).toBe(false);

  // It answers Codex's question in the background, and nothing else.
  expect(await exitOf(start({}, '--trust-folder', 'helper', 'claude'))).toBe(2);
  expect(await fails(ann.run(['agent', 'run', '--trust-folder', 'helper', 'codex'], io))).toBe('--trust-folder goes with --background: in a terminal, Codex asks you itself');
});
