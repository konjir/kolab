/**
 * A person's instructions, agent profiles and memory, as konnect's screens show and check them
 * (ported from the Expo app's src/kolab/agent-config.ts): what their agents are told and how they
 * behave, kept by the server for the person in each team they are in (migration 0081): the screen
 * reads and writes the team it is in. Read and written by the person and their own agents alone.
 * Every write is a version, and names the version it read: one over a newer version is refused, and
 * the screen offers to read again. The calls are konnect-client's (readConfig, setProfile,
 * writeNote, versions, revert, …).
 */
import {
  CHANNEL_NAME, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE,
  NOTE_NAME, PROFILE_NAME, textLength,
  type ActFor, type AgentProfile, type AgentRuns, type ConfigVersion, type PermissionLevel, type ProfilePermissions,
} from '@konjir/types';
import { KonnectRefused, type ProfileChanges } from '@konjir/konnect-client';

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

/** What is wrong with the agents a profile is directed by, or nothing. */
export function directedByProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_PROFILE_LIST) return `A profile names at most ${MAX_PROFILE_LIST} agents.`;
  const bad = names.find((n) => !PROFILE_NAME.test(n));
  return bad ? `${bad} isn't an agent's label: lowercase letters, digits and -.` : undefined;
}

/** What is wrong with the channels that wake a profile's agent, or nothing. */
export function wakeOnProblem(names: readonly string[]): string | undefined {
  if (names.length > MAX_PROFILE_LIST) return `A profile names at most ${MAX_PROFILE_LIST} channels.`;
  const bad = names.find((n) => !CHANNEL_NAME.test(n));
  return bad ? `${bad} isn't a channel's name.` : undefined;
}

export const ACT_FOR_CHOICES: { value: ActFor | null; label: string; says: string }[] = [
  { value: null, label: 'Not set', says: 'Left to where the agent is started.' },
  { value: 'nobody', label: 'Nobody', says: 'It reads and answers, and carries out nobody\'s messages.' },
  { value: 'me', label: 'Me', says: 'It carries out what you ask of it.' },
  { value: 'team', label: 'Your team', says: 'It carries out what anyone in your team asks of it.' },
];

/** The three levels (docs/plans/konnect-agent-config.md, 8), each with what the agent does without asking. A profile that names none is ask. */
export const LEVEL_CHOICES: { value: PermissionLevel; label: string; says: string }[] = [
  { value: 'ask', label: 'Ask', says: 'Nothing that changes anything.' },
  { value: 'edits', label: 'Edits', says: 'Edits files in its folder.' },
  { value: 'all', label: 'All', says: 'Everything its harness can.' },
];

/** Said under the level. */
export const LEVEL_EXPLAINED = 'An agent runs at this level wherever you start it with this profile, and konnect says so as it starts. One started from another machine runs at ask.';

/** A profile's fields as its form holds them. Its schedules are kept as they are, and never sent from here. */
export interface ProfileDraft {
  purpose: string; instructions: string; act_for: ActFor | null; directed_by: string[]; wake_on: string[]; level: PermissionLevel;
}

export const draftOf = (p: Pick<AgentProfile, 'purpose' | 'instructions' | 'act_for' | 'directed_by' | 'wake_on' | 'permissions'>): ProfileDraft => ({
  purpose: p.purpose, instructions: p.instructions, act_for: p.act_for, directed_by: [...p.directed_by], wake_on: [...p.wake_on], level: p.permissions?.level ?? 'ask',
});

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The permissions a draft asks for: its level. */
export const permissionsOf = (d: Pick<ProfileDraft, 'level'>): ProfilePermissions => ({ level: d.level });

/** What a draft changes of the profile it was read from: only that is sent. */
export function changesOf(read: ProfileDraft, d: ProfileDraft): ProfileChanges {
  const out: ProfileChanges = {};
  if (d.purpose.trim() !== read.purpose.trim()) out.purpose = d.purpose.trim();
  if (d.instructions !== read.instructions) out.instructions = d.instructions;
  if (d.act_for !== read.act_for) out.act_for = d.act_for;
  if (!same(d.directed_by, read.directed_by)) out.directed_by = [...d.directed_by];
  if (!same(d.wake_on, read.wake_on)) out.wake_on = [...d.wake_on];
  if (d.level !== read.level) out.permissions = permissionsOf(d);
  return out;
}

/** What is wrong with a profile's draft, the first thing, or nothing. */
export function draftProblem(d: ProfileDraft): string | undefined {
  if (isOver(d.purpose.trim(), LIMITS.purpose)) return `What it is for is at most ${LIMITS.purpose} characters.`;
  if (isOver(d.instructions, LIMITS.instructions)) return `Instructions are at most ${LIMITS.instructions.toLocaleString('en-US')} characters.`;
  return directedByProblem(d.directed_by) ?? wakeOnProblem(d.wake_on);
}

/**
 * The names a profile may pick from, and those it holds that the team no longer has: `held`, what
 * the profile names; `have`, what the team has now (its channels, or the person's agents in it).
 * Each held name the team has is offered checked; one it hasn't is shown as such, to be taken out.
 */
export function choicesOf(held: readonly string[], have: readonly string[]): { name: string; gone: boolean }[] {
  const there = new Set(have);
  return [...new Set([...have, ...held])].sort().map((name) => ({ name, gone: !there.has(name) })).filter((c) => !c.gone || held.includes(c.name));
}

/** A list with `name` in it, or out of it: a choice ticked or not. */
export const toggled = (list: readonly string[], name: string, on: boolean) => (on ? [...new Set([...list, name])] : list.filter((x) => x !== name));

// ---- how a change is named ----

/** What a version is of, in words: "your instructions", "profile reviewer", "note deploy in your memory". */
export function whatOf(v: Pick<ConfigVersion, 'profile' | 'note'>): string {
  if (v.note) return `note ${v.note} in ${v.profile ? `${v.profile}'s memory` : 'your memory'}`;
  return v.profile ? `profile ${v.profile}` : 'your instructions';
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

/**
 * What a running agent started with, as one line (docs/plans/konnect-agent-config.md, 9.3):
 * "OpenCode 2.6.3 on build-box, at edits, with researcher version 4". Null when it said nothing,
 * as an older konnect doesn't.
 */
export function runsLine(r: AgentRuns | null | undefined): string | null {
  if (!r) return null;
  const HARNESS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
  const harness = r.harness ? `${HARNESS[r.harness] ?? r.harness}${r.harness_version ? ` ${r.harness_version}` : ''}` : 'A harness konnect didn\'t start';
  return [
    `${harness}${r.machine ? ` on ${r.machine}` : ''}`,
    ...(r.level ? [`at ${r.level}`] : []),
    r.profile ? `with ${r.profile}${r.profile_version !== null ? ` version ${r.profile_version}` : ''}` : 'with no profile',
  ].join(', ');
}

/** Whether a running agent's profile has moved on since it started: then its instructions reach it as it runs, and its level, model and MCP servers at its next start. */
export const behind = (r: AgentRuns | null | undefined, now: { name: string; version: number } | undefined) =>
  !!r?.profile && !!now && r.profile === now.name && r.profile_version !== null && now.version > r.profile_version;
