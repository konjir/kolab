// OpenCode 2 (docs/plans/konnect-agent-config.md, 12), against a stand-in for its server: a real
// process, started as konnect starts `opencode serve`, that answers the calls konnect makes the way
// 2.6.3 answers them, behind the password it is given. konnect starts it, waits for it, makes the
// session (or uses the person's own), gives notices as synthetic messages, reads idle, working and
// failed, and ends it. The version is read from what each OpenCode prints.
import { expect, test } from '@jest/globals';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkOwnServer, giveNotice, labelOf, openCodeMajor, servedFile, servedSaid, serveOpenCode, sessionState, theirSession, watchSession } from '../src/opencode2.js';
import { freePort } from '../src/opencode.js';
import { toolCommand } from '../src/agents.js';

/** The stand-in: what OpenCode 2's server answers, and a control route (/__test) to set what it says and read what it was given. */
const STAND_IN = `
const http = require('node:http');
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const auth = 'Basic ' + Buffer.from('opencode:' + process.env.OPENCODE_PASSWORD).toString('base64');
const s = { sessions: [], given: [], active: false, items: [], config: process.env.OPENCODE_CONFIG_CONTENT || null };
const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__test') { if (req.method === 'POST') Object.assign(s, JSON.parse(body)); return json(res, 200, s); }
    if (req.headers.authorization !== auth) return json(res, 401, { error: 'unauthorized' });
    if (u.pathname === '/api/info') return json(res, 200, { version: '2.6.3' });
    if (u.pathname === '/api/session' && req.method === 'POST') { const id = 'ses_' + (s.sessions.length + 1); s.sessions.push(id); return json(res, 200, { data: { id } }); }
    if (u.pathname === '/api/session/active') return json(res, 200, { data: s.active ? Object.fromEntries(s.sessions.map((id) => [id, { type: 'running' }])) : {} });
    const m = /^\\/api\\/session\\/([^/]+)\\/(synthetic|message)$/.exec(u.pathname);
    if (m && !s.sessions.includes(m[1])) return json(res, 404, { error: 'not found' });
    if (m && m[2] === 'synthetic') { s.given.push({ session: m[1], ...JSON.parse(body) }); return json(res, 200, { data: { id: 'msg_1' } }); }
    if (m && m[2] === 'message') return json(res, 200, { data: s.items, cursor: {} });
    json(res, 404, { error: 'not found' });
  });
}).listen(port, '127.0.0.1');
`;

const startStandIn = (args: string[], env: Record<string, string | undefined>, cwd: string) => spawn(process.execPath, ['-e', STAND_IN, '--', ...args], { cwd, env: env as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'pipe'] });
const control = async (port: number, set?: object) => (await fetch(`http://127.0.0.1:${port}/__test`, { method: set ? 'POST' : 'GET', body: set ? JSON.stringify(set) : undefined })).json() as Promise<{ sessions: string[]; given: { session: string; text: string; description: string; delivery: string }[]; config: string | null }>;
const until = async (what: string, ok: () => boolean | Promise<boolean>, ms = 5_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await ok()) return;
  throw new Error(`${what} didn't happen in ${ms} ms`);
};

test('the version is read from what each OpenCode prints', () => {
  expect(openCodeMajor('opencode v2.6.3\n')).toBe(2);
  expect(openCodeMajor('1.18.25\n')).toBe(1);
  expect(openCodeMajor('opencode version 1.0.0')).toBe(1);
  expect(openCodeMajor('nothing here')).toBeUndefined();
});

test('the person\'s own --session is used in place of konnect\'s, and a server of their own is refused', () => {
  expect(theirSession(['--model', 'x', '--session', 'ses_9'])).toStrictEqual({ session: 'ses_9', rest: ['--model', 'x'] });
  expect(theirSession(['-s', 'ses_9'])).toStrictEqual({ session: 'ses_9', rest: [] });
  expect(theirSession(['--session=ses_9', '--', '--session', 'x'])).toStrictEqual({ session: 'ses_9', rest: ['--', '--session', 'x'] });
  expect(theirSession(['--model', 'x'])).toStrictEqual({ rest: ['--model', 'x'] });
  expect(() => checkOwnServer(['--server', 'http://elsewhere'])).toThrow('leave out --server');
  expect(() => checkOwnServer(['--standalone'])).toThrow('leave out --standalone');
  expect(() => checkOwnServer(['--', '--server'])).not.toThrow();
  expect(labelOf('New for you in team hub: a direct message from @bo.\nReceive it now with konnect_receive')).toBe('konnect: New for you in team hub:');
});

test('OpenCode 2 is given konnect\'s server in front of the model, and that the konnect beside it says its state', () => {
  const entry = { command: 'node', args: ['k.mjs', 'mcp'], env: { KONNECT_TEAM: 'hub', KONNECT_AGENT: 'coder' } };
  const two = JSON.parse(toolCommand('opencode', 'konnect-coder', entry, [], undefined, undefined, undefined, undefined, undefined, 2).env.OPENCODE_CONFIG_CONTENT);
  expect(two.mcp['konnect-coder']).toStrictEqual({ type: 'local', command: ['node', 'k.mjs', 'mcp'], environment: { KONNECT_TEAM: 'hub', KONNECT_AGENT: 'coder', KONNECT_WAKE: 'served' }, enabled: true, codemode: false });
  // OpenCode 1 as it always was.
  const one = JSON.parse(toolCommand('opencode', 'konnect-coder', entry, []).env.OPENCODE_CONFIG_CONTENT);
  expect(one.mcp['konnect-coder']).toStrictEqual({ type: 'local', command: ['node', 'k.mjs', 'mcp'], environment: { KONNECT_TEAM: 'hub', KONNECT_AGENT: 'coder', KONNECT_WAKE: 'beside' }, enabled: true });
});

test('konnect starts OpenCode 2\'s server with its configuration and a password, makes the session, wakes it, reads what it is doing, and ends it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oc2-'));
  const port = await freePort();
  const served = await serveOpenCode({ cwd: dir, env: { PATH: process.env.PATH }, config: { OPENCODE_CONFIG_CONTENT: '{"mcp":{}}' }, port, start: startStandIn });
  try {
    expect(served.session).toBe('ses_1');
    expect((await control(port)).config).toBe('{"mcp":{}}');
    // The terminal app joins this server and session, with the password, and the person's own arguments after.
    expect(served.terminal(['--model', 'x'])).toStrictEqual({ args: ['--server', `http://127.0.0.1:${port}`, '--session', 'ses_1', '--model', 'x'], env: { OPENCODE_PASSWORD: served.password } });
    // Without the password the server answers nothing.
    expect((await fetch(`http://127.0.0.1:${port}/api/info`)).status).toBe(401);

    // A notice is a message nobody typed, queued behind a turn in hand, with a short label.
    expect(await giveNotice(served, 'New for you in team hub: a direct message from @bo.\nReceive it now.')).toBe(true);
    expect((await control(port)).given).toStrictEqual([{ session: 'ses_1', text: 'New for you in team hub: a direct message from @bo.\nReceive it now.', description: 'konnect: New for you in team hub:', delivery: 'queue' }]);
    expect(await giveNotice({ ...served, session: 'ses_nobody' }, 'x')).toBe(false);

    // Idle, working, and failed with why.
    expect(await sessionState(served)).toStrictEqual({ state: 'idle' });
    await control(port, { active: true });
    expect(await sessionState(served)).toStrictEqual({ state: 'working' });
    await control(port, { active: false, items: [{ type: 'idle', outcome: 'failed', error: { type: 'ProviderRequestError', message: 'over the usage limit' } }, { type: 'idle', outcome: 'succeeded' }] });
    expect(await sessionState(served)).toStrictEqual({ state: 'failed', note: 'ProviderRequestError: over the usage limit' });
    await control(port, { items: [{ type: 'assistant' }, { type: 'idle', outcome: 'succeeded' }] });
    expect(await sessionState(served)).toStrictEqual({ state: 'idle' });

    // Followed: kept beside the agent's login for its server to say, and when it last went idle.
    const file = join(dir, 'coder.json');
    const path = servedFile(file, 'coder');
    const idle: (number | undefined)[] = [];
    let clock = 1_000;
    const stop = watchSession({ ...served, path, everyMs: 50, idleFrom: (at) => idle.push(at), now: () => clock });
    await until('idle kept', () => servedSaid(path) === 'idle');
    expect(idle).toStrictEqual([1_000]);
    await control(port, { active: true });
    await until('working kept', () => servedSaid(path) === 'working');
    clock = 2_000;
    await control(port, { active: false, items: [{ type: 'idle', outcome: 'failed', error: { type: 'APIError' } }] });
    await until('failed kept', () => JSON.stringify(servedSaid(path)) === JSON.stringify({ state: 'failed', note: 'APIError' }));
    expect(idle).toStrictEqual([1_000, undefined, 2_000]);
    stop();
    expect(existsSync(path)).toBe(false);
  } finally { await served.stop(); }
  // Ended: nothing answers on its port.
  await until('the server ended', async () => !(await fetch(`http://127.0.0.1:${port}/__test`).then(() => true, () => false)));
});

test('the person\'s own session is the one woken, and a server that ends at once says so and leaves nothing running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oc2-'));
  const port = await freePort();
  const served = await serveOpenCode({ cwd: dir, env: { PATH: process.env.PATH }, config: {}, port, session: 'ses_mine', start: startStandIn });
  try {
    expect(served.session).toBe('ses_mine');
    expect((await control(port)).sessions).toStrictEqual([]);
  } finally { await served.stop(); }
  const failing = (args: string[], env: Record<string, string | undefined>, cwd: string) => spawn(process.execPath, ['-e', 'console.error("Unrecognized flag: --hostname"); process.exit(3)'], { cwd, env: env as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  await expect(serveOpenCode({ cwd: dir, env: { PATH: process.env.PATH }, config: {}, port, start: failing })).rejects.toThrow('opencode serve ended (3): Unrecognized flag: --hostname');
  const silent = (args: string[], env: Record<string, string | undefined>, cwd: string) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd, env: env as NodeJS.ProcessEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  await expect(serveOpenCode({ cwd: dir, env: { PATH: process.env.PATH }, config: {}, port, start: silent, upWaitMs: 500 })).rejects.toThrow('OpenCode\'s server didn\'t answer within 1 seconds');
});
