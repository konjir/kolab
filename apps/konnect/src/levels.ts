/**
 * How far an agent goes without asking (docs/plans/konnect-agent-config.md, 8): one of three
 * levels, and the profile's.
 *
 *   ask     nothing that changes anything
 *   edits   also edits files in its folder
 *   all     everything its harness can
 *
 * The level is the profile's the agent runs with. With no profile, or a profile that names no
 * level, it is ask, and konnect sets ask in the harness itself. A start asked of this machine from
 * elsewhere (`konnect agent run --on`, a machine that hosts) runs at ask whatever the profile says.
 * What the person types after the harness's name for the same thing (`--permission-mode`,
 * `--sandbox`…) stands in place of konnect's (levelArgs, in agents.ts). OpenCode is held to no
 * level by konnect yet: its own configuration says what it does unasked.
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
  /** The level its harness is held to; undefined when konnect can hold this harness to none (OpenCode). */
  level?: Level;
  /** Where it came from: the profile; none named (no profile, or one that names no level); or a start asked from elsewhere. */
  from: 'profile' | 'none' | 'elsewhere';
  /** A start asked from elsewhere: the profile's level, when it is wider than ask. */
  wanted?: Level;
  /** OpenCode: the level the profile names, which konnect couldn't set. */
  unset?: Level;
}

/** The level a profile names, when it names one konnect knows. */
const levelOf = (p: Profile | null | undefined): Level | undefined => {
  const l = p?.permissions?.level;
  return typeof l === 'string' && (LEVELS as readonly string[]).includes(l) ? l as Level : undefined;
};

/** The level an agent starts at: its profile's, else ask; ask for a start asked from elsewhere. */
export function levelFor(o: { tool: Tool; profile?: Profile | null; elsewhere?: boolean }): Runs {
  const says = levelOf(o.profile);
  if (o.tool === 'opencode') return { from: says ? 'profile' : 'none', ...(says ? { unset: says } : {}) };
  if (o.elsewhere) return { level: 'ask', from: 'elsewhere', ...(says && says !== 'ask' ? { wanted: says } : {}) };
  return says ? { level: says, from: 'profile' } : { level: 'ask', from: 'none' };
}

/**
 * What konnect says of the level where an agent starts: the level, and where it came from. `where`
 * names the machine when it isn't this one.
 */
export function levelLines(runs: Runs, o: { tool: Tool; profile?: string; several?: boolean; where?: string }): string[] {
  const it = o.several ? 'Each' : 'It';
  if (runs.level === undefined) {
    return runs.unset ? [`Profile ${o.profile ?? ''}'s permissions (${runs.unset}) are not set for OpenCode, which konnect can't hold to a level yet: it runs as it is set up ${o.where ? `on ${o.where}` : 'here'}.`] : [];
  }
  const why = runs.from === 'profile' ? `, as profile ${o.profile ?? ''} says`
    : runs.from === 'elsewhere' ? `, as an agent started from another machine does${runs.wanted ? ` (profile ${o.profile ?? ''} says ${runs.wanted}, which applies when it is started on its machine)` : ''}`
      : o.profile ? `, as profile ${o.profile} names no level` : ', as it runs with no profile that names one';
  return [`${it} runs at ${runs.level}${why}: ${LEVEL_SAYS[runs.level]}.`];
}
