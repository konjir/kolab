import { Uploads, defineUploadSettings, uploadLinkPath, type UploadHost } from '@konjir/uploads';
import type { BlobStore } from '@konjir/blob-store';
import type { Konnect } from '@konjir/engine';

/**
 * The engine as the uploads module sees it (UploadHost): the one place the two meet, so a fork
 * that changes either changes this file, not the other. `at` is where links lead: the
 * installation's origin (../blob-store.ts' Origin, which artifacts share), read as each link is made.
 */
export function engineHost(konnect: Konnect, at: { readonly origin: string }): UploadHost {
  return {
    whoIs: (token) => konnect.whoIs(token),
    conversationTo: (token, to) => konnect.conversationTo(token, to),
    conversationAccess: (token, c, team) => konnect.conversationAccess(token, c, team),
    async send(token, to, body, opts) {
      const sent = to.startsWith('#')
        ? await konnect.sendChannelMessage(token, to.slice(1), body, { replyTo: opts.replyTo, mentions: opts.mentions, nonce: opts.nonce, attach: opts.attach })
        : await konnect.sendMessage(token, to, body, { replyTo: opts.replyTo, nonce: opts.nonce, attach: opts.attach });
      return { id: String((sent as { id: string | number }).id) };
    },
    ownerOf: (actor) => konnect.actor(actor).then((a) => a.owner, () => null),
    audit: (e) => konnect.recordAudit(e.actor, e.action, { team: e.team, subject: e.subject, detail: e.detail }),
    appLink: (team, id, fileName) => `${at.origin}${uploadLinkPath(team, id, fileName)}`,
  };
}

/** The uploads module over this engine, its settings defined in the installation's, its bytes in the installation's store. */
export function makeUploads(konnect: Konnect, o: { store: BlobStore | null; origin: { readonly origin: string } }): Uploads {
  const keys = defineUploadSettings(konnect.settings);
  return new Uploads({
    db: konnect.db, store: o.store, host: engineHost(konnect, o.origin), settings: { registry: konnect.settings, keys },
    offWhy: 'uploads are off on this installation: it has no bucket for them (KONJIR_ARTIFACT_BUCKET; the stack\'s ArtifactBucketName)',
  });
}
