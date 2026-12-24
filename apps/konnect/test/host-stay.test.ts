// A host that stays (docs/plans/konnect-feature-gaps.md, phase 7), against a server started here:
// konnect host install and uninstall, which write a launchd agent or a systemd user unit and load
// it (launchctl and systemctl are stood in for; nothing is installed on the machine the tests run
// on); a machine that remembers the agents it was asked to run and starts them again when it comes
// back, each at ask; and the pairing code as a QR code.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, jest, test } from '@jest/globals';
import { agentFile } from '../src/konnect.js';
import { NotYet, Refused, TeamClient } from '../src/client.js';
import { launchdPlist, stayLabel, systemdUnit, unitPath, type Stay } from '../src/host-stay.js';
import { qrLines, qrModules } from '../src/qr.js';
import { remember, remembered, rememberedFile } from '../src/remembered.js';
import { hostFile, teamFile } from '../src/teams.js';
import { browse, exitOf, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
const soon = () => new Promise<void>((r) => { setTimeout(r, 10); });
const until = async (what: () => Promise<boolean>, why: string) => {
  for (let i = 0; i < 400; i++) { if (await what()) return; await soon(); }
  throw new Error(`never happened: ${why}`);
};

/** A stand-in for one machine's tmux, and for the programs that load a unit: its sessions, what waited in each start's file, and every command line it was given. */
function programs(o: { launchctl?: number; systemctl?: number } = {}) {
  const sessions = new Set<string>();
  const kept = new Map<string, { cmd: string; args: string[]; env: Record<string, string>; cwd: string }>();
  const ran: string[][] = [];
  const exec = async (cmd: string, args: string[]) => {
    if (cmd === 'launchctl' || cmd === 'systemctl') {
      ran.push([cmd, ...args]);
      // Taking out one that was never loaded fails, as the real ones do, and is no matter.
      if (args.includes('bootout') || args.includes('disable')) return { code: 3, out: 'not loaded' };
      const code = (cmd === 'launchctl' ? o.launchctl : o.systemctl) ?? 0;
      return { code, out: code ? 'Bootstrap failed: 5: Input/output error' : '' };
    }
    if (cmd !== 'tmux') return { code: -1, out: 'not installed' };
    if (args[0] === '-V') return { code: 0, out: 'tmux 3.4' };
    if (args[0] === 'has-session') return { code: sessions.has(args[2].slice(1)) ? 0 : 1, out: '' };
    if (args[0] === 'list-sessions') return sessions.size ? { code: 0, out: [...sessions].join('\n') } : { code: 1, out: 'no server running' };
    if (args[0] === 'list-panes') return { code: 1, out: '' };
    if (args[0] === 'new-session') { sessions.add(args[3]); kept.set(args[3], JSON.parse(readFileSync(args.at(-1)!, 'utf8'))); return { code: 0, out: '' }; }
    if (args[0] === 'kill-session') { sessions.delete(args[2].slice(1)); return { code: 0, out: '' }; }
    return { code: 1, out: 'unexpected' };
  };
  return { sessions, kept, ran, exec };
}
const modeOf = (c: { args: string[] }) => (c.args.includes('--permission-mode') ? c.args[c.args.indexOf('--permission-mode') + 1] : undefined);
const promptOf = (c: { args: string[] }) => c.args[c.args.indexOf('--append-system-prompt') + 1];

test('a pairing code is drawn as a QR code that holds the code and nothing else: the same modules another implementation draws, black on white whatever the terminal', () => {
  // The modules qrcode-generator (as qrcode-terminal carries it) draws for the same text at version 3, level M: checked against it as this was written.
  expect(qrModules('0111-0000-0000-0000-0000-0000').map((l) => l.map((x) => (x ? '1' : '0')).join(''))).toStrictEqual([
    '11111110101110011001001111111', '10000010100110110100101000001', '10111010000001110001001011101', '10111010110110001110101011101', '10111010010111000111101011101',
    '10000010001000100001001000001', '11111110101010101010101111111', '00000000111001100100100000000', '10110111001001101101101001011', '00011100011010011111001010001',
    '00100010101000110110000101100', '00101000001011110011101001011', '10001110100000001111010100110', '10101100110101000111111101011', '11111110101100100001001000001',
    '10001000010111010010010010000', '00100111111010000000000011000', '00010101010101000010000001010', '10010111100100000010001110010', '00110001000110011100110010100',
    '01100011011001010101111110101', '00000000100101110001100010001', '11111110101011001101101010100', '10000010100110001001100011011', '10111010000100110110111111101',
    '10111010100110101110100110110', '10111010101010111001010001001', '10000010000011101011110010010', '11111110111101110100100101010',
  ]);
  // Two modules a line, with a quiet border, each line black on white and then the terminal's own again.
  const lines = qrLines('ABCD-EFGH-JKMN-PQRS-TVWX-YZ12');
  expect(lines).toHaveLength(17);
  for (const l of lines) expect(l).toMatch(/^\u001b\[47m\u001b\[30m[ \u2580\u2584\u2588]{33}\u001b\[0m$/);
  expect(lines[0]).toBe(`\u001b[47m\u001b[30m${' '.repeat(33)}\u001b[0m`);
  expect(lines[1]).toMatch(/^\u001b\[47m\u001b\[30m {2}\u2588\u2580{5}\u2588 /);
  // Another code, another picture; more than it holds is refused, never cut.
  expect(qrLines('ABCD-EFGH-JKMN-PQRS-TVWX-YZ13')).not.toStrictEqual(lines);
  expect(() => qrModules('x'.repeat(43))).toThrow('a QR code here holds 1 to 42 bytes');
  expect(() => qrModules('')).toThrow();
});

test('what konnect host install writes names a program and its arguments, never a shell\'s line: a folder with spaces, quotes, & and % is written as itself, and one with a new line is refused', () => {
  const stay: Stay = {
    team: 'hub', name: 'desk', command: '/opt/node 22/bin/node', args: ['/opt/konnect/konnect.mjs'], folder: '/home/ann/my "work" & <stuff> 100% $HOME `x`',
    env: { PATH: '/opt/homebrew/bin:/usr/bin:/bin', KONNECT_CONFIG_DIR: '/home/ann/.config/konnect' }, log: '/home/ann/.config/konnect/hosts/hub/desk.log',
  };
  const plist = launchdPlist(stay);
  expect(plist).toContain('<key>Label</key><string>com.konjir.konnect.host.hub.desk</string>');
  expect(plist).toContain([
    '  <key>ProgramArguments</key>', '  <array>', '    <string>/opt/node 22/bin/node</string>', '    <string>/opt/konnect/konnect.mjs</string>', '    <string>--team</string>', '    <string>hub</string>',
    '    <string>host</string>', '    <string>run</string>', '    <string>desk</string>', '  </array>',
  ].join('\n'));
  expect(plist).toContain('<key>WorkingDirectory</key><string>/home/ann/my "work" &amp; &lt;stuff&gt; 100% $HOME `x`</string>');
  expect(plist).toContain('<key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string>');
  expect(plist).toContain('<key>RunAtLoad</key><true/>');
  expect(plist).toContain('<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>');
  expect(plist).toContain('<key>AbandonProcessGroup</key><true/>');
  // No tag a folder's name could open or close.
  expect(plist.match(/<string>/g)).toHaveLength(plist.match(/<\/string>/g)!.length);
  expect(plist).not.toContain('<stuff>');

  const unit = systemdUnit(stay);
  expect(unit).toContain('WorkingDirectory=/home/ann/my "work" & <stuff> 100%% $HOME `x`\n');
  expect(unit).toContain('ExecStart="/opt/node 22/bin/node" "/opt/konnect/konnect.mjs" "--team" "hub" "host" "run" "desk"\n');
  expect(unit).toContain('Environment="PATH=/opt/homebrew/bin:/usr/bin:/bin"\n');
  expect(unit).toContain('Restart=on-failure\nRestartSec=60\nKillMode=process\n');
  expect(unit).toContain('[Install]\nWantedBy=default.target\n');
  // systemd's own escapes: a quote and a backslash in a word, and the % and $ it would fill in.
  expect(systemdUnit({ ...stay, command: '/opt/a "b" \\c/$x %h/node' })).toContain('ExecStart="/opt/a \\"b\\" \\\\c/$$x %%h/node" ');

  for (const make of [launchdPlist, systemdUnit]) {
    expect(() => make({ ...stay, folder: '/home/ann/work\nExecStartPre=/bin/sh -c x' })).toThrow('this folder\'s name holds a control character (a new line, or one like it), which the file that starts konnect at login can\'t hold: konnect host install wrote nothing');
    expect(() => make({ ...stay, folder: '/home/ann/work\u2028x' })).toThrow(/control character/);
    expect(() => make({ ...stay, folder: 'work' })).toThrow(/isn't a full path/);
    expect(() => make({ ...stay, command: 'node' })).toThrow(/isn't a full path/);
    expect(() => make({ ...stay, args: ['/opt/konnect\r/konnect.mjs'] })).toThrow(/control character/);
    expect(() => make({ ...stay, env: { PATH: '/usr/bin\n/bin' } })).toThrow(/control character/);
    expect(() => make({ ...stay, name: 'desk</string>' })).toThrow(/isn't a machine's name/);
    expect(() => make({ ...stay, team: 'hub hub' })).toThrow(/isn't a team's name/);
  }
  expect(stayLabel('hub', 'desk')).toBe('com.konjir.konnect.host.hub.desk');
  // A folder systemd would read as another: a last backslash takes the next line with it, and spaces at a line's ends are dropped.
  for (const make of [launchdPlist, systemdUnit]) {
    for (const folder of ['/home/ann/work\\', '/home/ann/work ', '/home/ann/work\u00a0']) expect(() => make({ ...stay, folder })).toThrow('this folder\'s name ends in a backslash, or begins or ends with a space, which the file that starts konnect at login would read as another folder: konnect host install wrote nothing');
  }
  expect(systemdUnit({ ...stay, folder: '/home/ann/back\\slash in it' })).toContain('WorkingDirectory=/home/ann/back\\slash in it\n');

  // The PATH it carries: full paths outside the folder it runs in, where an agent held to edits could put a tmux or a claude of its own.
  expect(unitPath('.:node_modules/.bin::/usr/bin:/home/ann/work/bin:/home/ann/work:/home/ann/work/../work/x:/home/ann/workshop/bin:/bin:/usr/bin', '/home/ann/work'))
    .toStrictEqual({ kept: '/usr/bin:/home/ann/workshop/bin:/bin', dropped: ['.', 'node_modules/.bin', '', '/home/ann/work/bin', '/home/ann/work', '/home/ann/work/../work/x'] });
  expect(unitPath('.', '/home/ann/work')).toStrictEqual({ kept: '/usr/local/bin:/usr/bin:/bin', dropped: ['.'] });
  expect(unitPath(undefined, '/home/ann/work')).toStrictEqual({ kept: '/usr/local/bin:/usr/bin:/bin', dropped: [] });
});

test('konnect host install makes a machine host from login on, and uninstall takes that out: a launchd agent on macOS, a systemd user unit on Linux, loaded with the system\'s own program, holding no login and no code; an agent can\'t, and another system is refused', async () => {
  const { server, signIn, ann: annId } = await teams();
  const desk = machine(server.url, 'ann-desk');
  await signIn(desk, annId, 'hub');
  (desk.env as Record<string, string>).HOME = desk.root;
  (desk.env as Record<string, string>).PATH = '/opt/homebrew/bin:/usr/bin:/bin';
  const folder = join(desk.root, 'my "work" & <stuff>');
  mkdirSync(folder);
  const uid = process.getuid!();
  const mac = programs();
  const on = (platform: string, p = mac, more: object = {}) => ({ exec: p.exec, self, pause: soon, platform, cwd: folder, ...more });

  // Nothing is installed until asked; a system konnect writes nothing for is refused by name; and an agent's command line can't.
  expect(await fails(desk.run(['host', 'uninstall', 'desk'], on('darwin')))).toBe('this machine isn\'t installed to host as desk in team hub: konnect host install desk does that');
  expect(await fails(desk.run(['host', 'install', 'desk'], on('win32')))).toBe('konnect host install keeps a machine hosting with launchd on macOS or with systemd on Linux, and this is win32: here, konnect host run --background hosts until the machine restarts');
  expect(await exitOf(desk.run(['host', 'install', 'desk'], on('win32')))).toBe(4);
  expect(await fails(desk.run(['--agent', 'reviewer', 'host', 'install', 'desk'], on('darwin')))).toMatch(/^konnect host install is a person's to run, and this command line is acting as agent reviewer/);
  expect(await fails(desk.run(['host', 'install', 'desk', 'more'], on('darwin')))).toBe('konnect host install [<name>]: unknown more');
  expect(await fails(desk.run(['host', 'install', 'desk'], { ...on('darwin'), exec: async () => ({ code: -1, out: '' }) }))).toMatch(/neither is installed here: install tmux$/);
  expect(mac.ran).toStrictEqual([]);

  // macOS: the agent is written where launchd reads a person's own, and loaded.
  const plistFile = join(desk.root, 'Library', 'LaunchAgents', 'com.konjir.konnect.host.hub.desk.plist');
  const out = await desk.run(['host', 'install', 'desk'], on('darwin'));
  const code = (JSON.parse(readFileSync(hostFile('hub', 'desk', desk.env), 'utf8')) as { code: string }).code;
  expect(out.split('\n')).toStrictEqual([
    'This machine hosts as desk in team hub from login on, in ~/my "work" & <stuff>.',
    'Wrote ~/Library/LaunchAgents/com.konjir.konnect.host.hub.desk.plist, which runs: /usr/bin/node /opt/konnect/konnect.mjs --team hub host run desk',
    `Loaded it with: launchctl bootstrap gui/${uid} ${plistFile}`,
    'What it says is kept in ~/config/hosts/hub/desk.log.',
    'It starts the agents it was asked to run again when it comes back, each at ask.',
    'To ask it from another machine of yours, pair that machine once, there:',
    `  konnect host pair desk ${code}`,
    'To remove it: konnect host uninstall desk',
  ]);
  const plist = readFileSync(plistFile, 'utf8');
  expect(plist).toContain(`<key>WorkingDirectory</key><string>${folder.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')}</string>`);
  expect(plist).toContain('    <string>/usr/bin/node</string>\n    <string>/opt/konnect/konnect.mjs</string>\n    <string>--team</string>\n    <string>hub</string>\n    <string>host</string>\n    <string>run</string>\n    <string>desk</string>');
  expect(plist).toContain(`<key>KONNECT_CONFIG_DIR</key><string>${desk.env.KONNECT_CONFIG_DIR}</string>`);
  expect(plist).toContain(`<key>KONNECT_URL</key><string>${server.url}</string>`);
  expect(plist).toContain('<key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin</string>');
  // What it runs is told it was started at login, so it writes no code where nobody reads a terminal.
  expect(plist).toContain('<key>KONNECT_HOST_UNIT</key><string>1</string>');
  // No login and no code is in it: those stay in konnect's own files.
  expect(plist).not.toContain(code);
  expect(plist).not.toMatch(/token|kjr_|kjt_|refresh/i);
  expect(statSync(plistFile).mode & 0o777).toBe(0o644);
  expect(statSync(join(desk.env.KONNECT_CONFIG_DIR, 'hosts', 'hub', 'desk.log')).mode & 0o777).toBe(0o600);
  // One loaded before is taken out first, then this one is loaded: each a program and its arguments.
  expect(mac.ran).toStrictEqual([['launchctl', 'bootout', `gui/${uid}/com.konjir.konnect.host.hub.desk`], ['launchctl', 'bootstrap', `gui/${uid}`, plistFile]]);
  expect(JSON.parse(await desk.run(['host', 'install', 'desk', '--json'], on('darwin')))).toStrictEqual({
    team: 'hub', host: 'desk', installed: true, file: plistFile, runs: ['/usr/bin/node', '/opt/konnect/konnect.mjs', '--team', 'hub', 'host', 'run', 'desk'], folder, path: '/opt/homebrew/bin:/usr/bin:/bin', log: join(desk.env.KONNECT_CONFIG_DIR, 'hosts', 'hub', 'desk.log'),
  });
  // The same code as before: installing again unpairs nothing.
  expect((JSON.parse(readFileSync(hostFile('hub', 'desk', desk.env), 'utf8')) as { code: string }).code).toBe(code);
  // In a terminal the code is also drawn, for a phone's camera to read.
  expect(await desk.run(['host', 'install', 'desk'], on('darwin', mac, { terminal: true }))).toMatch(/\n {2}konnect host pair desk \S+\nThe same code, for a phone's camera to read and paste into konnect's app:\n\u001b\[47m\u001b\[30m {33}\u001b\[0m\n(.*\n){16}To remove it: konnect host uninstall desk$/);
  // konnect doctor says so.
  expect(await desk.run(['doctor'], { ...on('darwin'), latest: async () => undefined })).toContain('this machine hosts as desk in team hub from login on (konnect host uninstall desk ends that)');

  // Taken out again: unloaded, and the file removed; what it remembers and its code stay.
  mac.ran.length = 0;
  expect(await desk.run(['host', 'uninstall', 'desk'], on('darwin'))).toBe('This machine no longer hosts as desk from login on: removed ~/Library/LaunchAgents/com.konjir.konnect.host.hub.desk.plist.\nAgents it started keep running, and it still remembers them: konnect host run desk hosts again, and konnect agent stop <name> ends one for good.');
  expect(mac.ran).toStrictEqual([['launchctl', 'bootout', `gui/${uid}/com.konjir.konnect.host.hub.desk`]]);
  expect(existsSync(plistFile)).toBe(false);
  expect(await desk.run(['doctor'], { ...on('darwin'), latest: async () => undefined })).toContain('this machine hosts as desk in team hub only while konnect host run runs: konnect host install desk starts it at login');

  // launchctl refusing it is said, with the command to try, and the file stays to be read or removed.
  const failing = programs({ launchctl: 5 });
  expect(await fails(desk.run(['host', 'install', 'desk'], on('darwin', failing)))).toMatch(/^~\/Library\/LaunchAgents\/com\.konjir\.konnect\.host\.hub\.desk\.plist is written, but launchctl didn't load it \(Bootstrap failed: 5: Input\/output error\)\. To try it yourself: launchctl bootstrap gui\/\d+ .*\. konnect host uninstall desk removes the file\.$/);
  await desk.run(['host', 'uninstall', 'desk'], on('darwin', failing));

  // A PATH with entries an agent working in the folder could fill: left out, and said.
  const loose = { ...desk.env, PATH: `.:node_modules/.bin::/usr/bin:${folder}/bin` };
  expect(await desk.run(['host', 'install', 'desk'], { ...on('darwin'), env: loose })).toContain(`\nLeft out of its PATH, since what is found there could be put there by an agent working in this folder, or depends on where it runs: ., node_modules/.bin, (an empty entry), ${folder}/bin\n`);
  expect(readFileSync(plistFile, 'utf8')).toContain('<key>PATH</key><string>/usr/bin</string>');

  // Logging out of the team takes what starts it at login out too, and what it remembered: with no login it would only fail, every minute.
  writeFileSync(rememberedFile('hub', 'desk', desk.env), JSON.stringify({ v: 1, agents: [{ name: 'helper', v: 1, harness: 'claude' }] }), { mode: 0o600 });
  mac.ran.length = 0;
  expect(await desk.run(['logout', 'hub'], on('darwin'))).toBe('Logged out of team hub.\nThis machine no longer hosts as desk from login on: removed ~/Library/LaunchAgents/com.konjir.konnect.host.hub.desk.plist.\nIt no longer remembers the agents it was asked to run as desk.');
  expect(mac.ran).toStrictEqual([['launchctl', 'bootout', `gui/${uid}/com.konjir.konnect.host.hub.desk`]]);
  expect(existsSync(plistFile)).toBe(false);
  expect(existsSync(rememberedFile('hub', 'desk', desk.env))).toBe(false);
  // Its code stays, so logging in again unpairs nothing.
  expect((JSON.parse(readFileSync(hostFile('hub', 'desk', desk.env), 'utf8')) as { code: string }).code).toBe(code);
  // One that was started at login with no login left ends as done, so it isn't started again every minute; at a terminal it is an error, as before.
  const lines: string[] = [];
  expect(await exitOf(desk.run(['--team', 'hub', 'host', 'run', 'desk'], { ...on('darwin'), env: { ...desk.env, KONNECT_HOST_UNIT: '1' }, err: (l) => lines.push(l) }))).toBe(0);
  expect(lines.join('\n')).toBe('You are no longer logged in to team hub on this machine, so it doesn\'t host as desk: konnect login hub, then konnect host install desk, hosts again. konnect host uninstall desk takes it out for good.');
  expect(await exitOf(desk.run(['--team', 'hub', 'host', 'run', 'desk'], on('darwin')))).toBe(3);
  await signIn(desk, annId, 'hub');

  // Linux: a systemd user unit, enabled and started.
  const linux = programs();
  const unitFile = join(desk.root, '.config', 'systemd', 'user', 'konnect-host-hub-desk.service');
  const said = await desk.run(['host', 'install', 'desk'], on('linux', linux));
  expect(said).toContain('Wrote ~/.config/systemd/user/konnect-host-hub-desk.service, which runs: /usr/bin/node /opt/konnect/konnect.mjs --team hub host run desk\nLoaded it with: systemctl --user daemon-reload && systemctl --user enable --now konnect-host-hub-desk.service\nWhat it says: journalctl --user -u konnect-host-hub-desk.service. To host while you aren\'t logged in: loginctl enable-linger');
  const unit = readFileSync(unitFile, 'utf8');
  expect(unit).toContain(`WorkingDirectory=${folder}\n`);
  expect(unit).toContain('ExecStart="/usr/bin/node" "/opt/konnect/konnect.mjs" "--team" "hub" "host" "run" "desk"\n');
  expect(unit).not.toContain(code);
  expect(statSync(unitFile).mode & 0o777).toBe(0o644);
  expect(linux.ran).toStrictEqual([['systemctl', '--user', 'disable', '--now', 'konnect-host-hub-desk.service'], ['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', '--now', 'konnect-host-hub-desk.service']]);
  await desk.run(['host', 'uninstall', 'desk'], on('linux', linux));
  expect(existsSync(unitFile)).toBe(false);

  // A folder whose name could end a line of the file is refused, and nothing is written or loaded.
  const odd = join(desk.root, 'work\nExecStartPre=x');
  mkdirSync(odd);
  linux.ran.length = 0;
  expect(await fails(desk.run(['host', 'install', 'desk'], { ...on('linux', linux), cwd: odd }))).toBe('this folder\'s name holds a control character (a new line, or one like it), which the file that starts konnect at login can\'t hold: konnect host install wrote nothing');
  expect(existsSync(unitFile)).toBe(false);
  expect(linux.ran).toStrictEqual([]);
}, 120_000);

test('a machine that hosts remembers the agents it was asked to run and starts them again when it comes back: as each request said, its profile read then, at ask; one that is stopped is forgotten, one whose login is gone is said, and a file that isn\'t konnect\'s own remembers nothing', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const laptop = machine(server.url, 'ann-laptop');
  const desk = machine(server.url, 'ann-desk');
  await signIn(laptop, annId, 'hub');
  await signIn(desk, annId, 'hub');
  const allow = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  const there = programs();
  (desk.env as Record<string, string>).HOME = desk.root;
  writeFileSync(join(desk.root, '.claude.json'), JSON.stringify({ projects: { [desk.cwd]: { hasTrustDialogAccepted: true } } }));
  await laptop.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources.', '--permissions', 'all']);

  /** The desk hosts until `end` is called, as it would until the machine restarts. */
  const host = () => {
    const err: string[] = [];
    let end: () => void = () => undefined;
    const done = desk.run(['host', 'run', 'desk'], { exec: there.exec, self, pause: soon, waking: (e) => { end = e; }, err: (l) => err.push(l) });
    return { err, done, end: async () => { end(); await done; } };
  };
  /** The machine restarts: nothing it ran is running. */
  const restart = () => { there.sessions.clear(); there.kept.clear(); };
  const file = rememberedFile('hub', 'desk', desk.env);

  let hosting = host();
  await until(async () => /^desk\s+hosting/.test(await laptop.run(['host', 'list'])) && hosting.err.length > 0, 'the desk hosts, and says so');
  const code = /konnect host pair desk (\S+)/.exec(hosting.err[0])![1];
  await laptop.run(['host', 'pair', 'desk', code]);
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([]);
  expect(existsSync(file)).toBe(false);

  // Two agents asked for: one with a profile (a request of version 2), one with konnect's own options alone (version 1).
  await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'researcher', 'helper', 'claude'], { open: allow, pause: soon });
  await laptop.run(['agent', 'run', '--on', 'desk', '--act-for', 'me', '--wake-on', 'general', '--system-prompt', 'be brief;', 'scout', 'claude'], { open: allow, pause: soon });
  // Started on a request: at ask, whatever the profile says.
  expect(modeOf(there.kept.get('konnect_hub_helper')!)).toBe('default');
  // Its profile is kept for it by the service, though the agent was only just added: so nothing here names it, and another choice is followed.
  expect(there.kept.get('konnect_hub_helper')!.env).toMatchObject({ KONNECT_AGENT: 'helper', KONNECT_PROFILE: '' });
  // Remembered as each request said it, and what it ran with beside it, to show: the person's alone.
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([
    { name: 'helper', folder: desk.cwd, v: 2, harness: 'claude', act_for: 'me', ran: { profile: 'researcher', level: 'ask' } },
    { name: 'scout', folder: desk.cwd, v: 1, harness: 'claude', act_for: 'me', wake_on: ['general'], system_prompt: 'be brief;', ran: { level: 'ask' } },
  ]);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readFileSync(file, 'utf8')).not.toMatch(/token|login|kj[a-z]_/);
  // konnect host list says so, on the machine itself and nowhere else.
  expect(await desk.run(['host', 'list'])).toMatch(/\ndesk hosts while konnect host run runs: konnect host install desk starts it at login\.\ndesk starts these again when it comes back: helper \(claude, profile researcher, last at ask\), scout \(claude, last at ask\)\nWhile desk hosts, it also starts one of them that isn't running when a schedule of its profile comes due\.$/);
  expect(JSON.parse(await desk.run(['host', 'list', '--json']))).toMatchObject([{ name: 'desk', installed: false, remembers: [{ name: 'helper', harness: 'claude', profile: 'researcher', level: 'ask' }, { name: 'scout', harness: 'claude' }] }]);
  expect(await laptop.run(['host', 'list'])).not.toContain('again');
  expect(await laptop.run(['host', 'list', '--json'])).not.toContain('remembers');

  // The machine restarts. Meanwhile the profile changes.
  await hosting.end();
  restart();
  await laptop.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources, with page numbers.']);
  hosting = host();
  await until(async () => hosting.err.some((l) => l.includes('started scout again')), 'both are started again, and said to be');
  // helper: its profile as it is now, at ask.
  expect(modeOf(there.kept.get('konnect_hub_helper')!)).toBe('default');
  expect(promptOf(there.kept.get('konnect_hub_helper')!)).toContain('Cite sources, with page numbers.');
  expect(there.kept.get('konnect_hub_helper')!.env).toMatchObject({ KONNECT_AGENT: 'helper', KONNECT_PROFILE: '' });
  // scout: konnect's own options, as its request gave them.
  expect(there.kept.get('konnect_hub_scout')!.env).toMatchObject({ KONNECT_AGENT: 'scout', KONNECT_ACT_FOR: 'me', KONNECT_WAKE_ON: 'general', KONNECT_SYSTEM_PROMPT: 'be brief;' });
  expect(hosting.err.join('\n')).toMatch(/started helper again in claude \(tmux session konnect_hub_helper\), with profile researcher, at ask/);
  expect(hosting.err.join('\n')).toMatch(/started scout again in claude \(tmux session konnect_hub_scout\)/);
  expect(remembered('hub', 'desk', desk.env)[0]).toStrictEqual({ name: 'helper', folder: desk.cwd, v: 2, harness: 'claude', act_for: 'me', ran: { profile: 'researcher', level: 'ask' } });

  // Hosting that ends and comes back while they run starts nothing twice.
  await hosting.end();
  hosting = host();
  await until(async () => /^desk\s+hosting/.test(await laptop.run(['host', 'list'])) && hosting.err.length > 0, 'the desk hosts again');
  expect(hosting.err.join('\n')).not.toContain('again in claude');

  // Stopped from the other machine, helper is forgotten; stopped here, scout is. Then the file is gone.
  await laptop.run(['agent', 'stop', '--on', 'desk', 'helper'], { pause: soon });
  expect(remembered('hub', 'desk', desk.env).map((a) => a.name)).toStrictEqual(['scout']);
  expect(await desk.run(['agent', 'stop', 'scout'], { exec: there.exec })).toBe('Stopped your agent scout\'s harness here. It stays in team hub.');
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([]);
  expect(existsSync(file)).toBe(false);

  // One whose login is gone from the machine is said, and stays remembered; one stopped here while it isn't running is forgotten.
  await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'researcher', 'helper', 'claude'], { pause: soon });
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([{ name: 'helper', folder: desk.cwd, v: 2, harness: 'claude', act_for: 'me', ran: { profile: 'researcher', level: 'ask' } }]);
  await hosting.end();
  restart();
  const login = agentFile('hub', 'helper', desk.env);
  const keptLogin = readFileSync(login);
  rmSync(login);
  hosting = host();
  await until(async () => hosting.err.some((l) => l.includes('again')), 'the desk says what it did about helper');
  expect(hosting.err.join('\n')).toMatch(/didn't start helper again: its login here is gone\. konnect agent add helper, here, makes one; konnect agent stop --on desk helper forgets it/);
  expect(there.sessions.size).toBe(0);
  expect(remembered('hub', 'desk', desk.env).map((a) => a.name)).toStrictEqual(['helper']);
  await hosting.end();
  writeFileSync(login, keptLogin, { mode: 0o600 });

  // What is kept is read as a request is, and anything that isn't konnect's own remembers nothing.
  const good = { name: 'helper', v: 2, harness: 'claude', permissions: 'all' };
  const write = (kept: unknown, mode = 0o600) => { writeFileSync(file, JSON.stringify(kept), { mode }); chmodSync(file, mode); };
  write({ v: 1, agents: [good] });
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([good]);
  for (const bad of [
    { agents: [good] }, [good], { v: 2, agents: [good] }, { v: 1, agents: [good], more: 1 }, { v: 1, agents: 'helper' },
    // Nothing a request couldn't say: a harness's arguments, a command, a folder, rules, a level in a request that names none, a harness konnect doesn't start, a name that is a path.
    { v: 1, agents: [{ ...good, args: ['--dangerously-skip-permissions'] }] }, { v: 1, agents: [{ ...good, command: 'sh' }] }, { v: 1, agents: [{ ...good, cwd: '/' }] },
    { v: 1, agents: [{ ...good, allow: ['Bash'] }] }, { v: 1, agents: [{ ...good, v: 1 }] }, { v: 1, agents: [{ ...good, harness: 'bash' }] }, { v: 1, agents: [{ ...good, name: '../x' }] },
    { v: 1, agents: [{ ...good, permissions: 'everything' }] }, { v: 1, agents: [{ ...good, ran: { level: 'all', allow: ['Bash'] } }] }, { v: 1, agents: [good, good] },
    // One entry that isn't konnect's, and none of the file is carried out.
    { v: 1, agents: [good, { name: 'scout', v: 1, harness: 'claude', args: ['-p'] }] },
    { v: 1, agents: Array.from({ length: 51 }, (_, i) => ({ ...good, name: `a${i}` })) },
  ]) {
    write(bad);
    expect([JSON.stringify(bad).slice(0, 80), remembered('hub', 'desk', desk.env)]).toStrictEqual([JSON.stringify(bad).slice(0, 80), []]);
  }
  write({ v: 1, agents: [good] }, 0o666);
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([]);
  writeFileSync(file, 'not json');
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([]);

  // Started at login, it writes its code nowhere: what it says goes to a log, and on Linux to a journal others may read.
  write({ v: 1, agents: [{ ...good, folder: '/somewhere/else' }] });
  restart();
  const quiet: string[] = [];
  let endQuiet: () => void = () => undefined;
  const atLogin = desk.run(['host', 'run', 'desk'], { exec: there.exec, self, pause: soon, terminal: true, env: { ...desk.env, KONNECT_HOST_UNIT: '1' }, waking: (e) => { endQuiet = e; }, err: (l) => quiet.push(l) });
  // And an agent asked to run where this machine hosted then isn't started in another folder.
  await until(async () => quiet.some((l) => l.includes('again')), 'the desk says what it did about helper');
  expect(quiet[0]).toContain('\nIts pairing code isn\'t written here: konnect host list, run in a terminal on this machine, shows it.\n');
  expect(quiet.join('\n')).not.toContain(code);
  expect(quiet.join('\n')).not.toContain('konnect host pair desk');
  expect(quiet.join('\n')).not.toContain('\u2588');
  expect(quiet.join('\n')).toMatch(/didn't start helper again: it was asked to run in \/somewhere\/else, and this machine hosts in ~\/work now\. Hosting there starts it; konnect agent stop helper forgets it/);
  expect(there.sessions.size).toBe(0);
  endQuiet();
  await atLogin;

  // A new code cuts off whoever held the old one, and what they asked this machine to keep running goes with it.
  write({ v: 1, agents: [good] });
  const renewed: string[] = [];
  let endRenewed: () => void = () => undefined;
  const again = desk.run(['host', 'run', '--new-code', 'desk'], { exec: there.exec, self, pause: soon, waking: (e) => { endRenewed = e; }, err: (l) => renewed.push(l) });
  await until(async () => renewed.length > 0, 'the desk hosts with a new code');
  expect(renewed[0]).toContain('\nThis is a new code: a machine paired with the old one is refused until it is paired again. The agents this machine was asked to run under the old one are forgotten, so it starts none of them again; one that is running keeps running until konnect agent stop <name> ends it.\n');
  expect(renewed[0]).not.toContain(code);
  expect(existsSync(file)).toBe(false);
  expect(there.sessions.size).toBe(0);
  endRenewed();
  await again;
  const newCode = /konnect host pair desk (\S+)/.exec(renewed[0])![1];
  await laptop.run(['host', 'pair', 'desk', newCode]).catch(() => undefined);

  // What is remembered asks for all, as an earlier konnect's request could: it starts at ask.
  write({ v: 1, agents: [good] });
  restart();
  hosting = host();
  await until(async () => hosting.err.some((l) => l.includes('started helper again')), 'helper is started again, and said to be');
  expect(modeOf(there.kept.get('konnect_hub_helper')!)).toBe('default');
  expect(there.kept.get('konnect_hub_helper')!.args).not.toContain('bypassPermissions');
  // Stopped here though it isn't running any more: forgotten all the same.
  restart();
  expect(await desk.run(['agent', 'stop', 'helper'], { exec: there.exec })).toBe('Your agent helper isn\'t running in the background on this machine. This machine (desk) no longer starts it again when it comes back.');
  expect(remembered('hub', 'desk', desk.env)).toStrictEqual([]);
  expect(await exitOf(desk.run(['agent', 'stop', 'helper'], { exec: there.exec }))).toBe(4);
  await hosting.end();
}, 180_000);

test('a machine that hosts starts a remembered agent again with the profile chosen for it since, or none; one its request named holds only while the service keeps none for the agent', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const laptop = machine(server.url, 'ann-laptop');
  const desk = machine(server.url, 'ann-desk');
  await signIn(laptop, annId, 'hub');
  await signIn(desk, annId, 'hub');
  const allow = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  const there = programs();
  await laptop.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources.']);
  await laptop.run(['profile', 'set', 'editor', '--instructions', 'Fix the commas.']);
  const choose = async (agent: string, profile: string) => {
    const c = await TeamClient.open('hub', server.url, teamFile('hub', laptop.env));
    try { await c.setAgentProfile(agent, profile); } finally { await c.close(); }
  };
  const host = () => {
    const err: string[] = [];
    let end: () => void = () => undefined;
    const done = desk.run(['host', 'run', 'desk'], { exec: there.exec, self, pause: soon, waking: (e) => { end = e; }, err: (l) => err.push(l) });
    return { err, end: async () => { end(); await done; } };
  };
  /** The machine restarts, and starts helper again: what it said, and what it ran. */
  const again = async () => {
    await hosting.end();
    there.sessions.clear(); there.kept.clear();
    hosting = host();
    await until(async () => hosting.err.some((l) => / helper again/.test(l)), 'the desk says what it did about helper');
    return { said: hosting.err.find((l) => / helper again/.test(l))!, ran: there.kept.get('konnect_hub_helper') };
  };
  let hosting = host();
  try {
    await until(async () => /^desk\s+hosting/.test(await laptop.run(['host', 'list'])) && hosting.err.length > 0, 'the desk hosts');
    await laptop.run(['host', 'pair', 'desk', /konnect host pair desk (\S+)/.exec(hosting.err[0])![1]]);
    await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'researcher', 'helper', 'claude'], { open: allow, pause: soon });

    // Another profile is chosen: that one, not a refusal.
    await choose('helper', 'editor');
    let r = await again();
    expect(r.said).toMatch(/started helper again in claude .*, with profile editor, at ask/);
    expect(promptOf(r.ran!)).toContain('Fix the commas.');
    // None is chosen: none, in its prompt or its environment.
    await choose('helper', '');
    r = await again();
    expect(r.said).not.toContain('profile');
    expect(promptOf(r.ran!)).not.toMatch(/Cite sources|Fix the commas/);
    expect(r.ran!.env).toMatchObject({ KONNECT_PROFILE: '' });

    // An agent asked for by an earlier konnect, which kept no profile for it: the one its request named, and still named.
    const [entry] = remembered('hub', 'desk', desk.env);
    remember('hub', 'desk', { ...entry, v: 2, profile: 'researcher' }, desk.env);
    r = await again();
    expect(r.said).toContain('with profile researcher');
    expect(r.ran!.env).toMatchObject({ KONNECT_PROFILE: 'researcher' });
    expect(remembered('hub', 'desk', desk.env)[0].profile).toBe('researcher');
    // Once one is chosen for it, that one, and the one named is let go.
    await choose('helper', 'editor');
    r = await again();
    expect(r.said).toContain('with profile editor');
    expect(r.ran!.env).toMatchObject({ KONNECT_PROFILE: '' });
    expect(remembered('hub', 'desk', desk.env)[0].profile).toBeUndefined();

    // --profile '' from the other machine starts it with none.
    await laptop.run(['agent', 'stop', '--on', 'desk', 'helper'], { pause: soon });
    await laptop.run(['agent', 'run', '--on', 'desk', '--profile', '', 'helper', 'claude'], { pause: soon });
    expect(promptOf(there.kept.get('konnect_hub_helper')!)).not.toContain('Fix the commas.');

    // OpenCode, which konnect runs in front of, is told no profile the service keeps.
    await laptop.run(['agent', 'stop', '--on', 'desk', 'helper'], { pause: soon });
    await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'editor', 'helper', 'opencode'], { pause: soon });
    expect(there.kept.get('konnect_hub_helper')!.args).not.toContain('--profile');

    // An earlier konnect that asks keeps no profile for an agent it adds: this machine keeps it.
    await laptop.run(['agent', 'stop', '--on', 'desk', 'helper'], { pause: soon });
    const set = TeamClient.prototype.setAgentProfile;
    let calls = 0;
    const spy = jest.spyOn(TeamClient.prototype, 'setAgentProfile').mockImplementation(async function (this: TeamClient, agent: string, profile: string) {
      // The asker's two tries (before it is added, and after) find no such tool; the next is the desk's.
      if (++calls <= 2) throw new NotYet('an older service');
      return set.call(this, agent, profile);
    });
    try { await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'editor', 'scout', 'claude'], { open: allow, pause: soon }); } finally { spy.mockRestore(); }
    expect(calls).toBe(3);
    expect(there.kept.get('konnect_hub_scout')!.env).toMatchObject({ KONNECT_PROFILE: '' });
    expect(remembered('hub', 'desk', desk.env).find((x) => x.name === 'scout')!.profile).toBeUndefined();

    // Against a service that keeps none, the profile is named to the agent, and to OpenCode's konnect, as it was.
    await laptop.run(['agent', 'stop', '--on', 'desk', 'scout'], { pause: soon });
    await choose('scout', '');
    const none = jest.spyOn(TeamClient.prototype, 'setAgentProfile').mockImplementation(async () => { throw new NotYet('an older service'); });
    try {
      await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'editor', 'scout', 'claude'], { pause: soon });
      expect(there.kept.get('konnect_hub_scout')!.env).toMatchObject({ KONNECT_PROFILE: 'editor' });
      await laptop.run(['agent', 'stop', '--on', 'desk', 'scout'], { pause: soon });
      await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'editor', 'scout', 'opencode'], { pause: soon });
      expect(there.kept.get('konnect_hub_scout')!.args.join(' ')).toContain('--profile editor');
    } finally { none.mockRestore(); }
    // Any other failure to keep it starts nothing, and is said.
    await laptop.run(['agent', 'stop', '--on', 'desk', 'scout'], { pause: soon });
    const broken = jest.spyOn(TeamClient.prototype, 'setAgentProfile').mockImplementation(async (agent: string) => { throw calls++ === 3 ? new Refused(`ann has no agent ${agent}`) : new Error('it broke'); });
    const before = new Set(there.kept.keys());
    try { expect(await fails(laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'editor', 'third', 'claude'], { open: allow, pause: soon }))).toBe('it broke'); } finally { broken.mockRestore(); }
    expect(new Set(there.kept.keys())).toStrictEqual(before);
  } finally { await hosting.end(); }
}, 120_000);

test('an OpenCode agent asked for from another machine is held at ask, with none of its profile\'s leads, by the konnect that runs in front of it; the same profile started here goes by its own', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const laptop = machine(server.url, 'ann-laptop');
  const desk = machine(server.url, 'ann-desk');
  await signIn(laptop, annId, 'hub');
  await signIn(desk, annId, 'hub');
  const allow = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  const there = programs();
  await laptop.run(['profile', 'set', 'researcher', '--instructions', 'Cite sources.', '--permissions', 'all', '--directed-by', 'lead']);
  const err: string[] = [];
  let end: () => void = () => undefined;
  const done = desk.run(['host', 'run', 'desk'], { exec: there.exec, self, pause: soon, waking: (e) => { end = e; }, err: (l) => err.push(l) });
  try {
    await until(async () => /^desk\s+hosting/.test(await laptop.run(['host', 'list'])) && err.length > 0, 'the desk hosts');
    await laptop.run(['host', 'pair', 'desk', /konnect host pair desk (\S+)/.exec(err[0])![1]]);
    await laptop.run(['agent', 'run', '--on', 'desk', '--profile', 'researcher', 'helper', 'opencode'], { open: allow, pause: soon });
  } finally { end(); await done; }

  // What waits in the session, run as the session would run it.
  const kept = there.kept.get('konnect_hub_helper')!;
  const started: { env: Record<string, string> }[] = [];
  const io = { self, start: async (c: { env: Record<string, string> }) => { started.push(c); return 0; }, port: async () => 4999, wakeOpenCode: async () => async () => undefined, openCodeVersion: async () => 1 };
  const env = desk.env as Record<string, string | undefined>;
  const own = { ...env };
  Object.assign(env, kept.env);
  try { await desk.run(kept.args.slice(1), io); } finally { for (const k of Object.keys(env)) if (!(k in own)) delete env[k]; Object.assign(env, own); }
  const given = (i: number) => JSON.parse(started[i].env.OPENCODE_CONFIG_CONTENT) as { permission: Record<string, unknown> };
  expect(given(0).permission).toMatchObject({ edit: 'ask', bash: 'ask', webfetch: 'ask' });
  expect(started[0].env).toMatchObject({ KONNECT_DIRECTED_BY: '' });
  // Typed on the desk itself, the profile's own level and leads.
  await desk.run(['agent', 'run', 'helper', 'opencode'], io);
  expect(given(1).permission).toMatchObject({ edit: 'allow', bash: 'allow' });
  expect(started[1].env).toMatchObject({ KONNECT_DIRECTED_BY: 'lead' });
}, 60_000);
