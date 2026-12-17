/**
 * How a message carries its uploads (docs/plans/konnect-uploads.md, "How one is sent"), and how
 * each is shown: plain words and links, read the same by the server, konnect's app, and any client
 * that only shows text (an agent, an old CLI, a notification). Nothing here needs Node: the app
 * imports it as `@konjir/uploads/links`.
 *
 * A message with uploads is its text, then a blank line, then two lines for each upload:
 *
 *   📎 <name> · <size>
 *   <origin>/<team>/uploads/<id>/<name, URI-encoded>
 */

/** A link to an upload, as a message carries it: its team, its id and its name. */
export const UPLOAD_LINK = /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/uploads\/([0-9A-HJKMNP-TV-Z]{26})\/([^\s?#]+)/;

/** An upload a message refers to. */
export interface UploadRef { team: string; id: string; name: string }

/** A size as people read it: 12 B, 340 KB, 2.5 MB. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/** A file's name on one line, as a message's 📎 line says it. */
export const nameLine = (name: string) => name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();

/** An upload's app path: `/<team>/uploads/<id>/<name>`, which its link in a message has. */
export const uploadPath = (team: string, id: string, fileName: string) =>
  `/${encodeURIComponent(team)}/uploads/${encodeURIComponent(id)}/${encodeURIComponent(fileName)}`;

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

function refOf(m: RegExpMatchArray): UploadRef {
  let name = m[3]!;
  try { name = decodeURIComponent(name); } catch { /* as written */ }
  return { team: m[1]!, id: m[2]!, name };
}

/**
 * The uploads a message carries in `team`, and its words without their lines: each link on a line
 * of its own (with the `📎` line above it, when there is one) is an upload, and its lines are taken
 * out. A link inside a sentence stays in it, and isn't one. Undefined when it carries none. With
 * `origin`, only links to that origin (or with none) count.
 */
export function uploadsInMessage(text: string, team: string, origin?: string): { refs: UploadRef[]; words: string } | undefined {
  const lines = text.split('\n');
  const keep: string[] = [];
  const refs: UploadRef[] = [];
  const whole = new RegExp(`^${UPLOAD_LINK.source}$`);
  for (const line of lines) {
    const m = whole.exec(line.trim());
    const link = m?.[0] ?? '';
    const foreign = /^https?:\/\//.test(link) && origin !== undefined && !link.startsWith(`${origin}/`);
    if (!m || m[1] !== team || foreign) { keep.push(line); continue; }
    if (refs.some((r) => r.id === m[2])) continue;
    refs.push(refOf(m));
    if (keep.length && keep.at(-1)!.trimStart().startsWith('📎')) keep.pop();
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
