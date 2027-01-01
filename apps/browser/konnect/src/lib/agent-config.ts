/**
 * A person's instructions, agent profiles and memory, as konnect's screens show and check them
 * (ported from the Expo app's src/kolab/agent-config.ts): what their agents are told and how they
 * behave, kept by the server for the person in each team they are in (migration 0081): the screen
 * reads and writes the team it is in. Read and written by the person and their own agents alone.
 * Every write is a version, and names the version it read: one over a newer version is refused, and
 * the screen offers to read again. The calls are konnect-client's (readConfig, setProfile,
 * writeNote, versions, revert, …).
 */
import {
  AGENT_LABEL, CHANNEL_NAME, HARNESSES, OPENCODE2_KONNECT, runLine, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_MCP, MAX_PROFILE_PURPOSE, MAX_PROFILE_REMINDER,
  McpProblem, NOTE_NAME, PROFILE_NAME, checkMcpServer, checkModels, namedIn, textLength,
  HARNESS_NAMES, type ActFor, type AgentProfile, type AgentRuns, type AgentStatus, type ConfigVersion, type Harness, type PermissionLevel, type ProfileMcp, type ProfileModels, type ProfilePermissions,
} from '@konjir/types';
import { KonnectRefused, type ProfileChanges } from '@konjir/konnect-client';
import { written, type Schedule } from './config/schedules.ts';

// ---- what the screens say and check ----

export const LIMITS = { instructions: MAX_PROFILE_INSTRUCTIONS, purpose: MAX_PROFILE_PURPOSE, reminder: MAX_PROFILE_REMINDER, summary: MAX_NOTE_SUMMARY, note: MAX_NOTE_TEXT } as const;

/** A count shows once a text is within a fifth of its limit, as the composer's does near the end. */
export const countShows = (text: string, max: number) => textLength(text) > max - Math.min(2_000, Math.ceil(max / 5));
export const isOver = (text: string, max: number) => textLength(text) > max;
export const countOf = (text: string, max: number) => `${textLength(text).toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`;

/**
 * True when the server refused a write because what it read is no longer the newest ("… is at
 * version 4 now, and this write read version 3…"), or named no version of something there by now,
 * or what it read is gone meanwhile: the screen offers to reload.
 */
export const isStale = (e: unknown) => e instanceof KonnectRefused && /\b(is|are) at version \d+|\bthere is no .+ to have read at version \d+/.test(e.message);

/**
 * True when the versions of the person's own instructions were asked for and refused because they
 * have written none yet ("ann has written no instructions of their own yet: there is no version of
 * them"): their history has nothing to list, which is no error.
 */
export const isUnwritten = (e: unknown) => e instanceof KonnectRefused && /\bhas written no instructions of their own yet: there is no version of them\b/.test(e.message);

/**
 * What went wrong, for a person to read: the server words its refusals for whoever calls its tools,
 * so the kind of error it leads with and the tools it names are left out.
 */
export function saidOf(e: unknown): string {
  const said = (e instanceof Error ? e.message : String(e))
    .replace(/^(?:[A-Z][A-Za-z]*Error: )+/, '')
    .replace(/\s*\((?:[^()]*\s)?konjir_[a-z_]+[^()]*\)/g, '')
    .replace(/[:,] (?:as )?konjir_[a-z_]+ (?:lists|numbers) them/g, '')
    .replace(/\bkonjir_[a-z_]+\b/g, 'konnect')
    .trim();
  return said.replace(/^./, (c) => c.toUpperCase());
}

/** What is wrong with a new profile's name, or nothing. */
export function profileNameProblem(name: string, have: readonly string[] = []): string | undefined {
  if (!PROFILE_NAME.test(name)) return 'A profile\'s name is lowercase letters, digits and -, starting with a letter or digit, at most 24.';
  if (have.includes(name)) return `You already have a profile ${name}.`;
  return undefined;
}

/** What is wrong with a new note's name, or nothing. */
export function noteNameProblem(name: string, have: readonly string[] = []): string | undefined {
  if (!NOTE_NAME.test(name)) return 'A note\'s name is lowercase letters, digits and -, starting with a letter or digit, at most 40.';
  if (have.includes(name)) return `There is already a note ${name} here.`;
  return undefined;
}

/** A name as typed: lowercase, with no spaces. */
export const asName = (typed: string) => typed.toLowerCase().replace(/\s+/g, '-');

/** Names typed in one line, separated by commas or spaces, an `@` or `#` before one dropped, each once. */
export const namesOf = (typed: string) => [...new Set(typed.split(/[\s,]+/).map((s) => s.replace(/^[@#]/, '').toLowerCase()).filter(Boolean))];

/** GitHub usernames typed in one line, an `@` before one dropped, each once whatever its case, as typed. */
export const accountsOf = (typed: string) => {
  const out: string[] = [];
  for (const s of typed.split(/[\s,]+/).map((x) => x.replace(/^@/, '')).filter(Boolean)) if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  return out;
};

/** What is wrong with the agents a profile is directed by, or nothing. */
export function directedByProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_PROFILE_LIST) return `A profile names at most ${MAX_PROFILE_LIST} agents.`;
  const bad = names.find((n) => !PROFILE_NAME.test(n));
  return bad ? `${bad} isn't an agent's label: lowercase letters, digits and -.` : undefined;
}

/** What is wrong with the channels that wake a profile's agent, or nothing. */
export function wakeOnProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_PROFILE_LIST) return `A profile names at most ${MAX_PROFILE_LIST} channels.`;
  const bad = names.find((n) => !CHANNEL_NAME.test(n));
  return bad ? `${bad} isn't a channel's name.` : undefined;
}

/**
 * Whose messages a profile's agent carries out. A profile that names nobody (`act_for` null) is
 * shown as Me, which is how konnect's command line reads it; only a choice writes one.
 */
export const ACT_FOR_CHOICES: { value: ActFor; label: string; says: string }[] = [
  { value: 'me', label: 'Only me', says: 'It answers anyone, but carries out only what you ask.' },
  { value: 'team', label: 'Anyone in the team', says: 'It carries out what any member asks. It can\'t change your instructions, profiles, schedules or memory.' },
  { value: 'nobody', label: 'Nobody', says: 'It reads and answers, and carries out nothing it is asked in konnect.' },
];
/** The choice a profile's `act_for` shows as. */
export const actForShown = (act_for: ActFor | null | undefined): ActFor => act_for ?? 'me';

/** The three levels (docs/plans/konnect-agent-config.md, 8), each with what the agent does without asking. A profile that names none is ask. */
export const LEVEL_CHOICES: { value: PermissionLevel; label: string; says: string }[] = [
  { value: 'ask', label: 'Ask', says: 'It asks before it changes anything.' },
  { value: 'edits', label: 'Edits', says: 'It edits files in its folder without asking. Claude Code and OpenCode still ask before most commands; Codex runs them in that folder without asking.' },
  { value: 'all', label: 'All', says: 'It never asks: any file, any command, the network.' },
];

/** A model for each harness, as the form holds them: '' for the harness's own default. */
export type ModelsDraft = Record<Harness, string>;

/** A profile's fields as its form holds them; its schedules without when each last ran, which is never written. */
export interface ProfileDraft {
  purpose: string; instructions: string; reminder: string; act_for: ActFor | null; directed_by: string[]; wake_on: string[]; level: PermissionLevel;
  mcp: ProfileMcp[]; models: ModelsDraft; schedules: Schedule[];
}

/** The models a profile names, one field for each harness. */
export const modelsDraftOf = (m: ProfileModels | undefined): ModelsDraft => Object.fromEntries(HARNESSES.map((h) => [h, m?.[h] ?? ''])) as ModelsDraft;
/** The models a form names: none for an empty field. */
export const modelsOf = (d: ModelsDraft): ProfileModels => Object.fromEntries(HARNESSES.flatMap((h) => (d[h].trim() ? [[h, d[h].trim()]] : []))) as ProfileModels;

/** An older service's profile has no reminder, mcp, models or schedules: read as none. */
export const draftOf = (p: Pick<AgentProfile, 'purpose' | 'instructions' | 'act_for' | 'directed_by' | 'wake_on' | 'permissions'> & Partial<Pick<AgentProfile, 'reminder' | 'mcp' | 'models' | 'schedules'>>): ProfileDraft => ({
  purpose: p.purpose, instructions: p.instructions, reminder: p.reminder ?? '', act_for: p.act_for, directed_by: [...p.directed_by], wake_on: [...p.wake_on], level: p.permissions?.level ?? 'ask',
  mcp: structuredClone(p.mcp ?? []), models: modelsDraftOf(p.models), schedules: (p.schedules ?? []).map(written),
});

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The permissions a draft asks for: its level. */
export const permissionsOf = (d: Pick<ProfileDraft, 'level'>): ProfilePermissions => ({ level: d.level });

/** What a draft changes of the profile it was read from: only that is sent. */
export function changesOf(read: ProfileDraft, d: ProfileDraft): ProfileChanges {
  const out: ProfileChanges = {};
  if (d.purpose.trim() !== read.purpose.trim()) out.purpose = d.purpose.trim();
  if (d.instructions !== read.instructions) out.instructions = d.instructions;
  if (d.reminder.trim() !== read.reminder.trim()) out.reminder = d.reminder.trim();
  if (d.act_for !== read.act_for) out.act_for = d.act_for;
  if (!same(d.directed_by, read.directed_by)) out.directed_by = [...d.directed_by];
  if (!same(d.wake_on, read.wake_on)) out.wake_on = [...d.wake_on];
  if (d.level !== read.level) out.permissions = permissionsOf(d);
  if (JSON.stringify(d.mcp) !== JSON.stringify(read.mcp)) out.mcp = structuredClone(d.mcp);
  if (JSON.stringify(d.schedules) !== JSON.stringify(read.schedules)) out.schedules = structuredClone(d.schedules);
  const models = modelsOf(d.models);
  if (JSON.stringify(models) !== JSON.stringify(modelsOf(read.models))) out.models = models;
  return out;
}

/**
 * When a saved change reaches an agent already running: `live`, soon after, as konnect's CLI tells it
 * (changeNotice, config.ts; ScheduleTimer); `start`, once it is restarted, being fixed as it starts
 * (profileSays, levelFor and profileStart, cmd-agent.ts). This changes when the CLI does.
 */
export type Reach = 'live' | 'start';
export const REACHES: Record<Reach, { title: string; says: string }> = {
  live: { title: 'Applies without a restart', says: 'A running agent picks these up shortly after you save, or when its current turn ends.' },
  start: { title: 'Applies after a restart', says: 'A running agent keeps what it started with until you stop it and start it again.' },
};

/**
 * Each of a profile's settings by its one name, wherever a screen speaks of it, and `konnect profile
 * show` too (settings, apps/konnect/src/cmd-config.ts); and when a change to it reaches a running
 * agent. Who gives it work is one setting, kept in two fields: its owner's leads count with "Only me".
 */
export const SETTINGS = {
  purpose: { name: 'Purpose', reach: 'live' },
  instructions: { name: 'Instructions', reach: 'live' },
  reminder: { name: 'Reminder', reach: 'live' },
  schedules: { name: 'Schedules', reach: 'live' },
  act_for: { name: 'Takes work from', reach: 'start' },
  directed_by: { name: 'Takes work from', reach: 'start' },
  permissions: { name: 'Permissions', reach: 'start' },
  wake_on: { name: 'Woken by', reach: 'start' },
  models: { name: 'Model', reach: 'start' },
  mcp: { name: 'MCP servers', reach: 'start' },
} as const satisfies Partial<Record<keyof ProfileChanges, { name: string; reach: Reach }>>;

const listed = (xs: readonly string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** An agent running with a profile: `ours` when it says konnect started it, and so sets at its next start what a restart applies. */
export interface RunningAgent { name: string; ours: boolean }

/**
 * True when a running agent doesn't say konnect started it: it holds an entry `konnect agent add`
 * printed (which says nothing), or its konnect is too old to say. Which of the two can't be told.
 */
export const startUnknown = (runs: AgentRuns | null | undefined) => !runs?.harness;

/** What a profile, or none, gives an agent of those settings a restart applies, in a few words each. */
export function givesSaid(p: Pick<AgentProfile, 'act_for' | 'directed_by' | 'permissions' | 'wake_on'> & Partial<Pick<AgentProfile, 'models' | 'mcp'>> | undefined): { name: string; says: string }[] {
  const from = actForShown(p?.act_for);
  const models = HARNESSES.flatMap((h) => (p?.models?.[h] ? [`${p.models[h]} in ${HARNESS_NAMES[h]}`] : []));
  return [
    { name: SETTINGS.act_for.name, says: [ACT_FOR_CHOICES.find((c) => c.value === from)!.label, ...(from === 'me' ? p?.directed_by ?? [] : [])].join(', ') },
    { name: SETTINGS.permissions.name, says: LEVEL_CHOICES.find((c) => c.value === (p?.permissions?.level ?? 'ask'))!.label },
    { name: SETTINGS.wake_on.name, says: ['Mentions', 'direct messages', ...(p?.wake_on ?? []).map((c) => `#${c}`)].join(', ') },
    ...(models.length ? [{ name: SETTINGS.models.name, says: models.join(', ') }] : []),
    ...(p?.mcp?.length ? [{ name: SETTINGS.mcp.name, says: p.mcp.map((m) => m.name).join(', ') }] : []),
  ];
}

/** Said once a profile is saved: what became of the change in the agents that run with it. `running` is undefined when that isn't known. */
export function savedSaid(changes: ProfileChanges, running: readonly RunningAgent[] | undefined): string {
  if (!running) return 'Saved.';
  if (running.length === 0) return 'Saved. None of your agents is running with this profile, so the change applies when you next start one.';
  const of = (reach: Reach) => [...new Set(Object.entries(SETTINGS).filter(([k, s]) => k in changes && s.reach === reach).map(([, s]) => s.name))];
  const live = of('live'), start = of('start');
  const names = (ours: boolean) => running.filter((a) => a.ours === ours).map((a) => a.name);
  const ours = names(true), others = names(false);
  return ['Saved.',
    ...(live.length ? [`${listed(running.map((a) => a.name))} will get the change to ${listed(live)} shortly, or when the current turn ends.`] : []),
    ...(start.length && ours.length ? [`Restart ${listed(ours)} to apply the change to ${listed(start)}.`] : []),
    ...(start.length && others.length ? [`${listed(others)} may need more than a restart to apply the change to ${listed(start)}: the agent's page says what to do.`] : []),
  ].join(' ');
}

/** What is wrong with a profile's draft, the first thing, or nothing. */
export function draftProblem(d: ProfileDraft): string | undefined {
  if (isOver(d.purpose.trim(), LIMITS.purpose)) return `A purpose is at most ${LIMITS.purpose} characters.`;
  if (isOver(d.instructions, LIMITS.instructions)) return `Instructions are at most ${LIMITS.instructions.toLocaleString('en-US')} characters.`;
  if (isOver(d.reminder.trim(), LIMITS.reminder)) return `A reminder is at most ${LIMITS.reminder} characters.`;
  if (d.mcp.length > MAX_PROFILE_MCP) return `A profile has at most ${MAX_PROFILE_MCP} MCP servers.`;
  return directedByProblem(d.directed_by) ?? wakeOnProblem(d.wake_on) ?? problemOf(() => checkModels(modelsOf(d.models)));
}

// ---- a profile's MCP servers (docs/plans/konnect-agent-config.md, 10.1) ----

/** A name and a value, as a row of the form holds a header or a variable. */
export interface Pair { key: string; value: string }
/** One server as its form holds it while it is written. */
export interface McpForm {
  name: string; kind: 'url' | 'command'; url: string; headers: Pair[]; command: string; args: string[]; env: Pair[]; unasked: boolean;
}

export const emptyMcpForm = (): McpForm => ({ name: '', kind: 'url', url: '', headers: [], command: '', args: [], env: [], unasked: false });

const pairsOf = (r: Record<string, string> | undefined): Pair[] => Object.entries(r ?? {}).map(([key, value]) => ({ key, value }));
/** Rows with a name or a value, as the object a server holds; a row left empty is dropped. */
const recordOf = (rows: Pair[]) => Object.fromEntries(rows.map((p) => [p.key.trim(), p.value.trim()]).filter(([k, v]) => k || v));

/** A server, as its form shows it. */
export const formOf = (s: ProfileMcp): McpForm => ({
  name: s.name, kind: s.url !== undefined ? 'url' : 'command', url: s.url ?? '', headers: pairsOf(s.headers),
  command: s.command ?? '', args: [...(s.args ?? [])], env: pairsOf(s.env), unasked: s.unasked,
});

/** What the form says, as a server: only the fields of its kind; unchecked (mcpFormProblem checks it). */
export function serverOf(f: McpForm): ProfileMcp {
  const name = f.name.trim();
  if (f.kind === 'url') {
    const headers = recordOf(f.headers);
    return { name, url: f.url.trim(), ...(Object.keys(headers).length ? { headers } : {}), unasked: f.unasked };
  }
  const args = f.args.map((a) => a.trim()).filter(Boolean);
  const env = recordOf(f.env);
  return { name, command: f.command.trim(), ...(args.length ? { args } : {}), ...(Object.keys(env).length ? { env } : {}), unasked: f.unasked };
}

const problemOf = (check: () => unknown): string | undefined => {
  try { check(); return undefined; } catch (e) {
    if (e instanceof McpProblem) return `${e.message.replace(/^./, (c) => c.toUpperCase())}.`;
    throw e;
  }
};

/**
 * What is wrong with a server's form, the first thing, or nothing: as the service checks it, and
 * a name another of the profile's servers has. `others`: the profile's other servers.
 */
export function mcpFormProblem(f: McpForm, others: readonly ProfileMcp[]): string | undefined {
  const s = serverOf(f);
  if (others.some((o) => o.name === s.name)) return `This profile has an MCP server ${s.name} already.`;
  if (others.length >= MAX_PROFILE_MCP) return `A profile has at most ${MAX_PROFILE_MCP} MCP servers.`;
  return problemOf(() => checkMcpServer(s));
}

/** Words a token's name holds. */
const SECRET_KEY = /auth|token|secret|password|passwd|api[-_]?key|key$|credential|cookie/i;
/** How tokens often start, and a long run of letters and digits with nothing else. */
const SECRET_VALUE = /^(?:Bearer\s|Basic\s|ghp_|gho_|ghs_|github_pat_|glpat-|sk-|xox[abp]-|AKIA)|^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9_\-+=.]{32,}$/;

/** Whether a header's or a variable's value looks like a secret typed in, rather than a variable named. */
export const looksSecret = (key: string, value: string): boolean => {
  const v = value.trim();
  if (!v || namedIn(v)) return false;
  return SECRET_KEY.test(key) || SECRET_VALUE.test(v);
};

/** Whether a URL holds what looks like a token: in its query, or a user and password. */
export const urlLooksSecret = (url: string): boolean => /[?&](?:token|key|api[-_]?key|access[-_]?token|secret|auth)=|\/\/[^/@]+:[^/@]+@/i.test(url);

/** A server in a line: where it is, or what is run. */
export const mcpWhat = (s: ProfileMcp) => s.url ?? [s.command, ...(s.args ?? [])].join(' ');
/** A server's headers and variables, one line each, as its row shows them: a secret is a variable's name, so nothing is hidden. */
export const mcpSettings = (s: ProfileMcp): string[] => [
  ...Object.entries(s.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
  ...Object.entries(s.env ?? {}).map(([k, v]) => `${k} = ${v}`),
];
/** A program's variables set from others of other names, as [the name it reads, the variable]: Codex can't pass one on. */
export const renamedIn = (s: Pick<ProfileMcp, 'env'>): (readonly [string, string])[] =>
  Object.entries(s.env ?? {}).flatMap(([k, v]) => { const n = namedIn(v); return n && n.name !== k ? [[k, n.name] as const] : []; });
/** Said when Codex is to start without a server whose variables are set from others of other names (`ROOT = ${HOME}`). */
export function codexLeavesOut(server: string, renamed: readonly (readonly [string, string])[]): string {
  const from = renamed.map(([k, n]) => `${k} is set from ${n}`).join(', ');
  const fix = renamed.map(([k, n]) => `${n} = \${${n}}`).join(', ');
  return `In Codex, the agent starts without MCP server ${server}: ${from}, and Codex can only pass a variable on under its own name. Set it as ${fix}, or give ${renamed.map(([k]) => k).join(', ')} a plain value.`;
}

/** Said where a value is typed. */
export const NAME_A_VARIABLE = 'Name a variable, as ${GITHUB_TOKEN}, instead of typing a token: the profile is kept by the service, and each machine supplies the value.';
/** Said under the switch. */
export const UNASKED_EXPLAINED = 'Off, the agent asks before it uses this server\'s tools, unless Permissions is All.';

/**
 * The names a profile may pick from, and those it holds that the team no longer has: `held`, what
 * the profile names; `have`, what the team has now (its channels, or the person's agents in it).
 * Each held name the team has is offered checked; one it hasn't is shown as such, to be taken out.
 */
export function choicesOf(held: readonly string[], have: readonly string[]): { name: string; gone: boolean }[] {
  const there = new Set(have);
  return [...new Set([...have, ...held])].sort().map((name) => ({ name, gone: !there.has(name) })).filter((c) => !c.gone || held.includes(c.name));
}

/** A list with `name` in it, or out of it: a choice ticked or not. */
export const toggled = (list: readonly string[], name: string, on: boolean) => (on ? [...new Set([...list, name])] : list.filter((x) => x !== name));

// ---- how a change is named ----

/** What a version is of, in words: "your instructions", "profile reviewer", "note deploy in your memory". */
export function whatOf(v: Pick<ConfigVersion, 'profile' | 'note'>): string {
  if (v.note) return `note ${v.note} in ${v.profile ? `${v.profile}'s memory` : 'your memory'}`;
  return v.profile ? `profile ${v.profile}` : 'your instructions';
}

/** What a write did, as a verb: "removed", "put back version 2 of", "wrote" (the first) or "changed". */
export function didOf(v: Pick<ConfigVersion, 'version' | 'removed' | 'reverted_from'>): string {
  if (v.removed) return 'removed';
  if (v.reverted_from) return `put back version ${v.reverted_from} of`;
  return v.version === 1 ? 'wrote' : 'changed';
}

/** The same, as what was done to it: "removed", "put back from version 2", "written" or "changed". */
export function doneOf(v: Pick<ConfigVersion, 'version' | 'removed' | 'reverted_from'>): string {
  if (v.removed) return 'removed';
  if (v.reverted_from) return `put back from version ${v.reverted_from}`;
  return v.version === 1 ? 'written' : 'changed';
}

/** A short date and time, as the history lists one: "9 Dec, 14:05". */
export const whenOf = (iso: string | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/** Whether a running agent's profile has moved on since it started: then its instructions reach it as it runs, and its level, model and MCP servers at its next start. */
export const behind = (r: AgentRuns | null | undefined, now: { name: string; version: number } | undefined) =>
  !!r?.profile && !!now && r.profile === now.name && r.profile_version !== null && now.version > r.profile_version;

// ---- the board of a person's agents (docs/plans/konnect-control-board.md, step 1) ----

/** A harness by its name, or as the agent said it. */
export const harnessName = (harness: string) => (HARNESS_NAMES as Record<string, string>)[harness] ?? harness;

/** An agent's state in a word, beside its dot; what it waits for or how it failed is said by needsOf. */
const STATE_WORDS: Record<string, string> = { working: 'Working', running: 'Running', idle: 'Idle', blocked: 'Blocked', failed: 'Failed' };
export const stateWord = (state: string | null | undefined) => STATE_WORDS[state ?? ''] ?? 'Not running';

/**
 * What an agent needs of its owner, each in a few words, the most pressing first; none when it
 * needs nothing. The note is its harness's own words, said with the first of blocked and failed.
 */
export function needsOf(a: Pick<AgentStatus, 'needs_you' | 'note'>): string[] {
  const n = a.needs_you;
  const note = a.note ? `: ${a.note}` : '';
  return [
    ...(n.blocked ? [`Waiting on you${note}`] : []),
    ...(n.failed ? [`Its last turn failed${n.blocked ? '' : note}`] : []),
    ...(n.not_running_with_unread ? [`${n.not_running_with_unread} unread, not running`] : []),
    ...(n.mentioned_unread ? [`${n.mentioned_unread} for you`] : []),
    ...(n.capped ? [`${n.capped} past the reply cap`] : []),
  ];
}

/** Said of an agent that runs and hasn't said what it started with: it uses an entry of konnect agent add, or an older konnect. */
export const RUNS_UNSAID = 'doesn\'t say how it was started';

/**
 * What a running agent started with, in a row: harness · machine · level · profile; one that runs
 * and hasn't said, that its konnect is too old to (the profile kept for it is what its next start
 * takes, not what it runs with); one that isn't running, the profile kept for it alone.
 */
export function boardRuns(a: Pick<AgentStatus, 'state' | 'runs' | 'profile'>): string {
  const r = a.runs;
  if (!r) return a.state ? RUNS_UNSAID : a.profile ?? '';
  return [r.harness ? harnessName(r.harness) : null, r.machine, r.level, r.profile].filter(Boolean).join(' · ');
}

/** The board's order: the agents that need their owner, then those running, then the stopped, each by name. */
export function boardOrder<A extends Pick<AgentStatus, 'agent' | 'state' | 'needs_you' | 'note'>>(agents: readonly A[], nameOf: (a: A) => string = (a) => a.agent): A[] {
  const rank = (a: A) => (needsOf(a).length ? 0 : a.state ? 1 : 2);
  return [...agents].sort((a, b) => rank(a) - rank(b) || nameOf(a).localeCompare(nameOf(b)));
}

// ---- the command to run (docs/plans/konnect-agent-config.md, 13) ----

/** A profile the panel offers: the agent's kept one first, then the person's others; `kept` marks the agent's own. */
export interface RunProfile { name: string; purpose?: string; kept: boolean }
/** The panel's profiles for an agent that keeps `kept` (null: none; undefined: a new agent): its own first, then the rest by name. */
export function runProfiles(profiles: readonly Pick<AgentProfile, 'name' | 'purpose'>[], kept: string | null | undefined): RunProfile[] {
  const rest = profiles.filter((p) => p.name !== kept).map((p) => ({ name: p.name, ...(p.purpose ? { purpose: p.purpose } : {}), kept: false })).sort((a, b) => a.name.localeCompare(b.name));
  const own = kept ? profiles.find((p) => p.name === kept) : undefined;
  return own ? [{ name: own.name, ...(own.purpose ? { purpose: own.purpose } : {}), kept: true }, ...rest] : rest;
}

/**
 * The panel's line, or why there is none yet: `profile` null is none (`--profile ''` for an agent
 * that keeps one, nothing for one that keeps none), and `--team` only for someone in more than
 * one team.
 */
export function panelLine(c: { agent: string; harness: Harness; profile: string | null; kept: string | null | undefined; team: string; teams: number }): { line: string } | { problem: string } {
  if (!c.agent) return { problem: 'Name the agent: one of yours, or a new one.' };
  if (!AGENT_LABEL.test(c.agent)) return { problem: 'An agent\'s name is 1 to 24 lowercase letters, digits and -, such as researcher-2.' };
  const profile = c.profile ?? (c.kept ? '' : undefined);
  return { line: runLine({ agent: c.agent, harness: c.harness, ...(profile !== undefined ? { profile } : {}), ...(c.teams > 1 ? { team: c.team } : {}) }) };
}

/**
 * What the chosen harness can't hold of a profile, in a sentence each (section 11): Codex passes a
 * program's variable through under its own name, so one held under another name can't be given to
 * it without konnect reading the secret, and that server is left out there.
 */
export function harnessCannot(harness: Harness, profile: Pick<AgentProfile, 'mcp'> | undefined): string[] {
  if (harness !== 'codex' || !profile?.mcp) return [];
  return profile.mcp.flatMap((s) => {
    const renamed = renamedIn(s);
    return renamed.length ? [codexLeavesOut(s.name, renamed)] : [];
  });
}

/** Said under the line with OpenCode chosen. */
export const OPENCODE2_SAID = `OpenCode 2 needs konnect ${OPENCODE2_KONNECT} or later on the machine; an earlier one runs OpenCode 1 alone.`;

// ---- copy from another team (section 7) ----

/** The person's other teams, by name, to copy from. */
export const otherTeams = (teams: readonly { team: string }[] | undefined, here: string) => (teams ?? []).map((t) => t.team).filter((t) => t !== here).sort();
