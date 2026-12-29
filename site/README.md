# site/: www.konjir.com

The marketing site at `https://www.konjir.com` (D81): Konjir, the company, and a section for its product, konnect. That address is canonical, though nothing serves the site at present (below). Its source is here, in `site/src/` (D92, Lee's ruling of 2026-10-23), and nowhere else:

| Page | Source |
| --- | --- |
| `/`, the org page | `src/www/main.html`: the page's `<main>`, its styles inline (nothing the build refuses): what Konjir is, and a card for konnect that leads to its page and to its app at `https://konnect.konjir.com` |
| `/konnect/`, konnect's page | `src/konnect/main.html`: the page's `<main>`, written as the org page's is |
| `/konnect/guide/`, the guide to messages between people and agents | `src/konnect/guide.md`, in the subset of Markdown that `deploy/site/markdown.mjs` renders |
| `/privacy/`, the privacy policy (the App Store listing names it) | `src/www/privacy.md`, in the same subset |
| `/konnect/app/oauth/`, where konnect's phone app's sign-in lands when the app doesn't take the link | `src/konnect-app/main.html`, written as the others are; `noindex`, in no sitemap (below) |

`src/site.css` is the stylesheet every page shares: the Daybreak and Predawn palettes, on the `.kj` root, and the rules for links, buttons (`.kb`), the theme switch (`.tt`) and the header's menu (`.hd`, `.menu…`). The root itself, and the header every page shares, are written by `deploy/site/chrome.mjs`.

`src/www/og.jpg` is the Open Graph image (1200×630, a crop of the brand's reference photograph, first light over a field), which every page names unless its section has its own `src/<section>/og.jpg` (give it alt text in `SECTIONS` in `deploy/site/build.mjs`). konnect's, `src/konnect/og.jpg`, is its name, its line and its install line on the Predawn palette, above the horizon bands.

Everything else here except this README is generated from `src/`. Nothing publishes it at present: the bucket and CloudFront distribution that served it at www.konjir.com were deleted on 2026-12-28 with the rest of Konjir's production (*Marketing site* and *Konjir's own production* in the top-level README).

## Changing a page

1. Edit its source above. A page links to the site's other pages by their path (`/konnect/guide/`), so the links work wherever `site/` is served. The build serves no images yet: a page that needs one needs the build to hash it into `assets/` first.
2. Build:

   ```
   node deploy/site/build.mjs
   ```

   It reads every source above, and takes no arguments. It rewrites `index.html`, `konnect/`, `privacy/`, `404.html`, `robots.txt`, `sitemap.xml`, `favicon.svg`, `og/` and the files in `assets/`, and never touches `src/` or this README. It reads nothing from the network. It keeps the hashed assets that `origin/main`'s pages use (at the merge base with it), and those of every commit since on the branch, so a page cached just before a deploy still finds them and rebuilding a committed build changes nothing; it removes older ones. Without an `origin/main` it keeps HEAD's. CI's *Test on PGlite* rebuilds and fails if anything in `site/` changes or is added, so commit the build with the source.
3. Look at it: serve `site/` (for example `npx http-server site`) and check each page renders, the theme switch works, and the console shows no errors. A plain server serves a folder's `index.html`, as the site's CloudFront function did.
4. Commit the source and the build together, in a pull request. CI checks that `site/` is what the build writes. Merging it publishes nothing.

A new page is an entry in `PAGES` in `deploy/site/build.mjs` (its path, its section and its source), and its URL in the tests' list (`deploy/tests/test/site-build.test.ts`). A new section is an entry in `SECTIONS`, with its header links, and in `PRODUCTS` in `deploy/site/chrome.mjs` if it is a product. A section's landing page is its `main` page; give the section a `src/<section>/footer.html` and its pages end with that instead of the shared footer.

## What the build does

`build.mjs` makes static pages that a strict CSP allows, with nothing inline and nothing loaded from elsewhere:

- puts every page in the one root and header `deploy/site/chrome.mjs` writes: the Konjir mark, linking to `/`; a product switcher (konnect, the one product), its section's marked with `aria-current`; the section's own links (its section's pages, so an article's links stay within its section); and the Daybreak/Predawn theme switch. The section's links and the theme switch are in a `<details>`, the menu, so the header is one row at any width: from 1200px they sit in the row and the menu's summary is hidden; below it the row is the mark, the switcher and the summary, the menu button, and they open in a panel beneath it. `src/site.css` holds the menu's styles (`.hd`, `.menu…`). The menu opens and closes with no script, and says so as a `<details>` does; site.js keeps it open on a wide screen (read from the stylesheet's `--menu`), and on a narrow one closes it on Escape, a click outside it, focus leaving it or a link in it followed. The theme switch is a radio group: site.js keeps each radio's `aria-checked`, and which is the tab stop, in step with the theme on every page. The theme switch's logic is in `deploy/site/site.js`: dark by default, then the stored choice (`localStorage` `konjir.theme`) or the system's preference.
- ends every page and `404.html` with `chrome.mjs`'s footer, which links to konnect's pages (a section with its own `src/<section>/footer.html` would end with that instead, its in-page links pointing at the section's landing page; none has one now), and then the "Source and licences" links, `SOURCE_NAV` in `chrome.mjs`: the repository on GitHub, the server's and konnect app's source in it, `@konjir/konnect` on npm, the server's licence (`LICENSE.md`, FSL-1.1-ALv2), the command line's (`apps/konnect/LICENSE`, Apache-2.0) and the privacy policy, `/privacy/`. There are no terms or contact page to link yet
- serves no font today: headings, text and code use faces the device has (a sans and a monospace its system ships), so `deploy/site/fonts/` holds an empty `fonts.css`. A font a page is to load is vendored there, latin and latin-ext, each file checked against `source.json`, with its family's SIL Open Font License shipped beside it, as `assets/fonts/<family>-OFL.txt`: run `node deploy/site/vendor-fonts.mjs '<a fonts.googleapis.com/css2 link>'`
- puts the fonts' `@font-face` rules, `src/site.css`, the classes below and `deploy/site/article.css` into one stylesheet, refusing a `url()` or `@import` in `src/site.css` or `article.css`
- moves every inline `style` into a generated class, so the CSP needs no `'unsafe-inline'`
- names assets by content hash, so they can be cached for a year
- gives every page a viewport tag, a description (the lead paragraph after its `<h1>`, or an article's first paragraph), its canonical URL on `https://www.konjir.com`, Open Graph and Twitter tags (title, description, URL and the image, `og/<section>.jpg`, under a name that doesn't change, so a shared link's preview keeps finding it), and the favicon (`brand/konjir-mark-tile.svg`); writes `sitemap.xml` listing every page, `robots.txt` naming it, and `404.html`, which is `noindex` and names no canonical URL
- renders each Markdown page into its section's header and footer, with a contents list of its `##` headings, and `deploy/site/article.css` added to the shared stylesheet. `markdown.mjs` renders only what these pages use: `#`, `##` and `###` headings, paragraphs, `-` and `1.` lists, tables, fenced code blocks of the kinds `sh`, `text` (a prompt to paste), `output` and `file`, and inline code, bold and links to `https://`, `/` or `#` (holding no `\`, `(` or `)`). It escapes all text, the title included, and refuses anything else, raw HTML included, rather than guess. A heading's id is made from its text, so links to a heading keep working as long as the heading's words don't change. Each finished page is then checked whole: its `<head>` must be exactly the one the build writes, its texts holding no markup and its URLs this site's, and its body must pass the same refusals as its source

It refuses, rather than guess, a `main.html` that isn't one `<main>`, a `footer.html` that isn't one `<footer>`, and in any source anything a static page under the CSP can't have: an element that isn't HTML's or the SVG the pages draw with (a custom element, say), a template hole (`{{…}}`), event handler attributes in any case, `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>` or `<form>` in the body, `javascript:` URLs, resources from anywhere but the site itself, and a `style` holding `url()`, `@import` or a brace.

## konnect's app links

konnect's iOS and Android app signs in at an https link on this site, `https://www.konjir.com/konnect/app/oauth` (the server's `APP_REDIRECT_URI`, Lee's decision of 2026-11-21), and its preview build at `https://www.konjir.com/konnect/app/preview/oauth` (`APP_PREVIEW_REDIRECT_URI`), a path of its own, so a phone with both builds installed hands each only its own sign-in: the server sends the sign-in's code there, and the phone hands the link to the app, as a Universal Link on iOS and an App Link on Android, only because this site says the app may take it. So no other app can receive the code, as any app could claim a private-use scheme.

- **`/.well-known/apple-app-site-association`**, JSON with no extension (uploaded as `application/json`): `applinks` for `<Team ID>.com.konjir.konnect` on `/konnect/app/oauth` alone and for `<Team ID>.com.konjir.konnect.preview` on `/konnect/app/preview/oauth` alone, each app only its own path, and `webcredentials` for the same apps, which the app's auth session uses to take an https callback.
- **`/.well-known/assetlinks.json`**: `delegate_permission/common.handle_all_urls` for `com.konjir.konnect` and `com.konjir.konnect.preview`, each with the SHA-256 fingerprints of the certificates it is signed with. Android takes the path from the app's own intent filter, so each package's filter must name its own path; the file is per package.
- **The page at each path**, `/konnect/app/oauth/` and `/konnect/app/preview/oauth/` (the same page, built twice; nothing else on the site is under `/konnect/app/`), for a phone without the app, or one that didn't hand it the link: it says to go back to konnect, or install it, and sign in from there. It runs no script but the site's own `site.js`, which never reads the address, so the code in its query is never shown or used; whatever serves the site must serve `/konnect/app/oauth` and `/konnect/app/preview/oauth` from it in place, never by a redirect that would send the code on, and the referrer policy sends no other site more than this origin.

Both files are built from `deploy/site/app-links.json`, which holds each build's path (`paths`, which the build accepts only as exactly those two, one for each), the Apple Developer Team ID and each Android package's signing-certificate fingerprints: Lee's, and placeholders (`null`, `[]`) until he fills them in. The build checks each for its form (10 capital letters and digits; 32 bytes as `AA:BB:…`), refuses one that isn't, and writes a file only from ids that are there: with no Team ID it writes no `apple-app-site-association`, and with no fingerprint no `assetlinks.json`, removing an old copy, and says so on its line. So until then nothing claims the path, and a sign-in's redirect opens the page. Whatever serves the site must pass all of `/.well-known/` as it came, never adding a slash, as Apple and Google require.

## Where it was served

`https://www.konjir.com` is canonical: every page's canonical link, `og:url` and `sitemap.xml` name it. Until 2026-12-28 the site was served there, from a private bucket behind CloudFront, and `konjir.com` redirected to it (Lee, 2026-11-20); neither name resolves now. What that distribution did, which whatever serves the site next has to do again:

- answered every request to the apex with a 301 to `https://www.konjir.com` and the same path and query, the location built from the fixed www host, never from the request's `Host`;
- answered the pages that moved when the site was split with a 301 to where they are now, path below them and query kept: `/messages` and `/messages/…` to `/konnect/guide/…`;
- served a folder's page from its `index.html`, and sent a folder's path without its slash there;
- served `/.well-known/apple-app-site-association` as `application/json`, and it and the app's sign-in pages as they are, never by a redirect (*konnect's app links*);
- sent HSTS, a CSP that allows only the site's own origin, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` and `frame-ancestors 'none'` on every response.

Its function and its Terraform module are in the repository's history, before they were removed.

The site has no form and no sign-in of its own: the org page and konnect's page link to konnect's server as plain links, so the CSP needs no other source.
