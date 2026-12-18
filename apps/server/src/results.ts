import { AccessError, LimitError, RoleError, TenancyError } from '@konjir/engine';
import type { McpToolContext } from '@onivoro/server-mcp';

/**
 * A tool's answer: as structuredContent, and as its text without indentation, for the clients that
 * read the text (published konnect falls back to it, and any other MCP client may show it).
 */
export function ok(data: unknown) {
  const told = withOlderNames(data);
  return { content: [{ type: 'text' as const, text: JSON.stringify(told) }], structuredContent: told as Record<string, unknown> };
}

/**
 * `value` with `kolab` beside each `team` in it, as each object had it before 0070 named a team a
 * team: published konnect (0.1.0 and later, README.md's "Older konnect keeps working") reads
 * konjir_whoami's `kolab`, konjir_list_my_teams' `teams[].kolab` and `invitations[].kolab`, and the
 * `kolab` of what inviting, removing a member, switching and accepting answer; and the channel it
 * bundles reads the answers resource's. A `kolab` already there is kept.
 */
/**
 * The description of a tool kept under its name before 0070 for the clients that call it by that
 * name (published konnect, README.md's "Older konnect keeps working"): the same tool as `name`.
 */
export const OLDER_NAME = (name: string) => `The older name of ${name}, kept for clients that still call it so: the same tool, with the same arguments and answer. Call ${name}.`;

export function withOlderNames(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withOlderNames);
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = withOlderNames(v);
  if (typeof out.team === 'string' && !('kolab' in out)) out.kolab = out.team;
  return out;
}

/**
 * A tool's error, as the client asking is told it. Its message names the CLI's commands as
 * `konjir <command>`, which published konnect and konjir read by its words.
 */
export function fail(e: unknown) {
  const err = e as Error;
  const hint =
    err instanceof AccessError ? ' Your access to this team does not allow it. Access is granted by an admin of the team; do not retry unchanged.'
    : err instanceof TenancyError ? ' Read the message and adjust the request.'
    : err instanceof LimitError ? ' Nothing was written. Read the message and adjust the request; do not retry unchanged.'
    : '';
  return { content: [{ type: 'text' as const, text: `${err.name ?? 'Error'}: ${sentence(err.message)}${hint}` }], isError: true };
}

/** A message ended as a sentence: a full stop added unless it ends in one already (or ? or !), so none ends in '..' (W5.7). */
export function sentence(text: string): string {
  const t = String(text ?? '').trimEnd();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * The agent session a request carries, by its token, if that is an agent token (see KonjirAuth).
 * The token stays in this process: the engine hashes it to find the session.
 */
export const sessionOf = (authInfo: { token: string; scopes: string[] } | undefined) =>
  authInfo?.scopes.includes('agent') ? authInfo.token : undefined;

/** Run a tool for an agent session, mapping konnect errors to actionable tool errors. */
export async function asAgent(context: McpToolContext | undefined, fn: (session: string) => Promise<unknown>) {
  const session = sessionOf(context?.authInfo);
  if (!session) return fail(new RoleError('this tool needs an agent session token, not the admin token'));
  try { return ok(await fn(session)); } catch (e) { return fail(e); }
}
