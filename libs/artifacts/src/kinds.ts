/**
 * What kind of thing an artifact is, and how its bytes are served: from what it is called, what it
 * says it is, or what its maker says (docs/plans/konnect-artifacts.md, "Kinds and how they
 * render"). Pure, so konnect's app reads it too (`@konjir/artifacts/kinds`).
 */

export const KINDS = ['markdown', 'code', 'html', 'svg', 'mermaid', 'table', 'image', 'pdf', 'file'] as const;
export type ArtifactKind = (typeof KINDS)[number];

/** The kinds kept as UTF-8 text, which an agent reads and writes as text and the app shows as code. */
export const TEXT_KINDS: readonly ArtifactKind[] = ['markdown', 'code', 'html', 'svg', 'mermaid', 'table'];
export const isText = (k: ArtifactKind) => TEXT_KINDS.includes(k);

/** The kinds that have a Preview beside their Code: what they draw differs from what they say (a table's preview is its grid). */
export const PREVIEWED: readonly ArtifactKind[] = ['markdown', 'html', 'svg', 'mermaid', 'table'];

/** The kinds drawn in the sandboxed frame (the server's frame route), where their scripts run apart from konnect. */
export const FRAMED: readonly ArtifactKind[] = ['html', 'mermaid'];

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** Source files by extension, with the language a viewer highlights them as. */
const LANGUAGES: Record<string, string> = {
  ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript', py: 'python', rb: 'ruby',
  go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', swift: 'swift', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp',
  php: 'php', sh: 'shell', bash: 'shell', zsh: 'shell', sql: 'sql', json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml',
  css: 'css', scss: 'scss', xml: 'xml', svelte: 'svelte', vue: 'vue', lua: 'lua', r: 'r', dart: 'dart', scala: 'scala',
  ex: 'elixir', exs: 'elixir', erl: 'erlang', hs: 'haskell', ml: 'ocaml', tf: 'hcl', hcl: 'hcl', proto: 'protobuf',
  graphql: 'graphql', gql: 'graphql', diff: 'diff', patch: 'diff', ini: 'ini', env: 'shell', txt: 'text', log: 'text', csv: 'csv',
  dockerfile: 'dockerfile', makefile: 'makefile',
};

/** The content type each kind is kept and served as; a file keeps the type it was given. */
export function contentTypeOf(kind: ArtifactKind, given?: string | null, fileName?: string | null): string {
  switch (kind) {
    case 'markdown': return 'text/markdown; charset=utf-8';
    case 'code': return 'text/plain; charset=utf-8';
    case 'html': return 'text/html; charset=utf-8';
    case 'svg': return 'image/svg+xml';
    case 'mermaid': return 'text/plain; charset=utf-8';
    case 'table': return 'text/csv; charset=utf-8';
    case 'pdf': return 'application/pdf';
    case 'image': return IMAGE_TYPES[extOf(fileName)] ?? (given && Object.values(IMAGE_TYPES).includes(given) ? given : 'application/octet-stream');
    case 'file': return given && /^[a-z]+\/[a-z0-9.+-]+$/i.test(given) && !/html|xml|svg|javascript/i.test(given) ? given.toLowerCase() : 'application/octet-stream';
  }
}

const extOf = (name?: string | null) => {
  if (!name) return '';
  const base = name.split(/[\\/]/).pop()!.toLowerCase();
  if (base === 'dockerfile' || base === 'makefile') return base;
  const i = base.lastIndexOf('.');
  return i < 0 ? '' : base.slice(i + 1);
};

/**
 * The kind (and language, for code) of what is published: the kind given, else from the file's
 * name, else from its content type, else a file. A given language is kept for code alone.
 */
export function detect(o: { kind?: string | null; fileName?: string | null; contentType?: string | null; language?: string | null; bytes?: Uint8Array }): { kind: ArtifactKind; language: string | null } {
  const ext = extOf(o.fileName);
  const type = (o.contentType ?? '').split(';')[0].trim().toLowerCase();
  let kind: ArtifactKind;
  if (o.kind !== undefined && o.kind !== null && o.kind !== '') {
    if (!(KINDS as readonly string[]).includes(o.kind)) throw new Error(`kind is one of ${KINDS.join(', ')}, not ${o.kind}`);
    kind = o.kind as ArtifactKind;
  } else if (ext === 'md' || ext === 'markdown' || type === 'text/markdown') kind = 'markdown';
  else if (ext === 'html' || ext === 'htm' || type === 'text/html') kind = 'html';
  else if (ext === 'svg' || type === 'image/svg+xml') kind = 'svg';
  else if (ext === 'mmd' || ext === 'mermaid') kind = 'mermaid';
  // CSV is a table (table.ts): the publisher falls back to code (csv) for one that isn't a table konnect keeps.
  else if (ext === 'csv' || type === 'text/csv') kind = 'table';
  else if (ext === 'pdf' || type === 'application/pdf') kind = 'pdf';
  else if (IMAGE_TYPES[ext] || Object.values(IMAGE_TYPES).includes(type)) kind = 'image';
  else if (LANGUAGES[ext] || type.startsWith('text/') || type === 'application/json') kind = 'code';
  // Nothing says: its bytes do, when there is no name or type to go by (text given to a tool).
  else kind = o.bytes && !ext && !type ? sniff(o.bytes) : 'file';
  const language = kind !== 'code' ? null
    : (typeof o.language === 'string' && /^[a-z0-9+#.-]{1,40}$/i.test(o.language) ? o.language.toLowerCase() : LANGUAGES[ext] ?? (type === 'application/json' ? 'json' : null));
  return { kind, language };
}

/** Whether bytes are what their kind says, for the kinds a browser would read by their first bytes. */
export function looksLike(kind: ArtifactKind, bytes: Uint8Array): boolean {
  const starts = (...b: number[]) => b.every((x, i) => bytes[i] === x);
  switch (kind) {
    case 'pdf': return starts(0x25, 0x50, 0x44, 0x46);
    case 'image': return starts(0x89, 0x50, 0x4e, 0x47) || starts(0xff, 0xd8, 0xff) || starts(0x47, 0x49, 0x46, 0x38)
      || (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50);
    default: return true;
  }
}

/** A short title from a file's name, when none is given: its name without its extension (notes.md: notes). */
export function titleFrom(fileName?: string | null): string | undefined {
  const base = fileName?.split(/[\\/]/).pop()?.trim();
  if (!base) return undefined;
  const bare = base.replace(/\.[A-Za-z0-9]{1,10}$/, '').trim();
  return (bare || base).slice(0, 200);
}

/**
 * What bytes nothing else says the kind of are, by their text: an HTML page, an SVG, a Mermaid
 * diagram, or else, as text, markdown. Bytes that aren't text (a NUL, or not UTF-8): a file.
 */
export function sniff(bytes: Uint8Array): ArtifactKind {
  if (bytes.includes(0)) return 'file';
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, 4096)); } catch { return 'file'; }
  const head = text.replace(/^\uFEFF/, '').trimStart();
  if (/^(<!doctype html|<html[\s>])/i.test(head)) return 'html';
  if (/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'svg';
  if (/^(graph|flowchart)\s+(TB|TD|BT|RL|LR)\b|^(sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline|quadrantChart)\b/.test(head)) return 'mermaid';
  return 'markdown';
}

/** A byte count as people read it: 812 B, 14 KB, 3.2 MB. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/**
 * A link to an artifact in konnect's app, as a message carries it: `<origin>/<team>/artifacts/<id>`
 * with `?v=<n>` for a version. The app draws a card for one; anything else reads it as a link.
 */
export const ARTIFACT_LINK = /(?:https?:\/\/[^\s/]+)?\/([a-z0-9][a-z0-9-]{0,39})\/artifacts\/([0-9A-HJKMNP-TV-Z]{26})(?:\?v=(\d{1,6}))?/;
export function artifactLinkIn(text: string): { team: string; id: string; version: number | null } | undefined {
  const m = ARTIFACT_LINK.exec(text);
  return m ? { team: m[1], id: m[2], version: m[3] ? Number(m[3]) : null } : undefined;
}
