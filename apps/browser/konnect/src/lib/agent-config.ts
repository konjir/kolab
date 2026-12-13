/**
 * A person's instructions, agent profiles and memory, as konnect's screens show and check them
 * (ported from the Expo app's src/kolab/agent-config.ts): what their agents are told and how they
 * behave, kept by the server for the person across their teams, read and written by them and their
 * own agents alone. Every write is a version, and names the version it read: one over a newer
 * version is refused, and the screen offers to read again. The calls are konnect-client's
 * (readConfig, setProfile, writeNote, versions, revert, …).
 *
 * Each has two layers (migration 0065): the base, the person's in every team, and their layer for
 * the team the screen is in, read over it as nested CLAUDE.md files are: the base's instructions and
 * then the team's, each profile field the team's layer sets over the base's, and a team's note hiding
 * the base's of its name. A merged read says where each field and note came from (`from`: 'base', or
 * the team's name).
 */
import {
  CHANNEL_NAME, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_PERMISSION_RULE, MAX_PERMISSION_RULES, MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE,
  NOTE_NAME, PROFILE_FIELDS, PROFILE_NAME, textLength,
  type ActFor, type AgentProfile, type ConfigLayer, type ConfigVersion, type PermissionLevel, type ProfileField, type ProfilePermissions,
} from '@konjir/types';
import { KonnectRefused, type ProfileChanges } from '@konjir/konnect-client';

// ---- the layers ----

/** The layer something said to come from (`from`) is in: 'base', or the team's (its name). */
export const layerOf = (from: string | undefined): ConfigLayer | undefined => (from === undefined ? undefined : from === 'base' ? 'base' : 'team');

/** A layer as its switch names it: "Every team", or "<team> only". */
export const layerLabel = (layer: ConfigLayer, team: string) => (layer === 'base' ? 'Every team' : `${team} only`);

/** The same, as where something is kept: "for every team", or "for <team> only". */
export const layerWords = (layer: ConfigLayer, team: string) => (layer === 'base' ? 'for every team' : `for ${team} only`);

/** The other layer: where a note moves to. */
export const otherLayer = (layer: ConfigLayer): ConfigLayer => (layer === 'base' ? 'team' : 'base');

/** A layer named in an address (`?layer=`), or none. */
export const layerParam = (s: string | null | undefined): ConfigLayer | undefined => (s === 'base' || s === 'team' ? s : undefined);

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
 * set takes its place in the merged view. A team's layer's write sets its `sets` over the base's; one
 * to the base changes what the base gives here alone.
 */
export function afterWrite(merged: AgentProfile, written: AgentProfile, layer: ConfigLayer, team: string): AgentProfile {
  if (!merged.from) return written;
  const out: AgentProfile = { ...merged, from: { ...merged.from }, updated_by: written.updated_by, updated_at: written.updated_at };
  const put = (f: ProfileField) => { (out as unknown as Record<ProfileField, unknown>)[f] = (written as unknown as Record<ProfileField, unknown>)[f]; };
  if (layer === 'team') {
    for (const f of written.sets ?? []) { put(f); out.from![f] = team; }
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
export const countOf = (text: string, max: number) => `${textLength(text).toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`;

/**
 * True when the server refused a write because what it read is no longer the newest ("… is at
 * version 4 now, and this write read version 3…"), or named no version of something there by now,
 * or what it read is gone meanwhile: the screen offers to reload.
 */
export const isStale = (e: unknown) => e instanceof KonnectRefused && /\b(is|are) at version \d+|\bthere is no .+ to have read at version \d+/.test(e.message);

/** True when the server refused a note at a profile's scope because the profile isn't where the note was to go ("ann has no profile reviewer…"). */
export const isNoProfile = (e: unknown, profile: string) => !!profile && e instanceof KonnectRefused && new RegExp(`\\bhas no profile ${profile}\\b`).test(e.message);

/** True when the server said there is no such note; any other failure is not that. */
export const isNoNote = (e: unknown) => e instanceof KonnectRefused && /\bthere is no note \S+ in\b/.test(e.message);

/**
 * What a profile's write to `layer` may change, of `changes`: in every team's (the base), never a
 * field this team's layer sets (`teamSets`), which the form showed the team's value of, so a team's
 * value never lands in every team.
 */
export function changesFor(changes: ProfileChanges, layer: ConfigLayer, teamSets: readonly ProfileField[]): ProfileChanges {
  if (layer !== 'base') return changes;
  return Object.fromEntries(Object.entries(changes).filter(([k]) => !teamSets.includes(k as ProfileField))) as ProfileChanges;
}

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
  + '(konnect host allow, on that machine; ask until you do).';

/** A profile's fields as its form holds them: lists as typed text. Its schedules are kept as they are, and never sent from here. */
export interface ProfileDraft {
  purpose: string; instructions: string; act_for: ActFor | null; directed_by: string; wake_on: string; level: PermissionLevel | null; allow: string;
}

/** The profile's field each of a draft's is: the level and its rules are both `permissions`. */
export const FIELD_OF: Record<keyof ProfileDraft, ProfileField> = {
  purpose: 'purpose', instructions: 'instructions', act_for: 'act_for', directed_by: 'directed_by', wake_on: 'wake_on', level: 'permissions', allow: 'permissions',
};

export const draftOf = (p: Pick<AgentProfile, 'purpose' | 'instructions' | 'act_for' | 'directed_by' | 'wake_on' | 'permissions'>): ProfileDraft => ({
  purpose: p.purpose, instructions: p.instructions, act_for: p.act_for, directed_by: p.directed_by.join(', '), wake_on: p.wake_on.join(', '),
  level: p.permissions?.level ?? null, allow: (p.permissions?.allow ?? []).join('\n'),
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
  return out;
}

/** What is wrong with a profile's draft, the first thing, or nothing. */
export function draftProblem(d: ProfileDraft): string | undefined {
  if (isOver(d.purpose.trim(), LIMITS.purpose)) return `What it is for is at most ${LIMITS.purpose} characters.`;
  if (isOver(d.instructions, LIMITS.instructions)) return `Instructions are at most ${LIMITS.instructions.toLocaleString('en-US')} characters.`;
  return directedByProblem(namesOf(d.directed_by)) ?? wakeOnProblem(namesOf(d.wake_on)) ?? (d.level === 'tools' ? rulesProblem(rulesOf(d.allow)) : undefined);
}

// ---- how a change is named ----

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
 * write among them is its removal, and that aren't among the profiles there now (`have`).
 */
export function removedProfiles(versions: readonly ConfigVersion[] | null | undefined, have: readonly string[]): ConfigVersion[] {
  const newest = new Map<string, ConfigVersion>();
  for (const v of versions ?? []) if (v.kind === 'profile' && v.profile && !v.note && !newest.has(v.profile)) newest.set(v.profile, v);
  return [...newest.values()].filter((v) => v.removed && !have.includes(v.profile));
}

/** A short date and time, as the history lists one: "9 Dec, 14:05". */
export const whenOf = (iso: string | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
