import { Controller, Get, Header, Inject, ServiceUnavailableException } from '@nestjs/common';
import { Konnect } from '@konjir/engine';
import { KONNECT } from './tokens.js';

/** GET /healthz: ok when the database answers. The release installer waits on it. */
@Controller()
export class HealthController {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}

  @Get('healthz')
  @Header('content-type', 'text/plain')
  async health() {
    try { await this.konnect.db.query('select 1'); } catch { throw new ServiceUnavailableException('database unavailable'); }
    return 'ok';
  }
}
