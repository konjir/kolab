/**
 * The command to run on a machine to start an agent (docs/plans/konnect-agent-config.md, 13): one
 * function, which konnect's app builds its panel's line with and the CLI's tests read back.
 */
import { isTeamName } from './index.js';
import { PROFILE_NAME } from './limits.js';
import { HARNESSES, type Harness } from './mcp.js';

/** An agent's own name: 1 to 24 lowercase letters, digits and hyphens, as `konnect agent run` takes it. */
export const AGENT_LABEL = /^[a-z0-9][a-z0-9-]{0,23}$/;

/** The first konnect release that starts OpenCode 2 on a server of its own: an earlier one starts it as it does OpenCode 1. */
export const OPENCODE2_KONNECT = '0.13.0';

/** What the line is built from. */
export interface RunChoice {
  /** The agent, by its own name: one of the person's, or a new one. */
  agent: string;
  harness: Harness;
  /** A profile of the person's, which running the line keeps for the agent; '' for none; left out, the one the agent keeps. */
  profile?: string;
  /** The team, named only for someone in more than one. */
  team?: string;
}

/**
 * `konnect agent run [--profile <name>] [--team <team>] <agent> <harness>`: konnect's options
 * before the agent's name, since what follows the harness is the harness's. A choice that isn't
 * one konnect takes throws, so no line is shown that konnect would refuse.
 */
export function runLine(c: RunChoice): string {
  if (!AGENT_LABEL.test(c.agent)) throw new Error('an agent\'s name is 1 to 24 lowercase letters, digits and -, such as researcher-2');
  if (!(HARNESSES as readonly string[]).includes(c.harness)) throw new Error(`the harness is one of ${HARNESSES.join(', ')}`);
  if (c.profile !== undefined && c.profile !== '' && !PROFILE_NAME.test(c.profile)) throw new Error('a profile\'s name is 1 to 24 lowercase letters, digits and -');
  if (c.team !== undefined && !isTeamName(c.team)) throw new Error('that is no team\'s name');
  return [
    'konnect', 'agent', 'run',
    ...(c.profile === undefined ? [] : ['--profile', c.profile === '' ? "''" : c.profile]),
    ...(c.team === undefined ? [] : ['--team', c.team]),
    c.agent, c.harness,
  ].join(' ');
}
