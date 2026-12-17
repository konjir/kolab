import { Pins, definePinSettings, type PinHost, type PinnedMessage } from '@konjir/pins';
import type { Konnect } from '@konjir/engine';

/**
 * The engine as the pins module sees it (PinHost): the one place the two meet, so a fork that
 * changes either changes this file, not the other.
 */
export function engineHost(konnect: Konnect): PinHost {
  return {
    whoIs: (token) => konnect.whoIs(token),
    conversationTo: (token, to) => konnect.conversationTo(token, to),
    conversationAccess: (token, c, team) => konnect.conversationAccess(token, c, team),
    async messagesIn(token, ids) {
      const got = await konnect.messagesById(token, ids);
      return new Map([...got].map(([id, m]) => {
        // A direct message's read_at is its recipient's, not a pin's to show.
        const { read_at: _read, ...message } = m.message as typeof m.message & { read_at?: unknown };
        return [id, { conversation: m.conversation, message: message as PinnedMessage }];
      }));
    },
    audit: (e) => konnect.recordAudit(e.actor, e.action, { team: e.team, subject: e.subject, detail: e.detail }),
    signal: (token, c) => konnect.signalConversation(token, c),
  };
}

/** The pins module over this engine, its settings defined in the installation's. */
export function makePins(konnect: Konnect): Pins {
  return new Pins({ db: konnect.db, host: engineHost(konnect), settings: { registry: konnect.settings, keys: definePinSettings(konnect.settings) } });
}
