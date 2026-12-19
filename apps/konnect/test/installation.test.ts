// konnect names no installation of its own (Lee, 2026-12-15): it talks to the one it is given
// (--url, KONNECT_URL) or the one its logins are kept at, and with neither it says how to set one up.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@jest/globals';
import { SetupNeeded, addressOf, konnectUrl, normalUrl } from '../src/context.js';
import { exitStatus, main } from '../src/konnect.js';

const OLD = 'https://kolab.konjir.com/mcp';
const HOSTED = 'https://konnect.konjir.com/mcp';
const OURS = 'https://konnect.example.com/mcp';

/** A machine's config folder, with a login kept for each team at each of its URLs. */
const machine = (files: Record<string, string[]>, agents: Record<string, string[]> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'konnect-installation-'));
  const keep = (file: string, urls: string[]) => {
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(Object.fromEntries(urls.map((u) => [u, { tokens: { access_token: 'a', token_type: 'Bearer' } }]))));
  };
  for (const [team, urls] of Object.entries(files)) keep(join(dir, 'teams', `${team}.json`), urls);
  for (const [at, urls] of Object.entries(agents)) keep(join(dir, 'agents', `${at}.json`), urls);
  return { KONNECT_CONFIG_DIR: dir } as Record<string, string | undefined>;
};

test('with nothing given and no login kept, konnect says how to set up an installation', () => {
  expect(() => konnectUrl(machine({}))).toThrow(SetupNeeded);
  expect(() => konnectUrl(machine({}))).toThrow(/isn't set up with an installation yet.*konnect login --url <address>/);
});

test('konnect talks to the one installation its logins are kept at: a machine logged in to the hosted service keeps talking to it', () => {
  expect(konnectUrl(machine({ hub: [OLD] }))).toBe(OLD);
  expect(konnectUrl(machine({ hub: [HOSTED], side: [HOSTED] }))).toBe(HOSTED);
  expect(konnectUrl(machine({ hub: [OURS] }))).toBe(OURS);
});

test('given, the installation is --url, else KONNECT_URL, whatever is kept', () => {
  const env = machine({ hub: [OLD] });
  expect(konnectUrl({ ...env, KONNECT_URL: 'http://127.0.0.1:7420/mcp' })).toBe('http://127.0.0.1:7420/mcp');
  expect(konnectUrl({ ...env, KONNECT_URL: 'http://127.0.0.1:7420/mcp' }, { given: 'konnect.example.com' })).toBe(OURS);
  expect(() => konnectUrl(env, { given: 'http://konnect.example.com' })).toThrow(/--url names http:\/\/konnect\.example\.com\/mcp, which konnect can't log in to/);
});

test('an address needs no scheme and no path', () => {
  expect(normalUrl('konnect.example.com')).toBe(OURS);
  expect(normalUrl('https://Konnect.Example.com/')).toBe(OURS);
  expect(normalUrl('https://konnect.example.com/mcp')).toBe(OURS);
  expect(() => normalUrl('ftp://konnect.example.com', '--url')).toThrow(/--url is ftp/);
  // And is shown as it would be typed.
  expect(addressOf(OURS)).toBe('konnect.example.com');
  expect(addressOf('http://127.0.0.1:7420/mcp')).toBe('http://127.0.0.1:7420');
  expect(addressOf('https://example.com/konnect/mcp')).toBe('https://example.com/konnect/mcp');
});

test('logged in at several installations, the team named says which, and with none named konnect asks', () => {
  const env = machine({ hub: [OLD], side: [OURS] });
  expect(konnectUrl(env, { team: 'hub' })).toBe(OLD);
  expect(konnectUrl(env, { team: 'side' })).toBe(OURS);
  expect(() => konnectUrl(env)).toThrow(/logged in at 2 installations of konnect \(hub at https:\/\/kolab\.konjir\.com\/mcp; side at https:\/\/konnect\.example\.com\/mcp\): say which team with --team/);
  // A team not logged in to yet is the person's to place.
  expect(() => konnectUrl(env, { team: 'new' })).toThrow(/say which team with --team <name> or KONNECT_TEAM, or which installation with --url/);
  expect(konnectUrl(machine({ hub: [OURS] }), { team: 'new' })).toBe(OURS);
  // One team's name at two installations: only the address can say which.
  expect(() => konnectUrl(machine({ hub: [OLD, OURS] }), { team: 'hub' })).toThrow(/team named hub at 2 installations .*--url <address>/);
});

test('an agent finds its installation from its own login', () => {
  const env = machine({}, { 'hub/rev': [OURS] });
  expect(konnectUrl(env, { team: 'hub', as: { kind: 'agent', label: 'rev' } })).toBe(OURS);
  expect(() => konnectUrl(env, { team: 'hub' })).toThrow(SetupNeeded);
});

test('on a machine with no installation, a command that needs one says how to set it up and exits 3; help, version and doctor still run', async () => {
  const env = machine({});
  const out: string[] = [];
  const run = (argv: string[]) => main(argv, { env, cwd: tmpdir(), out: (l) => out.push(l), err: (l) => out.push(l), terminal: false });
  const failed = await run(['status']).then(() => undefined, (e: unknown) => e);
  expect(failed).toBeInstanceOf(SetupNeeded);
  expect(exitStatus(failed)).toBe(3);
  await expect(run(['login'])).rejects.toThrow(/konnect login --url <address>/);
  await run(['--help']);
  expect(out.join('\n')).toMatch(/--url <address>/);
  out.length = 0;
  await run(['doctor']);
  expect(out.join('\n')).toMatch(/konnect isn't set up with an installation yet/);
});
