import { ARTIFACT_LINK, type ArtifactBrief, type ArtifactKind, type Artifacts } from '@konjir/artifacts';
import { markdownRef, type Item, type ItemProvider } from '@konjir/items';

const WORDS: Record<ArtifactKind, string> = { markdown: 'Document', code: 'Code', html: 'Page', svg: 'SVG', mermaid: 'Diagram', table: 'Table', image: 'Image', pdf: 'PDF', file: 'File' };

/** An artifact as an item: its live title, its card's words (`Document · v3`), and an image's preview. */
export function artifactItem(a: ArtifactBrief): Item {
  return {
    kind: 'artifact', id: a.id, title: a.title, href: a.link, ref: markdownRef(a.title, a.link),
    where: { label: a.conversation, to: a.to }, by: a.made_by, at: a.made_at, glyph: a.kind,
    ...(a.kind === 'image' ? { thumb: `/api/teams/${encodeURIComponent(a.team)}/artifacts/${a.id}/content` } : {}),
    detail: `${WORDS[a.kind]} · v${a.latest_version}`,
  };
}

/** Artifacts as items (docs/plans/konnect-references.md): found by title, read by link. */
export function artifactItems(artifacts: Artifacts): ItemProvider {
  return {
    kind: 'artifact',
    link: ARTIFACT_LINK,
    search: async (token, q) => (await artifacts.search(token, { query: q.query, in: q.in, limit: q.limit })).map(artifactItem),
    async resolve(token, ids) {
      const got = await artifacts.resolve(token, ids);
      return new Map([...got].map(([id, a]) => [id, typeof a === 'string' ? a : artifactItem(a)]));
    },
  };
}
