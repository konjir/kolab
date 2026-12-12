/**
 * A person's instructions, agent profiles and memory (docs/plans/konnect-feature-gaps.md, phase 5):
 * what their agents are told and how they behave, kept by the server for the person across their
 * teams, read and written by them and their own agents alone. Every write is a version, and names
 * the version it read: one over a newer version is refused, and the screen offers to read again.
 *
 * - konjir_read_agent_config {profile?}: { owner, instructions: { text, version }, profile, notes }.
 * - konjir_list_profiles {}: { profiles }, each without its instructions.
 * - konjir_set_profile {name, version?, …}: { profile, changed }; the empty name is the person's own instructions.
 *   A profile's `schedules` go with it, the whole list at once (schedules.ts); an older server's profile has none.
 * - konjir_remove_profile {name}: { removed }.
 * - konjir_list_notes {profile?}, konjir_read_note {name, profile?}, konjir_write_note {name, profile?, version?, summary, text},
 *   konjir_remove_note {name, profile?}.
 * - konjir_list_config_versions {profile?, note?, version?}: { versions }; naming nothing, the latest across all of it.
 * - konjir_revert_config {profile?, note?, version}: { profile } or { note }.
 *
 * An older server has none of them (KolabLacks): the rows and screens that need them don't show.
 *
 * Each has two layers (docs/plans/konnect-links-search-layers.md, part 3; migration 0065): the base,
 * the person's in every team, and their layer for the session's team, read over it as nested
 * CLAUDE.md files are: the base's instructions and then the team's, each profile field the team's
 * layer sets over the base's, and a team's note hiding the base's of its name. Every verb takes
 * `layer` ('base' or 'team'); left out, a read is both merged, each field and note saying where it
 * came from (`from`: 'base', or the team's kolab). A server from before layers says none of it
 * (no `team_instructions`, no `from`): the app then sends no `layer` and shows no switch.
 */
import type { Client } from '@modelcontextprotocol/client';
import type { Href } from 'expo-router';
import {
  CHANNEL_NAME, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_PERMISSION_RULE, MAX_PERMISSION_RULES, MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE,
  NOTE_NAME, PROFILE_NAME, textLength,
  PROFILE_FIELDS,
  type ActFor, type AgentConfig, type AgentNote, type AgentNoteLine, type AgentProfile, type AgentProfileLine, type ConfigLayer, type ConfigVersion, type PermissionLevel, type ProfileField,
  type ProfilePermissions,
} from '@konjir/types';
import { callNew, hasTool, KolabRefused } from './api';
import { sameSchedules, schedulesProblem, specOf, type ProfileSchedule } from './schedules';

export type { ActFor, AgentConfig, AgentNote, AgentNoteLine, AgentProfile, AgentProfileLine, ConfigLayer, ConfigVersion, PermissionLevel, ProfileField, ProfilePermissions };

/** What a profile's write may change: only what is named changes. */
export type ProfileChanges = Partial<Pick<AgentProfile, 'purpose' | 'instructions' | 'act_for' | 'directed_by' | 'wake_on' | 'permissions'>> & {
  /** The whole list, as it is to be: a profile's schedules are written together. */
  schedules?: ProfileSchedule[];
};

/** A profile's schedules, or nothing from a server that keeps none (docs/plans/konnect-feature-gaps.md, phase 8). */
export const schedulesIn = (p: object | null | undefined): ProfileSchedule[] | undefined => {
  const all = (p as { schedules?: unknown } | null | undefined)?.schedules;
  return Array.isArray(all) ? (all as ProfileSchedule[]).filter((x) => x && typeof x === 'object' && typeof x.name === 'string') : undefined;
};

/**
 * A profile or a note, as the history tools name one: `profile` '' is the person's own. `layer`,
 * against a server with layers, the one it is in: left out, the server's default (the base for a
 * profile, the team's for a note it has).
 */
export interface ConfigTarget { profile: string; note?: string; layer?: ConfigLayer }

const scope = (profile: string) => (profile ? { profile } : {});
/** A layer to send: none for a server from before layers, which takes none. */
const on = (layer: ConfigLayer | undefined) => (layer ? { layer } : {});
const target = (t: ConfigTarget) => ({ profile: t.profile, ...(t.note ? { note: t.note } : {}), ...on(t.layer) });

export const configApi = (client: Client) => ({
  /** Whether this server keeps instructions, profiles and memory at all. */
  has: () => hasTool(client, 'konjir_read_agent_config'),
  /** Merged, as an agent in the team is given it; with `layer`, that layer's profile and notes alone. */
  read: (profile = '', layer?: ConfigLayer) => callNew<AgentConfig>(client, 'konjir_read_agent_config', { ...scope(profile), ...on(layer) }),
  profiles: async (layer?: ConfigLayer) => (await callNew<{ profiles: AgentProfileLine[] }>(client, 'konjir_list_profiles', on(layer))).profiles,
  /**
   * Writes a profile, or with the empty name the person's own instructions, in `layer` (left out,
   * the base). `version` is that layer's, the one read; none for what isn't there yet. `useBase`,
   * in the team's layer, hands fields back to the base.
   */
  setProfile: (name: string, changes: ProfileChanges, version?: number, layer?: ConfigLayer, useBase?: ProfileField[]) =>
    callNew<{ profile: AgentProfile; changed: boolean }>(client, 'konjir_set_profile', { name, ...changes, ...(version ? { version } : {}), ...on(layer), ...(useBase?.length ? { use_base: useBase } : {}) }),
  removeProfile: (name: string, layer?: ConfigLayer) => callNew<{ removed: boolean }>(client, 'konjir_remove_profile', { name, ...on(layer) }),
  notes: async (profile = '', layer?: ConfigLayer) => (await callNew<{ notes: AgentNoteLine[] }>(client, 'konjir_list_notes', { ...scope(profile), ...on(layer) })).notes,
  note: async (profile: string, name: string, layer?: ConfigLayer) => (await callNew<{ note: AgentNote }>(client, 'konjir_read_note', { name, ...scope(profile), ...on(layer) })).note,
  writeNote: (profile: string, name: string, summary: string, text: string, version?: number, layer?: ConfigLayer) =>
    callNew<{ note: AgentNoteLine; changed: boolean }>(client, 'konjir_write_note', { name, ...scope(profile), summary, text, ...(version ? { version } : {}), ...on(layer) }),
  removeNote: (profile: string, name: string, layer?: ConfigLayer) => callNew<{ removed: boolean }>(client, 'konjir_remove_note', { name, ...scope(profile), ...on(layer) }),
  /** The history of one profile or note, newest first. */
  versions: async (t: ConfigTarget) => (await callNew<{ versions: ConfigVersion[] }>(client, 'konjir_list_config_versions', target(t))).versions,
  /** One version, with what it held. */
  version: async (t: ConfigTarget, version: number) => (await callNew<{ versions: ConfigVersion[] }>(client, 'konjir_list_config_versions', { ...target(t), version })).versions[0],
  /** The person's latest writes across all of it, theirs and their agents'. */
  changes: async () => (await callNew<{ versions: ConfigVersion[] }>(client, 'konjir_list_config_versions', {})).versions,
  revert: (t: ConfigTarget, version: number) => callNew<{ profile?: AgentProfile; note?: AgentNoteLine }>(client, 'konjir_revert_config', { ...target(t), version }),
});
export type ConfigApi = ReturnType<typeof configApi>;

// ---- the layers ----

/** Whether the server keeps a layer per team: a read from a server before layers gives no `team_instructions`. */
export const hasLayers = (c: AgentConfig | null | undefined): boolean => {
  const t = (c as Partial<AgentConfig> | null | undefined)?.team_instructions;
  return typeof t === 'object' && t !== null;
};

/** The layer something said to come from (`from`) is in: 'base', or the team's (its kolab); none from a server before layers. */
export const layerOf = (from: string | undefined): ConfigLayer | undefined => (from === undefined ? undefined : from === 'base' ? 'base' : 'team');

/** A layer as its switch names it: "Every team", or "<team> only". */
export const layerLabel = (layer: ConfigLayer, team: string) => (layer === 'base' ? 'Every team' : `${team} only`);

/** The other layer: where a note moves to. */
export const otherLayer = (layer: ConfigLayer): ConfigLayer => (layer === 'base' ? 'team' : 'base');

/** A profile's fields in words, as a version that set some of them says. */
export const PROFILE_FIELD_WORDS: Record<ProfileField, string> = {
  purpose: 'what it is for', instructions: 'its instructions', act_for: 'whom it acts for', directed_by: 'who directs it', wake_on: 'what wakes it', permissions: 'its level', schedules: 'its schedules',
};

/** A merged profile only the team's layer has: its base version is 0, and the team's isn't. */
export const isTeamOnly = (p: Pick<AgentProfile, 'version' | 'team_version'> | null | undefined) => !!p && p.version === 0 && (p.team_version ?? 0) > 0;

/** The fields of a merged profile that its team's layer sets: where `from` names the team. */
export const teamFields = (p: Pick<AgentProfile, 'from'> | null | undefined): ProfileField[] =>
  PROFILE_FIELDS.filter((f) => layerOf(p?.from?.[f]) === 'team');

/**
 * A merged profile once a write in `layer` returned `written`, that layer's own row: what the write
 * set takes its place in the merged view. A team's layer's write sets its `sets` over the base's (a
 * write without use_base only adds to them); one to the base changes what the base gives here
 * alone. Against a server before layers, `written` is the profile, whole.
 */
export function afterWrite(merged: AgentProfile, written: AgentProfile, layer: ConfigLayer | undefined, kolab: string): AgentProfile {
  if (!layer || !merged.from) return written;
  const out: AgentProfile = { ...merged, from: { ...merged.from }, updated_by: written.updated_by, updated_at: written.updated_at };
  const put = (f: ProfileField) => { (out as unknown as Record<ProfileField, unknown>)[f] = (written as unknown as Record<ProfileField, unknown>)[f]; };
  if (layer === 'team') {
    for (const f of written.sets ?? []) { put(f); out.from![f] = kolab; }
    out.team_version = written.version;
  } else {
    for (const f of PROFILE_FIELDS) if (merged.from[f] === 'base') put(f);
    out.version = written.version;
  }
  return out;
}

// ---- what the screens say and check ----

export const LIMITS = { instructions: MAX_PROFILE_INSTRUCTIONS, purpose: MAX_PROFILE_PURPOSE, summary: MAX_NOTE_SUMMARY, note: MAX_NOTE_TEXT } as const;

/** A count shows once a text is within a fifth of its limit, as the composer's does near the end. */
export const countShows = (text: string, max: number) => textLength(text) > max - Math.min(2_000, Math.ceil(max / 5));
export const isOver = (text: string, max: number) => textLength(text) > max;
export const countOf = (text: string, max: number) => `${textLength(text).toLocaleString()} / ${max.toLocaleString()}`;

/**
 * True when the server refused a write because what it read is no longer the newest ("… is at
 * version 4 now, and this write read version 3: read it again…"), or because it named no version
 * of something that is there by now ("… is at version 2: name the version you read…"), or because
 * what it read is gone meanwhile ("there is no profile x in hub to have read at version 2…", its
 * layer removed elsewhere): the screen offers to reload.
 */
export const isStale = (e: unknown) => e instanceof KolabRefused && /\b(is|are) at version \d+|\bthere is no .+ to have read at version \d+/.test(e.message);

/**
 * True when the server refused a note at a profile's scope because the profile isn't where the
 * note was to go ("ann has no profile reviewer…"): in a team's layer, one the person removed there.
 */
export const isNoProfile = (e: unknown, profile: string) => !!profile && e instanceof KolabRefused && new RegExp(`\\bhas no profile ${profile}\\b`).test(e.message);

/** True when the server said there is no such note ("there is no note deploy in ann's own memory…"); any other failure is not that. */
export const isNoNote = (e: unknown) => e instanceof KolabRefused && /\bthere is no note \S+ in\b/.test(e.message);

/**
 * What a profile's write to `layer` may change, of `changes`: in every team's (the base), never a
 * field this team's layer sets (`teamSets`), which the form showed the team's value of, so a
 * team's value never lands in every team.
 */
export function changesFor(changes: ProfileChanges, layer: ConfigLayer | undefined, teamSets: readonly ProfileField[]): ProfileChanges {
  if (layer !== 'base') return changes;
  return Object.fromEntries(Object.entries(changes).filter(([k]) => !teamSets.includes(k as ProfileField))) as ProfileChanges;
}

/**
 * What went wrong, for a person to read: the server words its refusals for whoever calls its
 * tools, so the kind of error it leads with and the tools it names ("(konjir_remove_profile)",
 * ": konjir_list_profiles lists them") are left out.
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

/** What is wrong with the agents a profile is directed by, as typed, or nothing. */
export function directedByProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_PROFILE_LIST) return `A profile names at most ${MAX_PROFILE_LIST} agents.`;
  const bad = names.find((n) => !PROFILE_NAME.test(n));
  return bad ? `${bad} isn't an agent's label: lowercase letters, digits and -.` : undefined;
}

/** What is wrong with the channels that wake a profile's agent, as typed, or nothing. */
export function wakeOnProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_PROFILE_LIST) return `A profile names at most ${MAX_PROFILE_LIST} channels.`;
  const bad = names.find((n) => !CHANNEL_NAME.test(n));
  return bad ? `${bad} isn't a channel's name.` : undefined;
}

/** Allow rules as typed, one to a line. */
export const rulesOf = (typed: string) => typed.split('\n').map((s) => s.trim()).filter(Boolean);

export function rulesProblem(rules: readonly string[]): string | undefined {
  if (rules.length > MAX_PERMISSION_RULES) return `A profile names at most ${MAX_PERMISSION_RULES} rules.`;
  return rules.some((r) => textLength(r) > MAX_PERMISSION_RULE) ? `A rule is at most ${MAX_PERMISSION_RULE} characters.` : undefined;
}

export const ACT_FOR_CHOICES: { value: ActFor | null; label: string; says: string }[] = [
  { value: null, label: 'Not set', says: 'Left to where the agent is started.' },
  { value: 'nobody', label: 'Nobody', says: 'It reads and answers, and carries out nobody\'s messages.' },
  { value: 'me', label: 'Me', says: 'It carries out what you ask of it.' },
  { value: 'team', label: 'Your team', says: 'It carries out what anyone in your team asks of it.' },
];

export const LEVEL_CHOICES: { value: PermissionLevel | null; label: string; says: string }[] = [
  { value: null, label: 'Not set', says: 'Left to where the agent is started.' },
  { value: 'ask', label: 'Ask', says: 'konnect\'s own tools alone; it asks before anything else.' },
  { value: 'edits', label: 'Edits', says: 'Also edits files in its folder.' },
  { value: 'tools', label: 'Tools', says: 'Also the tools named below, in its harness\'s own rules.' },
  { value: 'all', label: 'All', says: 'Everything, unasked.' },
];

/** Said under the level: what it does and doesn't decide. */
export const LEVEL_EXPLAINED = 'The machine an agent runs on decides how far it actually goes: a level here asks, and each machine allows up to the level you set there '
  + '(konnect host allow, on that machine; ask until you do). A newer konnect on the machine applies this; an older one leaves the level to its harness.';

/** A profile's fields as its form holds them: lists as typed text. */
export interface ProfileDraft {
  purpose: string; instructions: string; act_for: ActFor | null; directed_by: string; wake_on: string; level: PermissionLevel | null; allow: string;
  /** None from a server that keeps no schedules: nothing of them is shown or sent. */
  schedules?: ProfileSchedule[];
}

/** The profile's field each of a draft's is: the level and its rules are both `permissions`. */
export const FIELD_OF: Record<keyof ProfileDraft, ProfileField> = {
  purpose: 'purpose', instructions: 'instructions', act_for: 'act_for', directed_by: 'directed_by', wake_on: 'wake_on', level: 'permissions', allow: 'permissions', schedules: 'schedules',
};

export const draftOf = (p: Pick<AgentProfile, 'purpose' | 'instructions' | 'act_for' | 'directed_by' | 'wake_on' | 'permissions'>): ProfileDraft => ({
  purpose: p.purpose, instructions: p.instructions, act_for: p.act_for, directed_by: p.directed_by.join(', '), wake_on: p.wake_on.join(', '),
  level: p.permissions?.level ?? null, allow: (p.permissions?.allow ?? []).join('\n'),
  ...(schedulesIn(p) ? { schedules: schedulesIn(p) } : {}),
});

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The permissions a draft asks for: none, or a level, with its rules at `tools`. */
export function permissionsOf(d: Pick<ProfileDraft, 'level' | 'allow'>): ProfilePermissions | null {
  if (!d.level) return null;
  const allow = d.level === 'tools' ? rulesOf(d.allow) : [];
  return { level: d.level, ...(allow.length ? { allow } : {}) };
}

/** What a draft changes of the profile it was read from: only that is sent. */
export function changesOf(read: ProfileDraft, d: ProfileDraft): ProfileChanges {
  const out: ProfileChanges = {};
  if (d.purpose.trim() !== read.purpose.trim()) out.purpose = d.purpose.trim();
  if (d.instructions !== read.instructions) out.instructions = d.instructions;
  if (d.act_for !== read.act_for) out.act_for = d.act_for;
  if (!same(namesOf(d.directed_by), namesOf(read.directed_by))) out.directed_by = namesOf(d.directed_by);
  if (!same(namesOf(d.wake_on), namesOf(read.wake_on))) out.wake_on = namesOf(d.wake_on);
  const [was, now] = [permissionsOf(read), permissionsOf(d)];
  if (was?.level !== now?.level || !same(was?.allow ?? [], now?.allow ?? [])) out.permissions = now;
  if (d.schedules && !sameSchedules(read.schedules, d.schedules)) out.schedules = d.schedules.map(specOf);
  return out;
}

/** What is wrong with a profile's draft, the first thing, or nothing. */
export function draftProblem(d: ProfileDraft): string | undefined {
  if (isOver(d.purpose.trim(), LIMITS.purpose)) return `What it is for is at most ${LIMITS.purpose} characters.`;
  if (isOver(d.instructions, LIMITS.instructions)) return `Instructions are at most ${LIMITS.instructions.toLocaleString()} characters.`;
  return directedByProblem(namesOf(d.directed_by)) ?? wakeOnProblem(namesOf(d.wake_on)) ?? (d.level === 'tools' ? rulesProblem(rulesOf(d.allow)) : undefined)
    ?? (d.schedules ? schedulesProblem(d.schedules) : undefined);
}

// ---- where the screens are, and how a change is named ----

// Each in the team whose screens they are (docs/plans/konnect-links-search-layers.md, part 1).
/** A profile's screen; `layer`, the one its switch starts at. */
export const profileHref = (team: string, name: string, layer?: ConfigLayer): Href => ({ pathname: '/[team]/agent-profile/[name]', params: { team, name, ...on(layer) } });
/**
 * A note's screen; `fresh` for one being written for the first time. `layer`: one layer's note (the
 * base's that a team's hides, say), or the layer a fresh one goes to.
 */
export const noteHref = (team: string, profile: string, name: string, fresh = false, layer?: ConfigLayer): Href =>
  ({ pathname: '/[team]/note', params: { team, name, ...(profile ? { profile } : {}), ...(fresh ? { fresh: '1' } : {}), ...on(layer) } });
/** One version of a profile or a note, in the layer it was written in: what it held, and putting it back. */
export const versionHref = (team: string, v: Pick<ConfigVersion, 'profile' | 'note' | 'version' | 'from'>): Href =>
  ({ pathname: '/[team]/config-version', params: { team, version: String(v.version), ...(v.profile ? { profile: v.profile } : {}), ...(v.note ? { note: v.note } : {}), ...on(layerOf(v.from)) } });

/**
 * What a version is of, in words: "your instructions", "profile reviewer", "note deploy in your
 * memory"; one written in a team's layer says so: "your instructions (hub only)".
 */
export function whatOf(v: Pick<ConfigVersion, 'profile' | 'note' | 'from'>): string {
  const only = layerOf(v.from) === 'team' ? ` (${v.from} only)` : '';
  if (v.note) return `note ${v.note} in ${v.profile ? `${v.profile}'s memory` : 'your memory'}${only}`;
  return `${v.profile ? `profile ${v.profile}` : 'your instructions'}${only}`;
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

/**
 * The profiles removed and not put back, as far as the latest changes tell: those whose newest
 * write among them is its removal, and that aren't among the profiles there now (`have`). The
 * server lists no removed profiles as such, so one removed more than those changes ago isn't here.
 */
export function removedProfiles(versions: readonly ConfigVersion[] | null | undefined, have: readonly string[]): ConfigVersion[] {
  const newest = new Map<string, ConfigVersion>();
  for (const v of versions ?? []) if (v.kind === 'profile' && v.profile && !v.note && !newest.has(v.profile)) newest.set(v.profile, v);
  return [...newest.values()].filter((v) => v.removed && !have.includes(v.profile));
}

/** The changes an agent made, newest first: what Activity lists. */
export const agentChanges = (versions: readonly ConfigVersion[] | null | undefined) => (versions ?? []).filter((v) => v.by_agent);
