/**
 * A machine that keeps hosting: what `konnect host install` writes so `konnect host run` starts at
 * login, in the folder it was installed from, as the person.
 *
 *   macOS    ~/Library/LaunchAgents/com.konjir.konnect.host.<team>.<name>.plist    a launchd agent
 *   Linux    ~/.config/systemd/user/konnect-host-<team>-<name>.service             a systemd user unit
 *
 * The unit names this konnect by its full path, the folder, the team and the machine's name, and
 * carries the PATH it was installed with (launchd and systemd start with a short one, where tmux
 * and the harnesses often aren't) and where konnect keeps its files when that was set. It holds no
 * login and no pairing code: those stay in konnect's own files, which the command it runs reads.
 *
 * Nothing here is a shell's line. A launchd agent's arguments are an array of strings, written as
 * XML text; a systemd unit's are quoted as systemd reads them, with its own `%` and `$` doubled. A
 * folder or a path holding a control character (a new line among them) is refused, since neither
 * file has a way to say one that can't be misread.
 */
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { printable } from './names.js';
import { checkTeam } from './teams.js';

export type StayKind = 'launchd' | 'systemd';

/** What the unit runs, and where. */
export interface Stay {
  team: string; name: string;
  /** This konnect, by its full path, and what comes before its own words (a script, for one run by node). */
  command: string; args: string[];
  folder: string;
  /** What goes with it: PATH, and where konnect keeps its files and which service it talks to, when set. No secret. */
  env: Record<string, string>;
  /** Where what it says is kept (launchd): a file of the person's own. */
  log: string;
}

/** Set in what the unit runs: konnect host run then knows nobody reads it at a terminal. */
export const UNIT_MARK = 'KONNECT_HOST_UNIT';

/**
 * The PATH a unit carries: the entries of the one it was installed with that are full paths outside
 * the folder it runs in. An empty or relative entry means "wherever it runs", which is the folder
 * agents write in; so would an entry inside that folder be theirs to fill. With nothing left, the
 * system's own.
 */
export function unitPath(path: string | undefined, folder: string): { kept: string; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];
  const base = resolve(folder);
  for (const e of (path ?? '').split(':')) {
    const at = isAbsolute(e) ? resolve(e) : undefined;
    if (at === undefined || at === base || at.startsWith(base.endsWith('/') ? base : `${base}/`)) { if (!dropped.includes(e)) dropped.push(e); continue; }
    if (!kept.includes(e)) kept.push(e);
  }
  return { kept: kept.length ? kept.join(':') : '/usr/local/bin:/usr/bin:/bin', dropped: path === undefined || path === '' ? [] : dropped };
}

/** Which kind this system keeps: undefined for one konnect writes nothing for. */
export const stayKind = (platform: string): StayKind | undefined => (platform === 'darwin' ? 'launchd' : platform === 'linux' ? 'systemd' : undefined);

export const stayLabel = (team: string, name: string) => `com.konjir.konnect.host.${checkTeam(team)}.${hostName(name)}`;
const unitName = (team: string, name: string) => `konnect-host-${checkTeam(team)}-${hostName(name)}.service`;
function hostName(name: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new Error(`${printable(name)} isn't a machine's name`);
  return name;
}

/** The file the unit is kept in. */
export function stayFile(kind: StayKind, team: string, name: string, env: Record<string, string | undefined> = process.env): string {
  const home = env.HOME || homedir();
  return kind === 'launchd'
    ? join(home, 'Library', 'LaunchAgents', `${stayLabel(team, name)}.plist`)
    : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'systemd', 'user', unitName(team, name));
}

/** Whether this machine is installed to keep hosting under the name. */
export function staying(platform: string, team: string, name: string, env: Record<string, string | undefined> = process.env): string | undefined {
  const kind = stayKind(platform);
  if (!kind) return undefined;
  try { const f = stayFile(kind, team, name, env); return existsSync(f) ? f : undefined; } catch { return undefined; }
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;
/** Refuses what neither file can hold safely: a control character, a new line among them, or a path that isn't a full one. */
function checkStay(s: Stay) {
  const path = (what: string, p: string) => {
    if (CONTROL.test(p)) throw new Error(`${what} holds a control character (a new line, or one like it), which the file that starts konnect at login can't hold: konnect host install wrote nothing`);
    if (!isAbsolute(p)) throw new Error(`${what} isn't a full path (${printable(p)}): konnect host install wrote nothing`);
  };
  path('this folder\'s name', s.folder);
  // systemd reads a line's last backslash as "the next line too", and drops the spaces at a line's ends: a folder named so would be read as another.
  if (/\\$/.test(s.folder) || /^\s|\s$/.test(s.folder)) throw new Error('this folder\'s name ends in a backslash, or begins or ends with a space, which the file that starts konnect at login would read as another folder: konnect host install wrote nothing');
  path('the path konnect runs from', s.command);
  path('the path konnect keeps its log at', s.log);
  for (const a of s.args) if (CONTROL.test(a)) throw new Error('the path konnect runs from holds a control character: konnect host install wrote nothing');
  for (const [k, v] of Object.entries(s.env)) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(k) || CONTROL.test(v)) throw new Error(`${printable(k)} holds a control character, so it can't go in the file that starts konnect at login: konnect host install wrote nothing`);
  }
}

/** The words after konnect's own path: this team's `host run`, under the name. */
const words = (s: Stay) => [...s.args, '--team', checkTeam(s.team), 'host', 'run', hostName(s.name)];

const xml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The launchd agent: every string is XML text, and the arguments an array, so nothing is a shell's to read. */
export function launchdPlist(s: Stay): string {
  checkStay(s);
  const str = (t: string) => `<string>${xml(t)}</string>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `  <key>Label</key>${str(stayLabel(s.team, s.name))}`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...[s.command, ...words(s)].map((a) => `    ${str(a)}`),
    '  </array>',
    `  <key>WorkingDirectory</key>${str(s.folder)}`,
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    ...Object.entries(s.env).map(([k, v]) => `    <key>${xml(k)}</key>${str(v)}`),
    '  </dict>',
    '  <key>RunAtLoad</key><true/>',
    // Started again when it fails (no network yet at login), a minute apart; one that ends by itself (another took its name) stays ended.
    '  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>',
    '  <key>ThrottleInterval</key><integer>60</integer>',
    // The agents it started are tmux's or screen's, and outlive it.
    '  <key>AbandonProcessGroup</key><true/>',
    '  <key>ProcessType</key><string>Background</string>',
    `  <key>StandardOutPath</key>${str(s.log)}`,
    `  <key>StandardErrorPath</key>${str(s.log)}`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/** One word as systemd reads a quoted one: its own escapes, and `%` and `$`, which it would otherwise fill in, doubled. */
const quoted = (t: string) => `"${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;

/** The systemd user unit. */
export function systemdUnit(s: Stay): string {
  checkStay(s);
  return [
    '[Unit]',
    `Description=konnect hosts as ${hostName(s.name)} in team ${checkTeam(s.team)}`,
    'After=network-online.target',
    'Wants=network-online.target',
    '',
    '[Service]',
    'Type=simple',
    // A path to the end of the line, read as it is but for systemd's own %.
    `WorkingDirectory=${s.folder.replace(/%/g, '%%')}`,
    ...Object.entries(s.env).map(([k, v]) => `Environment=${quoted(`${k}=${v}`).replace(/\$\$/g, '$')}`),
    `ExecStart=${[s.command, ...words(s)].map(quoted).join(' ')}`,
    // Started again when it fails (no network yet), a minute apart; one that ends by itself stays ended.
    'Restart=on-failure',
    'RestartSec=60',
    // Only konnect itself is ended with the unit: the agents it started are tmux's or screen's, and outlive it.
    'KillMode=process',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

/** Writes the unit in place of any before it, for the person to read and nobody else to write. */
export function writeStay(kind: StayKind, s: Stay, env: Record<string, string | undefined> = process.env): string {
  const text = kind === 'launchd' ? launchdPlist(s) : systemdUnit(s);
  const file = stayFile(kind, s.team, s.name, env);
  mkdirSync(dirname(file), { recursive: true });
  // What it says is kept beside konnect's own files, the person's alone: it shows the pairing code, as konnect host run does.
  if (kind === 'launchd') { mkdirSync(dirname(s.log), { recursive: true, mode: 0o700 }); writeFileSync(s.log, '', { mode: 0o600, flag: 'a' }); chmodSync(s.log, 0o600); }
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, text, { mode: 0o644, flag: 'wx' });
  chmodSync(tmp, 0o644);
  renameSync(tmp, file);
  return file;
}

export function removeStay(kind: StayKind, team: string, name: string, env: Record<string, string | undefined> = process.env): string | undefined {
  const file = stayFile(kind, team, name, env);
  if (!existsSync(file)) return undefined;
  rmSync(file, { force: true });
  return file;
}

/** The programs that load the unit, and those that take it out, each with its arguments: never a shell's line. */
export function stayCommands(kind: StayKind, team: string, name: string, file: string, uid: number): { load: [string, string[]][]; unload: [string, string[]][] } {
  if (kind === 'launchd') {
    const domain = `gui/${uid}`;
    return { load: [['launchctl', ['bootstrap', domain, file]]], unload: [['launchctl', ['bootout', `${domain}/${stayLabel(team, name)}`]]] };
  }
  const unit = unitName(team, name);
  return {
    load: [['systemctl', ['--user', 'daemon-reload']], ['systemctl', ['--user', 'enable', '--now', unit]]],
    unload: [['systemctl', ['--user', 'disable', '--now', unit]]],
  };
}
