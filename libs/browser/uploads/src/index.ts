/**
 * Uploads in konnect's app (docs/plans/konnect-uploads.md), a module of their own. The app
 * provides an UploadsHost once, in its team layout (provideUploads), and places the pieces:
 *
 * - AttachMenu in the composer, with UploadTray above its field showing an UploadDraft, which
 *   filesDrop (on the conversation) and filesPasted (in the field) add to as well;
 * - MessageUploads under the words of a message that carries uploads (uploadsInMessage);
 * - UploadView on an upload's own page, where its link goes.
 */
export * from './api.ts';
export { messageBody, uploadsInMessage, linkHolds, uploadPath, sizeOf, shapeOf, type UploadRef } from '@konjir/uploads/links';
export { provideUploads, uploadsHost, type UploadsHost, type Question } from './context.ts';
export { UploadDraft, PER_MESSAGE, type DraftItem, type DraftState } from './draft.svelte.ts';
export { uploadKeys, uploadsQuery, changed } from './queries.svelte.ts';
export { filesDrop, filesPasted } from './drop.ts';
export { default as AttachMenu } from './AttachMenu.svelte';
export { default as UploadTray } from './UploadTray.svelte';
export { default as MessageUploads } from './MessageUploads.svelte';
export { default as Lightbox } from './Lightbox.svelte';
export { default as UploadView } from './UploadView.svelte';
