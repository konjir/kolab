/**
 * Artifacts in konnect's app (docs/plans/konnect-artifacts.md), a module of their own. The app
 * provides an ArtifactsHost once, in its team layout (provideArtifacts), imports
 * `@konjir/browser-artifacts/artifacts.css` once, and places the pieces:
 *
 * - artifactItemView, registered with the app's references (@konjir/browser-items): a message's
 *   link to an artifact is its card (ArtifactCard) on a line of its own, else a chip;
 * - ArtifactPanel beside a conversation on a desk, from the address (panelOf); ArtifactView on an
 *   artifact's own page;
 * - NewArtifactButton in the composer's attach menu and the lists' bars, PublishDialog for what
 *   it gives (files are attached to a message by @konjir/browser-uploads, and a file is posted
 *   as an artifact by handing it to PublishDialog);
 * - ArtifactList, a conversation's or the team's;
 * - PublicArtifact at `/a/<token>`, for anyone;
 * - and, in the service worker, `./offline`.
 */
export * from './api.ts';
export * from './links.ts';
export { provideArtifacts, artifactsHost, type ArtifactsHost, type Question } from './context.ts';
export { artifactKeys, changed } from './queries.svelte.ts';
export { KIND_WORDS, ago, firstLine, versionWords } from './format.ts';
export { forgetOfflineArtifacts } from './offline.ts';
export type { ViewSource } from './source.ts';
export { default as ArtifactCard } from './ArtifactCard.svelte';
export { default as ArtifactView } from './ArtifactView.svelte';
export { default as ArtifactViewer } from './ArtifactViewer.svelte';
export { default as ArtifactPanel } from './ArtifactPanel.svelte';
export { default as ArtifactList } from './ArtifactList.svelte';
export { default as NewArtifactButton } from './NewArtifactButton.svelte';
export { default as PublishDialog, type Destination, type Draft } from './PublishDialog.svelte';
export { default as PublicArtifact } from './PublicArtifact.svelte';
export { default as Glyph } from './Glyph.svelte';
export { artifactItemView } from './items.ts';
