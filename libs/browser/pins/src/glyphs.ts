/** The glyphs pins are drawn with, on the same 24-point grid as konnect's own icons (@konjir/browser-ui's), by Glyph.svelte. */
export const GLYPHS = {
  pin: ['M8.5 3.5h7', 'M10 3.5v5.5l-3 3.5v1.5h10v-1.5L14 9V3.5', 'M12 14v6.5'],
  unpin: ['M8.5 3.5h7', 'M10 3.5v5.5l-3 3.5v1.5h7', 'M14 9V3.5', 'M17 12.5v1.5', 'M12 14v6.5', 'M4 4l16 16'],
  jump: ['M5 12h12', 'M13 7l5 5-5 5'],
  edit: ['M14.5 5.5l4 4', 'M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z'],
  clock: ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', 'M12 7.5V12l3 2'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  chevron: ['M9 6l6 6-6 6'],
} as const satisfies Record<string, readonly string[]>;
export type GlyphName = keyof typeof GLYPHS;
