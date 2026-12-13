// Each page's content, from the site's sources (#site-sources, site-sources.ts), as
// deploy/site/build.mjs assembled it: a main page's <main> as written, an article rendered from its
// Markdown under its kicker with its contents list, each with its title and description, and the
// section's own footer, its in-page links pointing at its landing page from the section's others.
// Run only while prerendering: no page ships it.
import { articles, files, footers, mains } from '#site-sources';
import type { HeaderLink } from '@konjir/browser-ui';
import { render } from './markdown.ts';
import { ORIGIN, PAGES, SECTIONS, landing, ogImage } from './pages.ts';

export interface PageContent {
  path: string;
  section: string;
  title: string;
  description: string;
  url: string;
  og: { url: string; alt: string };
  links: HeaderLink[];
  signIn: boolean;
  /** The page's <main>, HTML from its source, its inline styles made classes. */
  main: string;
  /** The section's own footer, or null for the shared one. */
  footer: string | null;
  /** Whether the page holds a demo ([data-demo]), so loads its script. */
  demo: boolean;
}

/** HTML's escapes undone: the sources' text is escaped, and Svelte escapes what it writes. */
export const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi, (_, e: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (e.toLowerCase() in named) return named[e.toLowerCase()];
    return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });

const leadOf = (main: string, where: string) => {
  const lead = /<\/h1>\s*<p\b[^>]*>([\s\S]*?)<\/p>/.exec(main)?.[1];
  if (lead === undefined) throw new Error(`${where}: no lead paragraph after the <h1> for the description`);
  return lead.replace(/<[^>]+>/g, '').trim();
};

function footerFor(path: string, section: string): string | null {
  const own = footers[section];
  if (!own) return null;
  const home = landing(section);
  if (!home) throw new Error(`${section}/footer.html: its section has no main page for its in-page links`);
  for (const [, id] of own.matchAll(/href="#([^"]*)"/g)) {
    if (!mains[home.main].includes(` id="${id}"`)) throw new Error(`${section}/footer.html links to #${id}, which ${home.main} has no id for`);
  }
  if (home.path === path) return own;
  return own.replace(/href="#top"/g, `href="${home.path}"`).replace(/href="#/g, `href="${home.path}#`);
}

export function pageContent(path: string): PageContent | undefined {
  const p = PAGES.find((q) => q.path === path);
  if (!p) return undefined;
  let main: string;
  let title: string;
  let description: string;
  if ('main' in p) {
    main = mains[p.main];
    if (main === undefined) throw new Error(`no ${p.main}`);
    title = p.title;
    description = leadOf(main, p.main);
  } else {
    const md = articles[p.article];
    if (md === undefined) throw new Error(`no ${p.article}`);
    const r = render(md, (m) => { throw new Error(`${p.article}: ${m}`); });
    const toc = `<nav class="toc" aria-label="${p.contents}"><p>On this page</p><ol>${r.toc.map((t) => `<li><a href="#${t.id}">${t.html}</a></li>`).join('')}</ol></nav>`;
    const firstH2 = r.html.indexOf('<h2 ');
    main = `<main>
<article class="ho" aria-labelledby="ho-title">
<header><p class="kicker">${p.kicker}</p><h1 id="ho-title">${r.title.html}</h1></header>
${firstH2 < 0 ? r.html : `${r.html.slice(0, firstH2)}${toc}\n${r.html.slice(firstH2)}`}
</article>
</main>`;
    title = `${p.kicker}: ${r.title.text}: Konjir`;
    description = r.lead;
  }
  const section = SECTIONS[p.section];
  return {
    path: p.path,
    section: p.section,
    title: decode(title),
    description: decode(description),
    url: ORIGIN + p.path,
    og: ogImage(p.section, (f) => f in files),
    links: p.links ?? section.links,
    signIn: section.signIn ?? false,
    main,
    footer: footerFor(p.path, p.section),
    demo: main.includes('data-demo='),
  };
}

/** What the root layout's shell holds for a page: its section, path, header links and footer. */
export interface ShellProps {
  section: string;
  path: string | null;
  links: HeaderLink[];
  signIn: boolean;
  footer: string | null;
}
export const shellOf = (c: PageContent): ShellProps => ({ section: c.section, path: c.path, links: c.links, signIn: c.signIn, footer: c.footer });

/** The 404 page's: the org page's header, with no links, and the shared footer. */
export const NOT_FOUND_SHELL: ShellProps = { section: 'www', path: null, links: [], signIn: false, footer: null };

/** The org page's description, which the 404 page gives too. */
export const siteDescription = () => pageContent('/')!.description;

/** A file served as it is (an Open Graph image, the favicon, a font's licence), or undefined. */
export function servedFile(path: string) {
  const f = files[path];
  return f && { type: f.type, body: Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)) };
}
