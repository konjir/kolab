# konnect on the web

> **Superseded** by [`konnect-pwa-self-hosting.md`](konnect-pwa-self-hosting.md) (Lee, 2026-12-12): konnect becomes a progressive web app, `apps/browser/konnect`, and the Expo app this plan describes (`apps/konnect-mobile`) is deleted. Kept as the record of what was built.

A plan to serve konnect's app in a browser at `https://konnect.konjir.com`: the same app as the phone's (`apps/konnect-mobile`), built for the web, for a person at a desk. Phases 1 to 5 are built and live (2026-12-05); *What was built* at the end says what the spike found, where the build differs from the plan, and how it launched.

## Where things stand

- **The app excludes web.** `apps/konnect-mobile/app.config.ts` sets `platforms: ['ios', 'android']`, and [`konnect-mobile.md`](konnect-mobile.md) called Expo web out of scope. Lee reversed that on 2026-11-30.
- **`/mcp` refuses other origins.** The server's module allows only the server's own origin (`allowedOrigins`), and `/mcp` sends no CORS headers. The OAuth JSON endpoints (discovery, register, token, revoke) already allow any origin, since they use no cookie.
- **Sign-in is tied to the app's own redirects.** The team-choosing, joining and creating sign-ins (`onPersonsDevice`) are given only to a client whose redirect URIs are all in `APP_HTTPS_REDIRECT_URIS` (in `libs/engine`), or the development schemes where a server enables them. So are the tools behind `appSession`: listing and switching teams, making one, accepting and declining invitations, deleting the account, and notification settings.
- **Refresh tokens rotate, with a short retry.** A rotated refresh token used again within 120 seconds gets the same successor (`refreshRetryS`); after that, or once the successor is used, it is a replay, and the server revokes the grant.
- **Some of what the app uses has no web side, or an untried one:**
  - None: `expo-secure-store` (the tokens), `expo-notifications`, `expo-haptics`, `expo-symbols`, `expo-updates`. `Alert.alert`, used in five files, does nothing on react-native-web, and `ActionSheetIOS` is iOS's alone.
  - Untried here: `expo-router/native-tabs` (the tab bar names iOS and Android icons only), `@shopify/flash-list`, `react-native-reanimated`, `expo/fetch` (the listen stream) and `expo-sqlite/kv-store` (the cache and preferences).
- **Links in messages are already safe for a browser:** the app's markdown takes only `http` and `https` links (`src/markdown.tsx`).
- **Hosting has a pattern to follow.** The marketing site is S3 behind CloudFront (`deploy/terraform/modules/site`), published by CI's `terraform apply`. CI's deploy role may write DNS records only for the zone, the server's host and `www` (`deploy/terraform/github-oidc/main.tf`).

## Approach

Build the web interface from `apps/konnect-mobile` with Expo's web export (react-native-web), as a single-page app of static files, on S3 behind CloudFront at `konnect.konjir.com`. It talks to `https://kolab.konjir.com/mcp` (the server's host then, now its legacy host) from the browser, as the phone does: the same tools, the same listen stream, and OAuth with PKCE as a public client.

It has an origin of its own, so what the browser keeps for it is apart from `www.konjir.com`'s and the server's (then on `kolab.konjir.com`, now the legacy host).

The first version is the phone's layout in a centred column, with no cache kept in the browser. The desk layout follows it.

## Decisions

| Decision | Recommendation | Taken |
| --- | --- | --- |
| One codebase or a separate web app | One: the web export of `apps/konnect-mobile`. A separate web app would write its screens and server calls (about 5,000 lines) a second time, and the two would drift. | Lee, 2026-11-30: the web export, one universal Expo app whose screens render on iOS, Android and the web |
| Where the browser keeps the refresh token | In the browser's storage, behind a CSP (below), relying on the rotation the server already does. The alternative is an httpOnly cookie that the server sets: `/mcp` would then accept cookies from another origin and need a CSRF design, a much larger server change. | Lee, 2026-11-30: browser storage behind a strict CSP |
| The cache in the browser | None in the first version: the query cache lives in memory, and a reload fetches again. Only the sign-in and a few preferences are stored, and no message text stays in the browser once the tab closes. | |
| Choosing another server on the web | Not in the first version. One fixed server keeps the CSP's `connect-src` to one host. A self-hosted team keeps the phone app's **Change**. | |
| Notifications | None in the first version beyond the open tab's live stream and the unread count in its title. Web push is its own work later. | |
| Layout at desk widths | After the first version: two panes, a sidebar (the team, channels, DMs, your agents) beside the conversation. Until then, and below that width, the phone's layout in a centred column. | |

## What guards the refresh token

Lee chose browser storage (above). What that rests on, stated plainly:

- **The CSP stops scripts from elsewhere:** `script-src 'self'`, nothing inline. It may not be as strict as the marketing site's: react-native-web and Expo's export inject styles, so `style-src` probably needs `'unsafe-inline'` (the spike settles it), and `img-src` must name GitHub's avatar hosts (`src/Avatar.tsx`).
- **The CSP does not contain a compromised dependency.** Code in the bundle is the page's own script, and it can send a token out by navigating the page or through the server itself, whatever `connect-src` says. The guard there is the dependency set, as it is for the phone's unsigned updates.
- **The server limits what a stolen token is worth:** a replayed refresh token revokes its grant, and a grant ends 30 days after its last refresh.

## Phases

### 1. The spike

Before anything changes in production: the web export of the app as it is, against a local server, with whatever local patches it takes. It answers:

- Does every screen render? `NativeTabs`, `FlashList` and reanimated are the unknowns.
- Does the listen stream work on `expo/fetch`, or does it need the browser's own?
- What CSP does the export run under: which `style-src`, and is anything inline?
- Does the export split into chunks loaded later, or is it one bundle?

If a screen can't be made to render at a fair cost, the plan is reconsidered here, with nothing shipped.

### 2. The server

Security-sensitive, so it gets an independent review, which covers the section above too.

- **The redirect.** Add `https://konnect.konjir.com/oauth` to the app's redirect URIs (`APP_WEB_REDIRECT_URI`, in `APP_HTTPS_REDIRECT_URIS`). Let `formActionSource` allow it, so the consent page's 303 isn't blocked.
- **CORS on `/mcp`.** Allow exactly `https://konnect.konjir.com`: in `allowedOrigins`, and with `access-control-allow-origin` naming it, a preflight, and the headers the MCP client sends and reads. Never `access-control-allow-credentials`, so the server's web session cookie never travels with these requests.
- **Development.** A flag like `KONJIR_APP_DEV_SCHEMES` (off unless set, never in production) that also allows a localhost origin and its redirect, for a local server.
- **Tests:** a look-alike origin (`https://konnect.konjir.com.evil.example`, `http://konnect.konjir.com`), mixed redirect lists, that `/api` still refuses the new origin (`checkOrigin`), and that no response to it allows credentials.

### 3. The app on the web

- **Config.** Add `web` to `platforms`, with Metro's single-page output; add `react-native-web`.
- **Sign-in.** A full-page redirect to the server's sign-in page and back to `/oauth`, with PKCE, the verifier and state kept for that tab only, in place of the system's auth session. Once the code is exchanged, `/oauth` takes it out of the address bar and the tab's history.
- **Storage.** Web files (`*.web.ts`) behind the interfaces the app already has: `SecureKV` for the sign-in and the key-value store for preferences, both on the browser's storage. The query cache isn't persisted. Signing out clears all of it.
- **Two tabs.** One tab refreshes at a time (Web Locks), and each reads the stored sign-in before it refreshes, so no tab replays a token another has rotated. The server's 120-second retry covers what slips through.
- **Tabs.** A tab bar of the app's own on the web, in place of `NativeTabs`, with an icon set in place of SF Symbols.
- **Dialogs.** One confirm and one menu the whole app uses, in place of `Alert.alert` and `ActionSheetIOS`: the native ones on a phone, a modal on the web.
- **Off on the web:** push (and the Notifications screen's push settings), haptics, over-the-air updates and the server chooser.
- **The page.** The phone's layout in a centred column, the tab's title carrying the unread count, and the brand's three fonts served as files of the page's own. Every screen has an address (expo-router), so a reload or a shared link lands on the same conversation. Each of a team's screens is under the team's name, `/<team>/c/channel/general`, and opening one moves the sign-in to that team ([`konnect-links-search-layers.md`](konnect-links-search-layers.md), part 1).

### 4. Hosting and deploy

- **Terraform.** A module beside `modules/site`: a private bucket, a certificate for `konnect.konjir.com`, a CloudFront distribution that answers any path that isn't a file with `index.html`, and a response-headers policy with the CSP the spike found, HSTS, `frame-ancestors 'none'` and a `same-origin` referrer. Hashed assets cache for a year; `index.html` doesn't cache.
- **The build.** A job of its own in `deploy.yml`, with no AWS credentials. It needs the app's whole install (about 800 MB in over a thousand packages, which the server's release leaves out on purpose), installed with `--ignore-scripts`. Plan and apply publish its one artifact, pinned by digest as the release is. Unlike `site/`, the build isn't committed, and the app still stays out of the server's release.
- **A tab open across a deploy.** It must not ask for a hashed file the new build removed: the bucket keeps the last build's assets beside the new one's, as the site's build keeps `origin/main`'s.
- **The deploy role.** Its DNS, bucket and function rights name the site's today, so `konnect.konjir.com` needs a change to `deploy/terraform/github-oidc`, which Lee applies from his machine before the first deploy.
- **What it costs to change.** Every fix to the web interface is a production deploy, with both approvals (D73).

### 5. Checks and words

- **End to end:** Playwright against a local server (sign in, send and receive, make a team, sign out).
- **CI:** `mobile.yml` builds the web export and `bundle-scan` scans it.
- **Words:** the READMEs (the root's, the app's, `site/`'s), konnect's page on the site (a link to open konnect in the browser), the privacy policy (what the browser keeps), and `konnect-mobile.md`'s line that Expo web is out of scope.

### 6. The desk layout, after the first version

- Two panes at desk widths: a sidebar (the team, channels, DMs, your agents) beside the conversation.
- The keyboard: Enter sends, Shift+Enter breaks the line, Escape closes a menu.

## Order and risk

The phases run in order. The spike changes nothing outside a branch. The server change then ships alone: it changes nothing for the phone or the CLI. Phase 3 can be tried against a local server before anything is hosted, and phase 4's first deploy waits on Lee's `github-oidc` apply. Phases 1 to 5 are the first version.

The risks, largest first:

1. **The refresh token in a browser.** See *What guards the refresh token*: the CSP stops scripts from elsewhere, not a compromised dependency.
2. **Modules that surprise on the web.** The spike is there to find them before anything else is spent.
3. **The deploy's build.** The app's install is far larger than anything the deploy runs today, so its job is kept away from the credentials.
4. **Two tabs.** A replayed refresh token ends the sign-in. The lock and the server's retry window make that unlikely.

## What was built

**The spike's answers.** Every screen renders. The listen stream works on `expo/fetch` as it is. The export runs under `script-src 'self'` with nothing inline; `style-src` needs `'unsafe-inline'` (react-native-web writes its style sheet into the page, and Expo's `index.html` has one `<style>`). The export is split: one script per screen, loaded as the screen is reached, which is why a deploy keeps the build before's files.

**Where the build differs from the plan:**

- **Fonts.** The app draws with the system's fonts on every platform, so the page serves no font files but the icons' (Material Symbols, which Expo's symbols carry).
- **Signing out** removes the sign-in and leaves the theme and the Unreads setting, as on a phone. The client registration stays too: it is no secret, and the next sign-in uses it.
- **`formActionSource`** needed no change: the server's consent page already allows the app's redirects.
- **The development flag** is `KONJIR_APP_DEV_SCHEMES` itself, which now also takes `http://localhost:8081`.
- **A missing file stays missing.** CloudFront answers a path with `index.html` only when it isn't one of the build's files, by a function, not by turning every 404 into the page: a script that is gone is never answered with HTML.
- **A switch for the launch.** The deploy builds and publishes the web interface only while the repository variable `KONNECT_WEB_DEPLOY` is `true`, so the code can merge before the deploy role has its rights.

**The launch, in order (done 2026-12-05):**

1. Merge. The server's change ships with the next deploy and changes nothing for the phone or the CLI.
2. Lee applies `deploy/terraform/github-oidc`: the DNS names and the certificate for `konnect.konjir.com`.
3. `KONNECT_WEB_DEPLOY` set to `true`, and Deploy run: 69 resources added, all the module's, and the smoke check passed. What hadn't been tried against AWS worked: the CloudFront Function's `+` to `%2B` for S3 (Expo names one script `+not-found-…`), CI's role creating a tagged distribution, function and certificate, and the release zip's digest check. The variable stays on: turned off, the plan would remove the bucket, which `deploy/plan.sh` refuses.
4. Once it served (2026-12-06): the link on the site's konnect page, the privacy policy's words on what the browser keeps (the sign-in, the app's registration, the theme, the Unreads setting and notification settings; no message text), and `konnect-mobile.md`'s line on Expo web.

**Left as they are, from the independent reviews (2026-12-05):**

- A deploy that builds while another is still applying keeps the files of the build before that one, so a tab two builds old may miss a screen's script until it reloads.
- In a browser without the Web Locks API, two tabs can send one refresh token twice, which can end the sign-in. No browser served over https lacks it.
- A refresh's last look at the kept sign-in and its save are two steps. A sign-out or a new sign-in in another tab that lands between them is written over; a signed-out grant is revoked at the server all the same, so it ends at the next refresh.
- The deploy role's pattern for ACM's validation records (`_` and 32 characters) also fits a few other names under `konnect.konjir.com`, as it already did under `www`. Tightening it is a change to `github-oidc`, Lee's.

**Phase 6, the desk layout and the keyboard (2026-12-06):**

- In a browser at least 1,000 points wide, Home's list is a sidebar beside whatever is open (`src/desk.ts`, `src/Home.tsx`, the root layout): the team, channels, direct messages and your agents, the conversation shown marked in it, and DMs, Activity and You at its foot in the tab bar's place. What the sidebar opens replaces everything that was open, so Back leaves the pane empty; a new message is a sheet over it, as on the phone. The pane takes the room beside the sidebar, in a row at most 1,240 points wide. With nothing open the pane says so. Narrower, and on a phone, nothing changes.
- With a keyboard and a mouse, Enter sends and Shift+Enter breaks the line; while names are offered, Enter or Tab takes the first and Escape puts them away (`src/Composer.tsx`). A phone's browser keeps Enter for a new line.
- Found on the way, and in the first version too: signing in from `/` and then signing out could leave the tab on "Signing in", the sign-in before's answer handed to the screen again. A resumed sign-in is now forgotten once signed out.
- `e2e-web/desk.spec.ts` covers it at 1,280 points; `app.spec.ts` runs at a phone's width.

**The conversation's scrolling, in a browser (2026-12-08, Lee: "reversed"):** the list of messages is an inverted FlashList, which draws itself upside down and each row back, and a browser scrolls the flipped element as if it weren't.

- A wheel or trackpad moved the conversation the opposite way. `src/inverted-wheel.web.ts` takes the wheel's vertical movement and scrolls by its opposite; touch was always right, the flip carrying it.
- A message sent in a conversation longer than the screen landed below it: FlashList kept the rows on screen in place as the new one arrived. In a browser that keeping is off, so the list stays at the newest.
- Left: someone reading further up sees the rows move down by a message's height when one arrives; Page Up, Page Down, Space and the arrow keys, where the list has the keyboard, still go the opposite way; a mouse's wheel moves the list a notch at a time, without the browser's easing; and nothing holds the place of someone reading further up when the window's width changes.
