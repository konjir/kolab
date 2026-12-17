/**
 * Uploads as references (docs/plans/konnect-references.md): the app registers this with its
 * references (@konjir/browser-items' provideItems), below provideUploads. A link to a file a
 * message wasn't sent with is drawn as a card (UploadCard) or a chip, an image's chip opening the
 * lightbox; the files a message was sent with stay its attachments (MessageUploads, by linkHolds).
 */
import { UPLOAD_LINK, uploadsInMessage } from '@konjir/uploads/links';
import type { ItemView } from '@konjir/browser-items';
import { uploadsHost } from './context.ts';
import MessageUploads from './MessageUploads.svelte';
import UploadCard from './UploadCard.svelte';
import UploadOverlay from './UploadOverlay.svelte';

/** Uploads' kind for the app's references: call it in a component below provideUploads. */
export function uploadItemView(): ItemView {
  const host = uploadsHost();
  return {
    kind: { kind: 'upload', link: UPLOAD_LINK },
    heading: 'Files',
    card: UploadCard,
    overlay: (item) => (item.glyph === 'image' ? UploadOverlay : undefined),
    attachments: {
      take: (text) => {
        const got = uploadsInMessage(text, host.team);
        return got && { words: got.words, refs: got.refs };
      },
      component: MessageUploads,
    },
  };
}
