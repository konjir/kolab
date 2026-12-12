/**
 * The commands about messages, and about what waits for you:
 *
 *   konnect status                  what is unread, and what your agents need of you; changes nothing
 *   konnect send <to> [<message>]   to a channel or a member
 *   konnect receive [<from>]        your unread, oldest first; then no longer unread
 *   konnect history <of>            recent messages; changes nothing
 *   konnect search <words>          the messages you can read that have the words; changes nothing
 */
import { NotYet, Refused, SignInError, type AgentStatus, type TeamClient } from './client.js';
import { leftAfter, readAll, readOne, send, targetOf, type Block, type Sent, type Target } from './chat.js';
import type { Ctx } from './context.js';
import { UsageError, WaitRanOut } from './errors.js';
import { counted, formatMessage, printable, shownActor, shownName, unreadLine, type Found, type Member } from './names.js';

/** How many `receive`, `history` and `search` give unless told. */
export const AT_ONCE = 20;
/** How often `--wait` looks for a message. */
const LOOK_EVERY_MS = 2_000;

async function readStdin(): Promise<string> {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

const noMore = (rest: string[], usage: string) => { if (rest.length) throw new UsageError(`${usage}: unknown ${printable(rest.join(' '))}`); };

/** One of the person's agents that needs them, for `konnect status`: its name, its state, each count, and the same in words. */
export interface Needing { name: string; state: AgentStatus['state']; blocked: number; failed: number; mentioned_unread: number; capped: number; not_running_with_unread: number; note?: string; words: string[] }

/**
 * Those of the person's own agents that need them, with why, most pressing first: a harness that
 * waits at a question or failed (with what it said), then one at the reply cap, one not running
 * while messages wait for it, and what it wrote to the person that they haven't read.
 */
export function agentsNeeding(agents: AgentStatus[], me: string): Needing[] {
  return agents.flatMap((a) => {
    const n = a.needs_you;
    const blocked = n.blocked ?? 0, failed = n.failed ?? 0;
    const note = a.note?.trim() || undefined;
    const words = [
      ...(blocked ? [`waiting on you in its harness${note ? `: ${note}` : ''}`] : []),
      ...(failed ? [`its last turn failed${note && !blocked ? `: ${note}` : ''}`] : []),
      ...(n.capped ? ['at the reply cap'] : []),
      ...(n.not_running_with_unread ? [`not running, ${n.not_running_with_unread} unread`] : []),
      ...(n.mentioned_unread ? [`${n.mentioned_unread} unread for you`] : []),
    ];
    if (!words.length) return [];
    const name = a.label ? `${me}/${a.label}` : a.agent;
    return [{ name, state: a.state, blocked, failed, mentioned_unread: n.mentioned_unread, capped: n.capped, not_running_with_unread: n.not_running_with_unread, ...(note ? { note } : {}), words }];
  });
}

export async function status(ctx: Ctx, rest: string[]) {
  noMore(rest, 'konnect status');
  const team = ctx.team();
  const client = await ctx.open(team);
  try {
    const u = await client.unread();
    const name = shownName(client.me);
    const waiting = u.channels.filter((c) => (c.following && c.unread) || c.mentions);
    // What the person's own agents need of them, as konnect's app's Home says it. A service that
    // can't say (an older one) leaves the rest of the status as it was; one that can and fails
    // fails the command, as the unread count does: silence would read as nothing needing them.
    const needing = ctx.as.kind === 'person' ? agentsNeeding(await client.agentsStatus().catch((e: unknown) => { if (e instanceof NotYet) return []; throw e; }), name) : [];
    ctx.print({ team, name, direct: u.direct, direct_more: u.directMore, channels: waiting, ...(ctx.as.kind === 'person' ? { agents: needing.map(({ words: _, ...a }) => a) } : {}) }, () => {
      const rows: [string, string][] = [];
      if (u.direct) rows.push(['direct messages', `${counted(u.direct, u.directMore)} unread`]);
      for (const c of waiting) {
        rows.push([`#${printable(c.channel)}`, [
          ...(c.following && c.unread ? [`${counted(c.unread, c.unread_more)} unread`] : []),
          ...(c.mentions ? [`${counted(c.mentions, c.mentions_more)} mentioning you`] : []),
        ].join(', ')]);
      }
      const width = Math.max(0, ...rows.map((r) => r[0].length)) + 3;
      const agents: [string, string][] = needing.map((a) => [`@${printable(a.name)}`, a.words.map(printable).join('; ')]);
      const wide = Math.max(0, ...agents.map((r) => r[0].length)) + 3;
      return [
        `${team}, as @${printable(name)}`, '', ...(rows.length ? rows.map((r) => `  ${r[0].padEnd(width)}${r[1]}`) : ['  Nothing unread.']),
        ...(agents.length ? ['', 'Your agents need you:', ...agents.map((r) => `  ${r[0].padEnd(wide)}${r[1]}`)] : []),
      ].join('\n');
    });
  } finally { await client.close(); }
}

export async function sendMessage(ctx: Ctx, rest: string[]) {
  const [where, ...words] = rest;
  if (where === undefined) throw new UsageError('konnect send <to> [<message>]: say where it goes, \'#channel\' or @member');
  const to = target(where, 'send');
  let message = words.join(' ');
  if (!words.length) {
    if (!ctx.io.stdin && process.stdin.isTTY) ctx.err('Type your message, then press Ctrl-D on a line of its own.');
    message = (await (ctx.io.stdin ?? readStdin)()).replace(/\r?\n$/, '');
  }
  if (!message.trim()) throw new UsageError('konnect send: the message is empty');
  const team = ctx.team();
  const client = await ctx.open(team);
  try {
    let r: Sent;
    try {
      r = await send(client, to, message, { replyTo: ctx.args.reply, warn: ctx.err });
    } catch (e) {
      if (e instanceof Refused && to.kind === 'direct' && /is not a member of kolab/.test(e.message)) throw new Refused(`${printable(to.given)} isn't in team ${team}: konnect team list shows who is`);
      throw e;
    }
    // An agent either has a session open or it doesn't, and the sender should know which.
    const agent = r.kind === 'direct' && to.kind === 'direct' && to.given.includes('/')
      ? (await client.members().catch(() => [] as Member[])).find((m) => m.actor === to.to)
      : undefined;
    ctx.print(r.sent, () => {
      if (r.kind === 'direct') {
        const given = printable(to.kind === 'direct' ? to.given : '');
        if (!agent) return `Sent to ${given}.`;
        // What the agent last said of itself, when the service tells: nothing running as it, or in the middle of a turn.
        if (agent.state === null) return `Sent to ${given}. It isn't running now, so the message waits for it.`;
        if (agent.state === 'working') return `Sent to ${given}. It is in the middle of a turn, and sees the message when that ends.`;
        if (agent.state === 'blocked') return `Sent to ${given}. Its turn is waiting on its owner, in its harness: it sees the message once they have answered there and the turn ends.`;
        if (agent.state === 'failed') return `Sent to ${given}. Its last turn failed, so the message waits until its owner looks in on it.`;
        if (agent.state !== undefined) return `Sent to ${given}.`;
        // A service that tells no states calls an agent connected while its login is open, whether or not its
        // harness is running: only the lack of one is certain, so only that is said.
        return agent.here ? `Sent to ${given}.` : `Sent to ${given}. It isn't connected, so the message waits for it.`;
      }
      const named = r.sent.mentions.map((m) => `@${printable(shownActor(m, r.members))}`);
      return `Sent to #${r.sent.channel}${named.length ? `, mentioning ${named.join(', ')}` : ''}.`;
    });
  } finally { await client.close(); }
}

const target = (word: string, command: string): Target => {
  try {
    return targetOf(word, (w) => `konnect ${command} @${w} for a member, or konnect ${command} '#${w}' for a channel`);
  } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); }
};

/** Whether anything waits that `receive` would give: one cheap look. */
async function waits(client: TeamClient, from: Target | undefined): Promise<boolean> {
  // A channel's own unread isn't counted unless it is followed, so that one is simply read.
  if (from?.kind === 'channel') return true;
  const u = await client.unread();
  if (from?.kind === 'direct') return u.direct > 0;
  return u.direct > 0 || u.channels.some((c) => c.following && c.unread > 0);
}

export async function receive(ctx: Ctx, rest: string[]) {
  if (rest.length > 1) throw new UsageError(`konnect receive [<from>]: unknown ${printable(rest.slice(1).join(' '))}`);
  const from = rest[0] !== undefined ? target(rest[0], 'receive') : undefined;
  const limit = ctx.args.limit ?? AT_ONCE;
  const team = ctx.team();
  const client = await ctx.open(team);
  try {
    // The names to show are looked up before anything is received, so a failure there loses
    // nothing; without them, messages show stored names. JSON gives stored names, so needs none.
    const members = ctx.json ? [] : await client.members().catch(() => [] as Member[]);
    const show = (ms: { from: string; message: string; sent_at: string }[]) => ms.map((m) => formatMessage(m, members)).join('\n\n');
    const blocks: Block[] = [];
    let printed = 0;
    // Each block is printed as soon as it is received: receiving moves your place, so a failure
    // later never loses what is already yours. JSON is printed once, with why it stopped if it did.
    const onBlock = (b: Block) => {
      blocks.push(b);
      if (ctx.json || !b.messages.length) return;
      const heading = from === undefined && b.kind === 'channel' ? [`#${b.channel}`] : [];
      ctx.out(`${printed++ ? '\n' : ''}${[...heading, show(b.messages)].join('\n')}`);
    };
    const got = () => blocks.reduce((n, b) => n + b.messages.length, 0);
    const more = () => blocks.reduce((n, b) => n + (b.more ?? 0), 0);
    const jsonOf = () => (from === undefined
      ? {
        direct: blocks.find((b) => b.kind === 'direct')?.messages ?? [],
        channels: blocks.filter((b): b is Extract<Block, { kind: 'channel' }> => b.kind === 'channel' && b.messages.length > 0).map((b) => ({ channel: b.channel, messages: b.messages })),
        more: more(),
      }
      : blocks[0]?.messages ?? []);
    let left: Parameters<typeof unreadLine>[0] | undefined;
    const once = async () => {
      if (from === undefined) { left = leftAfter((await readAll(client, onBlock, { limit })).listed); return; }
      const b = await readOne(client, from, limit);
      onBlock(b);
      if (b.error) throw b.error;
    };
    try {
      await once();
      if (!got() && ctx.args.wait !== undefined) {
        let waited = 0;
        while (!got() && waited < ctx.args.wait) {
          const step = Math.min(LOOK_EVERY_MS, ctx.args.wait - waited);
          await ctx.pause(step);
          waited += step;
          // A look that fails for a moment is tried again; a login that has lapsed, or a refusal, never mends by waiting.
          const waiting = await waits(client, from).catch((e: unknown) => { if (e instanceof SignInError || e instanceof Refused) throw e; return false; });
          if (waiting) { blocks.length = 0; await once(); }
        }
        if (!got()) throw new WaitRanOut(`nothing arrived${from ? ` ${from.kind === 'channel' ? `in #${from.channel}` : `from ${printable(from.given)}`}` : ''} in the time given`);
      }
    } catch (e) {
      if (e instanceof WaitRanOut || !got()) throw e;
      if (ctx.json) ctx.out(JSON.stringify({ received: jsonOf(), stopped: String((e as Error)?.message ?? e) }, null, 2));
      throw new Error(`receiving stopped early: ${(e as Error)?.message ?? e}. What is shown above was received`);
    }
    if (ctx.json) { ctx.out(JSON.stringify(jsonOf(), null, 2)); return; }
    if (!printed) ctx.out(from === undefined ? 'No unread messages.' : `No unread messages ${from.kind === 'channel' ? `in #${from.channel}` : `from ${printable(from.given)}`}.`);
    if (more()) ctx.out(`(${more()} more unread: run konnect receive${rest[0] !== undefined ? ` ${from!.kind === 'channel' ? `'#${from!.channel}'` : printable(rest[0])}` : ''} again)`);
    const elsewhere = left ? unreadLine(left) : '';
    if (elsewhere) ctx.out(`(${elsewhere})`);
  } finally { await client.close(); }
}

export async function history(ctx: Ctx, rest: string[]) {
  if (rest.length !== 1) throw new UsageError('konnect history <of>: name one channel (\'#channel\') or member (@member)');
  const of = target(rest[0], 'history');
  const limit = ctx.args.limit ?? AT_ONCE;
  const team = ctx.team();
  const client = await ctx.open(team);
  try {
    const members = ctx.json ? [] : await client.members().catch(() => [] as Member[]);
    const show = (ms: { from: string; message: string; sent_at: string }[]) => ms.map((m) => formatMessage(m, members)).join('\n\n');
    if (of.kind === 'channel') {
      const ms = (await client.channelHistory(of.channel, limit)).reverse();
      ctx.print(ms, () => (ms.length ? `#${of.channel}\n${show(ms)}` : `No messages in #${of.channel} yet.`));
      return;
    }
    let ms;
    try { ms = (await client.directHistory(of.to, limit)).reverse(); } catch (e) {
      if (e instanceof NotYet) throw e;
      if (e instanceof Refused && /is not a member of kolab/.test(e.message)) throw new Refused(`${printable(of.given)} isn't in team ${team}: konnect team list shows who is`);
      throw e;
    }
    // No messages may mean nobody by that name: said, so a mistyped name isn't taken for silence.
    if (!ms.length && !(members.length ? members : await client.members().catch(() => [] as Member[])).some((m) => m.actor === of.to)) {
      throw new Refused(`${printable(of.given)} isn't in team ${team}: konnect team list shows who is`);
    }
    ctx.print(ms, () => (ms.length ? show(ms) : `No messages between you and ${printable(of.given)} yet.`));
  } finally { await client.close(); }
}

/** The most a search gives at once (SEARCH_PAGE_MAX). */
const SEARCH_AT_ONCE = 50;

export async function search(ctx: Ctx, rest: string[]) {
  const query = rest.join(' ').trim();
  if (!query) throw new UsageError('konnect search <words>: say what to search for');
  const within = ctx.args.in !== undefined ? target(ctx.args.in, 'search --in') : undefined;
  const limit = ctx.args.limit ?? AT_ONCE;
  const team = ctx.team();
  const client = await ctx.open(team);
  try {
    const members = ctx.json ? [] : await client.members().catch(() => [] as Member[]);
    let r;
    try {
      r = await client.search(query, limit, within === undefined ? undefined : within.kind === 'channel' ? `#${within.channel}` : `@${within.to}`);
    } catch (e) {
      if (e instanceof Refused && /has no channel #/.test(e.message) && within?.kind === 'channel') throw new Refused(`team ${team} has no channel #${within.channel}: konnect channel list lists them`);
      throw e;
    }
    const { found, more } = r;
    const where = within === undefined ? '' : within.kind === 'channel' ? ` in #${within.channel}` : ` between you and ${printable(within.given)}`;
    ctx.print(found, () => {
      if (!found.length) return `No messages${where} have ${printable(JSON.stringify(query))}.`;
      // Newest first, under where each was said, said once for those found together there.
      const blocks: string[] = [];
      let heading = '';
      for (const m of found) {
        const h = placeOf(m, members);
        const shown = formatMessage({ from: m.from, message: m.excerpt, sent_at: m.sent_at }, members);
        blocks.push(h === heading ? shown : `${h}\n${shown}`);
        heading = h;
      }
      const tail = !more ? [] : [limit < SEARCH_AT_ONCE
        ? `(More have them: -n <count> shows up to ${SEARCH_AT_ONCE}, or more words find fewer)`
        : '(More have them: more words, or --in, find fewer)'];
      return [blocks.join('\n\n'), ...tail].join('\n\n');
    });
  } finally { await client.close(); }
}

/** Where a search found a message, as a heading: '#channel', @member for yours with them, or an agent of yours and @member for its. */
function placeOf(m: Found, members: Member[]): string {
  const c = m.conversation;
  if (c.kind === 'channel') return `#${printable(c.name)}`;
  const other = `@${printable(shownActor(c.name, members))}`;
  return c.as ? `@${printable(shownActor(c.as, members))} and ${other}` : other;
}
