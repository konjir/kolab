/**
 * A person's instructions, their profiles and their agents' memory, as konnect reads them from the
 * service (docs/plans/konnect-feature-gaps.md, "Instructions, profiles and memory"):
 *
 *   instructions   the person's own words, for every agent of theirs
 *   a profile      a name, what it is for, instructions, and how an agent that runs with it behaves
 *   memory         named notes, the person's own or one profile's; the index is each note's name and one line
 *
 * A person keeps one copy of each in every team they are in (docs/plans/konnect-agent-config.md),
 * and an agent is given its team's. A service that still has layers (a fork not yet upgraded) also
 * sends `team_instructions`, the person's for the team, which an agent is given after their own:
 * that one read is all konnect keeps of layers.
 *
 * An agent runs with the profile its person keeps for it in the team (agent_runs_with,
 * docs/plans/konnect-agent-config.md, 9.1): chosen in the app, or by --profile on `konnect agent
 * run` and `add`, which keeps it. A profile named where it starts (KONNECT_PROFILE, in an entry an
 * earlier konnect printed) is read only when none is kept, as is any against a service that keeps
 * none. What an agent is called no longer chooses its profile.
 *
 * What an agent's konnect last read is kept beside the agent's login (`<name>.config.json`): it is
 * what the agent starts from when the service can't be reached, and what a later read is compared
 * with, so the agent is told once when its instructions changed while it ran.
 */
import type { ProfileMcp, ProfileModels } from './mcp-check.js';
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

/** How far a profile's agent goes unasked: the level `konnect agent run` holds its harness to (levels.ts). */
export interface Permissions { level: Level }
export interface Profile {
  name: string; purpose: string; instructions: string;
  act_for: ActFor | null; directed_by: string[]; wake_on: string[]; permissions: Permissions | null;
  /** Its schedules (schedule.ts); none from a service that keeps none yet. */
  schedules?: ProfileSchedule[];
  /** Its MCP servers and models (docs/plans/konnect-agent-config.md, 10); none from a service older than them. */
  mcp?: ProfileMcp[];
  models?: ProfileModels;
  version: number; updated_by: string; updated_at: string;
}
export type ProfileLine = Omit<Profile, 'instructions'> & { instructions_chars: number; notes: number };
/** A note's line in the memory index: `profile` is '' for the person's own. */
export interface NoteLine { profile: string; name: string; summary: string; version: number; updated_by: string; updated_at: string }
export interface Note extends NoteLine { text: string }
/**
 * A team's guidance (docs/plans/konnect-control-board.md, step 5): one text a team, which its owner
 * writes in konnect's app, told to every agent in it after konnect's own words and before its
 * owner's instructions. Its version counts its writes, from 0 for one never written. konnect only
 * reads it: no command and no tool of an agent's writes it.
 */
export interface Guidance { text: string; version: number; set_by: string | null; set_at: string | null }
/**
 * What an agent's konnect reads as it starts (konjir_read_agent_config). `team_instructions` comes
 * only from a service that still has layers, and is given to the agent after `instructions`.
 * `guidance` is the team's, not the person's, and comes from a service that keeps one.
 */
export interface AgentConfig { owner: string; team?: string; instructions: { text: string; version: number }; team_instructions?: { text: string; version: number }; profile: Profile | null; notes: NoteLine[]; agent?: { name: string; profile: string | null }; guidance?: Guidance }
/** One write to a profile or a note (konjir_list_config_versions). */
export interface ConfigVersion {
  kind: 'profile' | 'note'; profile: string; note?: string; version: number; written_by: string; by_agent: boolean; written_at: string;
  reverted_from?: number; removed?: true; content?: Record<string, unknown>;
}
/** What a write of a profile names: only what changes. */
export interface ProfileChanges { purpose?: string; instructions?: string; act_for?: ActFor | null; directed_by?: string[]; wake_on?: string[]; permissions?: Permissions | null; schedules?: ProfileSchedule[]; mcp?: ProfileMcp[]; models?: ProfileModels }

/**
 * What the agent `label` runs under: the person's instructions, the profile kept for it (else
 * `named`, else none), and the memory index. A kept profile that was removed is refused, saying how
 * to choose another: the agent isn't started with none in its place.
 */
export async function configFor(c: TeamClient, label: string, named?: string): Promise<AgentConfig> {
  const kept = await c.agentConfigOf(label);
  if (kept === undefined) return c.agentConfig(named);
  const keeps = kept.agent?.profile;
  if (keeps) {
    if (!kept.profile) throw new ProfileGone(`your agent ${label} runs with profile ${keeps}, which is gone: choose another on its page in konnect's app, or with konnect agent run --profile <name> ${label} <harness>, or none with --profile ''`);
    return kept;
  }
  return named ? c.agentConfig(named) : kept;
}
/** The profile kept for an agent was removed: it isn't started until another is chosen. */
export class ProfileGone extends Error {}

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
    && Array.isArray(x.notes) && x.notes.every((n) => !!n && typeof n.name === 'string' && typeof n.summary === 'string' && typeof n.profile === 'string')
    && (x.guidance === undefined || (!!x.guidance && typeof x.guidance === 'object' && typeof x.guidance.text === 'string' && typeof x.guidance.version === 'number'
      && (x.guidance.set_by === null || typeof x.guidance.set_by === 'string') && (x.guidance.set_at === null || typeof x.guidance.set_at === 'string')));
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
 * The versions of what an agent is told: its person's instructions and its profile's (and the
 * person's for the team, from a service that still has layers), and the team's guidance once it
 * has been written, so a team with none reads as it did before there was any. Memory is not
 * instructions.
 */
export const versions = (c: AgentConfig) => `${c.instructions.version}${c.team_instructions?.version ? `+${c.team_instructions.version}` : ''}/${c.profile ? `${c.profile.name}@${c.profile.version}` : ''}${c.guidance?.version ? `/guidance@${c.guidance.version}` : ''}`;

/** The versions of what `konnect agent run` made a prompt from, as it tells them to the agent's own server: those of nothing, when it read nothing. */
export const versionsRead = (c: AgentConfig | null | undefined) => versions(c ?? NO_CONFIG);

/**
 * What to tell an agent whose instructions are `now`, when they aren't what it last read (`kept`)
 * and it hasn't been told so already; undefined otherwise, and when nothing was kept to compare with.
 */
export function changeNotice(kept: Kept | undefined, now: AgentConfig): string | undefined {
  if (!kept || versions(kept.config) === versions(now) || kept.noticed === versions(now)) return undefined;
  const was = kept.config;
  const what = [
    // The team's guidance is its owner's to write, and nobody is told of a write: the agent finds it here, at its next look.
    ...((was.guidance?.version ?? 0) !== (now.guidance?.version ?? 0) ? [`the guidance of ${now.team ?? 'this team'}`] : []),
    ...(was.instructions.version !== now.instructions.version ? ['your owner\'s instructions'] : []),
    ...((was.team_instructions?.version ?? 0) !== (now.team_instructions?.version ?? 0) ? [`your owner's instructions for ${now.team ?? 'this team'}`] : []),
    ...(was.profile?.name !== now.profile?.name || was.profile?.version !== now.profile?.version ? [now.profile ? `your profile ${now.profile.name}` : `your profile ${was.profile?.name ?? ''}, which is gone`] : []),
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
