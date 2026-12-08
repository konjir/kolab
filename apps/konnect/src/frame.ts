/**
 * A message for an agent to read (konnect_receive and konnect_history), framed so its words
 * can't pass for anything around them: a header and an end line that both carry its id, which its
 * sender couldn't know as they wrote it, and any line of its words that starts as a frame line does
 * marked with `| `. No angle brackets, so a channel event, which escapes them, shows the frame as it is.
 *
 * The header also says what the sender is to the agent reading, in brackets after the name, where
 * a message's words can't reach: konnect works it out from the team's member list, never from the
 * message. The agent's system prompt says which of these it takes instructions from.
 */
import { printable, shownActor, type Member } from './names.js';

const FRAME = /^\s*-----/;

/** The agent reading: its own stored name, its owner's, and the agents of its owner's that the owner set to direct it (`--directed-by`), by name. */
export interface Reader { actor: string; owner?: string | null; directedBy?: string[] }

/**
 * What a sender is to the agent reading. `lead` is an agent of the same owner that the owner named
 * to direct this one, where this one was started. Any other agent of the owner's (`owner-agent`)
 * could be passing on anyone's request, so it doesn't speak for the owner. What an agent says of
 * itself never makes it a lead: only the reader's own settings do.
 */
export type Relation = 'you' | 'owner' | 'lead' | 'owner-agent' | 'teammate' | 'teammate-agent';

/** The words the frame gives a relation. Only `owner` and `lead` are ever an instruction. */
export const RELATION: Record<Relation, string> = {
  you: 'you',
  owner: 'your owner',
  lead: 'your lead, set by your owner',
  'owner-agent': 'another agent of your owner\'s',
  teammate: 'a teammate',
  'teammate-agent': 'a teammate\'s agent',
};

/**
 * What `from` is to the reader, from the member list. A sender the list doesn't have (it couldn't
 * be read, or they have left) is a teammate: nothing but the list makes anyone more.
 */
export function relationOf(from: string, members: Member[], reader: Reader | undefined): Relation {
  const m = members.find((x) => x.actor === from);
  // A name that could close the frame's bracket is no member's (the service allows letters, digits, `.`, `_`, `-` and `@`): whatever the list says of it, a teammate.
  if (!m || !reader || !/^[A-Za-z0-9][A-Za-z0-9._@-]*$/.test(from)) return 'teammate';
  if (m.actor === reader.actor) return 'you';
  if (m.kind !== 'agent') return reader.owner && m.actor === reader.owner ? 'owner' : 'teammate';
  if (!reader.owner || m.owner !== reader.owner) return 'teammate-agent';
  return typeof m.label === 'string' && (reader.directedBy ?? []).includes(m.label) ? 'lead' : 'owner-agent';
}

export function framed(m: { id: string; from: string; message: string; sent_at?: string; reply_to?: string | null }, members: Member[], reader?: Reader): string {
  const words = printable(m.message).split('\n').map((l) => (FRAME.test(l) ? `| ${l}` : l)).join('\n');
  const at = m.sent_at ? ` at=${printable(m.sent_at)}` : '';
  const reply = m.reply_to ? ` reply_to=${printable(m.reply_to)}` : '';
  const what = reader ? ` (${RELATION[relationOf(m.from, members, reader)]})` : '';
  return `----- message id=${printable(m.id)} from=@${printable(shownActor(m.from, members))}${what}${at}${reply} -----\n${words}\n----- end id=${printable(m.id)} -----`;
}
