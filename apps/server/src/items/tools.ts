import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { FIND_MAX, LINK_MAX, READ_MAX, type Items } from '@konjir/items';
import { RoleError } from '@konjir/engine';
import { args } from '../args.js';
import { fail, ok, sessionOf } from '../results.js';

/** The team's items, as the server's tools reach them (items/index.ts). */
export const ITEMS = Symbol('ITEMS');

/** The most characters one read's links have in all: READ_MAX links of the longest a reference is, twice over. */
const READ_TOTAL = READ_MAX * LINK_MAX * 2;

const find = args({
  query: z.string().max(200).describe('Words its title has (any case); empty for the newest. A leading # is dropped, as the composer\'s picker types it'),
  in: z.string().optional().describe("The conversation whose items come first: '#channel', or a member for your direct conversation with them"),
  kinds: z.array(z.string().max(32)).max(20).optional().describe('Only these kinds: channel, artifact, upload (those this installation has); every kind by default'),
  limit: z.number().int().min(1).max(FIND_MAX).optional().describe('How many of each kind: 5 by default'),
});
const read = args({
  // A link too long to be one is answered unknown, never failing the rest; only the whole is bounded.
  links: z.array(z.string()).max(READ_MAX).refine((ls) => ls.reduce((n, l) => n + l.length, 0) <= READ_TOTAL, { message: `links are at most ${READ_TOTAL} characters in all` }).describe(`References, as messages carry them: app links (…/<team>/artifacts/<id>, …/<team>/uploads/<id>/<name>, …/<team>/c/channel/<name>) or a channel's #name; up to ${READ_MAX}`),
});

/**
 * The things a message can point at (docs/plans/konnect-references.md): channels, artifacts and
 * uploads, and whatever kinds a fork adds, each answered by its module's provider. konnect's app's
 * `#` picker searches them, and it reads the references in the messages it shows, a page at a time.
 */
@Injectable()
export class ItemTools {
  constructor(@Inject(ITEMS) private readonly items: Items) {}

  @McpTool({
    name: 'konjir_find_items',
    description: "Find what a message can point at: the team's channels, and the artifacts and files you can open, whose titles have query, those in `in` first, then the newest. Each comes with ref, what to put in a message to point at it: #channel for a channel, [title](link) for anything else. Pointing at something notifies nobody, and opens it to no one who couldn't open it already.",
    schema: find,
  })
  async find(a: z.infer<typeof find>, context?: McpToolContext) {
    const session = sessionOf(context?.authInfo);
    if (!session) return fail(new RoleError('items need a session of your own, not the admin token'));
    try { return ok(await this.items.find(session, { query: a.query, in: a.in, kinds: a.kinds, limit: a.limit })); } catch (e) { return fail(e); }
  }

  @McpTool({
    name: 'konjir_read_items',
    description: "What references in messages point at, for you, in the order given: state ok with the item (its live title, where it is, who made it), forbidden (in a conversation you can't read: nothing more is said), gone (deleted) or unknown (not a link to anything of this team's here).",
    schema: read,
  })
  async read(a: z.infer<typeof read>, context?: McpToolContext) {
    const session = sessionOf(context?.authInfo);
    if (!session) return fail(new RoleError('items need a session of your own, not the admin token'));
    try { return ok(await this.items.read(session, a.links)); } catch (e) { return fail(e); }
  }
}
