/**
 * Uploads as references (docs/plans/konnect-references.md): the app registers this with its
 * references (@konjir/browser-items' provideItems), below provideUploads. A link to a file a
 * message wasn't sent with is drawn as a card (UploadCard) or a chip where it stands, an image's
 * chip opening the lightbox; the files a message was sent with stay its attachments
 * (MessageUploads, by linkHolds).
 */
import { SvelteMap } from 'svelte/reactivity';
import { UPLOAD_LINK, uploadsInMessage } from '@konjir/uploads/links';
import type { ItemView } from '@konjir/browser-items';
import { carries, type Known } from './carries.ts';
import { uploadsHost } from './context.ts';
import MessageUploads from './MessageUploads.svelte';
import UploadCard from './UploadCard.svelte';
import UploadOverlay from './UploadOverlay.svelte';

/** Uploads' kind for the app's references: call it in a component below provideUploads. */
export function uploadItemView(): ItemView {
  const host = uploadsHost();
  // Uploads read for whether messages carry them, by id: reading one again re-draws the messages that link to it.
  const known = new SvelteMap<string, Known>();
  const asked = new Set<string>();
  let queued: string[] = [];
  const ask = (id: string) => {
    if (asked.has(id)) return;
    asked.add(id);
    queued.push(id);
    if (queued.length > 1) return;
    setTimeout(() => {
      const ids = queued;
      queued = [];
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        host.api.many(chunk).then((got) => {
          const byId = new Map(got.map((u) => [u.id, u]));
          for (const id of chunk) known.set(id, byId.get(id) ?? null);
        }, () => { for (const id of chunk) asked.delete(id); });
      }
    }, 0);
  };
  return {
    kind: { kind: 'upload', link: UPLOAD_LINK },
    heading: 'Files',
    card: UploadCard,
    overlay: (item) => (item.glyph === 'image' ? UploadOverlay : undefined),
    attachments: {
      take: (text, at) => {
        const got = uploadsInMessage(text, host.team, undefined, at && ((ref, line) => {
          const k = known.get(ref.id);
          if (k === undefined && !at.ownPending.includes(ref.id)) ask(ref.id);
          return carries(ref, at, k, line.captioned);
        }));
        return got && { words: got.words, refs: got.refs };
      },
      component: MessageUploads,
    },
  };
}
