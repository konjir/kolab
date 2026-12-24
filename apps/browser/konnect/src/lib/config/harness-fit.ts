/**
 * What a profile becomes in each harness (docs/plans/konnect-agent-config.md, section 11): the same
 * settings, in Claude Code, Codex and OpenCode, side by side, before anything is started. The model
 * each runs, what the level means in that harness's own terms, the MCP servers it has, those it is
 * started without and why; and, once for all three, the variables a machine must have set.
 */
import { HARNESS_NAMES, HARNESSES, namesOf, type Harness, type PermissionLevel, type ProfileMcp } from '@konjir/types';
import { codexLeavesOut, renamedIn, type ProfileDraft } from '../agent-config.ts';

/** What each level is in each harness, as konnect sets it there (toolCommand, apps/konnect/src/agents.ts). */
export const LEVEL_IN: Record<PermissionLevel, Record<Harness, string>> = {
  ask: {
    claude: 'Asks before edits and commands',
    codex: 'Reads only, and asks to do more',
    opencode: 'Asks before edits, commands and web pages',
  },
  edits: {
    claude: 'Edits files; asks before most commands',
    codex: 'Edits and runs commands in its folder; asks to go outside it',
    opencode: 'Edits files; asks before commands and web pages',
  },
  all: { claude: 'Never asks', codex: 'Never asks, with no sandbox', opencode: 'Never asks, except to read a .env file' },
};

export interface Fit {
  harness: Harness; name: string;
  /** The model it names, or undefined for the harness's default. */
  model?: string;
  level: string;
  /** The MCP servers it starts with, by name. */
  servers: string[];
  /** Those it starts without, each with why. */
  without: { name: string; why: string }[];
  /** Those whose program is given a variable's name as it is written, in its command or an argument, in place of its value. */
  unfilled: string[];
}

/** The profile in each harness. */
export const fitsOf = (d: Pick<ProfileDraft, 'level' | 'mcp' | 'models'>): Fit[] => HARNESSES.map((harness) => {
  const without = harness === 'codex' ? d.mcp.flatMap((s) => { const r = renamedIn(s); return r.length ? [{ name: s.name, why: codexLeavesOut(s.name, r) }] : []; }) : [];
  const model = d.models[harness].trim();
  return {
    harness, name: HARNESS_NAMES[harness], ...(model ? { model } : {}), level: LEVEL_IN[d.level][harness],
    servers: d.mcp.map((s) => s.name).filter((n) => !without.some((w) => w.name === n)), without,
    // konnect passes arguments as they are, and only Claude Code fills one in.
    unfilled: harness === 'claude' ? [] : d.mcp.filter((s) => [s.command, ...(s.args ?? [])].some((a) => a?.includes('${'))).map((s) => s.name),
  };
});

/** The variables its servers name, each with the servers that start only where it is set. */
export function needsOnMachine(mcp: readonly ProfileMcp[]): { name: string; servers: string[] }[] {
  const by = new Map<string, string[]>();
  for (const s of mcp) for (const n of namesOf(s)) by.set(n, [...(by.get(n) ?? []), s.name]);
  return [...by].map(([name, servers]) => ({ name, servers })).sort((a, b) => a.name.localeCompare(b.name));
}
