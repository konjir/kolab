# konnect as a PWA, three SvelteKit apps, and Kolab self-hosted from one image

## Removing Kolab (Lee, 2026-12-13)

Lee's decision: Kolab, the product (its document model, its `kolab` CLI, its web interface), leaves this repository; a fresh Kolab is to be built elsewhere later. konnect stays, functionally as it is, with no Kolab dependency. Konjir is the company, konnect the product. Settled with it:

- **One host.** konnect's server, app, sign-in, `/mcp`, `/api`, push and `/healthz` all on `konnect.<domain>`; the two-host machinery (`KONJIR_KONNECT_HOST`, the paired hosts, cross-origin CORS for konnect, the `konjir-kolab`/`konjir-konnect` meta links, the cookie's cross-host handling) goes.
- **The `kolab` CLI is deleted.** Running the server moves to the server's own entry point; the admin verbs move into the `konnect` CLI as `konnect admin …`.
- **Kolab's tables are dropped by a migration, with no snapshot** (Lee's explicit choice for this one release, overriding the snapshot rule).
- **konnect's team, called a "kolab" in the data model, is renamed "team"** in the code, the tools and the schema (a renaming migration). Old tool and argument names stay accepted as aliases for published konnects and running agents.

Inventory, from the code (each decided by what konnect uses, not by name):

| Goes (Kolab's) | Stays (konnect's), renamed where it said kolab |
| --- | --- |
| `apps/web`, `apps/browser/kolab`, `apps/cli` (but `serve` and the admin verbs) | `apps/konnect`, `apps/browser/konnect`, `apps/browser/www`, `apps/channel-bridge` (konnect's), `apps/server` |
| Engine: nodes, versions, elements, deltas, links, marks, the cascade and rebases, questions about documents, case files and rulings, review requests, work packages and evidence, repositories, jobs and the runner, the autonomy policy, playbooks, import, docs, lineage, views | Engine: accounts, organizations, teams (was `kolab`) and grants, sessions and OAuth sign-in, admins and the audit log, archiving and erasing, deleting an account, messages, channels, agent config (profiles, memory, schedules), agents' questions, hosts, leases, push (Expo and web), the outbox (push jobs) |
| Server: Kolab's tools (`konjir_create_node` … `konjir_list_jobs`, the doc tools, `konjir_admin_apply_ruling`), the web API under `/api` but `/api/session`, the web event stream, Kolab's instructions | Server: konnect's tools, `/api/session`, OAuth, `/mcp`, `/healthz`, push |
| Tables: `node`, `node_name`, `version`, `element`, `delta`, `edge`, `invalidation`, `invalidation_cause`, `query`, `case_file`, `position`, `ruling`, `precedent`, `review_request`, `link_removal`, `evidence`, `repository`, `work_package`, `work_package_moved`, `work_event`, `job`, `kolab_policy`, `kolab_invite` (invite links, made only on Kolab's web page), the `doc*` tables; the outbox's cascade and rebase jobs | Tables renamed: `kolab` → `team`, `kolab_*` → `team_*`, `kolab_id` → `team_id`; the organizations' teams (`team`, `team_member`) → `org_team`, `org_team_member` |
| Workflows `cli.yml`, `release-cli.yml`; the release's kolab step; `docs/verbs.md`, `docs/demo.md`, `docs/rebase-storms.md` | `deploy.yml`, `release.yml`, `konnect*.yml`; deploy, release and recovery docs |


Lee, 2026-12-12. Konjir's browser code becomes three SvelteKit apps that share code: konnect, a progressive web app with web push; Kolab's web interface; and the marketing site. Each has its own subdomain (Lee): www for the site, with a path for each product (`/konnect/`, `/kolab/`), `konnect` for konnect and `kolab` for Kolab. Kolab's server serves the last two, telling them apart by host. Kolab ships as a Docker image and as a one-click CloudFormation stack that a third-party organization deploys into its own AWS account, and Konjir's own production runs on that same stack. The native app (iOS, and Android, never shipped) and both React web apps go, and so does the marketing site's hand-rolled build.

| App | Path | Replaces | Served |
| --- | --- | --- | --- |
| konnect | `apps/browser/konnect` | `apps/konnect-mobile` (the Expo app: native and konnect.konjir.com) | by Kolab's server, at `konnect.<domain>`; a PWA |
| Kolab | `apps/browser/kolab` | `apps/web` (React) | by Kolab's server, at `kolab.<domain>`, beside `/mcp`, `/api` and `/oauth` |
| www | `apps/browser/www` | `site/` and `deploy/site/`'s build | as static files at `www.konjir.com`, as now; Konjir's only, not self-hosted |

Decided:

- **Sign-in stays GitHub (and Apple).** An enterprise has its own GitHub organization, which is enough for now. No OIDC, SAML or SCIM in this plan.
- **No native apps.** konnect's PWA is the app on phones and, installed from the browser, on desktops. Desktop shells (Tauri) are not planned.
- **Svelte 5 + SvelteKit 3.** Not Solid: Solid 2.0 (2026-11-17) changes the reactive model in every component, much of it silently, and its libraries were not all ready. Not Leptos or another Rust UI: no faster in a browser, a larger download, and nothing shared with Kolab's TypeScript server and `libs/types`. SvelteKit 3 (2026-10-01) changes the framework's edges, mostly server features these apps don't use, and the build catches most of it (*Working against drift*).
- **Three apps that share code** (Lee), not one: each is built, tested and deployed alone, and what they have in common lives in shared libraries (*Shared code*).
- **Self-hosting means a customer's own AWS, first** (Lee): a CloudFormation template, written in CDK (TypeScript) and published with every release, behind a "Launch Stack" link. The customer fills in a form in the AWS console and needs no tools of their own. Docker Compose stays as the way to try Kolab, or to run it off AWS.
- **Konjir runs what customers run** (Lee): kolab.konjir.com moves from today's EC2, Caddy and SSM install onto the same stack, so every release is proven in Konjir's production before a customer updates to it.
- **Effort is not a constraint.** The choices are for the long term.

## Working against drift

SvelteKit 3, Solid 2 and some library versions here are newer than what agents writing this know well. So:

- The references are the current docs, not memory: SvelteKit 3's migration guide (`documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md` in `sveltejs/kit`), its service-worker docs (`$service-worker` is gone, in favour of `$app/manifest`), and Svelte's own LLM docs.
- Things to avoid: `$lib` (now `#lib`), `$app/stores` (now `$app/state`), `base` from `$app/paths`, `goto`'s `noScroll`/`keepFocus` (now `reset`), Svelte 4 syntax (`$:`, `export let`, `on:click`, stores where runes belong).
- `svelte-check` runs in CI with errors failing it, beside `tsc`, so a stale import or option can't land.
- Fallback: SvelteKit 2 (2.70, still maintained) if the prototype hits something 3's docs don't cover.

## Shared code

- **Workspaces:** the root `package.json`'s `workspaces` adds `apps/browser/*` and `libs/browser/*` (`apps/*` doesn't reach a level down). Each app and library is an Nx project with `build`, `typecheck` (`svelte-check`), `test` (Vitest) and `lint`, so `npm test` and the rest cover them.
- **Libraries, under `libs/browser/`:**
  - `ui`: Svelte components, the palettes (Daybreak, Predawn) and type from `libs/brand`, the theme switch, the header, buttons and dialogs. All three apps use it, so konnect, Kolab and the site look like one product.
  - `kolab-client`: talking to Kolab from a browser: the `/mcp` client, sign-in and the session, the live stream, TanStack Query's setup with its keys and persistence, and the refusals' wording. konnect and Kolab use it.
  - Others as code turns out to be shared, rather than ahead of it.
- **Libraries ship as source:** a Svelte library's `package.json` exports its `.svelte` and `.ts` files with the `svelte` condition, and each app's Vite build compiles them, so there's no library build step and no stale copy.
- **What stays where it is:** `libs/types` (shared with the server, as now) and `libs/brand`. Plain TypeScript from konnect's Expo app (`src/kolab/thread.ts`, `search.ts`, `agent-config.ts`, `src/routes.ts`) moves into the app or library that uses it, with its tests.
- **Rule:** an app never imports from another app; what two apps need goes into a library.

## 0. Prototype (first)

A throwaway branch with the three apps' skeletons and the two libraries, proving each piece before anything is ported. Each item passes or the plan changes:

1. **Layout and tooling:** the workspaces, Nx projects, Vite 8, `svelte-check` and Kit's types under the repo's TypeScript 7.0 (Kit 3 needs 6 or later), Vitest, Playwright and lint; a component in `libs/browser/ui` used by all three apps, edited once and seen in each.
2. **Routing:** konnect's `/<team>/…` addresses as today's, including a conversation opened at a message (`?message=`), with Kit 3's `goto` and links. Check the runtime changes: a link to the current URL reloads its data, `goto` rejects URLs outside the app, and deployments are detected on tab focus.
3. **Two apps, two hosts, one server:** a local Kolab serving konnect at `konnect.localhost` and Kolab at `kolab.localhost` (browsers resolve `*.localhost` to this machine), each at its root, chosen by the request's host, with links between them working.
4. **Data:** TanStack Query 6 for Svelte, with persistence to IndexedDB, against a local Kolab's `/mcp`, with live updates from the server's stream, all through `libs/browser/kolab-client`.
5. **The message list:** TanStack Virtual (`@tanstack/svelte-virtual`), anchored to the newest message, opened at a message (`around`) and paging both ways, keeping its place as pages arrive: the work FlashList did in the Expo app. If TanStack Virtual can't do this well, write our own list: it's the screen that matters most.
6. **Service worker and install:** konnect's manifest and service worker through Kit 3's new setup (check `@vite-pwa/sveltekit` against Kit 3, or write the worker directly), installable on Chrome (Android, desktop), Edge, and Safari (iOS Home Screen, macOS Dock). Its scope is konnect's whole origin, which holds nothing else, so it shares that with no other app.
7. **Web push:** a subscription from konnect, a VAPID-signed push from a local Kolab, shown by the worker, on Android Chrome, desktop Chrome and Firefox, macOS Safari, and an iPhone with konnect on its Home Screen (iOS 16.4 or later). A tap opens the conversation at the message.
8. **Sign-in:** konnect calls `kolab.<domain>/mcp` from another origin, as konnect.konjir.com does today. Decide between today's OAuth with a token in browser storage (`secure-kv.web.ts`) and a session cookie (`HttpOnly`, `SameSite=Strict`) on Kolab's host, which konnect's requests carry because the two hosts are one site; the cookie keeps the token out of reach of script and signs someone in to both apps at once. Prefer the cookie only if it works in konnect installed on an iPhone's Home Screen: an installed web app there keeps its own cookies apart from Safari's, and a sign-in that leaves konnect's origin may land its cookie in the wrong place. Test that first.
9. **The site:** www prerendered in full (`adapter-static`, every page prerendered, no JavaScript a page doesn't need), from the Markdown sources as today, with the same addresses, sitemap, Open Graph images and fonts.

**Where it stands (2026-12-12, PR #256, a draft that is not to be merged while konnect.konjir.com's users are on the Expo build).** Items 1 to 9 pass: konnect's e2e (Playwright, a local Kolab), including push through Google's FCM in Chrome and through a mock push service, and www's e2e. Not yet tried: Safari and Firefox push, and an iPhone's Home Screen (item 8's cookie question there is still open). Three decisions of Lee's (2026-12-12), now built:

- **One sign-in across a person's teams.** The web session is the person's. A request names the team it works in with the `konjir-kolab` header, and Kolab gives it a session of its own there (migration 0068, `session.team_of`), checked as a switch of team is checked and ended with the sign-in. A team the person isn't in is refused (403), and they stay signed in. Bearer tokens (the CLI, agents, installed phones) ignore the header. konnect's `/<team>/…` screens each work in their own team, with one cookie and one cache for the person.
- **Push while konnect is open.** Kolab pushes a person's browsers even while they have the team open (their phones still aren't pushed then), and konnect's worker shows nothing when a konnect window in front is on that conversation. The page clears the app badge when konnect opens, and lowers it as the person's unread drops.
- **A small client in place of the MCP SDK.** `libs/browser/kolab-client`'s `mcp.ts` speaks `/mcp` over `fetch`: requests, `subscriptions/listen` over SSE, and reconnecting with backoff. konnect's JavaScript went from 533 to 229 kB (157 to 78 kB gzipped), and Kolab's app from 416 to 112 kB (121 to 42 kB).

## 1. Serving konnect and Kolab from Kolab's server

One server and one image serve both apps, so their versions can never drift apart, and a self-hosted Kolab is still one thing to run:

- **Hosts:** `KONJIR_PUBLIC_HOST` names Kolab's (`kolab.<domain>`, as now) and a new `KONJIR_KONNECT_HOST` names konnect's (`konnect.<domain>`). The server picks the app by the request's host. On Kolab's host, `/mcp`, `/api`, `/oauth`, `/healthz` and `/.well-known` stay the server's, and everything else is Kolab's app; on konnect's host, everything is konnect, and nothing of the server's is answered there.
- **konnect at `konnect.<domain>`:** its routes as today (`/<team>/…`), so every konnect.konjir.com link keeps working at the same address. Its root addresses (`KONNECT_ROOT_ADDRESSES`) stay as they are: no server path shares its origin.
- **Kolab at `kolab.<domain>`:** the access, people, organizations and invitations pages, at the root, its routes in the path now rather than the fragment. Its routes keep clear of the server's paths.
- **Serving:** `apps/server/src/web/static.ts` serves each build on its host: files by content hash cached for a year, `index.html` never cached, each app's fallback for its own pages. konnect's worker and manifest are served uncached. Same security headers as today.
- **CORS:** konnect calls Kolab's `/mcp` from its own origin, as it does today, so the server keeps allowing it (`appCors`), with konnect's origin taken from `KONJIR_KONNECT_HOST` rather than a fixed list.
- **konnect.konjir.com** moves from its S3 and CloudFront site (the `konnect-web` module) to Kolab's server: its DNS points at the server, and nothing redirects.

## 2. Port konnect and Kolab's web interface

Feature parity with both, screen by screen:

- konnect: Home and "Jump to…", conversations (channels, DMs, agents' DMs) with the `around` reading, search, activity, notifications settings, agents and their profiles, instructions and memory with per-team layers, invitations, account deletion, the unread count in the title.
- Kolab: everything in `apps/web` today.
- Tests: the unit tests of each moved module, component tests for each screen, and Playwright end-to-end against a local Kolab, covering what `e2e-web` and `apps/web`'s Playwright tests cover now.

## 3. The marketing site

- `apps/browser/www` builds www.konjir.com, with the org page at `/` and a section for each product, `/konnect/` and `/kolab/`, as the site has now, each linking to its app's subdomain. It builds from the same sources (`site/src/`'s Markdown and pages move into it), with `libs/browser/ui`'s header, palettes and theme switch, so the site and the apps share their look.
- The build output is no longer committed: CI builds the site, and the `site` module publishes what it built, as it publishes `site/` today (Konjir's CDK stack, once part 6 moves it). `konjir.com` still redirects to `www`.
- Pages for the native app go: `/konnect/app/oauth/` (the phone app's sign-in landing) and the App Store links; the privacy policy stays, updated.
- It is not part of Kolab: not in the release zip (`.gitattributes`' `export-ignore` moves from `/site` to `/apps/browser/www`), not in the Docker image, and a change to it alone doesn't reinstall Kolab.

## 4. Web push

- **Server:** a migration adds web push subscriptions beside `push_device` (0058): endpoint, keys, the account and session, when it was made and last used. A sender beside the Expo one in `apps/server/src/push.ts`, through the same outbox, backoff and settings (`KONJIR_PUSH_PREVIEW` included), payloads encrypted to the subscription (RFC 8291). A `410 Gone` or `404` from the push service removes the subscription, as `DeviceNotRegistered` does a device now.
- **VAPID keys:** made on first start and kept in the database unless `KONJIR_VAPID_PUBLIC_KEY` and `KONJIR_VAPID_PRIVATE_KEY` are set, so a self-hosted Kolab needs no setup for push. Rotating them drops every subscription, and konnect subscribes again on its next open.
- **konnect:** the Notifications screen offers push where the browser can have it, says on an iPhone that it needs konnect on the Home Screen first, and shows how; the worker shows a notification and opens the conversation at the message on a tap; the app badge (Badging API) carries the unread count where supported.
- **Networks:** the server reaches the push services over HTTPS (`fcm.googleapis.com`, Mozilla's `push.services.mozilla.com`, `web.push.apple.com`). The self-hosting docs say so, for networks that allow outbound traffic by name.

## 5. Kolab in a customer's AWS

### The image

- `public.ecr.aws/konjir/kolab:<version>` (ECR Public, so AWS pulls it without rate limits) and the same at `ghcr.io/konjir/kolab`, for amd64 and arm64, built and pushed by `release.yml` from the release's commit, signed and with build provenance attested (as the CLI's files are).
- It holds the server, konnect's and Kolab's builds (not www) and the `kolab` CLI, runs as a non-root user, listens on one port, applies migrations at start and answers a health check (`/healthz`). Every setting is a `KONJIR_*` environment variable, as now.
- The server keeps nothing on local disk: its data is all in Postgres (production's EBS volume holds only the PGlite database from before RDS), so it runs as a stateless container.
- **The first admin:** `KONJIR_INITIAL_ADMIN=<GitHub username>` makes that person admin when they first sign in, so no one needs the admin token or a CLI call to start. The admin token stays as the break-glass way in.

### The stack

A CDK app in TypeScript, `deploy/aws` (an Nx project, with tests), synthesized to one CloudFormation template:

- **Compute:** the image on ECS Fargate, one task (*More than one task* below), logs to CloudWatch Logs.
- **Database:** RDS for PostgreSQL 18, encrypted, deletion protection on, automated backups (7 days by default), the master password managed by RDS in Secrets Manager, a snapshot kept when the stack is deleted or the database replaced (`DeletionPolicy` and `UpdateReplacePolicy: Snapshot`), reachable only from the task.
- **In front:** an Application Load Balancer with one ACM certificate for both hosts (`kolab.<domain>` and `konnect.<domain>`), both sent to the task, HTTPS only (HTTP redirects), its idle timeout long enough for `/mcp`'s live streams, health checks on `/healthz`. Internet-facing by default, or internal for a Kolab only reachable on the company's network.
- **Network:** a new VPC (public subnets for the load balancer and the task, with no NAT gateway to pay for, the task reachable only from the load balancer), or the customer's own VPC and subnets, which many enterprises require.
- **Secrets:** the GitHub OAuth app's secret and the admin token in Secrets Manager, read by the task at start. VAPID keys live in the database (part 4).
- **Alarms:** CloudWatch alarms for what production's `monitoring` module watches today (the health check, errors in the logs, the database's storage and CPU), to an SNS topic emailing an address given.
- **Parameters, the form the customer fills in:** the domain, with Kolab's and konnect's hosts (`kolab.` and `konnect.` under it by default, either changeable); a Route 53 hosted zone (optional: without one, the stack outputs the DNS records to add for the certificate and the two hosts); the GitHub OAuth app's id and secret; the first admin's GitHub username; the alarm email; sizes (task CPU and memory, database class and storage, Multi-AZ); new VPC or existing; internet-facing or internal; the image (to pull from the customer's own ECR copy instead).
- **Self-contained:** the template needs no CDK bootstrap and no assets in the customer's account. Nothing in it depends on Konjir's account at runtime, except the image's registry, which the customer can replace.

### Where it stands (2026-12-12, branch `konnect-pwa-aws`)

- The image is `deploy/image` (Dockerfile, its entry, and `smoke.sh`, which runs it beside Postgres 18 and checks it as the stack runs it), and `KONJIR_INITIAL_ADMIN`, `KONJIR_TRUST_PROXY`, `KONJIR_PORT` and `KONJIR_LISTEN_HOST` are `kolab serve`'s. release.yml's `image` job builds and pushes it to both registries, but is off until they exist (the job's comment says what to make).
- The stack is `deploy/aws` (an Nx project, `@konjir/aws`), its template `dist/kolab.template.json`, tested with CDK's assertions and AWS's offline validator. `deploy/aws/README.md` has the first install's exact steps (the GitHub OAuth app, the hosted zone, `deploy/aws/scripts/deploy-branch.sh`, the first sign-in), the parameters, and the costs at the default sizes (about $60 to $70 a month).
- Still to do here: publishing the template and the Launch Stack link, the release's fresh-stack and update tests, Compose, and reading the database's password again after RDS rotates it (today the task restarts).

### Publishing it

- Every release publishes the template to a public S3 bucket of Konjir's, at `kolab/<version>/kolab.template.json` and `kolab/latest/…`, and the release notes and the self-hosting page carry the "Launch Stack" link: `https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate?templateURL=<the template's URL>&stackName=kolab`.
- **Updating:** the customer updates the stack with the new version's template. CloudFormation shows the change set first, the customer's own plan to read. A release with a migration says so in its notes, and the docs say to take a snapshot first, since an earlier release refuses a newer database.
- **Tested before it ships:** each release creates the template as a fresh stack in a Konjir test account, waits for `/healthz` and a stub sign-in, updates a stack made from the previous release's template to the new one, then deletes both. The release doesn't ship unless both pass.
- **Later, if asked for:** an AWS Marketplace listing, and Service Catalog or StackSets guidance for organizations that deploy through them.

### More than one task

Before raising the task count above one, find out whether the server is safe as several (migrations under a lock, live events between processes through Postgres's notifications). Until then, the stack runs one task, and a deployment stops the old task before starting the new, so two releases never share a database (a short gap in service, as a restart is today). Settle whether an old release keeps working against a migrated database; if it does, deployments can overlap.

### Docker Compose

A `compose.yaml` with Kolab, the official `postgres:18` image (a named volume) and Caddy for TLS on both hosts, and an `.env.example`: a GitHub OAuth app's id and secret, the two hosts and a database password. `docker compose up -d` is the whole start. It's for trying Kolab and for running it off AWS; the docs say the AWS stack is the supported way for production.

### Docs

The self-hosting page (in `apps/browser/www`) is rewritten: the "Launch Stack" button first, with making the GitHub OAuth app, the form's fields, DNS and the first sign-in; then updating, backups and restoring, costs (a rough monthly figure for the default sizes), internal-only Kolabs, and the outbound access push needs; then Compose. A Helm chart comes later, if asked for.

## 6. Konjir's production on the same stack

- **Konjir's stack:** kolab.konjir.com and konnect.konjir.com are an instance of the template, deployed from `deploy/aws` with Konjir's parameters. What only Konjir has (www.konjir.com's bucket and distribution, the hosted zones, the template bucket, the test account's role) is a second CDK stack in the same app, so the repository has one infrastructure tool. Terraform (`deploy/terraform`) is retired once nothing is left in it.
- **Releasing:** `release.yml` and `tools/release.mjs` keep their shape. `plan` creates a CloudFormation change set for each stack and prints it, in place of `terraform plan`; `ship` executes them. The `production` environment's approvals and the rules for snapshots and recoveries (D107) stay as they are.
- **CI's access:** the deploy role's policies are rewritten for CloudFormation and the stack's resources, with the same care as today's (permissions boundaries, only Konjir's resources by tag). Applying them stays Lee's, from his machine, as `github-oidc`'s applies are now.
- **Cutover**, in a window announced to users:
  1. Deploy the new stack beside the old, its database restored from a fresh snapshot of today's, on a temporary name, and test it there.
  2. Stop writes on the old (stop Kolab), take a final snapshot, restore it into the new stack's database, start the new task, and point kolab.konjir.com at the new load balancer. konnect.konjir.com moves to it at the switch to the new apps (*Order*), if that comes first, or here.
  3. Keep the old stack, stopped, for a week as the way back; then destroy it with `terraform destroy`, its final snapshots kept.
  
  The phone app, the CLI and every browser see only a restart: the address, the database and the sessions carry over.
- **Recovery:** `docs/recovery.md` and the recovery drill are rewritten for the stack: restoring the database to a point in time as a new instance and pointing the stack at it, with the same rule that no deploy is approved during a recovery.
- **Docs:** the README's *Deploying to AWS*, *Deploying from CI* and *Releasing*, and `CLAUDE.md`'s rules, which name Terraform, are updated.

## 7. Retire the native app and the old web code

In order, so no one is stranded:

1. **Ship konnect's PWA and Kolab's app** (parts 1, 2 and 4), konnect.konjir.com served by Kolab's server. The native app keeps working meanwhile: the server keeps its OAuth redirect schemes, its Expo push and its `/mcp` behaviour.
2. **Tell iPhone users,** through one last over-the-air update of the native app: a banner on Home that the app is moving to the web, with the address and how to add it to the Home Screen, and the date the app stops.
3. **After that date** (Lee's to set):
   - Remove the app from sale in App Store Connect (Lee), and delete the TestFlight builds.
   - Remove `apps/konnect-mobile`, `apps/web`, `site/` and `deploy/site/`'s build.
   - Remove workflows `mobile.yml`, `mobile-e2e.yml`, `mobile-release.yml`, and from `release.yml` the fingerprint job, the app's build, "Update the app", the guard on `expo.install.exclude`, and the `app-stores` environment (and delete it in the repo's settings).
   - Remove the server's Expo push sender, `push_device` and its rows (a migration), `KONJIR_EXPO_ACCESS_TOKEN` and its SSM parameter, the app's OAuth redirect schemes (`KONJIR_APP_DEV_SCHEMES`, `appRedirects`), and the `konnect-web` Terraform module (its bucket and distribution).
   - Close the EAS project and the Expo account's push credentials.
   - Update the README, `CLAUDE.md`'s release rules (no `app-stores` approvals), `docs/plans/konnect-mobile.md` and `konnect-web.md` (marked superseded).
4. `@konjir/konnect`, the CLI, is not affected.

On the prototype branch (`pwa-prototype`), `apps/konnect-mobile`, its workflows, its parts of the release and its web build (`deploy.yml`'s job and the `konnect-web` Terraform module) were deleted on Lee's decision of 2026-12-12, ahead of the farewell update, because the app's `expo lint` (typescript-eslint) was all that kept the repository off TypeScript 7.1. On main the farewell update (7.2) must come first, and konnect.konjir.com must be served by Kolab's server (part 1) before the module goes, so its address is repointed rather than destroyed.

## Order of pull requests

1. The prototype (0), reported on, not merged.
2. The workspace layout, `libs/browser/ui` and `libs/browser/kolab-client`, and the three apps' skeletons with tooling, sign-in and routing. konnect and Kolab are served by the server behind a setting until parity.
3. The site (3): it's the smallest app, and it settles `ui`'s components. Published.
4. The port (2), in several pull requests by area.
5. Web push (4).
6. Switch: the server serves both new apps on their hosts, and konnect.konjir.com's DNS points at Kolab's server. Released.
7. The image and `KONJIR_INITIAL_ADMIN` (5), published by the release.
8. `deploy/aws`: the stack, its tests, the test account and the release's fresh-stack and update tests (5).
9. Konjir's production on the stack (6): the second stack, the change-set release, CI's new policies (Lee applies them), then the cutover.
10. Publishing the template and the "Launch Stack" link, Compose, and the self-hosting docs (5). Released.
11. The native app's farewell update (7.2). Released.
12. After the date, the removals (7.3), in one release; Terraform's removal once the cutover's week is over.
