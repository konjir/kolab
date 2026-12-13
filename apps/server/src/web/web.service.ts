import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AccessError, ActorError, ChecksError, GateError, Kolab, LimitError, RoleError, TenancyError, maskTokens } from '@konjir/engine';
import { KOLAB } from '../tokens.js';

/** What the browser's session API (WebSessionController) asks of the engine. */
@Injectable()
export class WebService {
  constructor(@Inject(KOLAB) private readonly kolab: Kolab) {}

  /** Signing out ends the session: its token is revoked everywhere (D41), not only forgotten here. */
  async signOut(s: string) {
    await this.kolab.endSession(s, { signingOut: true });
  }
}

const logger = new Logger('WebApi');

/**
 * An engine error as the API returns it: its status and its message, with any token masked.
 * Anything Kolab doesn't name (a database error, a bug) is logged here and answered with a plain
 * 500, so no schema or row-level security detail reaches a page.
 */
export function httpError(e: unknown): HttpException {
  if (e instanceof HttpException) return e;
  const message = maskTokens(e);
  if (e instanceof RoleError || e instanceof AccessError) return new ForbiddenException({ error: 'forbidden', message });
  if (e instanceof GateError || e instanceof ChecksError) return new ConflictException({ error: 'conflict', message });
  if (e instanceof ActorError || e instanceof TenancyError || e instanceof LimitError) return new BadRequestException({ error: 'bad_request', message });
  // Kolab's own "not there" refusals.
  if (/^(no actor |you have no open session )/.test(message)) return new NotFoundException({ error: 'not_found', message });
  logger.error(`the web API failed: ${message}`);
  return new HttpException({ error: 'error', message: 'Kolab could not do that. It has been logged; try again, or tell whoever runs Kolab.' }, 500);
}
