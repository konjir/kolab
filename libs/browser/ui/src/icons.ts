/**
 * The apps' icons, drawn here as strokes on a 24-point grid (the size an icon is shown at scales
 * them), in the current colour: one set for konnect's screens, with the names konnect's
 * Expo app gave its SF Symbols and Material Symbols (apps/konnect-mobile/src/icons.tsx, since
 * deleted). Each is a list of SVG path data; `fill` marks the few drawn solid.
 */
export const ICONS = {
  home: ['M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z'],
  activity: ['M6 16V11a6 6 0 0 1 12 0v5l2 2H4z', 'M10 20.5a2 2 0 0 0 4 0'],
  channel: ['M9.5 3.5 7.5 20.5', 'M16.5 3.5 14.5 20.5', 'M4 9h16.5', 'M3.5 15H20'],
  person: ['M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M4.5 20.5c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5'],
  agent: ['M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z', 'M12 4v4', 'M9 13v1.5', 'M15 13v1.5', 'M2 13v3', 'M22 13v3'],
  chevronDown: ['M6 9l6 6 6-6'],
  chevron: ['M9 6l6 6-6 6'],
  back: ['M15 6l-6 6 6 6'],
  search: ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z', 'M15.5 15.5 20.5 20.5'],
  compass: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5z'],
  compose: ['M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6', 'M17.5 3.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z'],
  mention: ['M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z', 'M15.5 8.5v4.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.4 6.8'],
  reply: ['M10 5 4 11l6 6', 'M4 11h10a6 6 0 0 1 6 6v2'],
  capped: ['M6 16V11a6 6 0 0 1 9.2-5.1', 'M18 10.5V16l2 2H8', 'M10 20.5a2 2 0 0 0 4 0', 'M3.5 3.5l17 17'],
  send: ['M4 12 20 4l-6 16-3-7z', 'M11 13l9-9'],
  failed: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7.5v5.5', 'M12 16.2v.3'],
  follow: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 8v8', 'M8 12h8'],
  check: ['M5 12.5 10 17.5 19.5 7'],
  message: ['M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z'],
  settings: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'],
  invite: ['M10 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M3 20.5c1-3.5 3.6-5.5 7-5.5 1.6 0 3 .4 4.2 1.2', 'M19 14v6', 'M16 17h6'],
  notifications: ['M6 16V11a6 6 0 0 1 12 0v5l2 2H4z', 'M10 20.5a2 2 0 0 0 4 0', 'M19 3.5a3 3 0 0 1 1.5 2.5'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 11v5.5', 'M12 7.7v.3'],
  unreads: ['M4 13l2.5-7.5A1 1 0 0 1 7.4 5h9.2a1 1 0 0 1 .9.5L20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z', 'M4 13h4.5l1 2h5l1-2H20'],
  signOut: ['M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4', 'M10 16l-4-4 4-4', 'M6 12h10'],
  open: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4'],
  add: ['M12 5v14', 'M5 12h14'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  copy: ['M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  /** A tray with an arrow out of it: handing something on (a message's link). */
  share: ['M12 15V4', 'M8 7.5 12 3.5l4 4', 'M7 11H6a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V12a1 1 0 0 0-1-1h-1'],
  more: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
  delete: ['M4 7h16', 'M9 7V4.5h6V7', 'M6.5 7l1 13h9l1-13'],
  team: ['M9 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z', 'M2.5 20c1-3.2 3.4-5 6.5-5s5.5 1.8 6.5 5', 'M16 4.5a3.2 3.2 0 0 1 0 6', 'M18 15c1.8.6 3 2.3 3.5 5'],
  note: ['M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M14 3v5h5', 'M9 13h6', 'M9 17h6'],
  history: ['M3.5 12a8.5 8.5 0 1 0 2.5-6', 'M3 4v4h4', 'M12 8v4.5l3 2'],
  instructions: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'],
  /** Rows of cards running on past the right edge: Activity's grid. */
  cards: ['M3 5h5v5H3z', 'M10.5 5h5v5h-5z', 'M18 5h3', 'M18 10h3', 'M3 14h5v5H3z', 'M10.5 14h5v5h-5z', 'M18 14h3', 'M18 19h3'],
  profiles: ['M4 7h9', 'M17 7h3', 'M15 5v4', 'M4 17h3', 'M11 17h9', 'M9 15v4'],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof ICONS;
