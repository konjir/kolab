/**
 * konnect find: what a message can point at (docs/plans/konnect-references.md): the team's
 * channels, and the artifacts and files you can open, whose titles have the words, each with what
 * to put in a message to point at it.
 *
 *   konnect find <words…> [--kinds channel,artifact,upload] [--in '#ch'|@member] [-n count]
 *
 * A reference is plain text: `#deploy` for a channel, `[title](link)` for anything else. konnect's
 * app draws it as the thing it points at, as it is now; anyone else reads the title and a link.
 */
import { conversationOf } from './cmd-artifact.js';
import type { TeamItem } from './client.js';
import type { Ctx } from './context.js';
import { printable } from './names.js';

/** Each kind's heading, as konnect's app's picker has them; a kind a fork adds is its own name. */
const HEADINGS: Record<string, string> = { channel: 'Channels', artifact: 'Artifacts', upload: 'Files' };

/** An item's few words: what it is, where, by whom. */
function aboutItem(i: TeamItem): string {
  return [i.detail, i.where?.label, i.by ? `@${i.by}` : undefined, i.pending ? 'not sent yet' : undefined].filter(Boolean).map((w) => printable(String(w))).join(' · ');
}

/** Items under their kinds' headings, each its ref (what a message carries) and its few words. */
export function itemLines(items: TeamItem[]): string {
  const blocks: string[] = [];
  let kind = '';
  for (const i of items) {
    if (i.kind !== kind) { blocks.push(`${blocks.length ? '\n' : ''}${HEADINGS[i.kind] ?? printable(i.kind)}`); kind = i.kind; }
    const about = aboutItem(i);
    blocks.push(`  ${printable(i.ref)}${about ? `  (${about})` : ''}`);
  }
  return blocks.join('\n');
}

/** The kinds `--kinds` names: a list, by commas. */
export const kindsOf = (given: string | undefined) => (given === undefined ? undefined : given.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean));

export async function find(ctx: Ctx, rest: string[]) {
  const query = rest.join(' ').trim();
  const within = ctx.args.in !== undefined ? conversationOf(ctx.args.in) : undefined;
  const kinds = kindsOf(ctx.args.kinds);
  const client = await ctx.open(ctx.team());
  try {
    const r = await client.findItems({ query, ...(within ? { in: within } : {}), ...(kinds?.length ? { kinds } : {}), ...(ctx.args.limit ? { limit: Math.min(ctx.args.limit, 50) } : {}) });
    ctx.print(r.items, () => (r.items.length ? itemLines(r.items) : query ? `Nothing you can open has ${printable(JSON.stringify(query))} in its name.` : 'Nothing here to point at yet.'));
  } finally { await client.close(); }
}
