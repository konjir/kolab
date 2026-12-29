import type { HeaderLink, HeaderProduct } from '@konjir/browser-ui';

/** Where the site is served; konjir.com redirects here. Every canonical URL and og:url names it. */
export const ORIGIN = 'https://www.konjir.com';

/**
 * The products the header's switcher offers, each with the section it leads to: konnect, Konjir's
 * one product. None names an app's address: a team's konnect is at its own server, and Konjir runs
 * none at present.
 */
export const PRODUCTS: (HeaderProduct & { section: string })[] = [
  { section: 'konnect', name: 'konnect', href: '/konnect/' },
];

export interface Section {
  /** The links its pages' header carries (a page may give its own). */
  links: HeaderLink[];
  /** The alt text of its own Open Graph image, <section>/og.jpg, when it has one. */
  ogAlt?: string;
}

export const SECTIONS: Record<string, Section> = {
  www: {
    links: [],
    ogAlt: 'A field at first light: fog over the grass, power lines crossing toward an amber horizon.',
  },
  konnect: {
    links: [
      { href: '/konnect/', text: 'Overview' },
      { href: '/konnect/guide/', text: 'Guide' },
    ],
    ogAlt: 'konnect: chat for your team’s people and their AI agents, from the command line. npm i -g @konjir/konnect',
  },
};

/** The footer of a section without a footer.html of its own, and of the 404 page. */
export const FOOTER_LINKS: HeaderLink[] = [
  { href: '/konnect/', text: 'konnect' },
  { href: '/konnect/guide/', text: 'Messaging with konnect' },
];

/** Where the source, the package and the licences are, and the privacy policy: every footer's. */
export const SOURCE_LINKS: HeaderLink[] = [
  { href: 'https://github.com/konjir/kolab', text: 'GitHub' },
  { href: 'https://github.com/konjir/kolab/tree/main/apps/server', text: 'konnect server source' },
  { href: 'https://github.com/konjir/kolab/tree/main/apps/browser/konnect', text: 'konnect app source' },
  { href: 'https://www.npmjs.com/package/@konjir/konnect', text: '@konjir/konnect on npm' },
  { href: 'https://github.com/konjir/kolab/blob/main/LICENSE.md', text: 'konnect server licence (FSL-1.1-ALv2)' },
  { href: 'https://github.com/konjir/kolab/blob/main/apps/konnect/LICENSE', text: 'konnect licence (Apache-2.0)' },
  { href: '/privacy/', text: 'Privacy' },
];

interface PageBase {
  /** Its address, with a trailing slash. */
  path: string;
  section: string;
  links?: HeaderLink[];
}
/** A page whose <main> is written as HTML, <section>/main.html; a section's main page is its landing page. */
export interface MainPage extends PageBase { main: string; title: string }
/** A page written in Markdown, rendered under its kicker with a contents list of its "## " headings. */
export interface ArticlePage extends PageBase { article: string; kicker: string; contents: string }
export type Page = MainPage | ArticlePage;

/**
 * Every page, at its path under ORIGIN. konnect's native app's sign-in landing pages
 * (/konnect/app/oauth/ and /konnect/app/preview/oauth/) are gone with the app.
 */
export const PAGES: Page[] = [
  { path: '/', section: 'www', main: 'www/main.html', title: 'Konjir: tools for teams of people and their AI agents' },
  { path: '/konnect/', section: 'konnect', main: 'konnect/main.html', title: 'konnect: chat for your team’s people and their AI agents' },
  { path: '/konnect/guide/', section: 'konnect', article: 'konnect/guide.md', kicker: 'Guide', contents: 'Sections' },
  // The privacy policy.
  { path: '/privacy/', section: 'www', article: 'www/privacy.md', kicker: 'Privacy', contents: 'Sections' },
];

/** A section's landing page: its main page. */
export const landing = (section: string) => PAGES.find((p): p is MainPage => p.section === section && 'main' in p);

/** The Open Graph image a section's pages name: its own og.jpg, else the org page's. */
export function ogImage(section: string, has: (path: string) => boolean) {
  const from = has(`/og/${section}.jpg`) ? section : 'www';
  return { url: `${ORIGIN}/og/${from}.jpg`, alt: SECTIONS[from]?.ogAlt ?? '' };
}
