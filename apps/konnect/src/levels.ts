/**
 * How far an agent goes without asking (docs/plans/konnect-agent-config.md, 8): one of three
 * levels, and the profile's.
 *
 *   ask     nothing that changes anything
 *   edits   also edits files in its folder
 *   all     everything its harness can
 *
 * The level is the profile's the agent runs with. With no profile, or a profile that names no
 * level, it is ask, and konnect sets ask in the harness itself.
 * What the person types after the harness's name for the same thing (`--permission-mode`,
 * `--sandbox`…) stands in place of konnect's (levelArgs, in agents.ts). OpenCode has no such flag,
 * and is held to the level by rules konnect writes in the configuration it gives it.
 */
import { LEVELS, type Level } from './args.js';
import type { Tool } from './agents.js';
import type { Profile } from './config.js';

/** What each level lets an agent do without asking. */
export const LEVEL_SAYS: Record<Level, string> = {
  ask: 'it asks before it changes anything, but for what its harness\'s own settings already allow',
  edits: 'it edits files in its folder without asking',
  all: 'it asks nothing, and does whatever its harness can',
};

/** The level an agent runs at, and how it came to be that. */
export interface Runs {
  /** The level its harness is held to. */
  level: Level;
  /** Where it came from: the profile; or none named (no profile, or one that names no level). */
  from: 'profile' | 'none';
}

/** The level a profile names, when it names one konnect knows. */
const levelOf = (p: Profile | null | undefined): Level | undefined => {
  const l = p?.permissions?.level;
  return typeof l === 'string' && (LEVELS as readonly string[]).includes(l) ? l as Level : undefined;
};

/** The level an agent starts at: its profile's, else ask. */
export function levelFor(profile: Profile | null | undefined): Runs {
  const says = levelOf(profile);
  return says ? { level: says, from: 'profile' } : { level: 'ask', from: 'none' };
}

/**
 * What konnect says of the level where an agent starts: the level, and where it came from.
 */
export function levelLines(runs: Runs, o: { tool: Tool; profile?: string; several?: boolean }): string[] {
  const it = o.several ? 'Each' : 'It';
  const why = runs.from === 'profile' ? `, as profile ${o.profile ?? ''} says`
    : o.profile ? `, as profile ${o.profile} names no level` : ', as it runs with no profile that names one';
  return [`${it} runs at ${runs.level}${why}: ${LEVEL_SAYS[runs.level]}.`];
}
