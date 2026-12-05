// What konnect's web interface is served with (docs/plans/konnect-web.md): the one
// Content-Security-Policy, the same on this machine and at konnect.konjir.com, the rule for which
// paths are the page, and the files a build keeps from the one before it.
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const SCRIPTS = join(__dirname, '..', 'scripts');
/** A build script's export, called as Node runs the script (an ES module); what it returns, or why it threw. */
async function call(script: string, name: string, ...args: unknown[]): Promise<{ value?: unknown; threw?: string }> {
  const code = `const m = await import(${JSON.stringify(join(SCRIPTS, script))}); let out; try { out = { value: await m[${JSON.stringify(name)}](...${JSON.stringify(args)}) }; } catch (e) { out = { threw: e.message }; } console.log(JSON.stringify(out));`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code]);
  return JSON.parse(stdout) as { value?: unknown; threw?: string };
}
const contentSecurityPolicy = async (origin: string) => (await call('web-csp.mjs', 'contentSecurityPolicy', origin)).value as string;

const MODULE = join(__dirname, '..', '..', '..', 'deploy', 'terraform', 'modules', 'konnect-web');

describe('the page\'s Content-Security-Policy', () => {
  test('is the same from the server on this machine as from CloudFront', async () => {
    const tf = readFileSync(join(MODULE, 'main.tf'), 'utf8');
    const block = /csp = join\("; ", \[\n([\s\S]*?)\n {2}\]\)/.exec(tf)![1]!;
    const directives = [...block.matchAll(/^\s*"(.*)",$/gm)].map((m) => m[1]!.replace('${var.kolab_origin}', 'https://kolab.konjir.com'));
    // Every line of the list is a directive read here: none slips by in another form.
    expect(directives.length).toBe(block.split('\n').filter((l) => l.trim()).length);
    expect(directives.join('; ')).toBe(await contentSecurityPolicy('https://kolab.konjir.com'));
  });

  test('lets scripts from the page\'s own origin only, none inline, and connections to Kolab alone', async () => {
    const csp = Object.fromEntries((await contentSecurityPolicy('https://kolab.konjir.com')).split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]));
    expect(csp['default-src']).toEqual(["'none'"]);
    expect(csp['script-src']).toEqual(["'self'"]);
    expect(csp['connect-src']).toEqual(["'self'", 'https://kolab.konjir.com']);
    expect([csp['form-action'], csp['base-uri'], csp['object-src'], csp['frame-ancestors']]).toEqual([["'none'"], ["'none'"], ["'none'"], ["'none'"]]);
    expect(Object.values(csp).flat().filter((v) => v === "'unsafe-inline'" || v === "'unsafe-eval'" || v === '*')).toEqual(["'unsafe-inline'"]);
    expect(csp['style-src']).toContain("'unsafe-inline'");
  });
});

describe('CloudFront\'s function', () => {
  // The function as CloudFront runs it: plain JavaScript with one `handler`.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const handler = new Function(`${readFileSync(join(MODULE, 'spa.js'), 'utf8')}; return handler;`)() as (e: { request: { uri: string } }) => { uri: string };
  const to = (uri: string) => handler({ request: { uri } }).uri;

  test('answers a screen\'s address with the page, and a file of the build with the file', () => {
    for (const screen of ['/', '/oauth', '/sign-in', '/you', '/c/channel/general', '/c/channel/v1.2', '/c/dm/bo%2Fbuilder', '/member/ann.b', '/details/index.html', '/_expo', '/assetsx/a.js']) expect([screen, to(screen)]).toEqual([screen, '/index.html']);
    for (const file of ['/index.html', '/favicon.ico', '/metadata.json', '/build.json', '/_expo/static/js/web/entry-0123.js', '/_expo/static/js/web/[name]-0123.js', '/assets/a/b/font.0123.ttf', '/_expo/static/js/web/gone-0123.js']) expect([file, to(file)]).toEqual([file, file]);
  });

  test('asks S3 for a + as itself, not as a space', () => {
    expect(to('/_expo/static/js/web/+not-found-0123.js')).toBe('/_expo/static/js/web/%2Bnot-found-0123.js');
  });
});

describe('the files a build keeps from the one before it', () => {
  const build = (files: Record<string, string>) => {
    const out = mkdtempSync(join(tmpdir(), 'konnect-web-'));
    for (const [f, text] of Object.entries(files)) { mkdirSync(join(out, f, '..'), { recursive: true }); writeFileSync(join(out, f), text); }
    return out;
  };
  // The host that serves the build before: what it lists in build.json, and the files it has.
  let server: Server;
  let origin: string;
  let serving: { listed?: unknown; previous?: unknown; files: Record<string, string>; page?: boolean } = { files: {} };
  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname.slice(1));
      if (serving.page) { res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html>'); return; }
      if (path === 'build.json' && serving.listed !== undefined) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ files: serving.listed, ...(serving.previous === undefined ? {} : { previous: serving.previous }) })); return; }
      if (path in serving.files) { res.writeHead(200).end(serving.files[path]); return; }
      res.writeHead(404).end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((done) => server.close(done)));
  const carry = (out: string, own: string[], from = origin) => call('web-build.mjs', 'carry', out, from, own) as Promise<{ value?: { carried: string[]; left: string[] }; threw?: string }>;

  test('only what Expo names by content hash is a build\'s to list', async () => {
    const out = build({ 'index.html': 'page', 'metadata.json': '{}', '_expo/static/js/web/entry-aa.js': 'new', 'assets/x/font.bb.ttf': 'f' });
    expect((await call('web-build.mjs', 'hashedFiles', out)).value).toEqual(['_expo/static/js/web/entry-aa.js', 'assets/x/font.bb.ttf']);
  });

  test('the old build\'s files this one lacks are kept, by their own names, and nothing it has is replaced', async () => {
    const out = build({ 'index.html': 'new page', '_expo/static/js/web/entry-new.js': 'new', '_expo/static/js/web/__common-same.js': 'same' });
    const files = { '_expo/static/js/web/entry-old.js': 'old', '_expo/static/js/web/[name]-old.js': 'old name', '_expo/static/js/web/+not-found-old.js': 'nf', '_expo/static/js/web/__common-same.js': 'NOT THIS' };
    serving = { files, listed: Object.keys(files) };
    const got = await carry(out, ['_expo/static/js/web/__common-same.js', '_expo/static/js/web/entry-new.js']);
    expect(got.value!.carried.sort()).toEqual(['_expo/static/js/web/+not-found-old.js', '_expo/static/js/web/[name]-old.js', '_expo/static/js/web/entry-old.js']);
    expect(readdirSync(join(out, '_expo/static/js/web')).sort()).toEqual(['+not-found-old.js', '[name]-old.js', '__common-same.js', 'entry-new.js', 'entry-old.js']);
    expect([readFileSync(join(out, '_expo/static/js/web/__common-same.js'), 'utf8'), readFileSync(join(out, 'index.html'), 'utf8'), readFileSync(join(out, '_expo/static/js/web/entry-old.js'), 'utf8')]).toEqual(['same', 'new page', 'old']);
  });

  test('a deploy of the same build keeps what that build kept, so a commit that leaves the app alone drops nothing', async () => {
    const out = build({ 'index.html': 'p', '_expo/static/js/web/entry-n.js': 'n' });
    serving = { files: { '_expo/static/js/web/entry-n.js': 'n', '_expo/static/js/web/entry-old.js': 'old' }, listed: ['_expo/static/js/web/entry-n.js'], previous: ['_expo/static/js/web/entry-old.js'] };
    expect((await carry(out, ['_expo/static/js/web/entry-n.js'])).value).toEqual({ carried: ['_expo/static/js/web/entry-old.js'], left: [] });
    // A different build there: its own files are the ones before this one's, and what it kept goes.
    const next = build({ 'index.html': 'p', '_expo/static/js/web/entry-m.js': 'm' });
    expect((await carry(next, ['_expo/static/js/web/entry-m.js'])).value).toEqual({ carried: ['_expo/static/js/web/entry-n.js'], left: [] });
  });

  test('no build there yet keeps nothing and says why', async () => {
    const out = build({ 'index.html': 'p' });
    serving = { files: {} };
    expect((await carry(out, [])).value).toEqual({ carried: [], left: [`${origin}/build.json answered 404`] });
    // A host that answers every path with its page (HTML, 200) has no build.json either.
    serving = { files: {}, page: true };
    expect((await carry(out, [])).value).toEqual({ carried: [], left: [`${origin}/build.json answered 200`] });
    expect((await carry(out, [], 'http://127.0.0.1:1')).value).toEqual({ carried: [], left: [expect.stringMatching(/^http:\/\/127\.0\.0\.1:1 couldn't be reached \(/)] });
    expect(readdirSync(out)).toEqual(['index.html']);
  });

  test('a list that names anything but a build\'s hashed files keeps nothing at all; a file it names and doesn\'t serve is left out, and the build goes on', async () => {
    const out = build({ 'index.html': 'p' });
    for (const bad of ['index.html', 'build.json', '../x.js', '_expo/static/../../index.html', '/etc/passwd', '_expo/static/js/web/a b.js', 'assets/%2e%2e/x', 'https://evil.example/x.js', '_expo/static//x.js', 'assets/', 7]) {
      expect([bad, (await call('web-build.mjs', 'carriable', bad)).value]).toEqual([bad, false]);
      for (const where of ['listed', 'previous'] as const) {
        serving = { files: { '_expo/static/js/web/ok-1.js': 'ok' }, listed: ['_expo/static/js/web/ok-1.js'], [where]: ['_expo/static/js/web/ok-1.js', bad] };
        expect([bad, where, (await carry(out, [])).value]).toEqual([bad, where, { carried: [], left: [`${origin}/build.json doesn't list a build's files`] }]);
      }
    }
    serving = { files: {}, listed: 'everything' };
    expect((await carry(out, [])).value!.carried).toEqual([]);
    expect(readdirSync(out)).toEqual(['index.html']);
    serving = { files: { '_expo/static/js/web/here-1.js': 'h' }, listed: ['_expo/static/js/web/gone-1.js', '_expo/static/js/web/here-1.js'] };
    expect((await carry(out, [])).value).toEqual({ carried: ['_expo/static/js/web/here-1.js'], left: ['_expo/static/js/web/gone-1.js answered 404'] });
  }, 60_000);
});
