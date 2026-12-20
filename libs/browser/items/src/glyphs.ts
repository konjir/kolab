/** The glyphs items are drawn with, on the same 24-point grid as konnect's own icons (@konjir/browser-ui's), by Glyph.svelte. */
export const GLYPHS = {
  channel: ['M9.5 3.5 7.5 20.5', 'M16.5 3.5 14.5 20.5', 'M4 9h16.5', 'M3.5 15H20'],
  document: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M14 3v5h5', 'M9 13h6', 'M9 17h6'],
  code: ['M8.5 7 3.5 12l5 5', 'M15.5 7l5 5-5 5', 'M13.5 4.5l-3 15'],
  page: ['M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', 'M3 9h18', 'M6 7h.01', 'M8.5 7h.01'],
  image: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M9 8.5a1.5 1.5 0 1 0 0 .01', 'M20 15l-4.5-4.5L6 20'],
  diagram: ['M4 4h6v5H4z', 'M14 15h6v5h-6z', 'M7 9v4.5a1.5 1.5 0 0 0 1.5 1.5H14', 'M14 4h6v5h-6z', 'M17 9v6'],
  file: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M14 3v5h5'],
  video: ['M4 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z', 'M16 10.5l5-3v9l-5-3'],
  audio: ['M9 18V5l11-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  lock: ['M6.5 11h11a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V12a1 1 0 0 1 1-1z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
  gone: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M9.5 12.5l5 5', 'M14.5 12.5l-5 5'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
} as const satisfies Record<string, readonly string[]>;
export type GlyphName = keyof typeof GLYPHS;

/** The glyph an item's `glyph` (a channel, an artifact's kind, an upload's shape, or a fork's own) is drawn with. */
export function glyphOf(glyph: string | undefined): GlyphName {
  switch (glyph) {
    case 'channel': return 'channel';
    case 'markdown': case 'pdf': return 'document';
    case 'code': return 'code';
    case 'html': return 'page';
    case 'image': case 'svg': return 'image';
    case 'mermaid': return 'diagram';
    case 'video': return 'video';
    case 'audio': return 'audio';
    default: return 'file';
  }
}
