/**
 * Artifacts as references (docs/plans/konnect-references.md): the app registers this with its
 * references (@konjir/browser-items' provideItems), below provideArtifacts. A link to an artifact
 * on a line of its own is its card (ArtifactCard), one inside a sentence a chip; either opens it
 * where artifacts open (the desk's panel, a phone's page).
 */
import { ARTIFACT_LINK } from '@konjir/artifacts/kinds';
import type { ItemView } from '@konjir/browser-items';
import ArtifactItemCard from './ArtifactItemCard.svelte';
import { artifactsHost } from './context.ts';

/** Artifacts' kind for the app's references: call it in a component below provideArtifacts. */
export function artifactItemView(): ItemView {
  const host = artifactsHost();
  return {
    kind: { kind: 'artifact', link: ARTIFACT_LINK },
    heading: 'Artifacts',
    card: ArtifactItemCard,
    open: (item, ref) => { host.go(host.openHref(item.id, ref.version)); return true; },
  };
}
