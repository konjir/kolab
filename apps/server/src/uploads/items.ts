import { UPLOAD_LINK, shapeOf, sizeOf, type UploadView, type Uploads } from '@konjir/uploads';
import { markdownRef, type Item, type ItemProvider } from '@konjir/items';

/** An upload as an item: its file's name, its size, and an image's preview; a pending one says so. */
export function uploadItem(u: UploadView): Item {
  const shape = shapeOf(u.content_type);
  return {
    kind: 'upload', id: u.id, title: u.file_name, href: u.link, ref: markdownRef(u.file_name, u.link),
    where: { label: u.conversation, to: u.to }, by: u.uploaded_by, at: u.sent_at ?? u.made_at, glyph: shape,
    ...(shape === 'image' ? { thumb: `/api/teams/${encodeURIComponent(u.team)}/uploads/${u.id}` } : {}),
    detail: sizeOf(u.bytes),
    ...(u.message_id === null ? { pending: true as const } : {}),
  };
}

/** Uploads as items (docs/plans/konnect-references.md): sent ones found by file name, any read by link. */
export function uploadItems(uploads: Uploads): ItemProvider {
  return {
    kind: 'upload',
    link: UPLOAD_LINK,
    search: async (token, q) => (await uploads.search(token, { query: q.query, in: q.in, limit: q.limit })).map(uploadItem),
    async resolve(token, ids) {
      const got = await uploads.resolve(token, ids);
      return new Map([...got].map(([id, u]) => [id, typeof u === 'string' ? u : uploadItem(u)]));
    },
  };
}
