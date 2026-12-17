/**
 * Pins in konnect's app (docs/plans/konnect-pins.md), a module of their own. The app provides a
 * PinsHost once, in its team layout (providePins), and places the pieces:
 *
 * - PinnedStrip under a conversation's header, while it has pins;
 * - PinsPanel, beside the conversation on a desk and a sheet on a phone, opened in the address
 *   (`?pins=<conversation>`, links.ts);
 * - PinEditor, once, for pinning a message with a label and an end date, and changing a pin;
 * - conversationPins, which the message list takes: the marker on a pinned message, Pin and Unpin
 *   in its actions and long-press sheet, and the `p` key.
 */
export * from './api.ts';
export * from './words.ts';
export * from './links.ts';
export { providePins, pinsHost, pinsUi, PinsUi, type PinsHost, type PinMember, type Editing } from './context.svelte.ts';
export { pinKeys, pinsQuery, changed } from './queries.svelte.ts';
export { conversationPins, type ConversationPins } from './conversation.svelte.ts';
export { GLYPHS as PIN_GLYPHS, type GlyphName as PinGlyphName } from './glyphs.ts';
export { default as PinGlyph } from './Glyph.svelte';
export { default as PinnedStrip } from './PinnedStrip.svelte';
export { default as PinsPanel } from './PinsPanel.svelte';
export { default as PinCard } from './PinCard.svelte';
export { default as PinEditor } from './PinEditor.svelte';
