/** Which of a message's upload links are its own files (pure: the app's MessageList asks, through uploadItemView's take). */
import { linkHolds, type UploadRef } from '@konjir/uploads/links';
import type { MessageAt } from '@konjir/browser-items';
import type { Upload } from './api.ts';

/** What is known of an upload, for whether a message's link to it holds: null where the reader can't see it, or it isn't there. */
export type Known = Pick<Upload, 'id' | 'link' | 'message_id'> | null;

/**
 * Whether a message carries the upload a line of its links to (`take`): one of the reader's own
 * still being sent; one read, if it holds (linkHolds); one not read yet, if it stands as the
 * server writes a message's files (a `📎` line above it), until it is read.
 */
export function carries(ref: UploadRef, at: MessageAt, known: Known | undefined, captioned: boolean): boolean {
  if (at.ownPending.includes(ref.id)) return true;
  if (known === undefined) return captioned;
  return !!known && linkHolds(ref, known, at.messageId, at.ownPending);
}
