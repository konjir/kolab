import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * A tool call's `kolab` argument, as published konnect (0.1.0 and later) and the kolab-era clients
 * send it, taken as `team`, the name konnect's tools give it since migration 0070 (README.md, "Older
 * konnect keeps working"): konjir_archive_team and konjir_erase_team (and their older names),
 * konjir_switch_team, konjir_accept_invitation, konjir_decline_invitation and the admin verbs. A
 * call that names both is left as it is, for the tool to refuse. Only the arguments of a
 * tools/call change: the tool it names (and its Mcp-Name header) stays as sent, and an older tool
 * name is answered by its own tool (member-tools.ts, admin-tools.ts).
 */
export function olderArguments(body: unknown): void {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const b = body as { method?: unknown; params?: { arguments?: unknown } };
  if (b.method !== 'tools/call' || !b.params || typeof b.params !== 'object') return;
  const a = b.params.arguments;
  if (!a || typeof a !== 'object' || Array.isArray(a) || !('kolab' in a) || 'team' in a) return;
  const { kolab, ...rest } = a as Record<string, unknown>;
  b.params.arguments = { ...rest, team: kolab };
}

/** olderArguments on every request to /mcp, before the transport reads it. */
@Injectable()
export class OlderArguments implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    olderArguments(req.body);
    next();
  }
}

/**
 * The role a session worked in before migration 0071 (Lee, 2026-12-13: "yes, remove the role and
 * the layers"): every person's sign-in was `product`, every agent's `engineer`, and nothing in
 * konnect behaved differently by it. It is gone, but published konnect, its channel and konnect's
 * installed app read a `role` in konjir_whoami's answer (shown beside the actor), in what switching,
 * accepting and making a team answer, in konjir_list_my_teams' teams, and in each agent a setup
 * returns (README.md, "Older konnect keeps working"): they are still given this, by the actor's kind.
 */
export const olderRole = (kind: 'person' | 'agent' | string) => (kind === 'agent' ? 'engineer' : 'product');

/** The description of an argument published clients may still send, which is accepted and ignored. */
export const OLDER_ARGUMENT = (what: string) => `Ignored: ${what}, accepted from older clients that still send it.`;
