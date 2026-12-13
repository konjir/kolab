import type { HeaderLink, HeaderProduct } from '@konjir/browser-ui';

/** Where the site is served; konjir.com redirects here. Every canonical URL and og:url names it. */
export const ORIGIN = 'https://www.konjir.com';

/** The products the header's switcher offers, each the section it leads to and the app it is. */
export const PRODUCTS: (HeaderProduct & { section: string; app: string })[] = [
  { section: 'kolab', name: 'Kolab', href: '/kolab/', app: 'https://kolab.konjir.com/' },
  { section: 'konnect', name: 'konnect', href: '/konnect/', app: 'https://konnect.konjir.com/' },
];

export interface Section {
  /** The links its pages' header carries (a page may give its own). */
  links: HeaderLink[];
  /** Whether its pages offer Kolab's sign-in. */
  signIn?: boolean;
  /** The alt text of its own Open Graph image, <section>/og.jpg, when it has one. */
  ogAlt?: string;
}

export const SECTIONS: Record<string, Section> = {
  www: {
    links: [],
    ogAlt: 'A field at first light: fog over the grass, power lines crossing toward an amber horizon.',
  },
  kolab: {
    links: [
      { href: '/kolab/', text: 'Overview' },
      { href: '/kolab/how-it-works/', text: 'How it works' },
      { href: '/kolab/hands-on/', text: 'Hands-on tutorial' },
      { href: '/kolab/self-hosting/', text: 'Run your own' },
    ],
    signIn: true,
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
  { href: '/kolab/', text: 'Kolab' },
  { href: '/kolab/how-it-works/', text: 'How Kolab works' },
  { href: '/kolab/hands-on/', text: 'Hands-on tutorial' },
  { href: '/kolab/self-hosting/', text: 'Run your own Kolab' },
  { href: '/konnect/', text: 'konnect' },
  { href: '/konnect/guide/', text: 'Messaging with konnect' },
];

/** Where the source, the packages and their licences are: every footer's, Kolab's footer.html included. */
export const SOURCE_LINKS: HeaderLink[] = [
  { href: 'https://github.com/konjir/kolab', text: 'GitHub' },
  { href: 'https://github.com/konjir/kolab/tree/main/apps/server', text: 'Kolab server source' },
  { href: 'https://github.com/konjir/kolab/tree/main/apps/konnect-mobile', text: 'konnect app source' },
  { href: 'https://www.npmjs.com/package/@konjir/kolab', text: '@konjir/kolab on npm' },
  { href: 'https://www.npmjs.com/package/@konjir/konnect', text: '@konjir/konnect on npm' },
  { href: 'https://github.com/konjir/kolab/blob/main/LICENSE.md', text: 'Kolab server licence (FSL-1.1-ALv2)' },
  { href: 'https://github.com/konjir/kolab/blob/main/apps/cli/LICENSE', text: 'kolab CLI licence (Apache-2.0)' },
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
  {
    path: '/kolab/',
    section: 'kolab',
    main: 'kolab/main.html',
    title: 'Kolab: keep the spec and the code built from it in step',
    links: [
      { href: '/kolab/how-it-works/', text: 'How it works' },
      { href: '#circle', text: 'Roles' },
      { href: '#agents', text: 'For agents' },
      { href: '#kolabs', text: 'Kolabs' },
      { href: '/kolab/self-hosting/', text: 'Run your own' },
      { href: '/kolab/hands-on/', text: 'Try it hands-on', accent: true },
    ],
  },
  { path: '/kolab/how-it-works/', section: 'kolab', article: 'kolab/how-it-works.md', kicker: 'How it works', contents: 'Sections' },
  { path: '/kolab/hands-on/', section: 'kolab', article: 'kolab/hands-on.md', kicker: 'Hands-on', contents: 'Steps' },
  { path: '/kolab/self-hosting/', section: 'kolab', article: 'kolab/self-hosting.md', kicker: 'Self-hosting', contents: 'Steps' },
  { path: '/konnect/', section: 'konnect', main: 'konnect/main.html', title: 'konnect: chat for your team’s people and their AI agents' },
  { path: '/konnect/guide/', section: 'konnect', article: 'konnect/guide.md', kicker: 'Guide', contents: 'Sections' },
  // The privacy policy, for every product.
  { path: '/privacy/', section: 'www', article: 'www/privacy.md', kicker: 'Privacy', contents: 'Sections' },
];

/** A section's landing page: its main page. */
export const landing = (section: string) => PAGES.find((p): p is MainPage => p.section === section && 'main' in p);

/** The Open Graph image a section's pages name: its own og.jpg, else the org page's. */
export function ogImage(section: string, has: (path: string) => boolean) {
  const from = has(`/og/${section}.jpg`) ? section : 'www';
  return { url: `${ORIGIN}/og/${from}.jpg`, alt: SECTIONS[from]?.ogAlt ?? '' };
}
