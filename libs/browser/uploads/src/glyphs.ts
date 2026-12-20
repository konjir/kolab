/** The module's icons, on the same 24-point grid as konnect's own (@konjir/browser-ui's), drawn by Glyph.svelte. */
export const GLYPHS = {
  attach: ['M20 11.5 12.2 19.3a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15 6.9'],
  upload: ['M12 16V5', 'M7 9.5 12 4.5l5 5', 'M5 20h14'],
  camera: ['M4 7.5h3l1.5-2.5h7L17 7.5h3a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z', 'M12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z'],
  download: ['M12 4v11', 'M7 10.5 12 15.5l5-5', 'M5 20h14'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  prev: ['M15 6l-6 6 6 6'],
  next: ['M9 6l6 6-6 6'],
  delete: ['M4 7h16', 'M9 7V4.5h6V7', 'M6.5 7l1 13h9l1-13'],
  retry: ['M4 12a8 8 0 1 0 2.3-5.7', 'M4 4v4h4'],
  file: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M14 3v5h5'],
  image: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M9 8.5a1.5 1.5 0 1 0 0 .01', 'M20 15l-4.5-4.5L6 20'],
  video: ['M4 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z', 'M16 10.5l5-3v9l-5-3'],
  audio: ['M9 18V5l11-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  artifact: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M14 3v5h5', 'M12 11v6', 'M9 14h6'],
  more: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
  gone: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M9.5 12.5l5 5', 'M14.5 12.5l-5 5'],
} as const satisfies Record<string, readonly string[]>;
export type GlyphName = keyof typeof GLYPHS;
