// KONJIR_STUB_IDENTITY (Lee's instruction of 2026-11-01): `konnect-server` with the stub identity
// provider, for local development and browser tests, so a browser completes konnect's sign-in with no
// GitHub. It signs anyone in, so it can never be on in a deployed konnect: refused with a public host
// (every deployed konnect has one) and beside GitHub's settings, and the deployed config never sets it.
import { expect, test } from '@jest/globals';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { StubIdentity } from '@konjir/server';
import { signInSettings } from '../src/settings.js';

const root = resolve(import.meta.dirname, '../../..');
const load = async () => ({ StubIdentity, GitHubIdentity: class {} as never });

test('KONJIR_STUB_IDENTITY: the stub signs everyone in as its login, on a local konnect only; refused with a public host, beside GitHub, or naming no login', async () => {
  const s = signInSettings({ KONJIR_STUB_IDENTITY: 'icedlee337' });
  expect(s.stub).toBe('icedlee337');
  const made = await s.identity(load);
  expect(made.describe).toMatch(/^the stub identity provider \(KONJIR_STUB_IDENTITY\): anyone who opens the sign-in page is signed in as icedlee337, with no check; local development only/);
  const { identity } = made as { identity: StubIdentity };
  expect(identity).toBeInstanceOf(StubIdentity);
  expect(identity.as).toStrictEqual({ subject: 'stub-icedlee337', login: 'icedlee337' });
  expect(signInSettings({ KONJIR_STUB_IDENTITY: ' ' }).stub).toBeUndefined();
  expect(signInSettings({}).stub).toBeUndefined();
  expect(() => signInSettings({ KONJIR_STUB_IDENTITY: 'ann' }, { publicHost: 'kolab.konjir.com' })).toThrow(/only for a local server, never one with a public host/);
  expect(() => signInSettings({ KONJIR_STUB_IDENTITY: 'ann', KONJIR_GITHUB_CLIENT_ID: 'i', KONJIR_GITHUB_CLIENT_SECRET: 's' })).toThrow(/for a local server without GitHub/);
  for (const bad of ['a b', '-ann', 'ann;rm', 'x'.repeat(40)]) expect(() => signInSettings({ KONJIR_STUB_IDENTITY: bad })).toThrow(/the login everyone signs in as/);
});

test('the deployed konnect can\'t turn the stub on: its config never names it, and always gives the public host that refuses it', () => {
  const userdata = readFileSync(join(root, 'deploy/terraform/modules/konnect/userdata.sh.tftpl'), 'utf8');
  const start = readFileSync(join(root, 'deploy/release/start.sh'), 'utf8');
  for (const text of [userdata, start]) expect(text).not.toContain('KONJIR_STUB_IDENTITY');
  expect(userdata).toMatch(/^KONJIR_PUBLIC_HOST=\$DOMAIN$/m);
});

test('Sign in with Apple is gone (Lee, 2026-12-13): its old settings sign no one in, GitHub alone does, and the deployed start script reads none of them', async () => {
  const { GitHubIdentity } = await import('@konjir/server');
  const load = async () => ({ StubIdentity, GitHubIdentity });
  const apple = { KONJIR_APPLE_SERVICES_ID: 'com.konjir.kolab.web', KONJIR_APPLE_TEAM_ID: '7Y8QD34KJQ', KONJIR_APPLE_KEY_ID: 'ABCDE12345', KONJIR_APPLE_PRIVATE_KEY: 'k' };
  const ids = (r: { identity?: unknown; describe: string }) => [r.identity ?? []].flat().map((i) => (i as { id: string }).id);
  const made = await signInSettings({ KONJIR_GITHUB_CLIENT_ID: 'Iv1.x', KONJIR_GITHUB_CLIENT_SECRET: 'shh', ...apple }).identity(load);
  expect([ids(made), made.describe, made.webTokenSignIn]).toStrictEqual([['github'], 'GitHub; hand-issued session tokens', false]);
  const alone = await signInSettings(apple).identity(load);
  expect([ids(alone), alone.webTokenSignIn]).toStrictEqual([[], true]);
  const start = readFileSync(join(root, 'deploy/release/start.sh'), 'utf8');
  expect(start).not.toMatch(/apple/i);
});

test('konnect-server with KONJIR_STUB_IDENTITY and a public host refuses to start', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn('node', [join(root, 'apps/server/dist/main.js'), '--port', String(port), '--data', mkdtempSync(join(tmpdir(), 'konjir-')), '--public-host', 'konnect.example.com', '--quiet'], {
    env: { ...process.env, NODE_OPTIONS: '--no-experimental-strip-types', KONJIR_ADMIN_TOKEN: 'x'.repeat(44), KONJIR_STUB_IDENTITY: 'ann' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d: Buffer) => { output += d; });
  child.stderr.on('data', (d: Buffer) => { output += d; });
  const code = await new Promise<number | null>((done) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.on('exit', (c) => { clearTimeout(timer); done(c); });
  });
  expect(code).toBe(1);
  expect(output).toMatch(/KONJIR_STUB_IDENTITY signs anyone who opens the sign-in page in, with no check: it is only for a local server/);
  expect(output).not.toContain('konnect listening');
}, 90_000);
