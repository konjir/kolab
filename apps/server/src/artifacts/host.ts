import { Artifacts, defineArtifactSettings, type ArtifactHost, type ArtifactStore } from '@konjir/artifacts';
import type { Konnect, ModuleAuditAction } from '@konjir/engine';
import { blobStoreFromEnv, Origin } from '../blob-store.js';

/**
 * Where links to artifacts lead: the installation's own origin (https://<public host>), or, on a
 * server with no public host, its address once it listens (../blob-store.ts' Origin, which
 * uploads' links share).
 */
export class ArtifactOrigin extends Origin {}

/**
 * The engine as the artifacts module sees it (ArtifactHost): the one place the two meet, so a fork
 * that changes either changes this file, not the other.
 */
export function engineHost(konnect: Konnect, at: Origin): ArtifactHost {
  return {
    whoIs: (token) => konnect.whoIs(token),
    conversationTo: (token, to) => konnect.conversationTo(token, to),
    conversationAccess: (token, c, team) => konnect.conversationAccess(token, c, team),
    async send(token, to, body, opts) {
      const sent = to.startsWith('#')
        ? await konnect.sendChannelMessage(token, to.slice(1), body, { replyTo: opts.replyTo })
        : await konnect.sendMessage(token, to, body, { replyTo: opts.replyTo });
      return { id: String((sent as { id: string | number }).id) };
    },
    ownerOf: (actor) => konnect.actor(actor).then((a) => a.owner, () => null),
    teamLive: (team) => konnect.teamLive(team),
    audit: (e) => konnect.recordAudit(e.actor, e.action as ModuleAuditAction, { team: e.team, subject: e.subject, detail: e.detail }),
    appLink: (team, id, version) => `${at.origin}/${team}/artifacts/${id}${version ? `?v=${version}` : ''}`,
    publicLink: (token) => `${at.origin}/a/${token}`,
  };
}

/**
 * Where this installation keeps artifacts' bytes: its store (../blob-store.ts), which uploads
 * share; with none (a public host with no bucket), artifacts are off.
 */
export function artifactStoreFromEnv(o: { env?: Record<string, string | undefined>; publicHost?: string; dataDir?: string; tmpDir?: string }): { store: ArtifactStore | null; offWhy?: string } {
  const store = blobStoreFromEnv(o);
  return store ? { store } : { store: null, offWhy: 'artifacts are off on this installation: it has no bucket for them (KONJIR_ARTIFACT_BUCKET; the stack\'s ArtifactBucketName)' };
}

/** The artifacts module over this engine, its settings defined in the installation's. */
export function makeArtifacts(konnect: Konnect, o: { store: ArtifactStore | null; offWhy?: string; origin: Origin }): Artifacts {
  const keys = defineArtifactSettings(konnect.settings);
  return new Artifacts({ db: konnect.db, store: o.store, host: engineHost(konnect, o.origin), settings: { registry: konnect.settings, keys }, offWhy: o.offWhy });
}
