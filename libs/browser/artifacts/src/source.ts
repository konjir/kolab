/** One version to draw (ArtifactViewer.svelte), wherever it comes from: a team's, or a public link's. */
import type { ArtifactKind } from '@konjir/artifacts/kinds';
import type { Artifact, ArtifactsApi, PublicArtifact, PublicArtifactApi } from './api.ts';

export interface ViewSource {
  kind: ArtifactKind;
  language: string | null;
  title: string;
  fileName: string | null;
  bytes: number;
  /** Its bytes' address: an <img>'s, and what text is read from. */
  contentUrl: string;
  /** Its bytes as an attachment. */
  downloadUrl: string;
  /** Its sandboxed page's address, for a page or a diagram. */
  frameUrl?: string;
  /** Its text, when it is already known (a public link's answer). */
  text?: string;
  /** Reads its text. */
  loadText?: () => Promise<string>;
}

/** A team's artifact at the version it was read at, by the addresses of that version, which never change. */
export const teamSource = (api: ArtifactsApi, a: Artifact): ViewSource => ({
  kind: a.kind, language: a.language, title: a.title, fileName: a.version.file_name, bytes: a.version.bytes,
  contentUrl: api.contentUrl(a.id, a.version.n), downloadUrl: api.contentUrl(a.id, a.version.n, true),
  frameUrl: api.frameUrl(a.id, a.version.n), loadText: () => api.text(a.id, a.version.n),
});

/** A public link's artifact. */
export const publicSource = (api: PublicArtifactApi, a: PublicArtifact): ViewSource => ({
  kind: a.kind, language: a.language, title: a.title, fileName: a.version.file_name, bytes: a.version.bytes,
  contentUrl: api.contentUrl(), downloadUrl: api.contentUrl(true), frameUrl: api.frameUrl(), text: a.text,
});
