/**
 * konnect admin: the service's admin verbs, for Konjir's admins and whoever holds the break-glass
 * admin token (README.md, Konjir's admins). Each verb is the server's `konjir_admin_<verb>` tool:
 *
 *   konnect admin                         lists the verbs this sign-in may call, with what each does
 *   konnect admin <verb> [key=value …]     calls it; a value is JSON when it parses as JSON, else text
 *
 * It signs in as the person (their own konnect login, in the team the command works in: an admin
 * verb acts on the whole service, never one team), or, with KONNECT_ADMIN_TOKEN set, with the
 * break-glass token, which needs no login. What a verb returns is printed as JSON.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { safeUrl } from '@konjir/login';
import { CLIENT_INFO, Refused, type TeamClient } from './client.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { printable } from './names.js';

/** The prefix every admin tool's name has. */
export const ADMIN_PREFIX = 'konjir_admin_';

/** A verb as it may be typed (`list_admins`, `list-admins`, or the tool's whole name) as the tool's name. */
export function adminTool(verb: string): string {
  const v = verb.trim().toLowerCase().replace(/-/g, '_');
  if (!/^[a-z][a-z_]*$/.test(v)) throw new UsageError(`konnect admin: ${printable(verb)} isn't a verb: run konnect admin for the list`);
  return v.startsWith(ADMIN_PREFIX) ? v : `${ADMIN_PREFIX}${v}`;
}

/** `key=value` words as a tool's arguments: a value that parses as JSON is that, else the text as it is. */
export function adminArgs(words: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const w of words) {
    const eq = w.indexOf('=');
    if (eq < 1) throw new UsageError(`konnect admin: expected key=value, not ${printable(w)}`);
    const k = w.slice(0, eq), v = w.slice(eq + 1);
    try { out[k] = JSON.parse(v); } catch { out[k] = v; }
  }
  return out;
}

/** The text of a tool's result, joined. */
const textOf = (r: { content?: unknown }) =>
  (Array.isArray(r.content) ? r.content : []).map((c: { type?: string; text?: string }) => (c?.type === 'text' ? c.text ?? '' : '')).join('\n');

/** `konnect admin [<verb> [key=value …]]`. */
export async function admin(ctx: Ctx, words: string[]) {
  ctx.personOnly('admin');
  const [verb, ...rest] = words;
  const token = ctx.env.KONNECT_ADMIN_TOKEN?.trim();
  let team: TeamClient | undefined;
  let mcp: Client;
  if (token) {
    mcp = new Client(CLIENT_INFO, { versionNegotiation: { mode: 'auto' } });
    try {
      await mcp.connect(new StreamableHTTPClientTransport(new URL(ctx.url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    } catch (e) {
      throw new Refused(`couldn't reach the service at ${safeUrl(ctx.url)} with KONNECT_ADMIN_TOKEN: ${String((e as Error)?.message ?? e)}`);
    }
  } else {
    team = await ctx.openAsPerson();
    mcp = team.session;
  }
  try {
    if (verb === undefined || verb === 'help' || verb === 'list') {
      if (rest.length) throw new UsageError('konnect admin lists the verbs with nothing after it');
      const tools = [];
      let cursor: string | undefined;
      do {
        const page = await mcp.listTools(cursor ? { cursor } : {});
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor);
      const verbs = tools.filter((t) => t.name.startsWith(ADMIN_PREFIX)).sort((a, b) => a.name.localeCompare(b.name));
      if (!verbs.length) throw new Refused(`no admin verb is open to this sign-in at ${safeUrl(ctx.url)}: the admin verbs are for a Konjir admin's own sign-in, or KONNECT_ADMIN_TOKEN, the break-glass token`);
      ctx.print(verbs.map((t) => ({ verb: t.name.slice(ADMIN_PREFIX.length), description: t.description ?? '', arguments: Object.keys((t.inputSchema as { properties?: object })?.properties ?? {}) })),
        () => verbs.map((t) => {
          const args = Object.keys((t.inputSchema as { properties?: object })?.properties ?? {});
          return `${t.name.slice(ADMIN_PREFIX.length)}${args.length ? ` [${args.map((a) => `${a}=…`).join(' ')}]` : ''}\n    ${(t.description ?? '').replace(/\s+/g, ' ')}`;
        }).join('\n'));
      return;
    }
    const name = adminTool(verb);
    const r = await mcp.callTool({ name, arguments: adminArgs(rest) });
    if (r.isError) throw new Refused(textOf(r) || `${name} failed`);
    const data = r.structuredContent ?? (() => { const t = textOf(r); try { return JSON.parse(t); } catch { return t; } })();
    ctx.out(JSON.stringify(data, null, 2));
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    // A sign-in that isn't an admin's: the server hides the verbs from it, or refuses its scope.
    if (/unknown tool|not found|-32601|insufficient.scope|403/i.test(msg) && !(e instanceof Refused) && !(e instanceof UsageError)) {
      throw new Refused(`${verb} is an admin verb: only a Konjir admin's own sign-in, or KONNECT_ADMIN_TOKEN (the break-glass token), may call it, and this sign-in is neither (or there is no such verb: run konnect admin for the list)`);
    }
    throw e;
  } finally {
    if (team) await team.close();
    else await mcp.close().catch(() => undefined);
  }
}
