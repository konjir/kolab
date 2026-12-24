/**
 * What is left of `konnect host`, which let a machine start agents when asked from another
 * (konnect 0.7.0 to 0.16.0). It is gone; a machine that used it may still hold what it wrote:
 *
 *   macOS   ~/Library/LaunchAgents/com.konjir.konnect.host.<team>.<name>.plist
 *   Linux   ~/.config/systemd/user/konnect-host-<team>-<name>.service
 *   both    <konnect's config folder>/hosts/, its pairing codes and the agents it started again
 *
 * `konnect host uninstall` takes all of it out. A unit still loaded runs `konnect host run` with
 * KONNECT_HOST_UNIT set: that takes its files out too and ends well, so it isn't started again.
 */
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { exec } from './cmd-agent.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { configDir } from './teams.js';

type Env = Record<string, string | undefined>;
interface Unit { file: string; unload: [string, string[]] }

const LAUNCHD = /^(com\.konjir\.konnect\.host\.[a-z0-9-]+\.[a-z0-9-]+)\.plist$/;
const SYSTEMD = /^konnect-host-[a-z0-9-]+\.service$/;

/** The units an earlier konnect wrote for this person, and how each is unloaded: exactly the names it gave them. */
function units(platform: string, env: Env): Unit[] {
  const home = env.HOME || homedir();
  const dir = platform === 'darwin' ? join(home, 'Library', 'LaunchAgents') : join(env.XDG_CONFIG_HOME || join(home, '.config'), 'systemd', 'user');
  let files: string[];
  try { files = readdirSync(dir).sort(); } catch { return []; }
  return files.flatMap((f): Unit[] => {
    if (platform === 'darwin') { const m = LAUNCHD.exec(f); return m ? [{ file: join(dir, f), unload: ['launchctl', ['bootout', `gui/${process.getuid?.() ?? 0}/${m[1]}`]] }] : []; }
    return platform === 'linux' && SYSTEMD.test(f) ? [{ file: join(dir, f), unload: ['systemctl', ['--user', 'disable', '--now', f]] }] : [];
  });
}

const kept = (env: Env) => join(configDir(env), 'hosts');

/** What an earlier `konnect host` left on this machine: the files, none when there is nothing. */
export function hostLeft(platform: string, env: Env): string[] {
  return [...units(platform, env).map((u) => u.file), ...(existsSync(kept(env)) ? [kept(env)] : [])];
}

export const GONE = 'konnect host is gone, with --on: an agent is started on the machine it runs on, with konnect agent run --background. To start one at login: man konnect, "STARTING AN AGENT AT LOGIN".';

export async function retiredHost(ctx: Ctx, rest: string[]) {
  const platform = ctx.io.platform ?? process.platform;
  const unit = ctx.env.KONNECT_HOST_UNIT === '1' && rest[0] === 'run';
  if (!unit && rest[0] !== 'uninstall') {
    throw new UsageError(`${GONE}${hostLeft(platform, ctx.env).length ? ' konnect host uninstall takes out what it left on this machine.' : ''}`);
  }
  if (!unit) ctx.personOnly('host uninstall');
  const left = hostLeft(platform, ctx.env);
  const loaded = units(platform, ctx.env);
  // Run by the unit itself, it isn't unloaded: that would end this process before its files are gone.
  const still: string[] = [];
  if (!unit) for (const u of loaded) if ((await exec(ctx)(u.unload[0], u.unload[1], ctx.cwd)).code !== 0) still.push([u.unload[0], ...u.unload[1]].join(' '));
  for (const file of left) rmSync(file, { recursive: true, force: true });
  // systemd's link to one, which unloading takes out too when it works.
  if (platform === 'linux') for (const { file } of loaded) rmSync(join(dirname(file), 'default.target.wants', basename(file)), { force: true });
  if (unit) { ctx.err(`${GONE} This machine no longer starts it at login.`); return; }
  // One that isn't loaded can't be unloaded: only worth a word, as its file is gone and it won't start again.
  if (still.length) ctx.err(`These didn't unload, most likely as they weren't loaded; if one still runs, it is not started again after this machine restarts: ${still.join('; ')}`);
  ctx.print({ removed: left }, () => (left.length ? `Removed what konnect host left on this machine:\n${left.map((f) => `  ${f}`).join('\n')}\nAgents that are running keep running.` : 'konnect host left nothing on this machine.'));
}
