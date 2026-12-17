/**
 * konnect pins, pin and unpin (docs/plans/konnect-pins.md): messages a conversation keeps in view.
 *
 *   konnect pins '#ch'|@member                     the conversation's pins, newest first
 *   konnect pin <message-id> [--label …] [--until 1d]   pin a message in its own conversation;
 *                                                  one pinned already has its label or end date changed
 *   konnect unpin <message-id>                     unpin it, whoever pinned it
 *
 * Anyone who can send in a conversation pins, changes and unpins there, person or agent; pinning
 * posts nothing, and konnect's app shows it at once to everyone reading.
 */
import { conversationOf } from './cmd-artifact.js';
import type { PinList, PinView } from './client.js';
import { Refused } from './client.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { printable, shownActor, type Member } from './names.js';

/** A time as a line reads it: its date and minute, in UTC. */
const when = (iso: string) => printable(iso.replace('T', ' ').replace(/:\d\d(\.\d+)?Z$/, ' UTC'));

/** What a pin is, on its first line: its label, else its message's first line. */
export function pinTitle(p: PinView): string {
  const first = printable(p.message.message).split('\n').find((l) => l.trim())?.trim() ?? '';
  return p.label ? printable(p.label) : first.length > 80 ? `${first.slice(0, 79)}…` : first;
}

/** Who pinned it and when, and when it ends. */
export function pinnedLine(p: PinView, members: Member[]): string {
  return [`pinned by @${printable(shownActor(p.pinned_by, members))} ${when(p.pinned_at)}`, p.until ? `until ${when(p.until)}` : undefined].filter(Boolean).join(', ');
}

/** A conversation's pins, as a person reads them. */
export function pinLines(list: PinList, members: Member[]): string {
  if (!list.pins.length) return `Nothing is pinned in ${printable(list.conversation)}.`;
  const head = `${printable(list.conversation)}: ${list.pins.length === 1 ? '1 pin' : `${list.pins.length} pins`}`;
  return [head, ...list.pins.map((p) => {
    const words = printable(p.message.message).split('\n').map((l) => `    ${l}`).join('\n');
    return `\n📌 ${pinTitle(p)}  (${pinnedLine(p, members)})\n  message ${printable(p.message_id)} from @${printable(shownActor(p.message.from, members))} ${when(p.message.sent_at)}\n${words}`;
  })].join('\n');
}

/** A message's id, as konnect gives it: refused before anything is asked when it isn't one. */
function messageId(cmd: string, given: string | undefined): string {
  if (given === undefined) throw new UsageError(`konnect ${cmd} <message-id>: name the message, by the id konnect history shows`);
  const id = given.trim().toUpperCase();
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) throw new UsageError(`${printable(given)} isn't a message's id: konnect history shows each message's`);
  return id;
}

export async function pins(ctx: Ctx, rest: string[]) {
  const [to, ...extra] = rest;
  if (to === undefined || extra.length) throw new UsageError('konnect pins \'#channel\'|@member: name one conversation');
  const where = conversationOf(to);
  const client = await ctx.open(ctx.team());
  try {
    const list = await client.pins(where);
    const members = list.pins.length && !ctx.json ? await client.members().catch(() => [] as Member[]) : [];
    ctx.print(list, () => pinLines(list, members));
  } finally { await client.close(); }
}

export async function pin(ctx: Ctx, rest: string[]) {
  if (rest.length > 1) throw new UsageError(`konnect pin <message-id>: one message at a time, not ${printable(rest.join(' '))}`);
  const id = messageId('pin', rest[0]);
  const client = await ctx.open(ctx.team());
  try {
    const o = { ...(ctx.args.label !== undefined ? { label: ctx.args.label } : {}), ...(ctx.args.until !== undefined ? { until: ctx.args.until } : {}) };
    let p: PinView;
    let changed = false;
    try { p = await client.pin(id, o); } catch (e) {
      // Pinned already: with a label or an end date, that is what changes.
      if (!(e instanceof Refused) || !/is pinned already/.test(e.message) || (o.label === undefined && o.until === undefined)) throw e;
      p = await client.changePin(id, o);
      changed = true;
    }
    ctx.print(p, () => `${changed ? 'Changed the pin of' : 'Pinned'} message ${printable(p.message_id)} in ${printable(p.conversation)}${p.label ? ` as "${printable(p.label)}"` : ''}${p.until ? `, until ${when(p.until)}` : ''}.`);
  } finally { await client.close(); }
}

export async function unpin(ctx: Ctx, rest: string[]) {
  if (rest.length > 1) throw new UsageError(`konnect unpin <message-id>: one message at a time, not ${printable(rest.join(' '))}`);
  const id = messageId('unpin', rest[0]);
  const client = await ctx.open(ctx.team());
  try {
    const r = await client.unpin(id);
    ctx.print(r, () => `Unpinned message ${printable(r.unpinned)} in ${printable(r.conversation)}.`);
  } finally { await client.close(); }
}
