/**
 * Onboarding's words and commands (W3.4, W3.6, W3.7; ported from apps/web's Onboarding.tsx): access
 * in words, an invite's link, how this Kolab runs the kolab CLI, and the levels a grant may take.
 */
import type { AccessHolder, AccessLevel, AccessSource, InviteView, KolabPolicy, Layer, WebCli } from '@konjir/types';

/** Access in words: "Write on the functional layer", "Read". */
export function accessWords(a: { level: string | null; layers: Layer[] }): string {
  if (!a.level) return 'no access';
  const level = a.level[0].toUpperCase() + a.level.slice(1);
  if (a.level !== 'write') return level;
  return a.layers.length === 2 ? 'Write on both layers' : `Write on the ${a.layers[0]} layer`;
}

/**
 * The link an invite's secret makes: to this Kolab's page, the secret in the fragment, which no
 * request carries; the page reads it into its own address (/invite/…) and takes it out at once.
 */
export const inviteLink = (token: string, origin = location.origin) => `${origin}/#/invite/${token}`;

/** OpenCode's config for Kolab: an `mcp.konjir` entry for a remote server, in opencode.json. */
export const openCodeConfig = (mcp: string) => JSON.stringify({ $schema: 'https://opencode.ai/config.json', mcp: { konjir: { type: 'remote', url: mcp } } }, null, 2);

/**
 * How to run the kolab CLI here (W3.7): `npx <spec>` only when this Kolab's operator named the
 * published package, pinned to an exact version (KONJIR_CLI_NPM_SPEC); otherwise a checkout's
 * bin/kolab, at ~/kolab. Never an unpinned `npx @konjir/kolab`.
 */
export const CHECKOUT = '~/kolab';
export const konjirCommand = (cli: WebCli | undefined) => (cli?.npm ? `npx ${cli.npm}` : `${CHECKOUT}/bin/kolab`);

/** `kolab connect` for a harness (W3.7, D59): one agent of yours per entry, product and engineer by default. */
export const konjirConnect = (cli: WebCli | undefined, harness: 'opencode' | 'claude', origin: string, kolab: string) => `${konjirCommand(cli)} connect ${harness} --url ${origin} --kolab ${kolab}`;

/** `kolab connect claude` (W3.8, D61): the Konjir channel bridge, Claude Code's one Konjir server. */
export const konjirConnectChannel = (cli: WebCli | undefined, origin: string, kolab: string) => konjirConnect(cli, 'claude', origin, kolab);

/** The agents kolab connect makes by default, by label: `<person>-<label>`, each with its entry `konjir-<label>`. */
export const DEFAULT_AGENT_LABELS = ['product', 'engineer'] as const;
/** Claude Code's server name for an agent's entry, as kolab connect writes it. */
export const entryName = (label: string) => `konjir-${label}`;
/** Starting one agent's Claude Code session with its entry and channel alone (W9.1, API24). */
export const claudeSession = (cli: WebCli | undefined, label: string) => `${konjirCommand(cli)} claude ${label}`;

/** The levels an invite may grant. */
export const LEVELS: { value: string; label: string; level: InviteView['level']; layers?: Layer[] }[] = [
  { value: 'read', label: 'Read: reads and asks', level: 'read' },
  { value: 'triage', label: 'Triage', level: 'triage' },
  { value: 'write-functional', label: 'Write on the functional layer: product', level: 'write', layers: ['functional'] },
  { value: 'write-technical', label: 'Write on the technical layer: engineering', level: 'write', layers: ['technical'] },
  { value: 'write', label: 'Write on both layers', level: 'write', layers: ['functional', 'technical'] },
  { value: 'maintain', label: 'Maintain', level: 'maintain' },
];

/**
 * The levels a direct grant may be changed to (W3.6): an invite's, and Admin, which only the kolab's
 * owners give. Kolab refuses anything else.
 */
export const GRANT_LEVELS: { value: string; label: string; level: AccessLevel; layers?: Layer[] }[] = [
  ...LEVELS, { value: 'admin', label: 'Admin: also manages who holds access', level: 'admin' },
];

/** Which of GRANT_LEVELS an access is. */
export function levelValue(a: { level: AccessLevel | null; layers: Layer[] }): string {
  if (a.level !== 'write') return a.level ?? '';
  return a.layers.length === 2 ? 'write' : `write-${a.layers[0]}`;
}

/** Where some access comes from, in words. */
export function sourceWords(s: AccessSource, kolab: string, outside: boolean): string {
  switch (s.kind) {
    case 'owner': return `owns ${kolab}: Admin`;
    case 'org_owner': return `an owner of ${s.org}: Admin`;
    case 'base': return `${s.org}'s base permission: ${accessWords(s)}`;
    case 'internal': return `a member of ${s.org}, whose internal kolabs its members read: Read`;
    case 'team': return `team ${s.team}: ${accessWords(s)}`;
    case 'grant': return `${outside ? 'outside collaborator, granted' : 'granted'} ${accessWords(s)}`;
  }
}

/** Where access that isn't a direct grant is changed: never in this page (W3.6). */
export function whereToChange(s: AccessSource, kolab: string): string | undefined {
  switch (s.kind) {
    case 'owner': return `It comes with owning ${kolab}.`;
    case 'org_owner': return `It comes with owning ${s.org}: change it in ${s.org}'s owners.`;
    case 'base': return `Change it in ${s.org}'s base permission for ${kolab}.`;
    case 'internal': return `Change it in ${s.org}'s members, or ${kolab}'s visibility.`;
    case 'team': return `Change it in team ${s.team}'s grant or members.`;
    case 'grant': return undefined;
  }
}

/** The access a choice of GRANT_LEVELS grants. */
export const grantAccess = (value: string) => {
  const g = GRANT_LEVELS.find((l) => l.value === value)!;
  return { level: g.level, layers: g.layers ?? (g.level === 'read' || g.level === 'triage' ? [] : ['functional', 'technical'] as Layer[]) };
};

const RANK = ['read', 'triage', 'write', 'maintain', 'admin'];
/** Whether `want` gives anything `current` doesn't: a higher level, or at Write a layer more (as Kolab's own check). */
export function raisesAccess(current: { level: AccessLevel | null; layers: Layer[] }, want: { level: AccessLevel; layers: Layer[] }): boolean {
  return RANK.indexOf(want.level) > RANK.indexOf(current.level ?? '')
    || (want.level === 'write' && current.level === 'write' && want.layers.some((l) => !current.layers.includes(l)));
}

/** The levels a holder's direct grant may be changed to here: for an agent, only its grant or lower, since raising one is its owner's (D56). */
export const grantChoices = (h: Pick<AccessHolder, 'kind' | 'grant'>) =>
  (h.kind === 'agent' && h.grant ? GRANT_LEVELS.filter((l) => !raisesAccess(h.grant!, grantAccess(l.value))) : GRANT_LEVELS);

/** Each setting of a kolab's policy (POL1), in words, with its choices; the first is D103's default for those with choices. */
export const POLICY_CHOICES: { key: keyof KolabPolicy; label: string; hint: string; options?: { value: string; label: string }[]; cap?: 'jobs_per_person' | 'jobs_per_kolab' }[] = [
  {
    key: 'approve_functional', label: 'Who approves functional versions', hint: 'Intent is a person\'s: by default a person approves the spec (AUT2).',
    options: [{ value: 'person', label: 'A person' }, { value: 'other_person', label: 'A person other than the one whose intent it carries' }, { value: 'agent', label: 'Anyone with Write, agents included' }],
  },
  {
    key: 'approve_technical', label: 'Who approves technical versions', hint: 'How it\'s built needn\'t be a person\'s: by default an agent may approve bindings (AUT2).',
    options: [{ value: 'agent', label: 'Anyone with Write, agents included' }, { value: 'person', label: 'A person' }, { value: 'other_person', label: 'A person other than the one whose intent it carries' }],
  },
  {
    key: 'approve_work', label: 'Who approves work packages', hint: 'By default an agent reviewer approves work (AUT3).',
    options: [{ value: 'agent', label: 'Anyone with Write on the technical layer, agents included' }, { value: 'person', label: 'A person' }],
  },
  {
    key: 'product_review_of_bindings', label: 'Product review of bindings', hint: 'Whether a binding version also needs a product approval that it doesn\'t change behavior (VER13).',
    options: [{ value: 'false', label: 'Not required' }, { value: 'true', label: 'Required' }],
  },
  {
    key: 'answer_functional', label: 'Who answers questions on the functional layer', hint: 'Agents don\'t invent intent: by default an agent answers only by citing committed elements or rulings (AUT4).',
    options: [{ value: 'agent_cited', label: 'An agent citing its source, or a person' }, { value: 'person', label: 'Only a person' }],
  },
  { key: 'jobs_per_person', label: 'Jobs a person runs at once', hint: 'AUT7: never above the server\'s own limit.', cap: 'jobs_per_person' },
  { key: 'jobs_per_kolab', label: 'Jobs the kolab runs at once', hint: 'AUT7: never above the server\'s own limit.', cap: 'jobs_per_kolab' },
];
