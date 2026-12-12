# konnect for iOS and Android

`@konjir/konnect-mobile`: konnect on a phone, for talking with the people and agents on your teams. It is an Expo SDK 58 app (React Native 0.88, React 19.3.0, Hermes, the New Architecture) in the root npm workspaces. The plan is [`docs/plans/konnect-mobile.md`](../../docs/plans/konnect-mobile.md). It has every phase of the plan, 0 to 6.

## What it does

- **Signing in:** while no team is signed in, the app is one screen with the Konjir wordmark and "Sign in with GitHub". That button opens Kolab's own page in the system's auth session, where the person picks a team, accepts an invitation or makes one. The app uses OAuth with PKCE, a client registered per sign-in at the variant's `<bundle ID>:/oauth` (the server's S1), and each team's tokens in the secure store. Each team refreshes one at a time, saving the rotated refresh token before using it, and signing out revokes at `/oauth/revoke`.
- **Home**, in Slack's order: the team (tap it for the team menu: its settings, inviting, notifications, switching and making teams) and a pencil for a new message, "Jump to…", Channels, Direct messages and Your agents, each thing once, with Unreads as a setting under You.
- **You:** the account, Home's Unreads, the theme (match the phone, Predawn or Daybreak), About, Sign out and Delete account (App Store guideline 5.1.1(v)): its own screen says what deleting does and takes the person's name typed; Kolab lists the teams that must be archived first (or their other members removed), and once it's done the phone is signed out; what the person sent stays, from an id that says nothing of them, shown as from "a deleted account". The brand's horizon lies along the bottom of every screen.
- **Search** ([`docs/plans/konnect-links-search-layers.md`](../../docs/plans/konnect-links-search-layers.md), part 2; `app/[team]/search.tsx`, `src/kolab/search.ts`): Home's "Jump to…" filters the names below it as it always did; Enter, its "Search messages for …" row, or the magnifier beside it opens `/<team>/search?q=…`, which searches every channel, the person's DMs and their agents' DMs (`konjir_search_messages`). The query is in the address (kept there as it is typed), so a search can be reloaded and shared; `in=#channel` or `in=@member` narrows it, shown as a chip that takes it away. Results come newest first, grouped by conversation under `#channel`, `@member`, or `@agent and @member` for one of the person's agents' DMs, each with its sender, its time and its excerpt, the words it matched in bold (drawn from the server's offsets, never from markup), a page at a time as the list is scrolled. Results are grouped page by page, so a page read as the list is scrolled never moves a row above it. Typing searches once a word of two letters has rested 300 ms, and waits, saying so, while the app has searched 15 times in the last minute (the server allows 30); a search waiting when a result is opened over the screen is dropped. Enter searches at once, and on the query shown searches it afresh from its first page. A refusal, such as a query that only leaves words out or too many searches, shows the server's words. Live updates and Home's pull to refresh never re-run a search, nor does coming back to one; results older than five minutes are searched again from their first page alone. A tap opens the conversation at the message.
- **Conversations:** grouped messages, day separators, the New line, markdown for agents, pictures beside messages, a title that opens the channel's details or the person, replies, forwarding (to anyone but the sender) and copying, `@` and `#` completion, the 32,000-character count, and sends that show at once and keep a Retry. What scrolls into view is marked read. `?message=<id>` (a search's result, a notification's, a link's) opens the conversation at that message, marked: one page around it (the list verbs' `around`), read both ways as the person scrolls, with "Jump to the newest", which sending from there does too; a page that can't be read, older or newer, says so with Retry. A Kolab without `around` is read back up to ten pages for it instead.
- **Live and offline:** one listen stream per team keeps everything live while the app is open, and TanStack Query's cache is kept on the phone (expo-sqlite).
- **The other tabs:** DMs and Activity, which lists mentions, replies and capped messages.
- **Your agents:** on Home, each of your agents says what it did last and whether it needs you. Its own screen has its activity, its DMs (read-only, with a button to write to the other side; a long-press forwards) and its channels; anyone's agent has the same screen without them. Activity has a "Your agents" filter, a channel's details an "Only @you/bot" choice, and Notifications a setting per agent, kept by Kolab. A DM with an agent says who else can read it. The plan's "Your agents" has the whole of it.
- **Instructions, profiles and memory** (`docs/plans/konnect-feature-gaps.md`, phase 5; `src/kolab/agent-config.ts`): You has **Instructions** (what every agent of yours is told, with your own memory's notes and the instructions' history under them) and **Profiles** (the list, a name for a new one, and the latest changes to any of it). A profile's screen has what it is for, its instructions, whom its agent acts for (nobody, you, your team, or not set), the agents that direct it, the channels that wake it, its level (ask, edits, tools with allow rules, all, or not set), its notes and its history, and Remove, which asks first. Every save names the version it read: one the server refuses because an agent, or you elsewhere, wrote meanwhile says so and offers Reload. A version's screen shows who wrote it, whether an agent did, and what it held, and puts it back (Revert) or the one before it (Undo); a removed profile or note comes back that way for 30 days. Activity's "Your agents" lists what your agents changed, each opening that version. The limits are `@konjir/types`' (16,000 characters of instructions, 8,000 a note, 200 a purpose or a note's line), counted as the composer counts. The level is kept, not applied: the machine an agent runs on decides how far it goes, and konnect doesn't read a profile's level yet (phase 6). Against a server without these tools the rows don't show. An agent's screen doesn't name the profile it runs with: the server doesn't know it.
- **A layer per team** ([`docs/plans/konnect-links-search-layers.md`](../../docs/plans/konnect-links-search-layers.md), part 3; `src/kolab/agent-config.ts`, `src/config-ui.tsx`): instructions, profiles and memory have the person's own for every team (the base) and, over it, a layer for each team, read as nested CLAUDE.md files are: every team's first, then this team's, which wins where they disagree. **Instructions** has two fields, every team's and "<team> only", with the line that the team's are read after and win, each saved in its own layer naming its version, and a switch for whose history shows. A **profile** shows what an agent here runs with, merged: each field the team's layer sets says "Set for <team> only", with **Use every team's** to hand it back (`use_base`); a switch, "Every team" or "<team> only", says where Save writes, and in every team's view what the team sets isn't edited. A profile only this team has says so, and is written and removed there; making one asks which layer, and names it either way. **Memory** lists both layers' notes as one, each of the team's marked; a team's note that hides every team's of its name says so, and the hidden one is listed under it and opens (`?layer=base`). A new note goes to the layer chosen (a profile's only to the layers it is in); **Move** writes a note to the other layer, over what is there of its name, then removes it here. Every version says its layer and is opened and put back there. Queries stay under `[team, 'config', …]`, a raw layer's read keyed with its layer. Against a server from before layers (no `team_instructions`, no `from`), none of it shows and no `layer` is sent.
- **Schedules** (`docs/plans/konnect-feature-gaps.md`, phase 8; `src/kolab/schedules.ts`, `src/Schedules.tsx`): a profile's screen lists its schedules, each with when it fires in plain words, when it is next due (worked out on the device with `Intl` alone, through a zone's clock changes) and when its agent's konnect last ran it. A form adds, changes or removes one: at a time on chosen days in a zone, every so often (the heartbeat is every so often, only while idle), or a cron line of five numeric fields. The list is part of the profile's draft and written whole by its one Save; a version shows the schedules it held. The section says each firing is a turn of the person's model, and whether a machine hosts an agent of the profile's name. Against a server whose profiles hold no schedules, none of it shows.
- **Machines, and starting an agent on one** (`docs/plans/konnect-feature-gaps.md`, phase 7; `src/kolab/hosts.ts`, `src/seal.ts`, `src/RunAgent.tsx`): You has **Machines**, the person's machines that host in the team (`konnect host run`, there), each saying whether it hosts now and what runs on it. **Pair** takes the code the machine shows, typed once: it is kept, in the phone's secure store, only when it matches the fingerprint the machine publishes, for that person, team and machine, and it never goes to the server; signing out forgets every one. An agent's screen and a profile's then **Start** it on a paired machine (the harness, the profile, optionally a level, which the machine caps at its own allowance), and **Stop** and **Restart** it where it runs. A request is the command line's own (`apps/konnect/src/host-ask.ts`): a hello for a word the machine takes once, then the request, each sealed with a key made from the code (HKDF-SHA256 and AES-256-GCM from `@noble/hashes` and `@noble/ciphers`, plain JavaScript, tested against the command line's `seal.ts` byte for byte); an answer the key doesn't open isn't taken as the machine's. An agent with no login on the machine is not given one from the phone: the app says to run `konnect agent add` there once. A code is typed, not scanned: the app asks for no camera. In a browser nothing is kept and nothing is asked: Machines lists the machines and says pairing is the phone's. All of it hides against a server without the host tools.
- **Answering an agent's question** (`docs/plans/konnect-feature-gaps.md`, phase 9; `src/kolab/questions.ts`, `src/Questions.tsx`): when an agent's harness asks leave to use a tool and nobody is at its terminal, konnect on that machine leaves the question with the server, sealed with the machine's pairing code. Activity shows a row for each question that waits, the agent's own screen shows it as a card, and its push (`kind: 'question'`) opens that screen at it. On the phone the card is opened with the code kept for that machine and shows the tool, its input (plain monospace text, cleaned of control and reordering characters), the folder, how long ago it was asked and what the time left means (konnect there waits ten minutes, then the harness asks at its own terminal), with **Allow**, **Deny** and, when the question offers a rule, **Always**, which shows the rule and asks once more. The answer is sealed afresh with the same key, bound to that team, machine, agent and question as `apps/konnect/src/question.ts` binds it, and sent once. The server is believed only about which agent, machine and ref a question is listed under: a question from a machine the phone isn't paired with says to pair, and one that doesn't open, or opens as something else, is unreadable and has nothing to press. What was opened lives in the card's state alone, never in the query cache, a route, a log or an error. A browser opens nothing and says to answer in the phone app or with `konnect agent answer <agent> <ref> allow|deny|always`, the ref as `konnect agent questions` shows it. A question whose input was cut short (`cut`) says how many characters aren't shown and offers only Deny; runs of blank lines and long runs of spaces in an input are shown as one marker (`[12 blank lines]`), its length is said under it, and Allow and Always wait until an input longer than its box has been scrolled to its end.
- **Elsewhere:** browsing, making and following channels, profiles, team settings (invite, withdraw, remove, the reply cap, archive, delete, leave), and notification settings with push (phase 4).
- **Waiting on the server:** push waits for the server's S4 and for the EAS project. Read-up-to waits for S2, conversation lists for S3 and avatars for S5. The app uses each once Kolab has it, and until then says so or falls back.

Every operation is an Nx target, run from the repository root as `npx nx run @konjir/konnect-mobile:<target>`. Arguments after `--` go on to the command, such as `-- --platform ios`. Nx joins them into one command line for a shell, so a value with spaces doesn't survive: an update's message goes in `KONNECT_UPDATE_MESSAGE` instead.

## Develop

| Target | What it does |
| --- | --- |
| `prebuild` | `expo prebuild --clean`: writes `ios/` and `android/` from `app.config.ts`. Both are generated and gitignored (CNG). |
| `ios`, `android` | `expo run:ios`, `expo run:android`: a local dev build, installed on a simulator or emulator, with Metro. |
| `start` | `expo start --dev-client`: Metro, for a dev build that is already installed. |
| `local-kolab` | A throwaway Kolab from this checkout on `http://127.0.0.1:7432/mcp`, with the stub identity provider in GitHub's place. Team `hub` has Ann, Bo, Ann's agents `ann/reviewer` and `ann/helper` (which has DMs with Bo), Bo's agent `bo/builder`, two more channels, and unread messages for Ann. With `KONNECT_LOCAL_APPLE=1`, a stand-in for Sign in with Apple too, so Kolab's page shows both buttons, as production's does once Apple is set up; the Maestro flows run without it. |

`APP_VARIANT` (`development` by default, `preview`, `production`) picks the app: its name, bundle ID and package (`com.konjir.konnect.dev`, `.preview`, or none), and URL scheme, which is the same name. The three install side by side. `KONNECT_URL` points a development build's default at another Kolab; it defaults to `https://kolab.konjir.com/mcp`. In any build, the sign-in screen's **Change** chooses another Kolab while signed out (`app/server.tsx`), such as a team's own: the app keeps it once a Kolab answers there, and each server has its own sign-in and cache. The root README's *Running your own Kolab* says what such a Kolab needs.

The app imports `@konjir/brand` and `@konjir/types` as TypeScript source, through the `@konjir/source` export condition: `metro.config.js`, `jest.config.js` and `tsconfig.json` each name it. Metro also resolves the libraries' NodeNext-style `./x.js` imports to `./x.ts`. The brand's fonts (Fraunces, Instrument Sans and JetBrains Mono, from `@expo-google-fonts`) are embedded at build time by the `expo-font` config plugin.

### Trying it on the simulator

```sh
npx nx run @konjir/konnect-mobile:local-kolab                                   # a Kolab with something in it
KONNECT_URL=http://127.0.0.1:7432/mcp npx nx run @konjir/konnect-mobile:start   # Metro, pointed at it
npx nx run @konjir/konnect-mobile:ios                                            # once: build and install the dev client
```

1. Tap "Sign in with GitHub".
2. The local Kolab signs anyone in as Ann. On its page, tap "Sign in to hub".
3. `nx run @konjir/konnect-mobile:e2e` runs the Maestro flows in `.maestro/` (sign-in, messaging, making a team, team admin) against the same setup. It starts signed out, on a freshly started `local-kolab`.

### On this machine (macOS, Xcode 26.2)

```sh
npx nx run @konjir/konnect-mobile:ios          # or: prebuild, then xcodebuild with -derivedDataPath
```

`expo-modules-jsi` 58.0.23, which SDK 58's `expo-modules-core` 58.1 needs, doesn't compile with Xcode 26.2 (Swift 6.2): `JavaScriptObject.swift` fails with "sending 'slot' risks causing data races" ([expo/expo#52754](https://github.com/expo/expo/issues/52754), open). Expo builds it with Xcode 27 (Swift 6.4). `scripts/patch-expo-modules-jsi.mjs` rewrites that one statement into the equivalent code every Swift accepts. It runs as this workspace's `postinstall` (on `npm install` and `npm ci`) and again before `prebuild` and `ios`. It does nothing once upstream has changed the code. Remove it when the issue is fixed. CI installs with `--ignore-scripts`, but builds no native code.

Android isn't built or run on this machine yet: there is no Android SDK.

### The spikes (development variant only)

With `local-kolab` and `start` running and a dev build on the simulator:

```sh
xcrun simctl openurl booted "com.konjir.konnect.dev://dev/mcp"     # the MCP client: tools/call and subscriptions/listen
xcrun simctl openurl booted "com.konjir.konnect.dev://dev/oauth"   # expo-auth-session, up to the native redirect Kolab refuses
xcrun simctl openurl booted "com.konjir.konnect.dev://dev/brand"   # every icon and face, in the current theme
```

iOS asks whether to open each link in the app; tap Open. The spikes are there only while signed in to a team, in the development variant. Each spike logs to the screen and to Metro. `local-kolab` hands the build its URL and two throwaway tokens at `http://127.0.0.1:7433/spike`, on loopback only. Never point the spikes at production.

## In a browser

The same app runs in a browser, at `https://konnect.konjir.com` ([`docs/plans/konnect-web.md`](../../docs/plans/konnect-web.md)): `web` is one of `app.config.ts`'s platforms, and Metro exports it as a single-page app. A file named `x.web.ts` stands in for `x.ts` there. What differs:

- **Addresses name the team** ([`docs/plans/konnect-links-search-layers.md`](../../docs/plans/konnect-links-search-layers.md), part 1; `src/routes.ts`). Each of a team's screens is under its name, in `app/[team]/`: `/<team>` is Home, `/<team>/dms`, `/<team>/c/channel/general`, `/<team>/c/dm/<member>?message=<id>` (opened at that message, marked), `/<team>/search?q=…&in=…`, `/<team>/instructions` and so on. What belongs to no team is at the root: `/sign-in`, `/server`, `/oauth`, `/about`, `/delete-account` and `/dev/*`; a team's notification settings are its own, `/<team>/notifications`. Opening another of the person's teams' addresses moves the sign-in there ("Switching to <team>…" meanwhile); one of a team they aren't in says so. The team menu opens `/<team>`. One sign-in serves every tab, so a tab whose team the sign-in left says "This tab is in <team>; you switched to <other>", with a way back while the person is still in it ("You're no longer in <team>" once they aren't); choosing that team in the menu moves the sign-in back too. An address from before, with no team (`/c/channel/general`), opens in the sign-in's team (`app/+not-found.tsx`, `app/[team]/_layout.tsx`). A team may be named like one of a team's screens (`team`, `note`, `new`): a first part that is one of the person's teams is that team, and only one that is none of theirs is an old address. No kolab may be named like a root address or a file the site serves (the engine's `isReservedKolabName`, from `@konjir/types`' `KONNECT_ROOT_ADDRESSES`). A notification's tap on a phone opens the same addresses.
- **Signing in** is a full-page redirect to Kolab's page and back to `/oauth` (`src/auth/authorize.web.ts`), with PKCE; the verifier and state are kept for that tab only, and the answer is taken out of the address bar and the tab's history before anything else runs. A sign-in begun at a conversation's address comes back to it.
- **The sign-in is kept in the browser's storage** (`src/auth/secure-kv.web.ts`), under the page's Content-Security-Policy. Tabs share it: one refreshes at a time (the Web Locks API, `src/auth/tab-lock.web.ts`), each reading the stored sign-in first, so none replays a token another rotated, and signing out in one signs out the rest. Signing out removes the sign-in; the theme and the Unreads setting stay.
- **Nothing is cached** between loads: the query cache lives in memory (`src/kolab/cache-store.web.ts`), so no message text stays in the browser once the tab closes.
- **One Kolab:** there is no **Change** on the sign-in screen. The page reaches the Kolab its build names, and its policy allows no other.
- **No push.** The open tab's stream shows what is new, and the tab's title counts what is unread, `(3) konnect` (`src/badge.web.ts`). Notification settings are still there, for the person's phones.
- **Dialogs and menus** are the app's own (`src/dialogs.web.tsx`); a message's menu opens from the **⋯** beside it. The tab bar is the app's own too (`app/[team]/(tabs)/_layout.web.tsx`), with Material Symbols for icons.
- **At a desk's width** (1,000 points or more, `src/desk.ts`), Home's list is a sidebar beside whatever is open, with DMs, Activity and You at its foot in the tab bar's place. Narrower, the phone's layout sits in a column in the middle.
- **A conversation's scrolling:** the list is inverted (flipped, each row flipped back), which a browser's wheel doesn't know; `src/inverted-wheel.web.ts` turns the wheel round, and FlashList's keeping of rows in place is off in a browser so a sent message stays on screen.
- **The keyboard:** with a keyboard and a mouse, Enter sends and Shift+Enter breaks the line; while names are offered, Enter or Tab takes the first and Escape puts them away.

| Target | What it does |
| --- | --- |
| `web-build` | `expo export --platform web` into `dist/web`, with `build.json`, the list of its hashed files. `-- --carry-from https://konnect.konjir.com` also keeps the hashed files of the build before (the one that host serves now, or the ones it kept, when it serves this same build), as the deploy does; what can't be fetched is left out with a warning. |
| `web-serve` | Serves `dist/web` on `http://localhost:8081` as CloudFront does: the same paths, the same Content-Security-Policy (`scripts/web-csp.mjs`, which a test holds equal to the Terraform module's). |
| `e2e-web` | Builds the export for `local-kolab` and runs the Playwright tests in `e2e-web/` against it in Chromium: sign in, send and receive, make a team, links that name a team (switching to it, a reload, the team menu, `?message=`), searching from Home and opening a result at its message, instructions and a note for one team alone that another team doesn't see, two tabs, sign out, with nothing refused by the policy. Needs `npx playwright install chromium`, and nothing else on `127.0.0.1:8081`. CI doesn't run it. |

To try it by hand: `local-kolab` in one terminal, then `APP_VARIANT=development KONNECT_URL=http://127.0.0.1:7432/mcp npx nx run @konjir/konnect-mobile:web-build` and `web-serve`, and open `http://localhost:8081`.

## Check

| Target | What it does |
| --- | --- |
| `typecheck` | Writes the typed routes (`scripts/typed-routes.mjs`), then `tsc` on the app and on `app.config.ts`. Cached. |
| `lint` | `expo lint` (eslint-config-expo), with no warnings allowed. Cached. |
| `test` | Jest with `jest-expo`. Cached. |
| `doctor` | `expo-doctor`. It accepts one failure on purpose: eas-cli is a pinned devDependency, which expo-doctor flags (`scripts/doctor.mjs`). |
| `deps-check` | `expo install --check`: every library at the version SDK 58 pins. |
| `fingerprint` | Each platform's native fingerprint, the runtime version an update must match (`scripts/fingerprint.mjs`). |
| `bundle-scan` | `expo export` for iOS and Android into `dist/bundle`, then a scan for anything that looks like a token or a secret (`scripts/bundle-scan.mjs`); then the web export into `dist/web`, scanned the same. |
| `e2e` | The Maestro flows in `.maestro/` against an installed build. Maestro is installed apart from npm, into `~/.maestro`, and needs Java 17 or later. |

The app type-checks and lints with its own TypeScript 6.0 (SDK 58's), not the repo's 7.0: typescript-eslint needs TypeScript's JS API, which 7.0 doesn't have, and `expo install --check` expects 6.0. So npm installs typescript-eslint beside a TypeScript 6 of its own, and `eslint.config.js` names its parser and resolver by path. The root `package.json` overrides `ts-api-utils`'s TypeScript for the same reason.

`.github/workflows/mobile.yml` runs `typecheck`, `lint`, `test`, `doctor`, `deps-check` and `bundle-scan` on every pull request that touches the app, its libraries or the dependencies. `ci.yml` also runs `typecheck`, `lint` and `test`, as it does for every affected project.

## Build and release (EAS)

| Target | What it runs |
| --- | --- |
| `build-dev` | `eas build --profile development`. The `development-simulator` profile builds for the iOS simulator. |
| `build-preview` | `eas build --profile preview` (internal distribution) |
| `build-production` | `eas build --profile production --auto-submit` |
| `submit` | `eas submit --profile production --latest`, run as `APP_VARIANT=production` |
| `update-preview`, `update-production` | `eas update --channel <channel>`, its message in `KONNECT_UPDATE_MESSAGE="…"` |
| `version` | `eas build:version:get` |
| `credentials` | `eas credentials` (interactive) |
| `credentials-production-ios`, `credentials-preview-ios`, `credentials-production-android`, `credentials-preview-android` | `eas credentials` for that app and platform, built as its `APP_VARIANT`. On iOS it signs in to Apple with the App Store Connect team key (`scripts/credentials.mjs`), whose `.p8` stays at `~/.config/konnect-mobile/AuthKey_<key id>.p8`, not the Apple ID sign-in that eas-cli 27.11.0 fails. Choose the same build profile when asked. |
| `eas-whoami` | `eas whoami` |
| `env-pull` | `eas env:pull`, with `-- --environment <env>` |

eas-cli is pinned as a devDependency (`eas.json` requires the same version) and run through `npx`, never installed globally. Each profile sets `APP_VARIANT` and has its own update channel. Builds run on the Node version production runs, which `mobile.yml` checks. Updates reach only builds with the same native fingerprint (`runtimeVersion: { policy: 'fingerprint' }`).

### Builds and releases on the free plan

The EAS project is `@icedlee337/konnect` (`EAS_PROJECT_ID` and `EAS_OWNER` in `app.config.ts`). Binaries are built with `eas build --local` on GitHub's runners, and an over-the-air update ships whenever the native code hasn't changed. The plan's "Distribution and builds" says why.

| Target | What it does |
| --- | --- |
| `native-check` | Each platform's native fingerprint for `--profile`, and whether a binary exists for it: a git tag `konnect-native/<profile>/<platform>/<fingerprint>`. |
| `native-verify` | Checks that a built `.ipa` or `.aab` embeds exactly this checkout's fingerprint, in the file expo-updates reads it from at launch: `EXUpdates.bundle/fingerprint` in the app bundle, or the asset `fingerprint` (`base/assets/fingerprint`). Expo.plist and the manifest hold only `file:fingerprint`. |
| `native-tag` | Records the binary just built, by pushing that tag. The release workflow runs `scripts/native.mjs tag` directly instead, with nothing installed, since that job can write to the repo. |
| `build-preview-local`, `build-production-local` | `eas build --local` for that profile, with `-- --platform ios\|android --output <file>`. |
| `build-dev-local`, `build-simulator-local` | A dev client, or one for the iOS simulator, built on this machine. |
| `submit-preview`, `submit-production` | `eas submit` of a local build, with `-- --platform … --path <file>`, run as that profile's `APP_VARIANT`: eas submit, unlike eas build, never applies a build profile's env, so `scripts/eas.mjs` refuses a submit whose `APP_VARIANT` isn't its profile's. |

`.github/workflows/mobile-release.yml` runs these targets:
- On each merge: the fingerprint, then a local build and submit only for a new fingerprint, then `update-preview`.

Production is `.github/workflows/release.yml`'s, which ships the server, the packages and the app together (*Releasing* in the root README). It builds and checks a production binary when the native fingerprint has none, in `app-preview` and sent nowhere; once the server is live, behind `app-stores` (approved by Claude or Lee), it submits that binary and publishes `update-production` for the phones whose binary still fits.

`.github/workflows/mobile-e2e.yml` runs the Maestro flows on a macOS runner when started by hand.

A local iOS build needs fastlane and CocoaPods, which GitHub's macOS runners have. On this Mac, `build-simulator-local` stopped at "Fastlane is not available", so for now dev and simulator builds here use the `ios` target.

### Release setup

What Lee does, in order, before the release workflows can ship anything. Until then they fail at the first step that needs it, and send nothing.

1. **Apple.** Enrol in the Apple Developer Program.
2. **App Store Connect.** Make two apps: `com.konjir.konnect` (konnect), and `com.konjir.konnect.preview` (konnect preview, for TestFlight internal testing only and never released). Each app's Apple ID is in `eas.json`'s `submit.production.ios.ascAppId` (6838005396) and `submit.preview.ios.ascAppId` (6838010869).
3. **iOS credentials.** Run `npx nx run @konjir/konnect-mobile:credentials-production-ios`, then `credentials-preview-ios`. Each is interactive, and signs in to Apple with Lee's App Store Connect team API key ("EAS", Admin), whose `.p8` is kept at `~/.config/konnect-mobile/AuthKey_V455KTM3J2.p8` (mode 600), outside the repo. eas-cli's Apple ID sign-in fails with eas-cli 27.11.0, so what only it can do is done on the web: the APNs key is made in the developer portal (Keys, Apple Push Notifications service, Sandbox & Production, Team Scoped) and uploaded on expo.dev (Credentials, iOS, each bundle ID, Push Key). The targets never keep an Apple ID password in the Keychain (`EXPO_NO_KEYCHAIN`). In each, set up:
   - a distribution certificate (one, shared: the preview run reuses production's) and that app's provisioning profile
   - the APNs key, for push (uploaded on expo.dev, as above; one team-scoped key serves both apps)
   - the App Store Connect API key, for `eas submit`: answer no to generating one, and give the same team key's path, Key ID and Issuer ID
4. **Google Play.**
   - A developer account, and the two apps `com.konjir.konnect` and `com.konjir.konnect.preview`.
   - Each app's first AAB must be uploaded by hand in Play Console; Google allows nothing else for a new app. Build it with `build-preview-local` or `build-production-local`.
   - Then a Google Cloud service account with release rights, its JSON key uploaded to EAS (`credentials-production-android` and `credentials-preview-android`, Google Service Account) rather than kept in the repo.
5. **Android push.** FCM v1 credentials, uploaded to EAS the same way.
6. **The Expo access token for CI.** On expo.dev (account settings, Access tokens), add a robot user `github-actions` with the Developer role, make it a token, and store that as the `EXPO_TOKEN` secret in both GitHub environments below (`gh secret set EXPO_TOKEN --env <environment> --repo konjir/kolab`, which asks for the value). A robot acts as itself rather than as Lee, and can be revoked alone.
7. **No update signing.** expo-updates code signing needs a paid EAS plan ("EAS Update code signing requires a subscription to the EAS Production or Enterprise plan"), and Lee chose the free one (2026-11-22). What that means:
   - Whoever can publish an update to the EAS project can run their own JavaScript in every installed app on that channel at its next launch, with no store review and no console step: Lee's Expo account, the `github-actions` robot's token, code merged to `main` (the preview Update job runs the repo's scripts with that token), or Expo itself. A build EAS submits with the App Store Connect key only reaches TestFlight, and still needs App Review to reach the store; an update doesn't.
   - That JavaScript has everything the app has, including each team's refresh token in the secure store, so it could take every user's Kolab sign-ins and act as them.
   - `EXPO_TOKEN` is the whole trust anchor, and `app-stores`'s required reviewer doesn't guard updates: the same token is in `app-preview`, which has no reviewer.
   - So: two-factor authentication on Lee's Expo account; a separate robot token for each environment, so either can be revoked alone; and a token rotated the moment it may have been seen.

   To publish an update by hand, set `APP_VARIANT` to the channel's variant and its message in `KONNECT_UPDATE_MESSAGE`; `scripts/eas.mjs` refuses a mismatched variant.
8. **GitHub environments:**
   - `app-preview`, limited to the `main` branch, holding `EXPO_TOKEN`.
   - `app-stores`, limited to the `main` branch, with Lee as its required reviewer, holding the same.
   - Not on either environment, but on the repository (Settings, Secrets and variables, Actions, Variables): the variable `KONNECT_ANDROID`, set to `on` once Google Play's apps, the Android upload keystore and the FCM key exist (steps 4 and 5). The production matrix is decided before a job's environment is attached, so only a repository variable counts. Until then `mobile-release.yml` and `release.yml` ship iOS alone (Lee, 2026-11-22).
9. **No tag ruleset.** GitHub doesn't let a repository ruleset exempt GitHub Actions in this organization ("Actor GitHub Actions integration must be part of the ruleset source or owner organization"), and `native.mjs tag` must create and move `konnect-native/*` tags, so they aren't restricted beyond write access, which only Lee has. A forged tag can only make the release workflow skip a native build, which leaves an update for a runtime no binary has, reaching no one: it can't put anything on a phone.
10. **The sign-in link.** Production signs in through `https://www.konjir.com/konnect/app/oauth` and preview through `https://www.konjir.com/konnect/app/preview/oauth`, each a Universal Link and an App Link for its own app alone (`src/auth/app-links.ts`), so both need iOS 17.4 or later: the app's deployment target is 17.4 (expo-build-properties). On iOS each declares the associated domains `applinks:www.konjir.com` and `webcredentials:www.konjir.com`, which an auth session's https callback needs. Only the development build uses its private scheme, which Kolab takes only with `KONJIR_APP_DEV_SCHEMES=on`, as local-kolab starts it. www.konjir.com must serve two files naming the app:
    - an `apple-app-site-association` with Lee's Apple Team ID, giving `com.konjir.konnect` and `com.konjir.konnect.preview` each its own path, and listing both under `webcredentials`
    - an `assetlinks.json` with the Play app signing certificate's SHA-256

    Both values come from steps 1 and 4.
11. **Kolab's push.** A separate Expo access token, a second robot user's (`kolab-push`, Developer role), which Kolab uses to send pushes through Expo, stored as the SecureString SSM parameter `/konjir/konjir-test/expo-access-token` (Terraform output `expo_access_token_parameter`), which Kolab reads as `KONJIR_EXPO_ACCESS_TOKEN`; `KONJIR_PUSH_PREVIEW=off` keeps message words out of every push. It is a different token from step 6. Once Kolab has it, turn on "Enhanced security for push notifications" (Access tokens, Additional settings), so Expo sends a push only with this account's token; turned on before, it would refuse Kolab's pushes.

**What the phone keeps.** The sign-in is in the secure store, on this device only. Kolab's answers are kept for up to 7 days in expo-sqlite, so the app opens offline: messages, channels and members, one cache per person. That cache is cleared when the person signs out or Kolab ends the sign-in.

After the first build from CI, check expo.dev's usage page to see whether local builds count against the free plan's 15 + 15 builds a month.
