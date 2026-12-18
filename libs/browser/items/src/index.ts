/**
 * References in konnect's app (docs/plans/konnect-references.md), over @konjir/items' contract.
 * The app's team layout gives the registry once (provideItems), with one ItemView for each module
 * that has a kind (artifacts', uploads': each module makes its own), and places the pieces:
 *
 * - RefText and ItemRef in a message: chips inline, cards on lines of their own, every reference
 *   read live in one batch a page (Items.prefetch) and kept by link; an address a person wrote
 *   out is a link (urls.ts);
 * - ItemPicker in the composer, for `#` and Link to…, its rows ItemOption, which the app's finder draws too;
 * - the composer's side (composer.ts): a reference deleted whole, the caret kept out of its address.
 */
export * from './references.ts';
export * from './composer.ts';
export { urlsIn, type UrlPiece } from './urls.ts';
export { Items, batchReads, itemKeys, itemsContext, maybeItems, provideItems, READ_STALE_MS, type Attachments, type FindQuery, type ItemCardProps, type ItemView, type ItemsHost, type MessageAt } from './context.svelte.ts';
export { agoShort, hintOf, kindWord, metaOf } from './format.ts';
export { GLYPHS, glyphOf, type GlyphName } from './glyphs.ts';
export type { Item, ItemKind, ItemRead } from '@konjir/items';
export { default as Glyph } from './Glyph.svelte';
export { default as ItemChip } from './ItemChip.svelte';
export { default as ItemRef } from './ItemRef.svelte';
export { default as ItemOption } from './ItemOption.svelte';
export { default as ItemPicker } from './ItemPicker.svelte';
export { default as RefText } from './RefText.svelte';
