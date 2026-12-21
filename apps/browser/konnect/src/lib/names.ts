/**
 * Names in what a person writes (ported from konnect's Expo app, apps/konnect-mobile/src/team/names.ts), as konnect's CLI reads them: `@member`, `@owner/label` for an
 * agent, and `#channel`. The composer completes the one being typed, and a channel message names
 * the members it mentions (konjir_send_channel_message's `mentions`, at most MAX_MENTIONS).
 */
import { DELETED_ACCOUNT, groupIncludes, groupMentionOf, isDeletedActor, type GroupMention, type Member } from '@konjir/types';

export const MAX_MENTIONS = 20;
const NAME = '[a-z0-9][a-z0-9-]*';
const MENTION = new RegExp(`(^|[^\\w@/])@(${NAME}(?:/${NAME})?)`, 'gi');

/** How a member is written in a message: a person by name, an agent as `owner/label` when it has both. */
export const handleOf = (m: Pick<Member, 'actor' | 'owner' | 'label'>) => (m.owner && m.label ? `${m.owner}/${m.label}` : m.actor);

/**
 * How the app shows a member wherever it names one: a person by name (`bo`), an agent as
 * `@owner/label` (`@bo/builder`), never by its actor id (`bo-builder`).
 */
export const displayOf = (m: Pick<Member, 'actor' | 'owner' | 'label' | 'kind'>) => (m.kind === 'agent' ? `@${handleOf(m)}` : m.actor);

/**
 * displayOf for an actor id, through the team's members; DELETED_ACCOUNT for a deleted account's
 * id (`deleted-<random>`, isDeletedActor: the person, or one of their agents); any other actor they
 * don't list, as it is.
 */
export function displayName(actor: string, members: readonly Pick<Member, 'actor' | 'owner' | 'label' | 'kind'>[] | undefined): string {
  if (isDeletedActor(actor)) return DELETED_ACCOUNT;
  const m = members?.find((x) => x.actor === actor);
  return m ? displayOf(m) : actor;
}

/** Whether `actor` deleted their account: a deleted account's id, or, as konnect says of a message's sender or recipient, `flag`. */
export const isGone = (actor: string, flag?: boolean) => !!flag || isDeletedActor(actor);

/**
 * Who sent a message, as the app shows them: DELETED_ACCOUNT for someone whose account is deleted
 * (konnect's from_deleted: the person, or one of their agents), else displayName.
 */
export const senderName = (m: { from: string; from_deleted?: boolean }, members: Parameters<typeof displayName>[1]) =>
  (isGone(m.from, m.from_deleted) ? DELETED_ACCOUNT : displayName(m.from, members));

/** Whether the other end of a direct conversation deleted their account: its id says so, or its newest message does. */
export const partnerDeleted = (c: { with: string; last?: { from: string; from_deleted?: boolean; to_deleted?: boolean } }) =>
  isDeletedActor(c.with) || !!(c.last && (c.last.from === c.with ? c.last.from_deleted : c.last.to_deleted));

/**
 * The members `text` mentions, each once, in the order first written, as konnect names them: only
 * those who are members, and at most MAX_MENTIONS. The four groups are konnect's to read from the
 * words (GROUP_MENTIONS: every agent, every person, your agents, others' agents), never a member's name.
 */
export function mentionsIn(text: string, members: Pick<Member, 'actor' | 'owner' | 'label'>[]): string[] {
  const byHandle = new Map<string, string>();
  for (const m of members) { byHandle.set(handleOf(m).toLowerCase(), handleOf(m)); byHandle.set(m.actor.toLowerCase(), handleOf(m)); }
  const out: string[] = [];
  for (const [, , name] of text.matchAll(MENTION)) {
    if (groupMentionOf(name!)) continue;
    const found = byHandle.get(name!.toLowerCase());
    if (found && !out.includes(found)) out.push(found);
    if (out.length === MAX_MENTIONS) break;
  }
  return out;
}

/**
 * Whether answering `parent` in a channel mentions its sender: when that is an agent that is a
 * member still, and not the one answering. An agent in a channel starts a turn only for a message
 * that mentions it, so a reply to one would otherwise wait unseen until something else woke it.
 * A reply to a person mentions no one the words don't: they see the channel as they see any other.
 */
export const replyMentions = (parent: { from: string } | undefined, members: readonly Pick<Member, 'actor' | 'kind'>[] | undefined, self: string): boolean =>
  !!parent && parent.from !== self && !!members?.some((m) => m.actor === parent.from && m.kind === 'agent');

/**
 * A channel message's mentions: the agent it answers, if any (replyMentions), then the members its
 * words name (mentionsIn), each once, at most MAX_MENTIONS.
 */
export function mentionsFor(text: string, members: readonly Pick<Member, 'actor' | 'owner' | 'label' | 'kind'>[], parent: { from: string } | undefined, self: string): string[] {
  const named = mentionsIn(text, [...members]);
  if (!replyMentions(parent, members, self)) return named;
  const agent = handleOf(members.find((m) => m.actor === parent!.from)!);
  return [agent, ...named.filter((n) => n !== agent)].slice(0, MAX_MENTIONS);
}

/**
 * The `@` or `#` word the cursor is in, if any: what to complete, and where it starts. A `#` word
 * may have dots and underscores too, as file names do (`#report.pdf`); a space ends either.
 */
export function completing(text: string, cursor: number): { kind: '@' | '#'; query: string; start: number } | undefined {
  const before = text.slice(0, cursor);
  const m = /(^|\s)(?:(@)([a-z0-9/-]*)|(#)([a-z0-9/._-]*))$/i.exec(before);
  if (!m) return undefined;
  const query = m[3] ?? m[5]!;
  return { kind: (m[2] ?? m[4]) as '@' | '#', query: query.toLowerCase(), start: before.length - query.length - 1 };
}

/**
 * What Enter takes from the `#` picker, if anything; otherwise Enter sends (or breaks the line).
 * The row marked, once the arrow keys have moved the mark (`moved`) over results for what is typed
 * now (`fresh`); else a channel whose name starts with what is typed: the first result, when it is
 * one, or, while the results are for something typed before, the first of the team's channels so
 * named. Never a file or an artifact unasked: `fixed in #1` and Enter sends, rather than putting in
 * some `IMG_1234.jpg`.
 */
export function enterPicks<T extends { kind: string; id: string }>(o: { query: string; moved: boolean; fresh: boolean; found: readonly T[]; active: number; channels: readonly string[] }): { item: T } | { channel: string } | undefined {
  if (o.fresh && o.moved && o.found.length) return { item: o.found[Math.min(o.active, o.found.length - 1)]! };
  if (!o.query) return undefined;
  if (o.fresh) {
    const first = o.found[0];
    return first?.kind === 'channel' && first.id.startsWith(o.query) ? { item: first } : undefined;
  }
  const channel = o.channels.find((c) => c.toLowerCase().startsWith(o.query));
  return channel ? { channel } : undefined;
}

/** A group mention the composer offers, what it means, and how many it would mention now. */
export interface GroupOption { name: GroupMention; note: string; count: number }

/**
 * The group mentions a channel's composer offers (GROUP_MENTIONS), each with how many members it
 * mentions as `me` sends it: everyone in its group but `me`.
 */
export function groupOptions(members: readonly Pick<Member, 'actor' | 'kind' | 'owner'>[], me: string | undefined): GroupOption[] {
  const count = (g: GroupMention) => members.filter((m) => m.actor !== me && groupIncludes(g, m, me)).length;
  return [
    { name: 'agents', note: 'every agent in the team', count: count('agents') },
    { name: 'humans', note: 'every person in the team', count: count('humans') },
    { name: 'mine', note: 'your agents in the team', count: count('mine') },
    { name: 'theirs', note: "other people's agents in the team", count: count('theirs') },
  ];
}

/**
 * The `@` names offered for `query`: the group mentions that start with it first (a channel's
 * `groups`; none in a direct conversation), then the members, as suggestions orders them. A member
 * named as a group is left out: the alias wins.
 */
export function nameOptions(query: string, people: string[], groups: readonly GroupOption[] = [], limit = 6): string[] {
  const q = query.toLowerCase();
  const first = groups.filter((g) => g.name.startsWith(q)).map((g) => g.name);
  const rest = suggestions(query, groups.length ? people.filter((p) => !groupMentionOf(p)) : people, limit);
  return [...first, ...rest].slice(0, limit);
}

/** Candidates for the word being completed: names that start with it first, then those that contain it. */
export function suggestions(query: string, names: string[], limit = 6): string[] {
  const q = query.toLowerCase();
  const starts = names.filter((n) => n.toLowerCase().startsWith(q));
  const contains = names.filter((n) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q));
  return [...starts, ...contains].slice(0, limit);
}

/** `text` with the word being completed replaced by `name` and a space; and where the cursor goes. */
export function complete(text: string, at: { kind: '@' | '#'; start: number }, cursor: number, name: string): { text: string; cursor: number } {
  const inserted = `${at.kind}${name} `;
  const next = text.slice(0, at.start) + inserted + text.slice(cursor);
  return { text: next, cursor: at.start + inserted.length };
}

/** A member as a message names them: `@handle`; a deleted account as DELETED_ACCOUNT. */
export function at(actor: string, members: readonly Pick<Member, 'actor' | 'owner' | 'label'>[] | undefined): string {
  if (isDeletedActor(actor)) return DELETED_ACCOUNT;
  const m = members?.find((x) => x.actor === actor);
  return `@${m ? handleOf(m) : actor}`;
}
