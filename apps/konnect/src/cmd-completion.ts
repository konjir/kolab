/**
 * Shell completion.
 *
 *   konnect completion bash|zsh|fish   prints what to load in the shell
 *   konnect _complete -- <words...>    plumbing: what could come next, a line each; the scripts call it
 *
 * konnect completes its own commands, verbs and options, the teams and agents it keeps logins for
 * on this machine, and the team's channels and members. Those last are kept for ten minutes beside
 * the logins, so a Tab doesn't wait on the service each time, and are asked for again, briefly,
 * when they are older.
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HARNESSES } from './agents.js';
import { ACT_FOR, LEVELS } from './args.js';
import { ARTIFACT_KINDS } from './cmd-artifact.js';
import { chooseTeam, type Ctx } from './context.js';
import { UsageError } from './errors.js';
import { printable, shownName } from './names.js';
import { agentFile, allTeams, configDir } from './teams.js';

const TOP = ['status', 'send', 'receive', 'history', 'search', 'find', 'watch', 'login', 'logout', 'channel', 'team', 'agent', 'lease', 'host', 'instructions', 'profile', 'memory', 'artifact', 'upload', 'pins', 'pin', 'unpin', 'doctor', 'update', 'completion'];
const VERBS: Record<string, string[]> = {
  channel: ['list', 'create', 'follow', 'unfollow', 'delete', 'restore', 'deleted'],
  team: ['list', 'create', 'invite', 'remove', 'leave', 'archive', 'delete'],
  agent: ['list', 'add', 'run', 'attach', 'stop', 'remove', 'questions', 'answer'],
  lease: ['list', 'claim', 'release', 'break', 'run'],
  host: ['list', 'run', 'pair', 'stop', 'install', 'uninstall'],
  instructions: ['show', 'edit', 'set', 'history', 'revert', 'copy'],
  profile: ['list', 'show', 'edit', 'set', 'remove', 'history', 'revert', 'copy', 'schedule', 'mcp'],
  memory: ['list', 'show', 'edit', 'remove'],
  artifact: ['publish', 'update', 'get', 'list', 'open', 'link', 'unlink', 'delete'],
};
const GLOBAL = ['--team', '--agent', '--json', '--help'];
/** Options that take a value, so the word after one isn't a command or a name. */
const VALUED = new Set(['--team', '--agent', '--limit', '-n', '--in', '--wait', '--for', '--wake-on', '--directed-by', '--act-for', '--permissions', '--system-prompt', '--count', '--on', '--profile', '--purpose', '--instructions', '--instructions-file', '--cron', '--tz', '--every', '--words', '--clear', '--to', '--title', '--kind', '--language', '--edit', '--message', '-m', '--output', '-o', '--made-by', '--reply', '--label']);
/** How long the team's channels and members are kept, and how long a Tab waits to ask for them again. */
const KEPT_MS = 10 * 60_000, ASK_MS = 1_500;

const SCRIPTS: Record<string, string> = {
  bash: `# konnect completion for bash. Load it with: eval "$(konnect completion bash)"
_konnect() {
  local IFS=$'\\n'
  COMPREPLY=($(KONNECT_COMPLETE=bash konnect _complete -- "\${COMP_WORDS[@]:1:$COMP_CWORD}" 2>/dev/null))
}
complete -o default -F _konnect konnect`,
  zsh: `#compdef konnect
# konnect completion for zsh. Load it with: eval "$(konnect completion zsh)"
_konnect() {
  local -a found
  found=("\${(@f)$(konnect _complete -- "\${(@)words[2,CURRENT]}" 2>/dev/null)}")
  (( \${#found} )) && [[ -n "\${found[1]}" ]] && compadd -- "\${found[@]}"
}
compdef _konnect konnect`,
  fish: `# konnect completion for fish. Load it with: konnect completion fish | source
complete -c konnect -f -a '(konnect _complete -- (commandline -opc)[2..-1] (commandline -ct) 2>/dev/null)'`,
};

export async function completion(ctx: Ctx, rest: string[]) {
  const [shell, ...more] = rest;
  if (shell === undefined || more.length || !SCRIPTS[shell]) throw new UsageError('konnect completion <shell>: bash, zsh or fish. Load it with eval "$(konnect completion zsh)", or konnect completion fish | source');
  ctx.out(SCRIPTS[shell]);
}

interface Names { at: number; channels: string[]; people: string[]; agents: string[]; hosts?: string[]; profiles?: string[] }

/** The team's channels and members, from what is kept when it is fresh, else asked for briefly; nothing when neither can be had. */
async function names(ctx: Ctx, typed?: string): Promise<Names> {
  const none: Names = { at: 0, channels: [], people: [], agents: [] };
  let team: string;
  try { const t = typed ?? ctx.args.team; team = chooseTeam(t, ctx.urlFor(t ?? ctx.env.KONNECT_TEAM), ctx.env); } catch { return none; }
  const file = join(configDir(ctx.env), 'completion', `${team}.json`);
  let kept = none;
  try { const read = JSON.parse(readFileSync(file, 'utf8')) as Names | null; if (read && Array.isArray(read.channels) && Array.isArray(read.people) && Array.isArray(read.agents)) kept = read; } catch { /* none kept, or not what konnect wrote */ }
  if (Date.now() - (kept.at ?? 0) < KEPT_MS) return kept;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const asked = (async () => {
      const client = await ctx.open(team);
      try {
        const [channels, members, hosts, profiles] = await Promise.all([client.channels(), client.members(), client.as.kind === 'person' ? client.hosts().catch(() => []) : [], client.profiles().catch(() => [])]);
        return { at: Date.now(), hosts: hosts.map((h) => h.name), profiles: profiles.map((p) => p.name), channels: channels.map((c) => c.channel), people: members.filter((m) => m.kind !== 'agent').map((m) => m.actor), agents: members.filter((m) => m.kind === 'agent').map(shownName) };
      } finally { await client.close(); }
    })();
    asked.catch(() => undefined);
    const fresh = await Promise.race([asked, new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), ASK_MS); })]);
    if (!fresh) return kept;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(fresh), { mode: 0o600 });
    renameSync(`${file}.${process.pid}.tmp`, file);
    return fresh;
  } catch { return kept; } finally { clearTimeout(timer); }
}

/** The person's machines that host, from what is kept: none when an older konnect kept it. */
const hostsOf = (n: Names): string[] => (Array.isArray(n.hosts) ? n.hosts.filter((h) => typeof h === 'string') : []);

/** The person's profiles, from what is kept: none when an older konnect kept it. */
const profilesOf = (n: Names): string[] => (Array.isArray(n.profiles) ? n.profiles.filter((p) => typeof p === 'string') : []);

/** The teams konnect keeps a login for on this machine, at any installation. */
function teamsHere(ctx: Ctx): string[] { return allTeams(ctx.env).map((t) => t.team); }

/** The agents konnect keeps a login for on this machine, in the team a command would work in (or in any, when none is settled). */
function agentsHere(ctx: Ctx): string[] {
  let teams: string[];
  try { teams = [chooseTeam(ctx.args.team, ctx.url, ctx.env)]; } catch { teams = teamsHere(ctx); }
  const found = new Set<string>();
  for (const t of teams) {
    try { for (const f of readdirSync(dirname(agentFile(t, 'x', ctx.env)))) if (/^[a-z0-9][a-z0-9-]{0,23}\.json$/.test(f)) found.add(f.slice(0, -5)); } catch { /* none */ }
  }
  return [...found].sort();
}

/** What could come next after `words`, the last of which is being typed. */
export async function candidates(ctx: Ctx, words: string[]): Promise<string[]> {
  const cur = words.at(-1) ?? '';
  const before = words.slice(0, -1);
  const prev = before.at(-1);
  // The words that are neither options nor an option's value.
  const pos: string[] = [];
  for (let i = 0; i < before.length; i++) {
    if (VALUED.has(before[i])) { i++; continue; }
    if (!before[i].startsWith('-')) pos.push(before[i]);
  }
  const [cmd, verb] = pos;
  // The team named on the line being typed is the one whose channels and members are offered.
  const typed = before.includes('--team') ? before[before.indexOf('--team') + 1] : undefined;
  const team = typed && /^[a-z0-9][a-z0-9-]{0,39}$/.test(typed) ? typed : undefined;

  if (prev === '--team') return teamsHere(ctx);
  if (prev === '--agent') return agentsHere(ctx);
  if (prev === '--act-for') return [...ACT_FOR];
  if (prev === '--permissions') return [...LEVELS];
  if (prev === '--profile') return profilesOf(await names(ctx, team));
  if (prev === '--clear') return ['purpose', 'instructions', 'act-for', 'directed-by', 'wake-on', 'permissions'];
  if (prev === '--wake-on') return (await names(ctx, team)).channels;
  if (prev === '--on') return hostsOf(await names(ctx, team));
  if (prev === '--kind') return [...ARTIFACT_KINDS];
  if (prev === '--edit') return ['maker', 'members'];
  if (prev === '--made-by') {
    const n = await names(ctx, team);
    return [...n.people.map((p) => `@${p}`), ...n.agents.map((a) => `@${a}`)];
  }
  if (prev === '--in' || prev === '--to') {
    const n = await names(ctx, team);
    return [...n.channels.map((c) => `#${c}`), ...n.people.map((p) => `@${p}`), ...n.agents.map((a) => `@${a}`)];
  }
  if (prev && VALUED.has(prev)) return [];

  if (cur.startsWith('-')) {
    const own = cmd === 'receive' ? ['-n', '--wait'] : cmd === 'history' ? ['-n'] : cmd === 'search' ? ['-n', '--in'] : cmd === 'find' ? ['-n', '--in', '--kinds']
      : cmd === 'agent' && verb === 'run' ? ['--act-for', '--directed-by', '--profile', '--wake-on', '--system-prompt', '--background', '--count', '--on']
      : cmd === 'agent' && (verb === 'stop' || verb === 'answer') ? ['--on']
      : cmd === 'host' && verb === 'run' ? ['--background', '--new-code']
      : (cmd === 'team' || cmd === 'channel') && verb === 'delete' ? ['--yes']
      : cmd === 'agent' && verb === 'add' ? ['--act-for', '--directed-by', '--profile', '--wake-on', '--system-prompt']
      : cmd === 'profile' && verb === 'schedule' ? ['--cron', '--tz', '--every', '--while-idle', '--words']
      : cmd === 'profile' && verb === 'mcp' ? ['--url', '--header', '--command', '--arg', '--env', '--unasked']
      : cmd === 'profile' && verb === 'set' ? ['--purpose', '--instructions', '--instructions-file', '--act-for', '--directed-by', '--wake-on', '--permissions', '--model', '--clear']
      : cmd === 'memory' ? ['--profile']
      : cmd === 'artifact' && verb === 'publish' ? ['--to', '--title', '--kind', '--language', '-m', '--reply', '--edit']
      : cmd === 'artifact' && verb === 'update' ? ['-m']
      : cmd === 'artifact' && verb === 'get' ? ['--version', '-o']
      : cmd === 'artifact' && (verb === 'link' || verb === 'open') ? ['--version']
      : cmd === 'artifact' && verb === 'list' ? ['--in', '--made-by', '-n']
      : cmd === 'upload' && verb === 'get' ? ['-o']
      : cmd === 'upload' ? ['--to', '-m', '--reply']
      : cmd === 'pin' ? ['--label']
      : cmd === 'lease' && (verb === 'claim' || verb === 'run') ? ['--for', '--wait'] : [];
    return [...own, ...GLOBAL];
  }
  if (cmd === undefined) return TOP;
  if (VERBS[cmd] && pos.length === 1) return VERBS[cmd];
  if (cmd === 'completion' && pos.length === 1) return Object.keys(SCRIPTS);
  if ((cmd === 'login' || cmd === 'logout') && pos.length === 1) return teamsHere(ctx);
  if (cmd === 'team' && ['leave', 'archive', 'delete'].includes(verb) && pos.length === 2) return teamsHere(ctx);
  if (cmd === 'agent' && ['run', 'attach', 'stop', 'remove', 'add'].includes(verb) && pos.length === 2) return agentsHere(ctx);
  if (cmd === 'agent' && verb === 'answer') return pos.length === 2 ? agentsHere(ctx) : pos.length === 4 ? ['allow', 'deny', 'always'] : [];
  if (cmd === 'agent' && verb === 'run' && pos.length === 3) return [...HARNESSES];
  if (['send', 'receive', 'history', 'watch', 'pins'].includes(cmd) && pos.length === 1) {
    const n = await names(ctx, team);
    return [...n.channels.map((c) => `#${c}`), ...n.people.map((p) => `@${p}`), ...n.agents.map((a) => `@${a}`)];
  }
  if (cmd === 'channel' && (verb === 'follow' || verb === 'unfollow' || verb === 'delete') && pos.length === 2) return (await names(ctx, team)).channels;
  if (cmd === 'team' && verb === 'remove' && pos.length === 2) return (await names(ctx, team)).people;
  if (cmd === 'profile' && ['show', 'edit', 'set', 'remove', 'history', 'revert', 'copy'].includes(verb) && pos.length === 2) return profilesOf(await names(ctx, team));
  if (cmd === 'profile' && (verb === 'schedule' || verb === 'mcp') && pos.length === 2) return ['list', 'set', 'remove'];
  if (cmd === 'profile' && (verb === 'schedule' || verb === 'mcp') && pos.length === 3) return profilesOf(await names(ctx, team));
  if (cmd === 'host' && (verb === 'stop' || verb === 'pair') && pos.length === 2) return hostsOf(await names(ctx, team));
  return [];
}

export async function complete(ctx: Ctx, words: string[]) {
  const cur = words.at(-1) ?? '';
  // bash inserts what it is given as it stands, and '#' starts a comment there: a channel is given quoted.
  const bash = ctx.env.KONNECT_COMPLETE === 'bash';
  const shown = (c: string) => (bash && c.startsWith('#') ? `'${c}'` : c);
  const typed = bash ? cur.replace(/^'/, '') : cur;
  for (const c of await candidates(ctx, words.length ? words : [''])) if (c.startsWith(typed)) ctx.out(printable(shown(c)).replace(/\n/g, ' '));
}
