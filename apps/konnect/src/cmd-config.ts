/**
 * The commands about what your agents are told and remember (config.ts):
 *
 *   konnect instructions [show|edit|set <text>]      your own, for every agent of yours
 *   konnect instructions history [<version>] | revert <version>
 *   konnect profile list | show <name> | edit <name> | set <name> [options] | remove <name>
 *   konnect profile history <name> [<version>] | revert <name> <version>
 *   konnect memory list | show <note> | edit <note> | remove <note>     --profile <name> for a profile's
 *
 * You keep one copy of them in each team you are in (docs/plans/konnect-agent-config.md), and a
 * command reads and writes the team it uses (--team), whose agents are given them. `edit` opens your
 * editor ($VISUAL, else $EDITOR, else vi) on what is there, and writes what you leave over the
 * version it read: a write over a newer one is refused, as the service says it, and what you wrote
 * is kept in its file. An agent of yours reads and writes the same with its own tools (mcp.ts), but
 * for whom a profile's agent obeys and what it does unasked, which are yours alone to set.
 *
 * Run as an agent (--agent, KONNECT_AGENT), the commands that write are refused to one that carries
 * out any teammate's messages (KONNECT_ACT_FOR=team), as its tools are: a teammate would write its
 * owner's instructions through it. edit, profile remove and the reverts are a person's alone.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLabel, listenList } from './agents.js';
import { Refused, type TeamClient } from './client.js';
import { MAX_INSTRUCTIONS, NOTE, PROFILE, worded, writer, type ConfigVersion, type Profile, type ProfileChanges } from './config.js';
import { MAX_REMINDER } from './reminder.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { helpFor } from './help.js';
import { printable } from './names.js';
import { HARNESSES, HARNESS_NAMES, MAX_PROFILE_MCP, McpProblem, checkMcpServer, checkModels, type Harness, type ProfileMcp, type ProfileModels } from './mcp-check.js';
import { MAX_SCHEDULES, cronLine, dueAt, localZone, scheduleFault, schedulesOf, timeSays, unrunnable, writable, type ProfileSchedule } from './schedule.js';

/** What `--clear` takes, and the field of a profile each clears. */
const CLEARS = ['purpose', 'instructions', 'reminder', 'act-for', 'directed-by', 'wake-on', 'permissions'] as const;

const profileName = (given: string | undefined, usage: string): string => {
  if (given === undefined) throw new UsageError(usage);
  if (!PROFILE.test(given)) throw new UsageError(`${printable(given)} isn't a profile's name: lowercase letters, digits and -, at most 24 characters, as an agent's is, such as researcher`);
  return given;
};
const noteName = (given: string | undefined, usage: string): string => {
  if (given === undefined) throw new UsageError(usage);
  if (!NOTE.test(given)) throw new UsageError(`${printable(given)} isn't a note's name: lowercase letters, digits and -, at most 40 characters, such as deploys`);
  return given;
};
/** Refuses a command that writes, run as an agent that carries out any teammate's messages: it has no tool that writes either (mcp.ts). */
function agentWrites(ctx: Ctx, command: string) {
  if (ctx.as.kind === 'agent' && ctx.env.KONNECT_ACT_FOR === 'team') {
    throw new Refused(`konnect ${command} writes, and this command line is acting as agent ${ctx.as.label}, which carries out any teammate's messages (KONNECT_ACT_FOR=team): such an agent writes no instructions, profiles or memory, so that no teammate writes them through it`);
  }
}

const none = (rest: string[], at: string) => { if (rest.length) throw new UsageError(`${at}: unknown ${printable(rest.join(' '))}`); };

/** Refuses --here, which named a layer of yours for the team: there is one copy now (docs/plans/konnect-agent-config.md, 5). */
const noHere = (ctx: Ctx) => { if (ctx.args.here) throw new UsageError('--here is gone: there is one copy now, this team\'s, which every command reads and writes (--team names another)'); };

/** One session for a command, as whoever it acts as; the service's refusals said with konnect's own commands. */
async function withClient<T>(ctx: Ctx, fn: (c: TeamClient) => Promise<T>): Promise<T> {
  const client = await ctx.open();
  try { return await fn(client); } catch (e) {
    throw e instanceof Refused ? new Refused(worded(e.message, 'person')) : e;
  } finally { await client.close(); }
}

async function readStdin(): Promise<string> {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

/**
 * `before` as the person leaves it in their editor. The file is in a folder of its own that only
 * they can read; `drop` removes it, once what they wrote is written to the service or was no change.
 */
async function edited(ctx: Ctx, command: string, name: string, before: string): Promise<{ text: string; file: string; drop: () => void }> {
  ctx.personOnly(command);
  if (ctx.io.edit === undefined && !process.stdin.isTTY) throw new UsageError(`konnect ${command} opens your editor, and this isn't run from a terminal: write it with set, or from a terminal`);
  const dir = mkdtempSync(join(tmpdir(), 'konnect-edit-'));
  const file = join(dir, `${name}.md`);
  const drop = () => rmSync(dir, { recursive: true, force: true });
  writeFileSync(file, before ? `${before}\n` : '', { mode: 0o600 });
  const editor = ctx.env.VISUAL || ctx.env.EDITOR || 'vi';
  // The editor's own words may hold arguments (code -w), so a shell reads them; the file is never part of them.
  const run = ctx.io.edit ?? ((f: string) => new Promise<number>((resolve) => {
    const child = spawn('sh', ['-c', `${editor} "$1"`, 'konnect', f], { stdio: 'inherit', env: ctx.env as NodeJS.ProcessEnv });
    child.on('error', () => resolve(-1));
    child.on('exit', (code) => resolve(code ?? 1));
  }));
  const code = await run(file);
  if (code !== 0) { drop(); throw new Error(`your editor (${printable(editor)}) ${code === -1 ? 'couldn\'t be started' : `exited with ${code}`}: nothing was written. VISUAL or EDITOR names another`); }
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { drop(); throw new Error('your editor left no file: nothing was written'); }
  return { text: text.replace(/\s+$/, ''), file, drop };
}

/** Writes what was edited, keeping its file when the service refuses it: the person's words are never lost to a stale read. */
async function writeEdited<T>(ctx: Ctx, e: { file: string; drop: () => void }, write: () => Promise<T>): Promise<T> {
  let r: T;
  try { r = await write(); } catch (err) {
    ctx.err(`Nothing was written. What you wrote is kept in ${e.file}`);
    throw err;
  }
  e.drop();
  return r;
}

const tooLong = (text: string, what: string) => { if (text.length > MAX_INSTRUCTIONS) throw new UsageError(`${what} are ${text.length.toLocaleString('en-US')} characters, and at most ${MAX_INSTRUCTIONS.toLocaleString('en-US')} are kept: shorten them, or move what an agent only sometimes needs into memory`); };

/**
 * Copies the person's instructions, or profile `name`, from team --from into the team the command
 * uses (docs/plans/konnect-agent-config.md, 7): a person's alone, never memory, never over what is here.
 */
async function copyFrom(ctx: Ctx, command: string, name?: string) {
  ctx.personOnly(command);
  const from = ctx.args.from;
  const usage = `konnect ${command === 'profile copy' ? 'profile copy <name>' : 'instructions copy'} --from <team>`;
  if (from === undefined) throw new UsageError(`${usage}: name the team to copy from`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(from)) throw new UsageError(`${usage}: ${printable(from)} isn't a team's name`);
  const r = await withClient(ctx, async (c) => ({ ...await c.copyAgentConfig(from, name), team: c.team }));
  const what = name ? `profile ${name}` : 'your instructions';
  const p = r.profile;
  // Channels and agents are copied as written: the person is told of any a copied profile names, to check them here.
  const names = name ? [...p.wake_on.map((ch) => `#${printable(ch)}`), ...p.directed_by.map(printable)] : [];
  ctx.print({ copied_from: r.copied_from, ...(name ? { profile: p } : { instructions: { text: p.instructions, version: p.version } }) }, () => [
    `Copied ${what} from ${r.copied_from} into ${r.team}, as version ${p.version}. The two change apart from here on.`,
    ...(names.length ? [`It names ${names.join(', ')} as written in ${r.copied_from}: konnect profile show ${name} shows them, and konnect agent run says any channel ${r.team} doesn't have.`] : []),
  ].join('\n'));
}

export async function instructions(ctx: Ctx, rest: string[]) {
  const [verb = 'show', ...more] = rest;
  noHere(ctx);
  if (!['show', 'edit', 'set', 'history', 'revert', 'copy'].includes(verb)) throw new UsageError(`konnect instructions has no ${printable(verb)}: it is show, edit, set, history, revert or copy`);
  if (verb === 'copy') {
    none(more, 'konnect instructions copy --from <team>');
    await copyFrom(ctx, 'instructions copy');
    return;
  }
  if (verb === 'show' || verb === 'edit') none(more, `konnect instructions ${verb}`);
  if (verb === 'history' || verb === 'revert') {
    none(more.slice(1), `konnect instructions ${verb} ${verb === 'revert' ? '<version>' : '[<version>]'}`);
    // The service words these for a profile: say them of the person's own instructions.
    const own = async <T>(run: () => Promise<T>): Promise<T> => {
      try { return await run(); } catch (e) {
        if (e instanceof Error) e.message = e.message.replace(/konnect profile history lists them/, 'konnect instructions history lists them').replace(/^.* has written no instructions of their own yet.*$/, 'You have written no instructions yet, so there is no version of them: konnect instructions edit writes them.');
        throw e;
      }
    };
    const n = Number(more[0]);
    if (more[0] !== undefined ? !Number.isInteger(n) || n < 1 : verb === 'revert') throw new UsageError(`konnect instructions ${verb} <version>: ${verb === 'revert' ? 'say which version to put back' : 'the version is a number'}, as konnect instructions history lists them`);
    if (verb === 'revert') {
      ctx.personOnly('instructions revert');
      const r = await own(() => withClient(ctx, (c) => c.revertProfile('', n)));
      ctx.print({ instructions: { text: r.profile.instructions, version: r.profile.version }, reverted_from: n }, () => `Put version ${n} of your instructions back, as version ${r.profile.version}.`);
      return;
    }
    const one = more[0] === undefined ? undefined : n;
    const { versions, owner } = await own(() => withClient(ctx, async (c) => ({ versions: await c.configVersions('', one), owner: c.me.owner ?? c.me.actor })));
    ctx.print(versions, () => {
      if (!versions.length) return 'Your instructions have no versions kept.';
      if (one === undefined) return versions.map((v) => versionLine(v, owner)).join('\n');
      const text = (versions[0].content as { instructions?: string } | undefined)?.instructions ?? '';
      return [versionLine(versions[0], owner).trimStart(), '', text.trim() ? printable(text) : '(no instructions)'].join('\n');
    });
    return;
  }
  const wrote = (r: { profile: Profile; changed: boolean }, team: string) => ctx.print({ instructions: { text: r.profile.instructions, version: r.profile.version }, changed: r.changed }, () => (r.changed
    ? `Your instructions in ${team} are written (version ${r.profile.version}). Every agent of yours there reads them as it starts, and one that is running is told they changed.`
    : `Your instructions in ${team} say that already: nothing was written.`));

  if (verb === 'show') {
    const { config, team } = await withClient(ctx, async (c) => ({ config: await c.agentConfig(), team: c.team }));
    const shown = config.instructions;
    // The team's guidance, which every agent there is told before these: shown, never written from here.
    const guidance = config.guidance?.text.trim() ? config.guidance : undefined;
    const yours = shown.text.trim() ? printable(shown.text)
      : `You have no instructions in ${team} yet. konnect instructions edit writes them: every agent of yours there reads them as it starts.`;
    // As data, once it has been written: a team with none prints what it did before there was any.
    ctx.print({ instructions: shown, ...(config.guidance?.version ? { guidance: config.guidance } : {}) }, () => (guidance ? [
      `The guidance of ${team} (version ${guidance.version}${guidance.set_by ? `, set by @${printable(guidance.set_by)}` : ''}), which every agent in ${team} is told before your instructions. Its owner changes it in konnect's app:`,
      '', printable(guidance.text.trim()), '',
      ...(shown.text.trim() ? ['Your instructions:', ''] : []), yours,
    ].join('\n') : yours));
    return;
  }
  if (verb === 'set') {
    agentWrites(ctx, 'instructions set');
    let text = more.join(' ');
    if (!more.length) {
      if (!ctx.io.stdin && process.stdin.isTTY) ctx.err('Type your instructions, then press Ctrl-D on a line of its own.');
      text = await (ctx.io.stdin ?? readStdin)();
      // Nothing on standard input is a pipe that gave nothing, never a wish to have none: emptying them is said in so many words.
      if (!text.trim()) throw new UsageError('konnect instructions set was given no text, on the command line or on standard input, so nothing was written. To have no instructions: konnect instructions set \'\'');
    }
    text = text.replace(/\s+$/, '');
    tooLong(text, 'your instructions');
    const r = await withClient(ctx, async (c) => ({ r: await c.setProfile('', { instructions: text }, (await c.agentConfig()).instructions.version), team: c.team }));
    wrote(r.r, r.team);
    return;
  }
  // edit
  ctx.personOnly('instructions edit');
  const { before, team } = await withClient(ctx, async (c) => ({ before: (await c.agentConfig()).instructions, team: c.team }));
  const e = await edited(ctx, 'instructions edit', 'instructions', before.text.replace(/\s+$/, ''));
  if (e.text === before.text.replace(/\s+$/, '')) { e.drop(); ctx.print({ instructions: before, changed: false }, () => 'Nothing changed: nothing was written.'); return; }
  wrote(await writeEdited(ctx, e, () => withClient(ctx, (c) => c.setProfile('', { instructions: e.text }, before.version))), team);
}

/** A profile whole, or a refusal that says there is none. */
async function profileOf(c: TeamClient, name: string): Promise<{ profile: Profile; notes: number; owner: string }> {
  const config = await c.agentConfig(name);
  if (!config.profile) throw new Refused(`you have no profile ${name} in ${c.team}: konnect profile list shows yours there, and konnect profile set ${name} --instructions <text> makes one`);
  return { profile: config.profile, notes: config.notes.filter((n) => n.profile === name).length, owner: config.owner };
}

/** Whose messages a profile's agent carries out: the person's, unless it says. Its leads count with the person's own alone. */
const workFrom = (p: Pick<Profile, 'act_for' | 'directed_by'>): string => (p.act_for === 'team' ? 'anyone in the team' : p.act_for === 'nobody' ? 'nobody'
  : `you${p.directed_by.length ? `, and your agent${p.directed_by.length === 1 ? '' : 's'} ${p.directed_by.map(printable).join(', ')}` : ''}`);

/** A profile's settings, by the names konnect's app gives them (SETTINGS, its agent-config.ts). */
const settings = (p: Omit<Profile, 'instructions'>): string[] => [
    `  purpose           ${p.purpose.trim() ? printable(p.purpose) : '(none)'}`,
    ...(p.reminder?.trim() ? p.reminder.trim().split('\n').map((l, i) => `  ${i ? '        ' : 'reminder'}          ${printable(l)}`) : []),
    `  takes work from   ${workFrom(p)}`,
    `  permissions       ${p.permissions ? printable(String(p.permissions.level)) : 'ask (none set)'}`,
    `  woken by          ${['mentions', 'direct messages', ...p.wake_on.map((c) => `#${printable(c)}`)].join(', ')}`,
    ...(p.models && Object.keys(p.models).length ? [`  model             ${HARNESSES.filter((h) => p.models![h]).map((h) => `${HARNESS_NAMES[h]} ${printable(p.models![h]!)}`).join(', ')}`] : []),
    ...(p.mcp?.length ? [`  mcp servers       ${p.mcp.map((m) => `${printable(m.name)}${m.unasked ? ' (unasked)' : ''}`).join(', ')}: konnect profile mcp list ${p.name}`] : []),
];

/** A server as konnect profile mcp list shows it: secrets are names, so every value is shown. */
const serverLines = (m: ProfileMcp): string[] => [
  `${printable(m.name)}  ${m.url !== undefined ? printable(m.url) : printable([m.command, ...(m.args ?? [])].join(' '))}${m.unasked ? '  (its tools unasked)' : ''}`,
  ...Object.entries(m.headers ?? {}).map(([k, v]) => `  header    ${printable(k)}: ${printable(v)}`),
  ...Object.entries(m.env ?? {}).map(([k, v]) => `  env       ${printable(k)}=${printable(v)}`),
];

/** `--model <harness>=<name>`, each: the models it sets, and '' for one it clears. */
function modelsGiven(given: string[] | undefined): Partial<Record<Harness, string>> | undefined {
  if (!given?.length) return undefined;
  const out: Partial<Record<Harness, string>> = {};
  for (const g of given) {
    const at = g.indexOf('=');
    const h = at < 0 ? g : g.slice(0, at);
    if (at < 0 || !(HARNESSES as readonly string[]).includes(h)) throw new UsageError(`--model is <harness>=<model>, the harness one of ${HARNESSES.join(', ')}, such as claude=claude-sonnet-5-5; <harness>= clears it (${printable(g)} isn't one)`);
    out[h as Harness] = g.slice(at + 1);
  }
  try { checkModels(out); } catch (e) { if (e instanceof McpProblem) throw new UsageError(`--model: ${e.message}`); throw e; }
  return out;
}

/** A profile's models with `--model`'s applied: '' clears one. */
const withModels = (was: ProfileModels | undefined, given: Partial<Record<Harness, string>>): ProfileModels =>
  Object.fromEntries(Object.entries({ ...(was ?? {}), ...given }).filter(([, v]) => !!v)) as ProfileModels;

/** What `konnect profile set`'s options change in a profile: only what was given. */
function changesOf(ctx: Ctx, text: string | undefined): ProfileChanges {
  const a = ctx.args;
  const clear = new Set(a.clear ?? []);
  for (const c of clear) if (!(CLEARS as readonly string[]).includes(c)) throw new UsageError(`--clear is one of ${CLEARS.join(', ')} (${printable(c)} isn't one)`);
  const both = (cleared: string, given: boolean, option: string) => { if (clear.has(cleared) && given) throw new UsageError(`--clear ${cleared} and ${option} can't both be given`); };
  both('purpose', a.purpose !== undefined, '--purpose');
  both('instructions', text !== undefined, '--instructions');
  both('reminder', a.reminder !== undefined, '--reminder');
  both('act-for', a.actFor !== undefined, '--act-for');
  both('directed-by', a.directedBy !== undefined, '--directed-by');
  both('wake-on', a.wakeOn.length > 0, '--wake-on');
  both('permissions', a.permissions !== undefined, '--permissions');
  let wake: string[] | undefined;
  try { wake = a.wakeOn.length ? listenList(a.wakeOn.join(',')) : undefined; } catch { throw new UsageError('--wake-on names a channel, such as --wake-on deploys'); }
  const leads = a.directedBy?.map((w) => { try { return checkLabel(w); } catch { throw new UsageError(`--directed-by names an agent of yours by its name alone, such as lead (${printable(w)} isn't one)`); } });
  if (text !== undefined) tooLong(text, 'a profile\'s instructions');
  if (a.reminder !== undefined && [...a.reminder.trim()].length > MAX_REMINDER) throw new UsageError(`a profile's reminder is at most ${MAX_REMINDER} characters (this is ${[...a.reminder.trim()].length}): its agent reads it at every wake, so keep to the rules that matter most`);
  return {
    ...(clear.has('purpose') ? { purpose: '' } : a.purpose !== undefined ? { purpose: a.purpose.trim() } : {}),
    ...(clear.has('instructions') ? { instructions: '' } : text !== undefined ? { instructions: text } : {}),
    ...(clear.has('reminder') ? { reminder: '' } : a.reminder !== undefined ? { reminder: a.reminder.trim() } : {}),
    ...(clear.has('act-for') ? { act_for: null } : a.actFor !== undefined ? { act_for: a.actFor } : {}),
    ...(clear.has('directed-by') ? { directed_by: [] } : leads ? { directed_by: [...new Set(leads)] } : {}),
    ...(clear.has('wake-on') ? { wake_on: [] } : wake ? { wake_on: wake } : {}),
    ...(clear.has('permissions') ? { permissions: null } : a.permissions !== undefined ? { permissions: { level: a.permissions } } : {}),
  };
}

const versionLine = (v: ConfigVersion, owner: string) => `${String(v.version).padStart(4)}  ${v.written_at}  ${printable(writer(owner, v.written_by))}${v.by_agent ? ' (your agent)' : ''}${v.removed ? '  removed it' : ''}${v.reverted_from !== undefined ? `  put version ${v.reverted_from} back` : ''}`;

/**
 * `konnect profile schedule list|set|remove <profile> [<schedule>]`: a profile's schedules
 * (schedule.ts). Each is a time and words; it fires in the konnect of an agent that runs with the
 * profile, as a turn of its own.
 */
async function schedule(ctx: Ctx, rest: string[]) {
  const [verb = 'list', given, named, ...more] = rest;
  if (!['list', 'set', 'remove'].includes(verb)) throw new UsageError(`konnect profile schedule has no ${printable(verb)}: it is list, set or remove`);
  const usage = `konnect profile schedule ${verb} <profile>${verb === 'list' ? '' : ' <schedule>'}`;
  const name = profileName(given, `${usage}: name the profile, such as researcher`);
  const a = ctx.args;
  noHere(ctx);
  const read = async (c: TeamClient) => {
    const { profile: p } = await profileOf(c, name);
    const list = schedulesOf(p);
    if (!list) throw new Refused('konnect\'s service keeps no schedules yet: it is older than this konnect');
    return { p, list, all: writable(p), cant: unrunnable(p), version: p.version };
  };
  // When each is next due for an agent that runs from now on: counted from now, and from its last run.
  const next = (s: ProfileSchedule, now: number) => (s.while_idle ? undefined : dueAt(s, { since: now, fired: {} }));

  if (verb === 'list') {
    none([named, ...more].filter((w) => w !== undefined), usage);
    const { list, cant } = await withClient(ctx, read);
    // One this konnect can't run doesn't fire in an agent started here, and is shown as that, never left out.
    const cantLines = cant.map((u) => [`${printable(u.name)}  kept, but this konnect can't run it`, `  why       ${printable(u.why)}`].join('\n'));
    const now = (ctx.io.now ?? Date.now)();
    ctx.print([...list.map((s) => ({ ...s, ...(next(s, now) !== undefined ? { next: new Date(next(s, now)!).toISOString() } : {}) })), ...cant.map((u) => ({ name: u.name, cannot_run: u.why }))], () => {
      if (!list.length && !cant.length) return `Profile ${name} has no schedules. Set one with: konnect profile schedule set ${name} <schedule> --every 1h --words <what to do>`;
      return [...list.map((s) => [
        `${s.name}  ${timeSays(s)}`,
        `  next      ${s.while_idle ? 'once its agent has been idle that long' : next(s, now) !== undefined ? new Date(next(s, now)!).toISOString() : 'never'}`,
        `  last ran  ${s.last_run ?? 'not yet'}`,
        `  ${printable(s.words.trim())}`,
      ].join('\n')), ...cantLines].join('\n');
    });
    return;
  }

  if (named === undefined || !NOTE.test(named)) throw new UsageError(`${usage}: name the schedule in lowercase letters, digits and hyphens, such as morning-ci`);
  none(more, usage);
  agentWrites(ctx, `profile schedule ${verb}`);

  if (verb === 'remove') {
    const r = await withClient(ctx, async (c) => {
      const { all, version } = await read(c);
      if (!all.some((s) => s.name === named)) return undefined;
      return await c.setProfile(name, { schedules: all.filter((s) => s.name !== named) }, version);
    });
    if (!r) throw new Refused(`profile ${name} has no schedule ${named}: konnect profile schedule list ${name} shows its schedules`);
    ctx.print({ removed: true, profile: name, version: r.profile.version }, () => `Removed the schedule ${named} from profile ${name} (version ${r.profile.version}).`);
    return;
  }

  // set
  if ((a.cron === undefined) === (a.every === undefined)) throw new UsageError(`${usage}: give its time one way: --cron '<five fields>' [--tz <zone>], or --every <duration> [--while-idle]`);
  if (a.scheduleWords === undefined) throw new UsageError(`${usage}: --words <text> says what the agent is to do when it fires`);
  if (a.cron !== undefined && a.whileIdle) throw new UsageError('--while-idle goes with --every, not with --cron');
  if (a.every !== undefined && a.tz !== undefined) throw new UsageError('--tz goes with --cron, not with --every');
  const set: ProfileSchedule = { name: named, ...(a.cron !== undefined ? { cron: cronLine(a.cron), tz: a.tz ?? localZone() } : { every: a.every, ...(a.whileIdle ? { while_idle: true } : {}) }), words: a.scheduleWords.replace(/\r\n?/g, '\n').trim() };
  const fault = scheduleFault(set);
  if (fault) throw new UsageError(`${usage}: ${fault}`);
  const r = await withClient(ctx, async (c) => {
    const { all: list, version } = await read(c);
    const there = list.some((s) => s.name === named);
    if (!there && list.length >= MAX_SCHEDULES) throw new Refused(`profile ${name} has ${list.length} schedules, the most one keeps (${MAX_SCHEDULES}): remove one first with konnect profile schedule remove ${name} <schedule>`);
    return { ...await c.setProfile(name, { schedules: [...list.filter((s) => s.name !== named), set] }, version), there };
  });
  ctx.print({ profile: name, schedule: set, version: r.profile.version }, () => [
    `The schedule ${named} is ${r.there ? 'written over' : 'set'} in profile ${name} (version ${r.profile.version}): ${timeSays(set)}.`,
    'It fires in an agent that runs with the profile, as a turn of its own, which your model is paid for each time. While no such agent runs nothing fires, and what was missed is not made up.',
  ].join('\n'));
}

/**
 * `konnect profile mcp list|set|remove <profile> [<server>]`: a profile's MCP servers
 * (docs/plans/konnect-agent-config.md, 10.1), which its agent has beside konnect's own. A secret is
 * named, as ${NAME}, never kept: each machine supplies it. Written by the person alone.
 */
async function mcpServers(ctx: Ctx, rest: string[]) {
  const [verb = 'list', given, named, ...more] = rest;
  if (!['list', 'set', 'remove'].includes(verb)) throw new UsageError(`konnect profile mcp has no ${printable(verb)}: it is list, set or remove`);
  const usage = `konnect profile mcp ${verb} <profile>${verb === 'list' ? '' : ' <server>'}`;
  const name = profileName(given, `${usage}: name the profile, such as researcher`);
  const a = ctx.args;
  noHere(ctx);
  const read = async (c: TeamClient) => {
    const { profile: p } = await profileOf(c, name);
    if (p.mcp === undefined) throw new Refused('konnect\'s service keeps no MCP servers yet: it is older than this konnect');
    return { list: p.mcp, version: p.version };
  };

  if (verb === 'list') {
    none([named, ...more].filter((w) => w !== undefined), usage);
    const { list } = await withClient(ctx, read);
    ctx.print(list, () => (list.length
      ? list.flatMap(serverLines).join('\n')
      : `Profile ${name} has no MCP servers. Add one with: konnect profile mcp set ${name} <server> --url <url>, or --command <program>`));
    return;
  }

  if (named === undefined) throw new UsageError(`${usage}: name the server in lowercase letters, digits and hyphens, such as github`);
  none(more, usage);
  ctx.personOnly(`profile mcp ${verb}`);

  if (verb === 'remove') {
    const r = await withClient(ctx, async (c) => {
      const { list, version } = await read(c);
      if (!list.some((m) => m.name === named)) return undefined;
      return await c.setProfile(name, { mcp: list.filter((m) => m.name !== named) }, version);
    });
    if (!r) throw new Refused(`profile ${name} has no MCP server ${printable(named)}: konnect profile mcp list ${name} shows its servers`);
    ctx.print({ removed: true, profile: name, version: r.profile.version }, () => `Removed the MCP server ${named} from profile ${name} (version ${r.profile.version}). An agent that runs with it goes without it from its next start.`);
    return;
  }

  // set: the server whole, checked here as the service checks it, so a mistake is said before anything is read.
  if ((a.mcpUrl === undefined) === (a.command === undefined)) throw new UsageError(`${usage}: give one of --url <url> (with --header 'Name: value'), or --command <program> (with --arg and --env NAME=value)`);
  const pairs = (list: string[] | undefined, sep: string, option: string, example: string): Record<string, string> | undefined => {
    if (!list?.length) return undefined;
    const out: Record<string, string> = {};
    for (const x of list) {
      const at = x.indexOf(sep);
      if (at < 1) throw new UsageError(`${option} is ${example} (${printable(x)} isn't one)`);
      out[x.slice(0, at).trim()] = x.slice(at + sep.length).trim();
    }
    return out;
  };
  const headers = pairs(a.headers, ':', '--header', '\'Name: value\', such as \'Authorization: Bearer ${GITHUB_TOKEN}\'');
  const env = pairs(a.env, '=', '--env', 'NAME=value, such as GITHUB_TOKEN=${GITHUB_TOKEN}');
  let set: ProfileMcp;
  try {
    set = checkMcpServer({ name: named, ...(a.mcpUrl !== undefined ? { url: a.mcpUrl } : { command: a.command }), ...(headers ? { headers } : {}), ...(a.mcpArgs ? { args: a.mcpArgs } : {}), ...(env ? { env } : {}), unasked: !!a.unasked });
  } catch (e) { if (e instanceof McpProblem) throw new UsageError(`${usage}: ${e.message}`); throw e; }
  const r = await withClient(ctx, async (c) => {
    const { list, version } = await read(c);
    const there = list.some((m) => m.name === named);
    if (!there && list.length >= MAX_PROFILE_MCP) throw new Refused(`profile ${name} has ${list.length} MCP servers, the most one keeps (${MAX_PROFILE_MCP}): remove one first with konnect profile mcp remove ${name} <server>`);
    return { ...await c.setProfile(name, { mcp: [...list.filter((m) => m.name !== named), set] }, version), there };
  });
  const plainSecret = [...Object.entries(set.headers ?? {}), ...Object.entries(set.env ?? {})].some(([k, v]) => !v.includes('${') && /token|key|secret|password|authorization/i.test(k));
  ctx.print({ profile: name, server: set, version: r.profile.version }, () => [
    `The MCP server ${named} is ${r.there ? 'written over' : 'set'} in profile ${name} (version ${r.profile.version}). An agent that runs with it has it from its next start${set.unasked ? ', and uses its tools without asking' : ''}.`,
    ...(plainSecret ? ['A value that looks like a secret is kept as written, in every version of the profile: name a variable instead, as ${GITHUB_TOKEN}, and set it on each machine.'] : []),
  ].join('\n'));
}

export async function profile(ctx: Ctx, verb: string | undefined, rest: string[]) {
  if (verb === undefined) throw new UsageError(helpFor(['profile']));
  if (verb === 'schedule') { await schedule(ctx, rest); return; }
  if (verb === 'mcp') { await mcpServers(ctx, rest); return; }
  if (!['list', 'show', 'edit', 'set', 'remove', 'history', 'revert', 'copy'].includes(verb)) throw new UsageError(`konnect profile has no ${printable(verb)}: it is list, show, edit, set, remove, history, revert, copy, schedule or mcp`);

  noHere(ctx);
  if (verb === 'list') {
    none(rest, 'konnect profile list');
    const { profiles, team } = await withClient(ctx, async (c) => ({ profiles: await c.profiles(), team: c.team }));
    ctx.print(profiles, () => {
      if (!profiles.length) return `You have no profiles in ${team}. Make one with: konnect profile set <name> --purpose <what it is for> --instructions <text>`;
      const width = Math.max(...profiles.map((p) => p.name.length)) + 3;
      return profiles.map((p) => `${p.name.padEnd(width)}${[
        ...(p.purpose.trim() ? [printable(p.purpose)] : []),
        ...(p.act_for ? [`takes work from ${workFrom(p)}`] : []),
        ...(p.wake_on.length ? [`woken by ${p.wake_on.map((c) => `#${printable(c)}`).join(', ')}`] : []),
        `${p.instructions_chars ? `${p.instructions_chars.toLocaleString('en-US')} characters of instructions` : 'no instructions'}`,
        ...(p.notes ? [`${p.notes} note${p.notes === 1 ? '' : 's'}`] : []),
      ].join('; ')}`).join('\n');
    });
    return;
  }

  const name = profileName(rest[0], `konnect profile ${verb} <name>${verb === 'revert' ? ' <version>' : ''}: name the profile, such as researcher`);
  const versionGiven = (word: string | undefined, usage: string): number => {
    const n = Number(word);
    if (word === undefined || !Number.isInteger(n) || n < 1) throw new UsageError(usage);
    return n;
  };

  if (verb === 'show') {
    none(rest.slice(1), 'konnect profile show <name>');
    const { profile: p, notes, owner, team } = await withClient(ctx, async (c) => ({ ...await profileOf(c, name), team: c.team }));
    ctx.print({ profile: p, notes }, () => [
      `Profile ${p.name} in ${team} (version ${p.version}, written by ${printable(writer(owner, p.updated_by))} at ${p.updated_at})`,
      ...settings(p),
      `  notes             ${notes}`,
      ...(schedulesOf(p)?.length ? [`  schedules         ${schedulesOf(p)!.map((x) => `${x.name} (${timeSays(x)})`).join(', ')}: konnect profile schedule list ${p.name}`] : []),
      '',
      p.instructions.trim() ? printable(p.instructions) : '(no instructions)',
    ].join('\n'));
    return;
  }

  if (verb === 'set') {
    none(rest.slice(1), 'konnect profile set <name> [options]');
    const a = ctx.args;
    agentWrites(ctx, 'profile set');
    if (a.instructions !== undefined && a.instructionsFile !== undefined) throw new UsageError('--instructions and --instructions-file can\'t both be given');
    // Checked before anything is read: a wrong command line does nothing.
    changesOf(ctx, a.instructions);
    const models = modelsGiven(a.models);
    // A model is what the work costs: its person's alone to choose, as the service holds.
    if (models) ctx.personOnly('profile set --model');
    let text = a.instructions;
    if (a.instructionsFile === '-') text = await (ctx.io.stdin ?? readStdin)();
    else if (a.instructionsFile !== undefined) { try { text = readFileSync(a.instructionsFile, 'utf8'); } catch { throw new UsageError(`konnect couldn't read the --instructions-file ${printable(a.instructionsFile)}`); } }
    const changes = changesOf(ctx, text?.replace(/\s+$/, ''));
    if (!Object.keys(changes).length && !models) throw new UsageError(`konnect profile set ${name}: say what to set: --purpose, --instructions (or --instructions-file), --reminder, --act-for, --directed-by, --wake-on, --permissions, --model, or --clear <setting>`);
    const r = await withClient(ctx, async (c) => {
      const there = (await c.agentConfig(name)).profile;
      if (changes.reminder !== undefined && there && there.reminder === undefined) throw new Refused('konnect\'s service keeps no reminders yet: it is older than this konnect');
      if (models && there && there.models === undefined) throw new Refused('konnect\'s service keeps no models yet: it is older than this konnect');
      return { ...await c.setProfile(name, { ...changes, ...(models ? { models: withModels(there?.models, models) } : {}) }, there?.version), made: !there, team: c.team };
    });
    const where = ` in ${r.team}`;
    ctx.print({ profile: r.profile, changed: r.changed, made: r.made }, () => [
      r.made ? `Made profile ${name}${where} (version ${r.profile.version}). An agent runs with it once you choose it for the agent: with --profile ${name} on konnect agent run, or on the agent's page in konnect's app.`
        : r.changed ? `Profile ${name}${where} is written (version ${r.profile.version}). An agent that is running with it is told it changed.` : `Profile ${name} says that already: nothing was written.`,
      ...(changes.permissions ? ['Its permissions are the level an agent konnect agent run starts with it is held to.'] : []),
    ].join('\n'));
    return;
  }

  if (verb === 'edit') {
    none(rest.slice(1), 'konnect profile edit <name>');
    ctx.personOnly('profile edit');
    const { there, team } = await withClient(ctx, async (c) => ({ there: (await c.agentConfig(name)).profile, team: c.team }));
    const before = (there?.instructions ?? '').replace(/\s+$/, '');
    const e = await edited(ctx, `profile edit ${name}`, name, before);
    if (e.text === before && there) { e.drop(); ctx.print({ profile: there, changed: false }, () => 'Nothing changed: nothing was written.'); return; }
    // A new profile left empty in the editor is one the person thought better of: none is made.
    if (!there && !e.text) { e.drop(); ctx.print({ profile: null, changed: false, made: false }, () => `Nothing was written, so profile ${name} wasn't made.`); return; }
    if (e.text.length > MAX_INSTRUCTIONS) ctx.err(`What you wrote is kept in ${e.file}`);
    tooLong(e.text, 'a profile\'s instructions');
    const r = await writeEdited(ctx, e, () => withClient(ctx, (c) => c.setProfile(name, { instructions: e.text }, there?.version)));
    ctx.print({ profile: r.profile, changed: r.changed, made: !there }, () => (there
      ? `Profile ${name}'s instructions are written (version ${r.profile.version}). An agent that is running with it is told they changed.`
      : `Made profile ${name} in ${team} (version ${r.profile.version}). An agent runs with it once you choose it for the agent: with --profile ${name} on konnect agent run, or on the agent's page in konnect's app.`));
    return;
  }

  if (verb === 'copy') {
    none(rest.slice(1), 'konnect profile copy <name> --from <team>');
    await copyFrom(ctx, 'profile copy', name);
    return;
  }

  if (verb === 'remove') {
    none(rest.slice(1), 'konnect profile remove <name>');
    ctx.personOnly('profile remove');
    const r = await withClient(ctx, async (c) => ({ ...await c.removeProfile(name), team: c.team }));
    if (!r.removed) throw new Refused(`you have no profile ${name} in ${r.team}: konnect profile list shows yours there`);
    ctx.print({ profile: name, removed: true }, () => `Removed profile ${name} from ${r.team}, and its notes. They are kept 30 days: konnect profile history ${name} lists its versions, and konnect profile revert ${name} <version> puts one back.`);
    return;
  }

  if (verb === 'history') {
    none(rest.slice(2), 'konnect profile history <name> [<version>]');
    const one = rest[1] === undefined ? undefined : versionGiven(rest[1], `konnect profile history ${name} <version>: the version is a number, as konnect profile history ${name} lists them`);
    const { versions, owner } = await withClient(ctx, async (c) => ({ versions: await c.configVersions(name, one), owner: c.me.owner ?? c.me.actor }));
    ctx.print(versions, () => {
      if (!versions.length) return `Profile ${name} has no versions kept.`;
      if (one === undefined) return versions.map((v) => versionLine(v, owner)).join('\n');
      const v = versions[0];
      const held = (v.content ?? {}) as Partial<Profile>;
      return [versionLine(v, owner).trimStart(), ...(v.removed ? [] : [...settings({ name, purpose: held.purpose ?? '', reminder: held.reminder ?? '', act_for: held.act_for ?? null, directed_by: held.directed_by ?? [], wake_on: held.wake_on ?? [], permissions: held.permissions ?? null, version: v.version, updated_by: v.written_by, updated_at: v.written_at }), '', held.instructions?.trim() ? printable(held.instructions) : '(no instructions)'])].join('\n');
    });
    return;
  }

  // revert
  none(rest.slice(2), 'konnect profile revert <name> <version>');
  ctx.personOnly('profile revert');
  const version = versionGiven(rest[1], `konnect profile revert ${name} <version>: say which version to put back, as konnect profile history ${name} lists them`);
  const r = await withClient(ctx, (c) => c.revertProfile(name, version));
  ctx.print({ profile: r.profile, reverted_from: version }, () => `Put version ${version} of profile ${name} back, as version ${r.profile.version}.`);
}

/** A note as a person edits it: its one line first, then the note after a blank line. */
const asFile = (summary: string, text: string) => `${summary}\n\n${text}`.replace(/\s+$/, '');
const fromFile = (file: string): { summary: string; text: string } => {
  const at = file.indexOf('\n');
  return { summary: (at < 0 ? file : file.slice(0, at)).trim(), text: at < 0 ? '' : file.slice(at + 1).replace(/^\s*\n/, '').replace(/\s+$/, '') };
};

export async function memory(ctx: Ctx, verb: string | undefined, rest: string[]) {
  if (verb === undefined) throw new UsageError(helpFor(['memory']));
  if (!['list', 'show', 'edit', 'remove'].includes(verb)) throw new UsageError(`konnect memory has no ${printable(verb)}: it is list, show, edit or remove`);
  const scope = ctx.args.profile === undefined ? undefined : profileName(ctx.args.profile, '--profile names a profile');
  noHere(ctx);
  const whose = scope ? `profile ${scope}'s memory` : 'your own memory';
  const flag = scope ? ` --profile ${scope}` : '';

  if (verb === 'list') {
    none(rest, 'konnect memory list');
    const { notes, team } = await withClient(ctx, async (c) => ({ notes: await c.notes(scope), team: c.team }));
    ctx.print(notes, () => {
      if (!notes.length) return `There are no notes in ${whose} in ${team}. An agent of yours writes one when it learns something worth keeping; konnect memory edit${flag} <note> writes one yourself.`;
      const width = Math.max(...notes.map((n) => n.name.length)) + 3;
      return notes.map((n) => `${n.name.padEnd(width)}${printable(n.summary).replace(/\n/g, ' ')}`).join('\n');
    });
    return;
  }

  const name = noteName(rest[0], `konnect memory ${verb} <note>: name the note, as konnect memory list${flag} lists them`);
  none(rest.slice(1), `konnect memory ${verb} <note>`);

  if (verb === 'show') {
    const { note, owner } = await withClient(ctx, async (c) => ({ note: await c.note(name, scope), owner: c.me.owner ?? c.me.actor }));
    ctx.print({ note }, () => [`${note.name}: ${printable(note.summary).replace(/\n/g, ' ')}`, `(version ${note.version}, written by ${printable(writer(owner, note.updated_by))} at ${note.updated_at})`, '', printable(note.text)].join('\n'));
    return;
  }

  if (verb === 'remove') {
    agentWrites(ctx, 'memory remove');
    const r = await withClient(ctx, (c) => c.removeNote(name, scope));
    if (!r.removed) throw new Refused(`there is no note ${name} in ${whose}: konnect memory list${flag} lists them`);
    ctx.print({ note: name, profile: scope ?? '', removed: true }, () => `Removed the note ${name} from ${whose}. It is kept 30 days.`);
    return;
  }

  // edit: the note as it is, or a new one.
  ctx.personOnly('memory edit');
  const there = await withClient(ctx, async (c) => ((await c.notes(scope)).some((n) => n.name === name) ? c.note(name, scope) : undefined));
  const before = there ? asFile(there.summary, there.text) : '';
  if (!there) ctx.err(`A new note in ${whose}. Its first line is what the index says of it; the note follows a blank line.`);
  const e = await edited(ctx, `memory edit ${name}`, name, before);
  if (e.text === before) { e.drop(); ctx.print({ note: there ?? null, changed: false }, () => 'Nothing changed: nothing was written.'); return; }
  const wrote = fromFile(e.text);
  const r = await writeEdited(ctx, e, async () => {
    if (!wrote.summary) throw new UsageError('the note\'s first line is what the index says of it, and it is empty');
    return withClient(ctx, (c) => c.writeNote({ name, ...(scope ? { profile: scope } : {}), ...(there ? { version: there.version } : {}), ...wrote }));
  });
  ctx.print({ note: r.note, changed: r.changed }, () => `The note ${name} is written in ${whose} (version ${r.note.version}).`);
}
