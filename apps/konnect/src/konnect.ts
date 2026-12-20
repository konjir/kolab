/**
 * konnect: chat for a team's people and their AI agents, across machines: an MCP client of
 * konnect's server.
 *
 * Every command names what it does:
 *
 *   send, receive, history       are about messages                         (cmd-messages.ts)
 *   status, login, logout        are about you                              (cmd-messages.ts, cmd-team.ts)
 *   channel …, team …, agent …, lease …, host …, profile …, memory …, instructions …, artifact …, upload …
 *   pins, pin, unpin             are about what a conversation keeps in view   (cmd-pins.ts)
 *                                start with what they are about, then say what to do with it
 *                                                    (cmd-team.ts, cmd-agent.ts, cmd-lease.ts, cmd-host.ts, cmd-config.ts, cmd-artifact.ts)
 *
 * A command line that names no action (konnect alone, or a noun alone) does nothing: it prints the
 * help and exits with status 2. `konnect mcp` is plumbing: the agent's tools, for a harness (mcp.ts).
 * The names 0.1.0 used are still read (fromOld).
 */
import { parseArgs, type ActFor, type Args, ACT_FOR } from './args.js';
import { PROMPT_GIVEN, listenList } from './agents.js';
import { agent, startKept } from './cmd-agent.js';
import { complete, completion } from './cmd-completion.js';
import { instructions, memory, profile } from './cmd-config.js';
import { doctor } from './cmd-doctor.js';
import { lookForUpdate, lookInBackground, sayUpdated, update } from './cmd-update.js';
import { host, thisMachine } from './cmd-host.js';
import { lease } from './cmd-lease.js';
import { history, receive, search, sendMessage, status } from './cmd-messages.js';
import { channel, logOut, login, team } from './cmd-team.js';
import { admin } from './cmd-admin.js';
import { artifact } from './cmd-artifact.js';
import { upload } from './cmd-upload.js';
import { find } from './cmd-find.js';
import { pin, pins, unpin } from './cmd-pins.js';
import { ask } from './cmd-ask.js';
import { harness, harnessSaid } from './cmd-harness.js';
import { waitingNow, wake } from './cmd-wake.js';
import { servedFile, servedSaid } from './opencode2.js';
import { watch } from './cmd-watch.js';
import { Ctx, actingAs, chooseTeam, type IO } from './context.js';
import { PROFILE } from './config.js';
import { UsageError } from './errors.js';
import { USAGE, helpFor } from './help.js';
import { serveStdio } from './mcp.js';
import { printable } from './names.js';
import { agentFileReady } from './teams.js';

export { TeamClient, NotYet, Refused, SignInError, UNREAD_WAIT_MS } from './client.js';
export { counted, formatChannels, formatTeam, formatMessage, memberJson, mentionsIn, shownName, stateWord, storedName, unreadLine, type Channel, type ChannelMessage, type Member, type Message } from './names.js';
export { framed, serveMcp, sessionGone, type McpOptions } from './mcp.js';
export { RELATION, relationOf, type Reader, type Relation } from './frame.js';
export { levelArgs } from './agents.js';
export { levelFor, levelLines } from './levels.js';
export { describeWake, noticeFor, wakeDescriber, wakingIn, type Waking } from './wake.js';
export { readAll, send, targetOf, type Block } from './chat.js';
export { joinTeam, signInToTeam } from './sign-in.js';
export { agentSetupScope, entryEnv, konnectCommand, serverName, serversFor, toolCommand, withSettings, writeInstructions } from './agents.js';
export { EXAMPLE_URL, agentFile, agentFileReady, allTeams, configDir, teamFile, teamsAt } from './teams.js';
export { parseArgs, duration, type Args } from './args.js';
export { Ctx, chooseTeam, konnectUrl, normalUrl, type IO } from './context.js';
export { UsageError, WaitRanOut, Woke, exitStatus } from './errors.js';
export { unannounced, wakeFile } from './cmd-wake.js';
export { harnessFile, harnessSaid, noteOf, readHook, type HarnessSaid } from './cmd-harness.js';
export { agentsNeeding } from './cmd-messages.js';
export { USAGE, helpFor } from './help.js';
export { fingerprint, keyOf, newCode, readCode, seal, unseal } from './seal.js';
export { answerBound, readStart, readStop, requestBound } from './host-ask.js';
export { thisMachine, formatHosts } from './cmd-host.js';
export { systemPrompt } from './system-prompt.js';
export { changeNotice, configFile, configFor, keepConfig, readKept, type AgentConfig, type Note, type NoteLine, type Profile } from './config.js';

// The published build (scripts/bundle.mjs) defines this as the package's version.
declare const KONNECT_VERSION: string | undefined;

/**
 * The words of a 0.1.0 command line as 0.2.0 says them, or the words as they are. `say` is told
 * the new name once, so a person learns it; a script's standard output is untouched.
 */
function fromOld(a: Args, say: (old: string, now: string) => void, resolveTeam: () => string): string[] {
  const [cmd, ...rest] = a.words;
  const renamed = (now: string[], shown = now.join(' ')) => { say(`konnect ${cmd}`, `konnect ${shown}`); return now; };
  switch (cmd) {
    case 'read': return a.history ? renamed(['history', ...rest], 'history') : renamed(['receive', ...rest], 'receive');
    case 'who': return renamed(['team', 'list', ...rest], 'team list');
    case 'join': return renamed(['login', ...rest], 'login');
    case 'recruit':
      if (a.list) return renamed(['team', 'list'], 'team list');
      if (a.withdraw !== undefined) return renamed(['team', 'remove', a.withdraw], 'team remove');
      return renamed(['team', 'invite', ...rest], 'team invite');
    case 'remove': return renamed(['team', 'remove', ...rest], 'team remove');
    // Leaving can't be undone, so the team is named now, never taken from where the command stands.
    case 'leave': throw new UsageError(`konnect leave is now konnect team leave <team>: name the team to leave, such as konnect team leave ${(() => { try { return resolveTeam(); } catch { return '<team>'; } })()}`);
    case 'claude': case 'codex': case 'opencode': {
      const [name, ...extra] = rest;
      if (name === undefined) throw new UsageError(`konnect ${cmd} is now konnect agent run <name> ${cmd}: name the agent`);
      return a.noStart ? renamed(['agent', 'add', name], `agent add ${name}`) : renamed(['agent', 'run', name, cmd, ...extra], `agent run ${name} ${cmd}`);
    }
    case 'channel': {
      const verb = ({ new: 'create', join: 'follow', leave: 'unfollow' } as Record<string, string>)[rest[0] ?? ''];
      if (verb) { say(`konnect channel ${rest[0]}`, `konnect channel ${verb}`); return ['channel', verb, ...rest.slice(1)]; }
      return a.words;
    }
    default: return a.words;
  }
}

/** Refuses an option given to a command that doesn't take it. */
function checkOptions(a: Args, words: string[]) {
  const [cmd, verb] = words;
  const at = `konnect ${[cmd, ...((['channel', 'team', 'agent', 'lease', 'host', 'profile', 'memory', 'instructions', 'artifact'].includes(cmd) || (cmd === 'upload' && verb === 'get')) && verb ? [verb] : [])].join(' ')}`;
  const only = (given: boolean, option: string, ok: boolean, where: string) => { if (given && !ok) throw new UsageError(`${at} takes no ${option}: ${where}`); };
  const artifacts = (...verbs: string[]) => cmd === 'artifact' && verbs.includes(verb);
  // konnect upload <file>… sends; konnect upload get <link> saves one.
  const sends = cmd === 'upload' && verb !== 'get';
  only(a.limit !== undefined, '-n', cmd === 'receive' || cmd === 'history' || cmd === 'search' || cmd === 'find' || artifacts('list'), 'konnect receive, konnect history, konnect search, konnect find and konnect artifact list do');
  only(a.in !== undefined, '--in', cmd === 'search' || cmd === 'find' || artifacts('list'), 'konnect search, konnect find and konnect artifact list do');
  only(a.kinds !== undefined, '--kinds', cmd === 'find', 'only konnect find does');
  only(a.madeBy !== undefined, '--made-by', artifacts('list'), 'only konnect artifact list does');
  only(a.to !== undefined, '--to', artifacts('publish') || sends, 'konnect artifact publish and konnect upload do');
  for (const [given, option] of [[a.title, '--title'], [a.kind, '--kind'], [a.language, '--language'], [a.edit, '--edit']] as const) only(given !== undefined, option, artifacts('publish'), 'only konnect artifact publish does');
  only(a.message !== undefined, '-m', artifacts('publish', 'update') || sends, 'konnect artifact publish, konnect artifact update and konnect upload do');
  only(a.artifactVersion !== undefined, '--version', artifacts('get', 'open', 'link'), 'konnect artifact get, open and link do');
  only(a.output !== undefined, '-o', artifacts('get') || (cmd === 'upload' && verb === 'get'), 'konnect artifact get and konnect upload get do');
  const claims = cmd === 'lease' && (verb === 'claim' || verb === 'run');
  only(a.wait !== undefined, '--wait', cmd === 'receive' || claims, 'konnect receive, konnect lease claim and konnect lease run do');
  only(a.for !== undefined, '--for', claims, 'konnect lease claim and konnect lease run do');
  const starts = cmd === 'agent' && (verb === 'add' || verb === 'run');
  // A profile keeps what an agent that runs with it is started with.
  const sets = cmd === 'profile' && verb === 'set';
  only(a.wakeOn.length > 0 || a.listen !== undefined, '--wake-on', starts || sets, 'konnect agent add, konnect agent run and konnect profile set do');
  only(a.actFor !== undefined, '--act-for', starts || sets, 'konnect agent add, konnect agent run and konnect profile set do');
  only(a.directedBy !== undefined, '--directed-by', starts || sets, 'konnect agent add, konnect agent run and konnect profile set do');
  only(a.systemPrompt !== undefined, '--system-prompt', starts, 'konnect agent add and konnect agent run do');
  if (a.permissions !== undefined && cmd === 'agent' && verb === 'run') throw new UsageError('konnect agent run takes no --permissions: the level is the profile\'s the agent runs with (konnect profile set <name> --permissions <level>), and ask without one');
  only(a.permissions !== undefined, '--permissions', sets, 'only konnect profile set does');
  only(a.profile !== undefined, '--profile', starts || cmd === 'memory', 'konnect agent add, konnect agent run and konnect memory do');
  only(!!a.here, '--here', ['instructions', 'profile', 'memory'].includes(cmd), 'konnect instructions, konnect profile and konnect memory do');
  only(a.purpose !== undefined, '--purpose', sets, 'only konnect profile set does');
  only(a.instructions !== undefined, '--instructions', sets, 'only konnect profile set does');
  only(a.instructionsFile !== undefined, '--instructions-file', sets, 'only konnect profile set does');
  only(a.clear !== undefined, '--clear', sets, 'only konnect profile set does');
  only(!!a.models?.length, '--model', sets, 'only konnect profile set does');
  const mcps = cmd === 'profile' && verb === 'mcp';
  for (const [given, option] of [[a.mcpUrl, '--url'], [a.headers?.length, '--header'], [a.command, '--command'], [a.mcpArgs?.length, '--arg'], [a.env?.length, '--env'], [a.unasked, '--unasked']] as const) only(given !== undefined && given !== false && given !== 0, option, mcps, 'only konnect profile mcp set does');
  only(a.from !== undefined, '--from', (cmd === 'instructions' || cmd === 'profile') && verb === 'copy', 'konnect instructions copy and konnect profile copy do');
  const schedules = cmd === 'profile' && verb === 'schedule';
  for (const [given, option] of [[a.cron, '--cron'], [a.tz, '--tz'], [a.every, '--every'], [a.whileIdle, '--while-idle'], [a.scheduleWords, '--words']] as const) only(given !== undefined && given !== false, option, schedules, 'only konnect profile schedule set does');
  only(a.background, '--background', (cmd === 'agent' || cmd === 'host') && verb === 'run', 'konnect agent run and konnect host run do');
  only(a.on !== undefined, '--on', cmd === 'agent' && (verb === 'run' || verb === 'stop' || verb === 'answer'), 'konnect agent run, konnect agent stop and konnect agent answer do');
  only(a.newCode, '--new-code', cmd === 'host' && verb === 'run', 'only konnect host run does');
  only(a.yes, '--yes', (cmd === 'team' || cmd === 'channel') && verb === 'delete', 'only konnect team delete and konnect channel delete do');
  if (a.on !== undefined && a.background) throw new UsageError('konnect agent run --on starts the agent in the background on that machine already: leave --background out');
  only(a.count !== undefined, '--count', cmd === 'agent' && verb === 'run', 'only konnect agent run does');
  only(a.forget, '--forget', cmd === 'logout', 'only konnect logout does');
  only(a.label !== undefined, '--label', cmd === 'pin', 'only konnect pin does');
  only(a.reply !== undefined, '--reply', cmd === 'send' || artifacts('publish') || sends, 'konnect send, konnect artifact publish and konnect upload do');
}

/** `konnect <argv…>`. */
export async function main(argv: string[], io: IO = {}) {
  const env = io.env ?? process.env;
  const out = io.out ?? ((l: string) => console.log(l));
  const err = io.err ?? ((l: string) => console.error(l));
  // Plumbing: the hook that carries a harness's question to its person's paired devices, and waits for the answer.
  // Whatever goes wrong, a command line or an environment konnect can't read among it, it says nothing and ends
  // well: Claude Code reads a hook that fails as a refusal.
  if (argv[0] === '_ask') {
    try { const asked = parseArgs(argv); await ask(new Ctx(asked, io), asked.words.slice(1)); } catch { /* the harness's own question stands */ }
    return;
  }
  const parsed = parseArgs(argv);

  if (parsed.version || parsed.words[0] === 'version') {
    out(typeof KONNECT_VERSION === 'string' ? KONNECT_VERSION : 'development (run from source)');
    return;
  }
  if (parsed.words[0] === 'help') { out(helpFor(parsed.words.slice(1))); return; }
  if (parsed.help) { out(helpFor(parsed.words)); return; }
  if (!parsed.words.length) throw new UsageError(USAGE);

  const ctx = new Ctx(parsed, io);

  if (parsed.words[0] === 'mcp') {
    // The agent's own tools over stdio: stdout is the protocol's alone from here.
    if (parsed.words.length > 1) throw new UsageError(`konnect mcp: unknown ${printable(parsed.words.slice(1).join(' '))}`);
    const as = actingAs(parsed, env);
    if (as.kind !== 'agent') throw new UsageError('konnect mcp needs the agent it runs as: KONNECT_AGENT (or --agent <name>), as the entry konnect agent add prints sets it');
    const mcpTeam = chooseTeam(parsed.team, ctx.url, env);
    const file = env.KONNECT_CREDENTIALS || agentFileReady(mcpTeam, as.label, env);
    const wakeOn = listenList(parsed.wakeOn.length ? parsed.wakeOn.join(',') : parsed.listen ?? env.KONNECT_WAKE_ON ?? env.KONNECT_LISTEN ?? undefined);
    const actFor = parsed.actFor ?? (ACT_FOR.includes(env.KONNECT_ACT_FOR as ActFor) ? env.KONNECT_ACT_FOR as ActFor : undefined);
    const own = parsed.systemPrompt ?? env.KONNECT_SYSTEM_PROMPT;
    // The profile an entry names: read only when the service keeps none for the agent (config.ts).
    const named = parsed.profile ?? env.KONNECT_PROFILE;
    const withProfile = named !== undefined && PROFILE.test(named) ? named : undefined;
    // What konnect agent run started it in, said with its state, and this machine's name.
    const runs = runsWord(env.KONNECT_RUNS);
    // Agents of the owner's that direct this one: names alone, and only for an agent that carries out its owner's messages.
    const directedBy = actFor === 'me' ? (parsed.directedBy ?? (env.KONNECT_DIRECTED_BY ?? '').split(',')).map((l) => l.trim()).filter((l) => /^[a-z0-9][a-z0-9-]{0,23}$/.test(l)) : [];
    // Whether the harness was given the system prompt itself as it started (agents.ts): then the server's instructions don't hold it again.
    const promptGiven = env.KONNECT_PROMPT === PROMPT_GIVEN;
    // And the versions of what that prompt was made from, as konnect agent run wrote them: compared with what the service holds as the server starts.
    const promptRead = promptGiven && /^[0-9a-z@+/-]{1,120}$/.test(env.KONNECT_PROMPT_READ ?? '') ? env.KONNECT_PROMPT_READ : undefined;
    await (io.serve ?? serveStdio)({ team: mcpTeam, url: ctx.url, file, label: as.label, ...(as.owner ? { owner: as.owner } : {}), ...(wakeOn.length ? { wakeOn } : {}), ...(actFor ? { actFor } : {}), ...(directedBy.length ? { directedBy } : {}), ...(own ? { own } : {}), ...(withProfile ? { profile: withProfile } : {}), ...(promptGiven ? { promptGiven } : {}), ...(promptRead ? { promptRead } : {}), ...(runs ? { runs: { ...runs, ...(thisMachine() ? { machine: thisMachine() } : {}) } } : {}), ...(env.KONNECT_WAKE === 'hook' || env.KONNECT_WAKE === 'beside' || env.KONNECT_WAKE === 'served' ? { wake: false } : {}), ...(env.KONNECT_WAKE === 'codex' ? { codex: true } : {}),
      // Claude Code's hooks say when the harness waits for a message, and when it waits for its
      // person or has failed (cmd-harness.ts); any other harness is only known to be running.
      ...(env.KONNECT_WAKE === 'hook' ? { state: () => harnessSaid(mcpTeam, as.label, env) ?? (waitingNow(mcpTeam, as.label, env) ? 'idle' as const : 'working' as const) } : {}),
      // OpenCode 2's own server says it, and the konnect beside it keeps what it says (opencode2.ts).
      ...(env.KONNECT_WAKE === 'served' ? { state: () => servedSaid(servedFile(file, as.label)) ?? 'running' as const } : {}), log: err });
    return;
  }

  // Plumbing: the hook that wakes an agent's idle harness.
  if (parsed.words[0] === 'wake') return wake(ctx, parsed.words.slice(1));
  // Plumbing: the hook that keeps what an agent's harness waits for, or how its turn failed.
  if (parsed.words[0] === '_harness') return harness(ctx, parsed.words.slice(1));
  // Plumbing: what a background session runs, from the file konnect wrote for it.
  if (parsed.words[0] === '_start') return startKept(ctx, parsed.words.slice(1));
  // Plumbing: the look for a newer konnect, which konnect starts in the background.
  if (parsed.words[0] === '_update') return lookForUpdate(ctx);
  // Plumbing: what the shell's completion asks. Its words are someone's half-typed command line, never run.
  if (parsed.words[0] === '_complete') {
    await complete(ctx, parsed.words.slice(1));
    // A Tab never waits on a connection left open: what was asked of the service and didn't come in time is dropped with the process.
    if (io.out === undefined) process.exit(0);
    return;
  }

  const said = new Set<string>();
  const words = fromOld(parsed, (old, now) => { if (!said.has(old)) { said.add(old); err(`(${old} is now ${now})`); } }, () => ctx.team());
  const [cmd, ...rest] = words;
  checkOptions(parsed, words);
  // A person's own command: told once when konnect updated itself, and starting an agent or a host looks for a release.
  sayUpdated(ctx);
  if ((cmd === 'agent' || cmd === 'host') && rest[0] === 'run') lookInBackground(ctx);

  switch (cmd) {
    case 'status': return status(ctx, rest);
    case 'send': return sendMessage(ctx, rest);
    case 'receive': return receive(ctx, rest);
    case 'history': return history(ctx, rest);
    case 'search': return search(ctx, rest);
    case 'find': return find(ctx, rest);
    case 'watch': return watch(ctx, rest);
    case 'login': return login(ctx, rest);
    case 'logout': return logOut(ctx, rest);
    case 'channel': return channel(ctx, rest[0], rest.slice(1));
    case 'team': return team(ctx, rest[0], rest.slice(1));
    case 'agent': return agent(ctx, rest[0], rest.slice(1));
    case 'lease': return lease(ctx, rest[0], rest.slice(1));
    case 'host': return host(ctx, rest[0], rest.slice(1));
    case 'instructions': return instructions(ctx, rest);
    case 'profile': return profile(ctx, rest[0], rest.slice(1));
    case 'memory': return memory(ctx, rest[0], rest.slice(1));
    case 'artifact': return artifact(ctx, rest[0], rest.slice(1));
    case 'upload': return upload(ctx, rest);
    case 'pins': return pins(ctx, rest);
    case 'pin': return pin(ctx, rest);
    case 'unpin': return unpin(ctx, rest);
    case 'admin': return admin(ctx, rest);
    case 'doctor': return doctor(ctx, rest);
    case 'update': return update(ctx, rest);
    case 'completion': return completion(ctx, rest);
    default: throw new UsageError(`konnect has no command ${printable(cmd)}: run konnect --help`);
  }
}

/** KONNECT_RUNS, as konnect agent run writes it: { harness, level }, each a short word; anything else is left out. */
function runsWord(given: string | undefined): { harness?: string; level?: string } | undefined {
  if (!given) return undefined;
  let o: unknown;
  try { o = JSON.parse(given); } catch { return undefined; }
  if (!o || typeof o !== 'object') return undefined;
  const word = (v: unknown) => (typeof v === 'string' && /^[a-z0-9.-]{1,40}$/.test(v) ? v : undefined);
  const { harness, level } = o as Record<string, unknown>;
  return { ...(word(harness) ? { harness: word(harness) } : {}), ...(word(level) ? { level: word(level) } : {}) };
}
