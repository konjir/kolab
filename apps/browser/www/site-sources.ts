// The site's sources, for the build (docs/plans/konnect-pwa-self-hosting.md, part 3): the pages'
// <main>s and footers written as HTML, the articles in Markdown, the Open Graph images, the
// favicon and the fonts' licences, served to the app as one virtual module, `#site-sources`, and the
// classes their inline styles become as a style sheet, `#site-sources.css`.
//
// For the prototype they are read where they are today, in site/src/ (and the vendored fonts in
// deploy/site/fonts/); the real thing moves them into this app.
//
// The site is served under a CSP of style-src 'self' and script-src 'self', so, as
// deploy/site/build.mjs does, every inline style="" becomes a generated class (".kj .sN", which
// outranks the shared rules as the inline style did), and a source holding anything that CSP or a
// static page can't have is refused rather than guessed at.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Plugin } from 'vite';

export interface SiteSourcesOptions {
  /** site/src: <section>/main.html, <section>/footer.html, <section>/*.md, <section>/og.jpg. */
  content: string;
  /** deploy/site/fonts: the vendored fonts, their source.json and their licences. */
  fonts: string;
  /** brand/konjir-mark-tile.svg. */
  favicon: string;
  /** Sections whose pages the site no longer builds (konnect's native app's). */
  skip?: string[];
}

export interface SiteSources {
  /** Each section's main.html, unstyled, by its path under `content` ("konnect/main.html"). */
  mains: Record<string, string>;
  /** Each section's footer.html, unstyled, by section. */
  footers: Record<string, string>;
  /** Each article's Markdown, by its path under `content`. */
  articles: Record<string, string>;
  /** Files served as they are, by their path on the site, base64. */
  files: Record<string, { type: string; base64: string }>;
  /** The generated classes. */
  css: string;
}

// What a static page under the CSP can't have (deploy/site/build.mjs's refusals). Links to other
// sites are fine; loading from them isn't.
const REFUSE: [RegExp, string][] = [
  [/\{\{[^}]*\}\}/, 'an unhandled template hole'],
  [/<[^>]*\son[a-z]+\s*=/i, 'an event handler attribute'],
  [/<(script|style|iframe|frame|object|embed|link|meta|base|form)\b/i, 'a <script>, <style>, <iframe>, <object>, <embed>, <link>, <meta>, <base> or <form>'],
  [/javascript:/i, 'a javascript: URL'],
  [/\s(src|srcset|poster|data|action|formaction)\s*=\s*"(?!\/(?!\/))[^"]*"/i, "a resource that isn't this site's own (an absolute /path)"],
  [/<(?!a\b)[a-z][\w-]*\b[^>]*\shref\s*=\s*"(?!#)/i, 'an href on anything but <a> that leaves the page'],
  [/\sstyle\s*=\s*"[^"]*(url\(|@import|expression\(|[{}<])/i, 'a style with url(), @import, expression() or a brace'],
];
const ELEMENTS = new Set(
  [
    'a abbr article aside b blockquote br button caption cite code col colgroup dd del details dfn div dl dt em figcaption figure footer',
    'h1 h2 h3 h4 h5 h6 header hr i ins kbd li main mark nav ol p pre q s samp section small span strong sub summary sup',
    'table tbody td tfoot th thead time tr u ul var wbr',
    'svg g path circle ellipse line polyline polygon rect text tspan defs lineargradient radialgradient stop clippath mask',
  ].join(' ').split(' '),
);

export function check(html: string, where: string) {
  for (const [re, what] of REFUSE) {
    const m = re.exec(html);
    if (m) throw new Error(`${where} has ${what}: ${html.slice(m.index, m.index + 80)}`);
  }
  for (const m of html.matchAll(/<([a-zA-Z][\w:.-]*)/g)) {
    if (!ELEMENTS.has(m[1].toLowerCase())) throw new Error(`${where} has an element the build doesn't know, <${m[1]}>`);
  }
}

const TYPES: Record<string, string> = { jpg: 'image/jpeg', svg: 'image/svg+xml', txt: 'text/plain; charset=utf-8' };

/** Reads and checks every source; throws on the first it refuses. */
export function readSiteSources({ content, fonts, favicon, skip = [] }: SiteSourcesOptions): SiteSources {
  const mains: Record<string, string> = {};
  const footers: Record<string, string> = {};
  const articles: Record<string, string> = {};
  const files: SiteSources['files'] = {};
  const classes = new Map<string, string>();

  // Inline styles become classes, numbered in the order met, sources read in sorted order.
  const unstyle = (html: string, where: string) =>
    html.replace(/<([a-zA-Z][\w-]*)(\s[^>]*?)?(\/?)>/g, (tag, name: string, attrs = '', slash: string) => {
      const m = /\sstyle="([^"]*)"/.exec(attrs);
      if (!m) return tag;
      const decl = m[1].trim().replace(/;$/, '');
      if (/[{}<]/.test(decl)) throw new Error(`${where}: a style that could escape its rule: ${decl.slice(0, 80)}`);
      if (!classes.has(decl)) classes.set(decl, `s${classes.size + 1}`);
      const cls = classes.get(decl)!;
      let a = attrs.replace(m[0], '');
      a = /\sclass="/.test(a) ? a.replace(/\sclass="([^"]*)"/, (_: string, c: string) => ` class="${c} ${cls}"`) : `${a} class="${cls}"`;
      return `<${name}${a}${slash}>`;
    });

  const sections = readdirSync(content, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !skip.includes(d.name))
    .map((d) => d.name)
    .sort();
  for (const section of sections) {
    for (const name of readdirSync(join(content, section)).sort()) {
      const rel = `${section}/${name}`;
      const text = () => readFileSync(join(content, rel), 'utf8');
      if (name === 'main.html') {
        const main = text().trim();
        if (!/^<main>[\s\S]*<\/main>$/.test(main) || main.indexOf('<main') !== main.lastIndexOf('<main')) throw new Error(`${rel} must be one <main>…</main>`);
        check(main, rel);
        mains[rel] = unstyle(main, rel);
      } else if (name === 'footer.html') {
        const foot = text().trim();
        if (!/^<footer\b[^>]*>[\s\S]*<\/footer>$/.test(foot) || foot.indexOf('<footer') !== foot.lastIndexOf('<footer')) throw new Error(`${rel} must be one <footer>…</footer>`);
        check(foot, rel);
        footers[section] = unstyle(foot, rel);
      } else if (name.endsWith('.md')) {
        articles[rel] = text();
      } else if (name === 'og.jpg') {
        files[`/og/${section}.jpg`] = { type: TYPES.jpg, base64: readFileSync(join(content, rel)).toString('base64') };
      }
    }
  }

  // The vendored fonts, each checked against source.json, as deploy/site/build.mjs does; the
  // style sheet loads them through Vite, and their licences are served beside them as before.
  const manifest = JSON.parse(readFileSync(join(fonts, 'source.json'), 'utf8')) as { files: Record<string, string> };
  for (const [name, digest] of Object.entries(manifest.files)) {
    const buf = readFileSync(join(fonts, name));
    if (createHash('sha256').update(buf).digest('hex') !== digest) throw new Error(`${relative(process.cwd(), join(fonts, name))} doesn't match source.json`);
    if (name.endsWith('-OFL.txt')) files[`/assets/fonts/${name}`] = { type: TYPES.txt, base64: buf.toString('base64') };
  }
  if (!existsSync(favicon)) throw new Error(`no favicon at ${favicon}`);
  files['/favicon.svg'] = { type: TYPES.svg, base64: readFileSync(favicon).toString('base64') };

  const css = [
    '/* Generated from the site\'s sources by site-sources.ts: their inline styles, as classes. */',
    ...[...classes].map(([decl, cls]) => `.kj .${cls},.kj.${cls}{${decl}}`),
  ].join('\n');
  return { mains, footers, articles, files, css: `${css}\n` };
}

const ID = '#site-sources';
const CSS_ID = '#site-sources.css';
const RESOLVED = '\0site-sources';
const RESOLVED_CSS = '\0site-sources.css';

/** The Vite plugin: `#site-sources` and `#site-sources.css`, re-read when a source changes. */
export function siteSources(options: SiteSourcesOptions): Plugin {
  let sources: SiteSources | null = null;
  const get = () => (sources ??= readSiteSources(options));
  return {
    name: 'konjir-site-sources',
    enforce: 'pre',
    resolveId(id) {
      if (id === ID) return RESOLVED;
      if (id === CSS_ID) return RESOLVED_CSS;
      return null;
    },
    load(id) {
      if (id !== RESOLVED && id !== RESOLVED_CSS) return null;
      this.addWatchFile(options.content);
      if (id === RESOLVED_CSS) return get().css;
      const { css: _css, ...data } = get();
      return Object.entries(data).map(([k, v]) => `export const ${k} = ${JSON.stringify(v)};`).join('\n');
    },
    watchChange(id) {
      if (id.startsWith(options.content)) sources = null;
    },
  };
}
