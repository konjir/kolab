/**
 * What an upload's bytes are: the type its sender gave, or its name's, checked where it matters.
 * A raster image shows in the message, so one whose bytes aren't that image is kept as plain bytes
 * (application/octet-stream), and is a download like any other file.
 */
import { IMAGE_TYPES } from './links.js';

const BY_EXTENSION: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  svg: 'image/svg+xml', heic: 'image/heic', bmp: 'image/bmp', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', oga: 'audio/ogg', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
  pdf: 'application/pdf', zip: 'application/zip', gz: 'application/gzip', tgz: 'application/gzip', tar: 'application/x-tar', '7z': 'application/x-7z-compressed',
  json: 'application/json', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml', toml: 'application/toml',
  html: 'text/html', htm: 'text/html', css: 'text/css', csv: 'text/csv', tsv: 'text/tab-separated-values', md: 'text/markdown', markdown: 'text/markdown',
  txt: 'text/plain', log: 'text/plain', diff: 'text/x-diff', patch: 'text/x-diff',
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain', py: 'text/x-python',
  rb: 'text/plain', go: 'text/plain', rs: 'text/plain', java: 'text/plain', kt: 'text/plain', swift: 'text/plain', c: 'text/plain', h: 'text/plain',
  cpp: 'text/plain', cs: 'text/plain', php: 'text/plain', sh: 'text/x-shellscript', sql: 'text/plain', svelte: 'text/plain', vue: 'text/plain',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** A file's type by its name's extension, or undefined. */
export function typeOfName(fileName: string): string | undefined {
  const ext = /\.([A-Za-z0-9]{1,10})$/.exec(fileName)?.[1]?.toLowerCase();
  return ext ? BY_EXTENSION[ext] : undefined;
}

const TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

const at = (b: Uint8Array, offset: number, ascii: string) => [...ascii].every((c, i) => b[offset + i] === c.charCodeAt(0));

/** Whether `bytes` begin as an image of `type` does. */
export function looksLikeImage(type: string, b: Uint8Array): boolean {
  switch (type) {
    case 'image/png': return b[0] === 0x89 && at(b, 1, 'PNG');
    case 'image/jpeg': return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/gif': return at(b, 0, 'GIF8');
    case 'image/webp': return at(b, 0, 'RIFF') && at(b, 8, 'WEBP');
    case 'image/avif': return at(b, 4, 'ftyp') && (at(b, 8, 'avif') || at(b, 8, 'avis'));
    default: return false;
  }
}

/**
 * The type an upload is kept as: the one given (`konnect-content-type`), else its name's, else
 * plain bytes; a raster image only when its bytes are one.
 */
export function contentTypeFor(o: { fileName: string; given?: string | null; bytes: Uint8Array }): string {
  const given = typeof o.given === 'string' ? o.given.split(';')[0]!.trim().toLowerCase() : '';
  let type = given && TYPE.test(given) && given !== 'application/octet-stream' ? given : typeOfName(o.fileName) ?? 'application/octet-stream';
  if (type === 'image/jpg') type = 'image/jpeg';
  if ((IMAGE_TYPES as readonly string[]).includes(type) && !looksLikeImage(type, o.bytes)) return 'application/octet-stream';
  return type;
}

/** Whether an upload of this type is text, which konjir_read_upload gives as it is. */
export const isTextType = (type: string) => /^text\//.test(type) || /^application\/(json|xml|yaml|toml|javascript|x-ndjson)$/.test(type) || /\+(json|xml)$/.test(type) || type === 'image/svg+xml';
