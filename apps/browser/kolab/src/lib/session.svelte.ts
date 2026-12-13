/**
 * Kolab's own pages' session (prototype item 8): the same cookie konnect's calls carry, so signing in
 * here signs in to konnect too, and signing out of either signs out of both. Kolab's /mcp is on
 * this page's own origin.
 */
import type { Me } from '@konjir/kolab-client';
import { kolabSession } from '@konjir/kolab-client/mcp';

class Session {
  me = $state<Me | null | undefined>(undefined);
  readonly kolab = kolabSession(location.origin, { name: 'kolab-web', onSignedOut: () => { this.me = null; } });

  async check() { this.me = await this.kolab.whoami().catch(() => null); }
  signInHref() { return this.kolab.signInHref(location.href); }
  async signOut() { await this.kolab.signOut(); this.me = null; }
}

export const session = new Session();
