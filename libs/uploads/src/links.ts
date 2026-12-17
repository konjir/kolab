/**
 * How a message carries its uploads (docs/plans/konnect-uploads.md, "How one is sent"), and how
 * each is shown: plain words and links, read the same by the server, konnect's app, and any client
 * that only shows text (an agent, an old CLI, a notification). Nothing here needs Node: the app
 * imports it as `@konjir/uploads/links`.
 *
 * A message with uploads is its text, then a blank line, then two lines for each upload:
 *
 *   📎 <name> · <size>
 *   <origin>/<team>/uploads/<id>/<the name's letters, digits, dots and dashes>
 *
 * The 📎 line carries the name as it is; the link carries a short ASCII form of it (linkName), so a
 * name in another script, URI-encoded, never makes the message many times longer than its words.
 */
import { MAX_MESSAGE_TEXT, textLength } from '@konjir/types';

/** A link to an upload, as a message carries it: its team, its id and its name. */
export const UPLOAD_LINK = /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/uploads\/([0-9A-HJKMNP-TV-Z]{26})\/([^\s?#]+)/;

/**
 * An upload a message refers to: its team, id and name as the link says them, the link itself, and
 * `text`, its lines as the message has them, for a client to show as words should the link not
 * hold up (an upload of another message's, or one the reader can't see: linkHolds).
 */
export interface UploadRef { team: string; id: string; name: string; link: string; text: string }

/** A size as people read it: 12 B, 340 KB, 2.5 MB. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/**
 * A file's name on one line, as a message's 📎 line says it: no control characters or line breaks,
 * and no format characters (\p{Cf}: the bidirectional overrides and isolates, U+200E and U+200F,
 * zero-width joiners), which could make a name read as another (`invoice‮fdp.exe`).
 */
export const nameLine = (name: string) => name.replace(/[\p{Cf}]+/gu, '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();

/** The longest name a link carries (linkName): a stem of up to 40 characters, a dot and an extension of up to 10. */
export const LINK_NAME_MAX = 51;

/**
 * The name an upload's link carries: its letters and digits in ASCII (accents dropped), dots,
 * dashes and underscores, the rest a dash, shortened, with its extension kept; `file` when nothing
 * is left. Only for the link: the 📎 line and the upload itself keep the name as it was given.
 */
export function linkName(name: string): string {
  const n = nameLine(name);
  const dot = n.lastIndexOf('.');
  const ext = dot > 0 ? n.slice(dot + 1).replace(/[^A-Za-z0-9]/g, '').slice(0, 10) : '';
  const stem = (dot > 0 ? n.slice(0, dot) : n).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 40).replace(/[-._]+$/, '') || 'file';
  return ext ? `${stem}.${ext}` : stem;
}

/** An upload's app path: `/<team>/uploads/<id>/<name>`, which its link in a message has. */
export const uploadPath = (team: string, id: string, fileName: string) =>
  `/${encodeURIComponent(team)}/uploads/${encodeURIComponent(id)}/${encodeURIComponent(fileName)}`;

/** The path a message's link has: uploadPath with the name's short form (linkName). */
export const uploadLinkPath = (team: string, id: string, fileName: string) => uploadPath(team, id, linkName(fileName));

/**
 * The most characters one upload's two lines take in a message whose links start with `origin`
 * (`https://konnect.example.com`): what a composer keeps free of the message's limit for each file.
 */
export function uploadLinesBudget(origin: string): number {
  // 📎, a space, a name of at most 200, " · ", a size of at most 9 ("1023.9 MB"), a line break;
  // then the link: the origin, /<team of at most 40>/uploads/<26>/<name>.
  return 2 + 200 + 3 + 9 + 1 + textLength(origin) + 1 + 40 + 9 + 26 + 1 + LINK_NAME_MAX;
}

/**
 * The most characters a message's words may have beside these uploads' lines, for the message to
 * stay within MAX_MESSAGE_TEXT (the blank line between them counted).
 */
export function wordsRoom(uploads: { file_name: string; bytes: number; link: string }[]): number {
  if (!uploads.length) return MAX_MESSAGE_TEXT;
  return MAX_MESSAGE_TEXT - textLength(uploads.map(uploadLines).join('\n')) - 2;
}

/** The two lines of an upload in a message. */
export const uploadLines = (u: { file_name: string; bytes: number; link: string }) => `📎 ${nameLine(u.file_name)} · ${sizeOf(u.bytes)}\n${u.link}`;

/** A message's body: its words, if any, then each upload's lines. */
export function messageBody(text: string | null | undefined, uploads: { file_name: string; bytes: number; link: string }[]): string {
  const words = typeof text === 'string' && text.trim() ? `${text.trim()}\n\n` : '';
  return `${words}${uploads.map(uploadLines).join('\n')}`;
}

/** The first upload link in a text. */
export function uploadLinkIn(text: string): UploadRef | undefined {
  const m = UPLOAD_LINK.exec(text);
  return m ? refOf(m) : undefined;
}

function refOf(m: RegExpMatchArray, text = m[0]): UploadRef {
  let name = m[3]!;
  try { name = decodeURIComponent(name); } catch { /* as written */ }
  return { team: m[1]!, id: m[2]!, name, link: m[0], text };
}

/**
 * Whether a message's link to an upload holds, now that the upload is read: the link is to the
 * origin its own link has (the installation's, as the server writes it; never a relative one or
 * another host's), and the upload went with this message. Anyone can type a link on a line of its
 * own, so a message shows only the uploads it was sent with. `ownPending`: the ids a client sent
 * with a message of its own that the server hasn't listed yet, whose local copy shows them.
 */
export function linkHolds(ref: UploadRef, upload: { id: string; link: string; message_id: string | null }, messageId: string, ownPending: readonly string[] = []): boolean {
  if (upload.id !== ref.id) return false;
  let origin: string;
  try { origin = new URL(upload.link).origin; } catch { return false; }
  if (!ref.link.startsWith(`${origin}/`)) return false;
  return upload.message_id === messageId || ownPending.includes(upload.id);
}

/**
 * The uploads a message carries in `team`, and its words without their lines: each link on a line
 * of its own (with the `📎` line above it, when there is one) is an upload, and its lines are taken
 * out. A link inside a sentence stays in it, and isn't one, as does a second link to the same
 * upload, and anything inside a ``` fence. Undefined when it carries none. With `origin`, only
 * links to that origin count: a relative one, or another host's, stays words. With `only`, only the
 * links it says yes to are taken: the rest stay words, their `📎` lines with them (a link to
 * another message's file, which the message refers to rather than carries). (Even so, a link
 * counts as the message's file only once it holds: linkHolds.)
 */
export function uploadsInMessage(text: string, team: string, origin?: string, only?: (ref: UploadRef, line: { captioned: boolean }) => boolean): { refs: UploadRef[]; words: string } | undefined {
  const lines = text.split('\n');
  const keep: string[] = [];
  const refs: UploadRef[] = [];
  const whole = new RegExp(`^${UPLOAD_LINK.source}$`);
  let fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) { fence = !fence; keep.push(line); continue; }
    const m = fence ? null : whole.exec(line.trim());
    const link = m?.[0] ?? '';
    const foreign = origin !== undefined && !link.startsWith(`${origin}/`);
    // Another host's, a relative one or (with `origin`) one already read: words, as written.
    if (!m || m[1] !== team || foreign || refs.some((r) => r.id === m[2])) { keep.push(line); continue; }
    const captioned = keep.length > 0 && keep.at(-1)!.trimStart().startsWith('📎');
    const ref = refOf(m, captioned ? `${keep.at(-1)!}\n${line}` : line);
    if (only && !only(ref, { captioned })) { keep.push(line); continue; }
    if (captioned) keep.pop();
    refs.push(ref);
  }
  if (!refs.length) return undefined;
  return { refs, words: keep.join('\n').trim() };
}

/** How an upload shows in a message: an image in the grid, a video or a sound that plays in place, or a file's chip. */
export type UploadShape = 'image' | 'video' | 'audio' | 'file';

/** Raster images a browser draws, which show in the message (never SVG, which could run script). */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'] as const;
/** Video and sound a browser plays in place. */
export const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'] as const;
export const AUDIO_TYPES = ['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/flac', 'audio/x-m4a'] as const;

const base = (type: string) => type.split(';')[0]!.trim().toLowerCase();

/** How an upload of this type shows. */
export function shapeOf(contentType: string): UploadShape {
  const t = base(contentType);
  if ((IMAGE_TYPES as readonly string[]).includes(t)) return 'image';
  if ((VIDEO_TYPES as readonly string[]).includes(t)) return 'video';
  if ((AUDIO_TYPES as readonly string[]).includes(t)) return 'audio';
  return 'file';
}

/** Whether its bytes may be served inline: what shows or plays in the message, and nothing else. */
export const isInline = (contentType: string) => shapeOf(contentType) !== 'file';
