import { BadRequestException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AccessError, ActorError, Konnect, LimitError, RoleError, TenancyError, maskTokens } from '@konjir/engine';
import { KONNECT } from '../tokens.js';

/** What the browser's session API (WebSessionController) asks of the engine. */
@Injectable()
export class WebService {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}

  /** Signing out ends the session: its token is revoked everywhere (D41), not only forgotten here. */
  async signOut(s: string) {
    await this.konnect.endSession(s, { signingOut: true });
  }
}

const logger = new Logger('WebApi');

/**
 * An engine error as the API returns it: its status and its message, with any token masked.
 * Anything konnect doesn't name (a database error, a bug) is logged here and answered with a plain
 * 500, so no schema or row-level security detail reaches a page.
 */
export function httpError(e: unknown): HttpException {
  if (e instanceof HttpException) return e;
  const message = maskTokens(e);
  if (e instanceof RoleError || e instanceof AccessError) return new ForbiddenException({ error: 'forbidden', message });
  if (e instanceof ActorError || e instanceof TenancyError || e instanceof LimitError) return new BadRequestException({ error: 'bad_request', message });
  // konnect's own "not there" refusals.
  if (/^(no actor |you have no open session )/.test(message)) return new NotFoundException({ error: 'not_found', message });
  logger.error(`the web API failed: ${message}`);
  return new HttpException({ error: 'error', message: 'konnect could not do that. It has been logged; try again, or tell whoever runs konnect.' }, 500);
}
