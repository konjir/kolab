/**
 * The commands about what your agents are told and remember (config.ts):
 *
 *   konnect instructions [show|edit|set <text>]      your own, for every agent of yours
 *   konnect instructions history [<version>] | revert <version>
 *   konnect profile list | show <name> | edit <name> | set <name> [options] | remove <name>
 *   konnect profile history <name> [<version>] | revert <name> <version>
 *   konnect memory list | show <note> | edit <note> | remove <note>     --profile <name> for a profile's
 *
 * They are yours in every team: the base. Over it, each team you are in may have a layer of yours,
 * which your agents there read after the base: instructions after yours, a profile's fields over its
 * own, and notes in place of the base's of their names. --here is that layer, for the team the
 * command uses: it reads that layer alone and writes there. Without it, a command reads both, as an
 * agent in that team is given them, saying what comes from the team's layer, and writes the base,
 * but for a note, which is written where it is (a new one in the base). `edit` opens your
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
import { MAX_INSTRUCTIONS, NOTE, PROFILE, inTeamLayer, layerFor, worded, writer, type ConfigVersion, type Layer, type Profile, type ProfileChanges } from './config.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { helpFor } from './help.js';
import { printable } from './names.js';
import { MAX_SCHEDULES, cronLine, dueAt, localZone, scheduleFault, schedulesOf, timeSays, unrunnable, writable, type ProfileSchedule } from './schedule.js';

/** What `--clear` takes, and the field of a profile each clears. */
const CLEARS = ['purpose', 'instructions', 'act-for', 'directed-by', 'wake-on', 'permissions'] as const;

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

/** Where a write of `fields` of profile `name` goes without --here: the layer they are read from (layerFor), or a refusal that says how to write them. */
function routed(name: string, p: Profile | null | undefined, fields: string[], team: string): { layer?: Layer; version?: number } {
  const to = layerFor(p, fields);
  if (to.split) {
    throw new Refused(`profile ${name}'s ${to.split.team.join(', ')} ${to.split.team.length === 1 ? 'is' : 'are'} set in ${team}'s layer, and its ${to.split.base.join(', ')} in the base: set them one command each, with --here for those in ${team}'s layer`);
  }
  return to;
}

/** The layer a command reads and writes: with --here, yours for its team; otherwise none named, so the service's own (agent-config.ts). */
const layerOf = (ctx: Ctx): Layer | undefined => (ctx.args.here ? 'team' : undefined);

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

export async function instructions(ctx: Ctx, rest: string[]) {
  const [verb = 'show', ...more] = rest;
  const here = layerOf(ctx);
  /** Your instructions as a command reads them: the base's, or with --here the team's layer's. */
  const words = (config: { instructions: { text: string; version: number }; team_instructions?: { text: string; version: number } }) => (here ? config.team_instructions ?? { text: '', version: 0 } : config.instructions);
  const flag = here ? ' --here' : '';
  if (!['show', 'edit', 'set', 'history', 'revert'].includes(verb)) throw new UsageError(`konnect instructions has no ${printable(verb)}: it is show, edit, set, history or revert`);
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
      const r = await own(() => withClient(ctx, (c) => c.revertProfile('', n, here)));
      ctx.print({ instructions: { text: r.profile.instructions, version: r.profile.version }, reverted_from: n }, () => `Put version ${n} of your instructions${here ? ' for this team' : ''} back, as version ${r.profile.version}.`);
      return;
    }
    const one = more[0] === undefined ? undefined : n;
    const { versions, owner } = await own(() => withClient(ctx, async (c) => ({ versions: await c.configVersions('', one, here), owner: c.me.owner ?? c.me.actor })));
    ctx.print(versions, () => {
      if (!versions.length) return 'Your instructions have no versions kept.';
      if (one === undefined) return versions.map((v) => versionLine(v, owner)).join('\n');
      const text = (versions[0].content as { instructions?: string } | undefined)?.instructions ?? '';
      return [versionLine(versions[0], owner).trimStart(), '', text.trim() ? printable(text) : '(no instructions)'].join('\n');
    });
    return;
  }
  const wrote = (r: { profile: Profile; changed: boolean }, team: string) => ctx.print({ instructions: { text: r.profile.instructions, version: r.profile.version }, changed: r.changed }, () => (r.changed
    ? here
      ? `Your instructions for ${team} are written (version ${r.profile.version}). Every agent of yours there reads them after your own as it starts, and one that is running is told they changed.`
      : `Your instructions are written (version ${r.profile.version}). Every agent of yours reads them as it starts, and one that is running is told they changed.`
    : 'Your instructions say that already: nothing was written.'));

  if (verb === 'show') {
    const { config, team } = await withClient(ctx, async (c) => ({ config: await c.agentConfig(), team: c.team }));
    const shown = words(config);
    ctx.print({ instructions: shown }, () => (shown.text.trim() ? printable(shown.text) : here
      ? `You have no instructions for ${team} yet. konnect instructions edit --here writes them: every agent of yours there reads them after your own.`
      : 'You have no instructions yet. konnect instructions edit writes them: every agent of yours reads them as it starts.'));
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
    const r = await withClient(ctx, async (c) => ({ r: await c.setProfile('', { instructions: text }, words(await c.agentConfig()).version, here), team: c.team }));
    wrote(r.r, r.team);
    return;
  }
  // edit
  ctx.personOnly(`instructions edit${flag}`);
  const { before, team } = await withClient(ctx, async (c) => ({ before: words(await c.agentConfig()), team: c.team }));
  const e = await edited(ctx, `instructions edit${flag}`, 'instructions', before.text.replace(/\s+$/, ''));
  if (e.text === before.text.replace(/\s+$/, '')) { e.drop(); ctx.print({ instructions: before, changed: false }, () => 'Nothing changed: nothing was written.'); return; }
  wrote(await writeEdited(ctx, e, () => withClient(ctx, (c) => c.setProfile('', { instructions: e.text }, before.version, here))), team);
}

/** A profile whole, merged or one layer's, or a refusal that says there is none. */
async function profileOf(c: TeamClient, name: string, layer?: Layer): Promise<{ profile: Profile; notes: number; owner: string }> {
  const config = await c.agentConfig(name, layer);
  if (!config.profile) throw new Refused(layer ? `you have no profile ${name} in ${c.team}'s layer: konnect profile list --here shows those there, and konnect profile set ${name} --here sets a field of one there` : `you have no profile ${name}: konnect profile list shows yours, and konnect profile set ${name} --instructions <text> makes one`);
  return { profile: config.profile, notes: config.notes.filter((n) => n.profile === name).length, owner: config.owner };
}

/** A profile's settings, each marked with the team whose layer sets it, when one does. */
const settings = (p: Omit<Profile, 'instructions'>): string[] => {
  const of = (field: string) => (inTeamLayer(p.from?.[field]) ? `  (${p.from![field]}'s)` : '');
  return [
    `  purpose       ${p.purpose.trim() ? printable(p.purpose) : '(none)'}${of('purpose')}`,
    `  act for       ${p.act_for ?? '(as said where the agent starts: you, unless --act-for says)'}${of('act_for')}`,
    `  directed by   ${p.directed_by.length ? p.directed_by.map(printable).join(', ') : '(no agent)'}${of('directed_by')}`,
    `  wakes on      ${p.wake_on.length ? p.wake_on.map((c) => `#${printable(c)}`).join(', ') : '(only what is sent to it or mentions it)'}${of('wake_on')}`,
    `  permissions   ${p.permissions ? `${p.permissions.level}${p.permissions.allow?.length ? ` (${p.permissions.allow.map(printable).join(', ')})` : ''}, up to what the machine its agent starts on allows (konnect host allow)` : '(as said where the agent starts)'}${of('permissions')}`,
    ...(p.sets ? [`  sets          ${p.sets.length ? p.sets.join(', ') : '(nothing: every field is the base\'s)'}`] : []),
  ];
};

/** What `konnect profile set`'s options change in a profile: only what was given. */
function changesOf(ctx: Ctx, text: string | undefined): ProfileChanges {
  const a = ctx.args;
  const clear = new Set(a.clear ?? []);
  for (const c of clear) if (!(CLEARS as readonly string[]).includes(c)) throw new UsageError(`--clear is one of ${CLEARS.join(', ')} (${printable(c)} isn't one)`);
  const both = (cleared: string, given: boolean, option: string) => { if (clear.has(cleared) && given) throw new UsageError(`--clear ${cleared} and ${option} can't both be given`); };
  both('purpose', a.purpose !== undefined, '--purpose');
  both('instructions', text !== undefined, '--instructions');
  both('act-for', a.actFor !== undefined, '--act-for');
  both('directed-by', a.directedBy !== undefined, '--directed-by');
  both('wake-on', a.wakeOn.length > 0, '--wake-on');
  both('permissions', a.permissions !== undefined || a.allow !== undefined, '--permissions');
  if (a.allow !== undefined && a.permissions !== 'tools') throw new UsageError('--allow names the tools of --permissions tools: give both');
  if (a.permissions === 'tools' && !a.allow?.length) throw new UsageError('--permissions tools needs the tools it allows: --allow <rule>, once for each, as the harness writes its own allow rules, such as --allow \'Bash(npm test:*)\'');
  let wake: string[] | undefined;
  try { wake = a.wakeOn.length ? listenList(a.wakeOn.join(',')) : undefined; } catch { throw new UsageError('--wake-on names a channel, such as --wake-on deploys'); }
  const leads = a.directedBy?.map((w) => { try { return checkLabel(w); } catch { throw new UsageError(`--directed-by names an agent of yours by its name alone, such as lead (${printable(w)} isn't one)`); } });
  if (text !== undefined) tooLong(text, 'a profile\'s instructions');
  return {
    ...(clear.has('purpose') ? { purpose: '' } : a.purpose !== undefined ? { purpose: a.purpose.trim() } : {}),
    ...(clear.has('instructions') ? { instructions: '' } : text !== undefined ? { instructions: text } : {}),
    ...(clear.has('act-for') ? { act_for: null } : a.actFor !== undefined ? { act_for: a.actFor } : {}),
    ...(clear.has('directed-by') ? { directed_by: [] } : leads ? { directed_by: [...new Set(leads)] } : {}),
    ...(clear.has('wake-on') ? { wake_on: [] } : wake ? { wake_on: wake } : {}),
    ...(clear.has('permissions') ? { permissions: null } : a.permissions !== undefined ? { permissions: { level: a.permissions, ...(a.permissions === 'tools' ? { allow: a.allow } : {}) } } : {}),
  };
}

const versionLine = (v: ConfigVersion, owner: string) => `${String(v.version).padStart(4)}  ${v.written_at}  ${printable(writer(owner, v.written_by))}${v.by_agent ? ' (your agent)' : ''}${v.removed ? '  removed it' : ''}${v.reverted_from !== undefined ? `  put version ${v.reverted_from} back` : ''}`;

/**
 * `konnect profile schedule list|set|remove <profile> [<schedule>]`: a profile's schedules
 * (schedule.ts). Each is a time and words; it fires in the konnect of an agent that runs with the
 * profile, as a turn of its own, and a machine that hosts and remembers such an agent starts it
 * when one comes due.
 */
async function schedule(ctx: Ctx, rest: string[]) {
  const [verb = 'list', given, named, ...more] = rest;
  if (!['list', 'set', 'remove'].includes(verb)) throw new UsageError(`konnect profile schedule has no ${printable(verb)}: it is list, set or remove`);
  const usage = `konnect profile schedule ${verb} <profile>${verb === 'list' ? '' : ' <schedule>'}`;
  const name = profileName(given, `${usage}: name the profile, such as researcher`);
  const a = ctx.args;
  const here = layerOf(ctx);
  const read = async (c: TeamClient) => {
    const { profile: p } = await profileOf(c, name, here);
    const list = schedulesOf(p);
    if (!list) throw new Refused('konnect\'s service keeps no schedules yet: it is older than this konnect');
    // Written where its agent reads them: the team's layer with --here, or when it sets them; else the base.
    const at = here || inTeamLayer(p.from?.schedules) ? { layer: 'team' as const, version: here ? p.version : p.team_version } : { layer: undefined, version: p.version };
    return { p, list, all: writable(p), cant: unrunnable(p), at };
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
      const { all, at } = await read(c);
      if (!all.some((s) => s.name === named)) return undefined;
      return { ...await c.setProfile(name, { schedules: all.filter((s) => s.name !== named) }, at.version, at.layer), where: at.layer ? ` in ${c.team}'s layer` : '' };
    });
    if (!r) throw new Refused(`profile ${name} has no schedule ${named}: konnect profile schedule list ${name} shows its schedules`);
    ctx.print({ removed: true, profile: name, version: r.profile.version }, () => `Removed the schedule ${named} from profile ${name}${r.where} (version ${r.profile.version}).`);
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
    const { all: list, at } = await read(c);
    const there = list.some((s) => s.name === named);
    if (!there && list.length >= MAX_SCHEDULES) throw new Refused(`profile ${name} has ${list.length} schedules, the most one keeps (${MAX_SCHEDULES}): remove one first with konnect profile schedule remove ${name} <schedule>`);
    return { ...await c.setProfile(name, { schedules: [...list.filter((s) => s.name !== named), set] }, at.version, at.layer), there, where: at.layer ? ` in ${c.team}'s layer` : '' };
  });
  ctx.print({ profile: name, schedule: set, version: r.profile.version }, () => [
    `The schedule ${named} is ${r.there ? 'written over' : 'set'} in profile ${name}${r.where} (version ${r.profile.version}): ${timeSays(set)}.`,
    'It fires in an agent that runs with the profile, as a turn of its own, which your model is paid for each time. While no such agent runs nothing fires and nothing is made up, unless a machine of yours that hosts remembers the agent (konnect host list): it starts it when the schedule comes due.',
  ].join('\n'));
}

export async function profile(ctx: Ctx, verb: string | undefined, rest: string[]) {
  if (verb === undefined) throw new UsageError(helpFor(['profile']));
  if (verb === 'schedule') { await schedule(ctx, rest); return; }
  if (!['list', 'show', 'edit', 'set', 'remove', 'history', 'revert'].includes(verb)) throw new UsageError(`konnect profile has no ${printable(verb)}: it is list, show, edit, set, remove, history, revert or schedule`);

  const here = layerOf(ctx);
  const flag = here ? ' --here' : '';
  if (verb === 'list') {
    none(rest, 'konnect profile list');
    const { profiles, team } = await withClient(ctx, async (c) => ({ profiles: await c.profiles(here), team: c.team }));
    ctx.print(profiles, () => {
      if (!profiles.length) return here ? `You have no profile in ${team}'s layer. Set a field of one there with: konnect profile set <name> --here <options>` : 'You have no profiles. Make one with: konnect profile set <name> --purpose <what it is for> --instructions <text>';
      const width = Math.max(...profiles.map((p) => p.name.length)) + 3;
      return profiles.map((p) => `${p.name.padEnd(width)}${[
        ...(p.purpose.trim() ? [printable(p.purpose)] : []),
        ...(p.act_for ? [`acts for ${p.act_for === 'me' ? 'you' : p.act_for === 'team' ? 'the team' : 'nobody'}`] : []),
        ...(p.wake_on.length ? [`wakes on ${p.wake_on.map((c) => `#${printable(c)}`).join(', ')}`] : []),
        `${p.instructions_chars ? `${p.instructions_chars.toLocaleString('en-US')} characters of instructions` : 'no instructions'}`,
        ...(p.notes ? [`${p.notes} note${p.notes === 1 ? '' : 's'}`] : []),
        ...(() => { const set = p.sets ?? Object.keys(p.from ?? {}).filter((f) => inTeamLayer(p.from![f])); return set.length ? [`${team} sets ${set.join(', ')}`] : []; })(),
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
    const { profile: p, notes, owner, team } = await withClient(ctx, async (c) => ({ ...await profileOf(c, name, here), team: c.team }));
    ctx.print({ profile: p, notes }, () => [
      `Profile ${p.name}${here ? ` in ${team}'s layer` : ''} (version ${p.version}${p.team_version ? `, and version ${p.team_version} in ${team}` : ''}, written by ${printable(writer(owner, p.updated_by))} at ${p.updated_at})`,
      ...settings(p),
      `  notes         ${notes}`,
      ...(schedulesOf(p)?.length ? [`  schedules     ${schedulesOf(p)!.map((x) => `${x.name} (${timeSays(x)})`).join(', ')}: konnect profile schedule list ${p.name}`] : []),
      '',
      `${p.instructions.trim() ? printable(p.instructions) : '(no instructions)'}${inTeamLayer(p.from?.instructions) ? `\n(the instructions are ${team}'s)` : ''}`,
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
    let text = a.instructions;
    if (a.instructionsFile === '-') text = await (ctx.io.stdin ?? readStdin)();
    else if (a.instructionsFile !== undefined) { try { text = readFileSync(a.instructionsFile, 'utf8'); } catch { throw new UsageError(`konnect couldn't read the --instructions-file ${printable(a.instructionsFile)}`); } }
    const changes = changesOf(ctx, text?.replace(/\s+$/, ''));
    if (!Object.keys(changes).length) throw new UsageError(`konnect profile set ${name}: say what to set: --purpose, --instructions (or --instructions-file), --act-for, --directed-by, --wake-on, --permissions, or --clear <setting>`);
    const r = await withClient(ctx, async (c) => {
      // With --here, the team's layer; else each field where it is read from (routed), so the write is what agents here then run with.
      const there = (await c.agentConfig(name, here)).profile;
      const to = here ? { layer: here, version: there?.version } : routed(name, there, Object.keys(changes), c.team);
      return { ...await c.setProfile(name, changes, to.version, to.layer), made: !there, team: c.team, layer: to.layer };
    });
    const where = r.layer ? ` in ${r.team}'s layer` : '';
    ctx.print({ profile: r.profile, changed: r.changed, made: r.made }, () => [
      r.made ? `Made profile ${name}${where} (version ${r.profile.version}). An agent runs with it when it is started with --profile ${name}, or is named ${name}.`
        : r.changed ? `Profile ${name}${where} is written (version ${r.profile.version}). An agent that is running with it is told it changed.` : `Profile ${name} says that already: nothing was written.`,
      ...(changes.permissions ? ['Its permissions are the level an agent konnect agent run starts with it is held to, up to what that machine allows (konnect host allow, ask until set).'] : []),
    ].join('\n'));
    return;
  }

  if (verb === 'edit') {
    none(rest.slice(1), 'konnect profile edit <name>');
    ctx.personOnly(`profile edit${flag}`);
    const { there, to } = await withClient(ctx, async (c) => {
      const p = (await c.agentConfig(name, here)).profile;
      return { there: p, to: here ? { layer: here, version: p?.version } : routed(name, p, ['instructions'], c.team) };
    });
    const before = (there?.instructions ?? '').replace(/\s+$/, '');
    const e = await edited(ctx, `profile edit ${name}`, name, before);
    if (e.text === before && there) { e.drop(); ctx.print({ profile: there, changed: false }, () => 'Nothing changed: nothing was written.'); return; }
    // A new profile left empty in the editor is one the person thought better of: none is made.
    if (!there && !e.text) { e.drop(); ctx.print({ profile: null, changed: false, made: false }, () => `Nothing was written, so profile ${name} wasn't made.`); return; }
    if (e.text.length > MAX_INSTRUCTIONS) ctx.err(`What you wrote is kept in ${e.file}`);
    tooLong(e.text, 'a profile\'s instructions');
    const r = await writeEdited(ctx, e, () => withClient(ctx, (c) => c.setProfile(name, { instructions: e.text }, to.version, to.layer)));
    ctx.print({ profile: r.profile, changed: r.changed, made: !there }, () => (there
      ? `Profile ${name}'s instructions are written${to.layer ? ' in this team\'s layer' : ''} (version ${r.profile.version}). An agent that is running with it is told they changed.`
      : `Made profile ${name} (version ${r.profile.version}). An agent runs with it when it is started with --profile ${name}, or is named ${name}.`));
    return;
  }

  if (verb === 'remove') {
    none(rest.slice(1), 'konnect profile remove <name>');
    ctx.personOnly(`profile remove${flag}`);
    const r = await withClient(ctx, (c) => c.removeProfile(name, here));
    if (!r.removed) throw new Refused(`you have no profile ${name}${here ? ' in this team\'s layer' : ''}: konnect profile list${flag} shows yours`);
    ctx.print({ profile: name, removed: true }, () => `Removed profile ${name}${here ? ' from this team\'s layer, where your agents run with the base\'s again' : ''}, and its notes. They are kept 30 days: konnect profile history ${name}${flag} lists its versions, and konnect profile revert ${name} <version>${flag} puts one back.`);
    return;
  }

  if (verb === 'history') {
    none(rest.slice(2), 'konnect profile history <name> [<version>]');
    const one = rest[1] === undefined ? undefined : versionGiven(rest[1], `konnect profile history ${name} <version>: the version is a number, as konnect profile history ${name} lists them`);
    const { versions, owner } = await withClient(ctx, async (c) => ({ versions: await c.configVersions(name, one, here), owner: c.me.owner ?? c.me.actor }));
    ctx.print(versions, () => {
      if (!versions.length) return `Profile ${name} has no versions kept.`;
      if (one === undefined) return versions.map((v) => versionLine(v, owner)).join('\n');
      const v = versions[0];
      const held = (v.content ?? {}) as Partial<Profile>;
      return [versionLine(v, owner).trimStart(), ...(v.removed ? [] : [...settings({ name, purpose: held.purpose ?? '', act_for: held.act_for ?? null, directed_by: held.directed_by ?? [], wake_on: held.wake_on ?? [], permissions: held.permissions ?? null, version: v.version, updated_by: v.written_by, updated_at: v.written_at }), '', held.instructions?.trim() ? printable(held.instructions) : '(no instructions)'])].join('\n');
    });
    return;
  }

  // revert
  none(rest.slice(2), 'konnect profile revert <name> <version>');
  ctx.personOnly(`profile revert${flag}`);
  const version = versionGiven(rest[1], `konnect profile revert ${name} <version>: say which version to put back, as konnect profile history ${name}${flag} lists them`);
  const r = await withClient(ctx, (c) => c.revertProfile(name, version, here));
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
  const here = layerOf(ctx);
  const whose = `${scope ? `profile ${scope}'s memory` : 'your own memory'}${here ? ' in this team\'s layer' : ''}`;
  const flag = `${scope ? ` --profile ${scope}` : ''}${here ? ' --here' : ''}`;

  if (verb === 'list') {
    none(rest, 'konnect memory list');
    const { notes, team } = await withClient(ctx, async (c) => ({ notes: await c.notes(scope, here), team: c.team }));
    ctx.print(notes, () => {
      if (!notes.length) return `There are no notes in ${whose}. An agent of yours writes one when it learns something worth keeping; konnect memory edit${flag} <note> writes one yourself.`;
      const width = Math.max(...notes.map((n) => n.name.length)) + 3;
      return notes.map((n) => `${n.name.padEnd(width)}${printable(n.summary).replace(/\n/g, ' ')}${!here && inTeamLayer(n.from) ? `  (${team} only)` : ''}`).join('\n');
    });
    return;
  }

  const name = noteName(rest[0], `konnect memory ${verb} <note>: name the note, as konnect memory list${flag} lists them`);
  none(rest.slice(1), `konnect memory ${verb} <note>`);

  if (verb === 'show') {
    const { note, owner } = await withClient(ctx, async (c) => ({ note: await c.note(name, scope, here), owner: c.me.owner ?? c.me.actor }));
    ctx.print({ note }, () => [`${note.name}: ${printable(note.summary).replace(/\n/g, ' ')}`, `(version ${note.version}, written by ${printable(writer(owner, note.updated_by))} at ${note.updated_at}${inTeamLayer(note.from) ? `, in ${note.from} only` : ''})`, '', printable(note.text)].join('\n'));
    return;
  }

  if (verb === 'remove') {
    agentWrites(ctx, 'memory remove');
    const r = await withClient(ctx, (c) => c.removeNote(name, scope, here));
    if (!r.removed) throw new Refused(`there is no note ${name} in ${whose}: konnect memory list${flag} lists them`);
    ctx.print({ note: name, profile: scope ?? '', removed: true }, () => `Removed the note ${name} from ${whose}. It is kept 30 days.`);
    return;
  }

  // edit: the note as it is, or a new one.
  ctx.personOnly(`memory edit${here ? ' --here' : ''}`);
  const there = await withClient(ctx, async (c) => ((await c.notes(scope, here)).some((n) => n.name === name) ? c.note(name, scope, here) : undefined));
  const before = there ? asFile(there.summary, there.text) : '';
  if (!there) ctx.err(`A new note in ${whose}. Its first line is what the index says of it; the note follows a blank line.`);
  const e = await edited(ctx, `memory edit ${name}`, name, before);
  if (e.text === before) { e.drop(); ctx.print({ note: there ?? null, changed: false }, () => 'Nothing changed: nothing was written.'); return; }
  const wrote = fromFile(e.text);
  const r = await writeEdited(ctx, e, async () => {
    if (!wrote.summary) throw new UsageError('the note\'s first line is what the index says of it, and it is empty');
    return withClient(ctx, (c) => c.writeNote({ name, ...(scope ? { profile: scope } : {}), ...(there ? { version: there.version } : {}), ...(here ? { layer: here } : {}), ...wrote }));
  });
  ctx.print({ note: r.note, changed: r.changed }, () => `The note ${name} is written in ${whose}${!here && inTeamLayer(r.note.from) ? `, in ${r.note.from} only` : ''} (version ${r.note.version}).`);
}
