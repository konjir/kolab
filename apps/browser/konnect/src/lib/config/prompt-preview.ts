/**
 * What an agent is told, as PromptPreview.svelte shows it (docs/plans/konnect-control-board.md,
 * step 6): the prompt `konnect agent run` gives the agent with no options typed, whole and in its
 * named parts. The words and what a profile sets of them are `@konjir/types`'s (system-prompt.ts),
 * which the CLI gives an agent from: nothing of the prompt is worded or worked out here. This file
 * only names the parts for a person, says where each is changed, and puts a profile's draft in the
 * place of what is saved.
 */
import {
  promptPartsFor, systemPrompt, systemPromptParts,
  type AgentStatus, type PromptConfig, type PromptPart, type PromptParts, type PromptProfile, type SystemPromptParts,
} from '@konjir/types';
import { profileHref, teamHref } from '../routes.ts';

/** The line under the preview: what it can't know of the machine the agent runs on. */
export const PREVIEW_SAID = 'As this release of konnect writes it. What is typed on the machine (`--act-for`, `--system-prompt`) is added there, and an older konnect on the machine may word its own part differently, or leave the team\'s guidance out.';

/**
 * The team's guidance's screen (step 5). The one place its address is built: `teamHref(team,
 * 'guidance')` takes its place once `lib/routes.ts` has that screen.
 */
export const guidanceHref = (team: string) => `/${encodeURIComponent(team)}/guidance`;

/**
 * Whose prompt, and from what: the team, the agent's name (its label) and its owner, what the
 * service keeps for it (konjir_read_agent_config's answer, whole: whatever `systemPromptParts`
 * reads of it, the team's guidance included once it does), and the team's channels by name when
 * they are known, so one that is gone wakes nothing. The owner is the config's when none is given.
 */
export interface PreviewOf {
  team: string;
  agent: string;
  owner?: string;
  config?: PromptConfig | null;
  channels?: Iterable<string>;
}

/** The prompt's input for that agent, started with no options typed. */
export function previewInput(o: PreviewOf): PromptParts {
  const owner = o.owner || o.config?.owner;
  return promptPartsFor({ team: o.team, name: o.agent, ...(owner ? { owner } : {}), config: o.config ?? null, ...(o.channels ? { channels: o.channels } : {}) });
}

/** The parts a person is shown: every part but `own`, the words typed on the machine, which the app can't know. */
export type ShownPart = Exclude<PromptPart, 'own'>;
export const SHOWN_PARTS: readonly ShownPart[] = ['konnect', 'team', 'yours', 'profile', 'memory'];

export interface PreviewSection {
  part: ShownPart;
  title: string;
  /** Said beside the title: of konnect's own part, that only konnect changes it. */
  note?: string;
  /** Where it is changed, and what the link says; none for konnect's own, nor for what is changed on the page it is shown on. */
  href?: string;
  link?: string;
  text: string;
}

export interface Preview {
  /** The parts that hold anything, in the order the agent reads them. */
  sections: PreviewSection[];
  /** The whole prompt, as the agent reads it: what Copy gives. */
  whole: string;
}

/**
 * The prompt's parts as a person is shown them: each that holds anything, under its name, with
 * where it is changed. `profile` is the profile the agent runs with, `ownNotes` whether the memory
 * index has notes of the person's own, and `on` the profile whose own page shows this, so its part
 * and its memory don't link to the page they are on.
 */
export function sectionsOf(parts: SystemPromptParts, o: { team: string; profile?: string; ownNotes?: boolean; on?: string }): PreviewSection[] {
  const elsewhere = o.profile && o.profile !== o.on ? profileHref(o.team, o.profile) : undefined;
  const said: Record<ShownPart, Omit<PreviewSection, 'part' | 'text'>> = {
    konnect: { title: 'konnect\'s own', note: 'changes only with konnect' },
    team: { title: `${o.team}'s guidance`, href: guidanceHref(o.team), link: 'Open' },
    yours: { title: 'Your instructions', href: teamHref(o.team, 'instructions'), link: 'Change' },
    profile: { title: o.profile ? `Profile ${o.profile}` : 'Profile', href: elsewhere, link: 'Change' },
    // The person's own notes are written under their instructions; with none of those, the index is the profile's.
    memory: { title: 'Memory', href: o.ownNotes ? teamHref(o.team, 'instructions') : elsewhere, link: 'Change' },
  };
  return SHOWN_PARTS.filter((part) => parts[part] !== '').map((part) => {
    const { href, link, ...rest } = said[part];
    return { part, ...rest, ...(href ? { href, link } : {}), text: parts[part] };
  });
}

/** The preview of an agent's prompt: its parts, and the whole. `on` as `sectionsOf` reads it. */
export function previewOf(o: PreviewOf & { on?: string }): Preview {
  const input = previewInput(o);
  const profile = o.config?.profile?.name;
  const sections = sectionsOf(systemPromptParts(input), {
    team: o.team, ...(profile ? { profile } : {}), ownNotes: !!o.config?.notes.some((n) => n.profile === ''), ...(o.on ? { on: o.on } : {}),
  });
  return { sections, whole: systemPrompt(input) };
}

/** What of a profile's draft the prompt reads: the fields of the profile's page that an agent is told. */
export type PreviewDraft = Pick<PromptProfile, 'purpose' | 'instructions' | 'act_for' | 'directed_by' | 'wake_on'>;

/**
 * The config a profile's page holds, with its draft in place of what is saved, so the preview
 * follows what is typed before Save. Everything else of the config passes through as it is.
 */
export function withDraft<C extends PromptConfig>(config: C, draft: PreviewDraft | undefined): C {
  if (!config.profile || !draft) return config;
  const { purpose, instructions, act_for, directed_by, wake_on } = draft;
  return { ...config, profile: { ...config.profile, purpose, instructions, act_for, directed_by: [...(directed_by ?? [])], wake_on: [...(wake_on ?? [])] } };
}

/**
 * The agent a profile's page previews for: the first of the person's agents, by name, that runs
 * with the profile, else one named as the profile is. `owner` gives a label to an agent the server
 * sent none for (`<owner>-<label>`).
 */
export function agentForProfile(agents: readonly Pick<AgentStatus, 'agent' | 'label' | 'profile'>[] | undefined, profile: string, owner?: string): string {
  const labels = (agents ?? [])
    .filter((a) => a.profile === profile)
    .flatMap((a) => { const l = a.label ?? (owner && a.agent.startsWith(`${owner}-`) ? a.agent.slice(owner.length + 1) : undefined); return l ? [l] : []; })
    .sort((a, b) => a.localeCompare(b));
  return labels[0] ?? profile;
}
