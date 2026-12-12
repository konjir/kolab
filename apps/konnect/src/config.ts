/**
 * A person's instructions, their profiles and their agents' memory, as konnect reads them from the
 * service (docs/plans/konnect-feature-gaps.md, "Instructions, profiles and memory"):
 *
 *   instructions   the person's own words, for every agent of theirs
 *   a profile      a name, what it is for, instructions, and how an agent that runs with it behaves
 *   memory         named notes, the person's own or one profile's; the index is each note's name and one line
 *
 * Each has two layers (docs/plans/konnect-links-search-layers.md): the base, the person's own in
 * every team, and their layer for the team an agent runs in, read over it as nested CLAUDE.md files
 * are. The service gives them merged: the base's instructions and then the team's, each field of a
 * profile from the layer that sets it, and one note of each name, the team's over the base's, each
 * saying which layer it came from (`from`).
 *
 * An agent runs with the profile named where it starts (`--profile`, KONNECT_PROFILE), else with
 * the profile of its own name when its person has one. `researcher-1` to `researcher-<n>`, which
 * `--count` starts, run with `researcher` when they have none of their own name. Started here,
 * an agent that only happens to end in a number is not taken for one. Started in the background
 * or on a host (`--on`), konnect can't tell a counted name from another, so any name ending in
 * `-<n>` with no profile of its own runs with the profile of the name before it: its instructions
 * and memory alone, since whom it acts for and what wakes it come from the one who started it.
 *
 * What an agent's konnect last read is kept beside the agent's login (`<name>.config.json`): it is
 * what the agent starts from when the service can't be reached, and what a later read is compared
 * with, so the agent is told once when its instructions changed while it ran.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ActFor, Level } from './args.js';
import type { TeamClient } from './client.js';
import type { ProfileSchedule } from './schedule.js';

/** A profile's name, as the service takes one: an agent's label. */
export const PROFILE = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** A note's name. */
export const NOTE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The most characters of instructions, of a note, and of each one's one line. */
export const MAX_INSTRUCTIONS = 16_000, MAX_NOTE = 8_000, MAX_LINE = 200;

/** How far a profile's agent goes unasked: the level `konnect agent run` holds its harness to, capped by the machine's allowance (allowance.ts). */
export interface Permissions { level: Level; allow?: string[] }
export interface Profile {
  name: string; purpose: string; instructions: string;
  act_for: ActFor | null; directed_by: string[]; wake_on: string[]; permissions: Permissions | null;
  /** Its schedules (schedule.ts); none from a service that keeps none yet. */
  schedules?: ProfileSchedule[];
  /** The base's version, or the one layer's read; merged, team_version is the team's layer's (0 when it has none). */
  version: number; updated_by: string; updated_at: string; team_version?: number;
  /** Merged: the layer each field came from, `base` or the team. */
  from?: Record<string, string>;
  /** A team's layer's own: the fields it sets over the base's. */
  sets?: string[];
}
export type ProfileLine = Omit<Profile, 'instructions'> & { instructions_chars: number; notes: number };
/** A note's line in the memory index: `profile` is '' for the person's own; `from` is its layer, `base` or the team (none from a service older than layers). */
export interface NoteLine { profile: string; name: string; summary: string; version: number; updated_by: string; updated_at: string; from?: string }
export interface Note extends NoteLine { text: string }
/**
 * What an agent's konnect reads as it starts (konjir_read_agent_config): the base's instructions, and
 * the team's layer's (`team_instructions`, none from a service older than layers), read after them.
 */
export interface AgentConfig { owner: string; team?: string; instructions: { text: string; version: number }; team_instructions?: { text: string; version: number }; profile: Profile | null; notes: NoteLine[] }
/** Which layer a command or a tool names: the base, the person's own in every team, or the team's. */
export type Layer = 'base' | 'team';
/** Whether a note or a profile's field is the team's layer's, not the base's. */
export const inTeamLayer = (from: string | undefined) => from !== undefined && from !== 'base';
/**
 * Where a write of `fields` of profile `p`, as it is read merged, goes when it names no layer: to
 * the layer each field comes from, so what is written is what an agent in this team then reads.
 * The team's layer, with its version, when they all come from it (as every field of a profile
 * only the team has does); else the base, with its version (none for a new profile). Fields from
 * both are no one write: `split` says which are which, for the caller to say so.
 */
export function layerFor(p: Profile | null | undefined, fields: string[]): { layer?: Layer; version?: number; split?: undefined } | { split: { team: string[]; base: string[] } } {
  const team = fields.filter((f) => inTeamLayer(p?.from?.[f]));
  if (!team.length) return { version: p?.version || undefined };
  const base = fields.filter((f) => !team.includes(f));
  if (base.length) return { split: { team, base } };
  return { layer: 'team', version: p?.team_version || undefined };
}
/** One write to a profile or a note (konjir_list_config_versions). */
export interface ConfigVersion {
  /** Its layer: `base`, or the team; none from a service older than layers. */
  from?: string;
  kind: 'profile' | 'note'; profile: string; note?: string; version: number; written_by: string; by_agent: boolean; written_at: string;
  reverted_from?: number; removed?: true; content?: Record<string, unknown>;
}
/** What a write of a profile names: only what changes. */
export interface ProfileChanges { purpose?: string; instructions?: string; act_for?: ActFor | null; directed_by?: string[]; wake_on?: string[]; permissions?: Permissions | null; schedules?: ProfileSchedule[] }

/**
 * What the agent `label` runs under: the person's instructions, the profile `named` or, with none
 * named, the one of the agent's own name, and the memory index. `counted` says the agent is one
 * `--count` named (`researcher-2`): with no profile of its own name it then runs with `researcher`'s.
 */
export async function configFor(c: TeamClient, label: string, named?: string, counted = false): Promise<AgentConfig> {
  if (named) return c.agentConfig(named);
  const own = await c.agentConfig(label);
  const base = label.replace(/-\d+$/, '');
  if (own.profile || !counted || base === label || !PROFILE.test(base)) return own;
  return c.agentConfig(base);
}

/** A configuration with nothing in it: what an agent that started without one is compared with, so it is told of the one it didn't read. */
export const NO_CONFIG: AgentConfig = { owner: '', instructions: { text: '', version: 0 }, profile: null, notes: [] };

/** A stored name as konnect shows it: the person's agent as @owner/name. */
export const writer = (owner: string, actor: string) => (actor.startsWith(`${owner}-`) ? `@${owner}/${actor.slice(owner.length + 1)}` : `@${actor}`);

/**
 * The service's own words for a refusal, with its tools named as whoever reads them calls them: a
 * person on the command line, or an agent with konnect's tools.
 */
export function worded(message: string, to: 'person' | 'agent'): string {
  const names: [RegExp, string, string][] = [
    [/konjir_set_profile with an empty name and empty instructions/g, 'konnect instructions set \'\'', 'konnect_instructions_set with no text'],
    [/konjir_list_profiles/g, 'konnect profile list', 'konnect_profile_list'],
    [/konjir_remove_profile/g, 'konnect profile remove', 'konnect profile remove, which is your owner\'s to run'],
    [/konjir_set_profile/g, 'konnect profile set', 'konnect_profile_set'],
    [/konjir_list_notes/g, 'konnect memory list', 'konnect_memory_list'],
    [/konjir_write_note/g, 'konnect memory edit', 'konnect_memory_write'],
    [/konjir_read_agent_config/g, 'konnect instructions', 'konnect_instructions'],
    [/konjir_remove_note/g, 'konnect memory remove', 'konnect_memory_remove'],
    [/konjir_read_note/g, 'konnect memory show', 'konnect_memory_read'],
    [/konjir_list_config_versions/g, 'konnect profile history', 'konnect profile history, which is your owner\'s to run'],
    [/konjir_revert_config/g, 'konnect profile revert', 'konnect profile revert, which is your owner\'s to run'],
    [/konjir_ran_schedule/g, 'konnect', 'konnect'],
  ];
  // What the service wraps a refusal in: the kind of error before it, and a general word of advice after.
  let said = message.replace(/^[A-Z][A-Za-z]*Error: /, '').replace(/ Read the message and adjust the request\.$/, '');
  for (const [tool, person, agent] of names) said = said.replace(tool, to === 'person' ? person : agent);
  return said.replace(/\bkolab (\S+)/g, 'team $1');
}

// ---- the copy kept beside the agent's login -------------------------------------------------------

/**
 * What is kept: the configuration the agent last read (in its system prompt, or with
 * konnect_instructions); the versions it was last told had changed; and, when it was told, what
 * they had changed to, which is what it starts from when the service can't be reached.
 */
export interface Kept { v: 1; at: string; config: AgentConfig; noticed?: string; latest?: AgentConfig }

/** Where an agent's configuration is kept: beside its login. */
export const configFile = (loginFile: string) => `${loginFile.replace(/\.json$/, '')}.config.json`;

/** Whether `c` is a configuration as the service gives one: what is read from it is checked before it is used or shown. */
export const isConfig = (c: unknown): c is AgentConfig => {
  const x = c as AgentConfig | null;
  return !!x && typeof x === 'object' && typeof x.owner === 'string' && !!x.instructions && typeof x.instructions.text === 'string' && typeof x.instructions.version === 'number'
    && (x.profile === null || (typeof x.profile === 'object' && typeof x.profile.name === 'string' && typeof x.profile.instructions === 'string' && typeof x.profile.version === 'number'))
    && Array.isArray(x.notes) && x.notes.every((n) => !!n && typeof n.name === 'string' && typeof n.summary === 'string' && typeof n.profile === 'string');
};

/** What is kept in `file`, or undefined when nothing is, or it isn't what konnect wrote. */
export function readKept(file: string): Kept | undefined {
  try {
    const k = JSON.parse(readFileSync(file, 'utf8')) as Kept | null;
    return k && typeof k === 'object' && isConfig(k.config) ? { v: 1, at: String(k.at ?? ''), config: k.config, ...(typeof k.noticed === 'string' ? { noticed: k.noticed } : {}), ...(isConfig(k.latest) ? { latest: k.latest } : {}) } : undefined;
  } catch { return undefined; }
}

const write = (file: string, kept: Kept) => {
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(kept), { mode: 0o600 });
    renameSync(tmp, file);
  } catch { /* nothing is kept: the next read keeps it */ }
};

/** Keeps `config` as what the agent last read: what it runs under from here on. */
export function keepConfig(file: string, config: AgentConfig) {
  write(file, { v: 1, at: new Date().toISOString(), config });
}

/**
 * The versions of what an agent is told: its person's instructions and its profile's, in both
 * layers. Memory is not instructions. A layer of the team's that has none adds nothing, so a copy
 * kept before layers compares as it did.
 */
const versions = (c: AgentConfig) => `${c.instructions.version}${c.team_instructions?.version ? `+${c.team_instructions.version}` : ''}/${c.profile ? `${c.profile.name}@${c.profile.version}${c.profile.team_version ? `+${c.profile.team_version}` : ''}` : ''}`;

/**
 * What to tell an agent whose instructions are `now`, when they aren't what it last read (`kept`)
 * and it hasn't been told so already; undefined otherwise, and when nothing was kept to compare with.
 */
export function changeNotice(kept: Kept | undefined, now: AgentConfig): string | undefined {
  if (!kept || versions(kept.config) === versions(now) || kept.noticed === versions(now)) return undefined;
  const was = kept.config;
  const what = [
    ...(was.instructions.version !== now.instructions.version ? ['your owner\'s instructions'] : []),
    ...((was.team_instructions?.version ?? 0) !== (now.team_instructions?.version ?? 0) ? [`your owner's instructions for ${now.team ?? 'this team'}`] : []),
    ...(was.profile?.name !== now.profile?.name || was.profile?.version !== now.profile?.version || (was.profile?.team_version ?? 0) !== (now.profile?.team_version ?? 0) ? [now.profile ? `your profile ${now.profile.name}` : `your profile ${was.profile?.name ?? ''}, which is gone`] : []),
  ];
  return `Your instructions in konnect changed since you last read them: ${what.join(', and ')}. Read them as they are now with konnect_instructions, and work from them from here on.`;
}

/** Keeps that the agent was told its instructions changed to `now`, so it is told once. */
export function saidChange(file: string, now: AgentConfig) {
  const kept = readKept(file);
  if (kept) write(file, { ...kept, noticed: versions(now), latest: now });
}

/**
 * Reads what the agent runs under now, and gives the notice when it changed from what is kept in
 * `file`. Nothing is marked: `saidChange` does that, once the agent has been told. A service that
 * can't be asked, or keeps no instructions yet, gives none.
 */
export async function lookForChange(c: TeamClient, label: string, named: string | undefined, file: string): Promise<{ notice: string; now: AgentConfig } | undefined> {
  const looked = await lookNow(c, label, named, file);
  return looked?.notice ? { notice: looked.notice, now: looked.now } : undefined;
}

/**
 * What the agent runs under now, with the notice when it changed from what is kept in `file`: the
 * same look as `lookForChange`, for one who wants what was read either way (its schedules, which
 * are followed as they are now whether or not the agent has been told). Undefined when the service
 * can't be asked or keeps none.
 */
export async function lookNow(c: TeamClient, label: string, named: string | undefined, file: string): Promise<{ now: AgentConfig; notice?: string } | undefined> {
  let now: AgentConfig;
  try { now = await configFor(c, label, named); } catch { return undefined; }
  if (!isConfig(now)) return undefined;
  const notice = readKept(file) ? changeNotice(readKept(file), now) : undefined;
  return { now, ...(notice ? { notice } : {}) };
}

/** Whether a signal changed nothing in what it signalled: a write to the person's instructions, profiles or memory is signalled so. */
export const sameBody = (before: unknown, after: unknown) => { try { return JSON.stringify(before) === JSON.stringify(after); } catch { return false; } };

// ---- what an agent is shown -------------------------------------------------------------------

/**
 * The memory index as lines: the person's own notes, then the profile's, each in the base and then
 * in the team's layer. Without a note in the team's layer, it reads as it did before layers. Empty
 * when there are none.
 */
export function memoryIndex(config: AgentConfig): string[] {
  const team = config.team ?? 'this team';
  const layered = config.notes.some((n) => inTeamLayer(n.from));
  const line = (n: NoteLine) => `- ${n.name}: ${n.summary}`;
  const scopes = ['', ...new Set(config.notes.filter((n) => n.profile !== '').map((n) => n.profile))];
  return scopes.flatMap((p) => {
    const read = p ? `(konnect_memory_read name=<note> profile=${p})` : '(konnect_memory_read name=<note>)';
    const base = config.notes.filter((n) => n.profile === p && !inTeamLayer(n.from));
    const here = config.notes.filter((n) => n.profile === p && inTeamLayer(n.from));
    const whose = p ? `your profile ${p}'s` : 'your owner\'s own';
    return [
      ...(base.length ? [`Memory, ${whose}${p ? '' : ', which every agent of theirs reads'}${layered ? ' in every team' : ''} ${read}:\n${base.map(line).join('\n')}`] : []),
      ...(here.length ? [`Memory, ${whose} in ${team}${p ? '' : ', which every agent of theirs reads there'} ${read}:\n${here.map(line).join('\n')}`] : []),
    ];
  });
}
