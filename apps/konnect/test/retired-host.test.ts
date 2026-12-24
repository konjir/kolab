/** konnect host is gone (src/retired-host.ts): what it left on a machine is found, and taken out, and nothing else is. */
import { existsSync, lstatSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@jest/globals';
import { exitOf, fails, machine } from './team.js';

const SERVICE = 'http://127.0.0.1:9/mcp';

/** A machine with a unit of konnect host's, another program's beside it, and what the host kept. */
function hosted(platform: 'darwin' | 'linux') {
  const m = machine(SERVICE, `host-${platform}`);
  const env = { ...m.env, HOME: m.root };
  const dir = platform === 'darwin' ? join(m.root, 'Library', 'LaunchAgents') : join(m.root, '.config', 'systemd', 'user');
  const unit = join(dir, platform === 'darwin' ? 'com.konjir.konnect.host.hub.desk.plist' : 'konnect-host-hub-desk.service');
  const other = join(dir, platform === 'darwin' ? 'com.konjir.konnect.agent.hub.helper.plist' : 'konnect-helper.service');
  const kept = join(m.env.KONNECT_CONFIG_DIR, 'hosts');
  const link = join(dir, 'default.target.wants', 'konnect-host-hub-desk.service');
  mkdirSync(join(dir, 'default.target.wants'), { recursive: true });
  mkdirSync(kept, { recursive: true });
  for (const f of [unit, other, join(kept, 'hub.json')]) writeFileSync(f, 'x');
  if (platform === 'linux') symlinkSync(unit, link);
  const ran: string[][] = [];
  const unloads = { code: 0 };
  const exec = async (command: string, args: string[]) => { ran.push([command, ...args]); return { code: unloads.code, out: '' }; };
  const run = (argv: string[], more: Record<string, string> = {}) => m.run(argv, { env: { ...env, ...more }, platform, exec });
  return { ...m, run, unit, other, kept, link, ran, unloads };
}
const linked = (f: string) => { try { lstatSync(f); return true; } catch { return false; } };

test('konnect host uninstall unloads what konnect host installed and removes it with what it kept, and nothing else', async () => {
  const mac = hosted('darwin');
  expect(await mac.run(['host', 'uninstall'])).toBe(`Removed what konnect host left on this machine:\n  ${mac.unit}\n  ${mac.kept}\nAgents that are running keep running.`);
  expect(mac.ran).toStrictEqual([['launchctl', 'bootout', `gui/${process.getuid!()}/com.konjir.konnect.host.hub.desk`]]);
  expect([mac.unit, mac.kept, mac.other].map((f) => existsSync(f))).toStrictEqual([false, false, true]);
  expect(await mac.run(['host', 'uninstall'])).toBe('konnect host left nothing on this machine.');

  const linux = hosted('linux');
  await linux.run(['host', 'uninstall']);
  expect(linux.ran).toStrictEqual([['systemctl', '--user', 'disable', '--now', 'konnect-host-hub-desk.service']]);
  expect([linux.unit, linux.kept, linux.other].map((f) => existsSync(f))).toStrictEqual([false, false, true]);
});

test('any other konnect host command says what to use instead, and changes nothing', async () => {
  const m = hosted('darwin');
  expect(await fails(m.run(['host', 'run']))).toMatch(/^konnect host is gone, with --on: .*konnect agent run --background\..* konnect host uninstall takes out what it left on this machine\.$/);
  expect(await exitOf(m.run(['host', 'list']))).toBe(2);
  expect(existsSync(m.unit)).toBe(true);
  expect(m.ran).toStrictEqual([]);
});

test('a unit that still runs konnect host run at login takes itself out and ends well, so it is not started again', async () => {
  const m = hosted('linux');
  expect(await exitOf(m.run(['host', 'run'], { KONNECT_HOST_UNIT: '1' }))).toBe(0);
  // It doesn't unload itself, which would end it before its files are gone.
  expect(m.ran).toStrictEqual([]);
  expect([existsSync(m.unit), existsSync(m.kept), linked(m.link), existsSync(m.other)]).toStrictEqual([false, false, false, true]);
});

test('the hook konnect 0.16 gave a running agent still ends well and says nothing, so its harness asks its own question', async () => {
  const m = hosted('darwin');
  for (const argv of [['_ask', 'desk'], ['_ask', '--no-such-option']]) expect(await m.run(argv, { KONNECT_AGENT: 'helper' })).toBe('');
  expect(m.err).toStrictEqual([]);
});

test('konnect host help says it is gone; the unit\'s variable counts for host run alone; a failed unload is said', async () => {
  const m = hosted('darwin');
  for (const argv of [['help', 'host'], ['host', '--help']]) expect(await m.run(argv)).toMatch(/^konnect host is gone/);
  expect(await exitOf(m.run(['host', 'list'], { KONNECT_HOST_UNIT: '1' }))).toBe(2);
  expect(existsSync(m.unit)).toBe(true);
  m.unloads.code = 3;
  await m.run(['host', 'uninstall']);
  expect(m.err.join('\n')).toMatch(/didn't unload.*launchctl bootout/);
  expect(existsSync(m.unit)).toBe(false);
});
