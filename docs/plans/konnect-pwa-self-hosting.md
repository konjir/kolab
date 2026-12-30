# konnect as a PWA, two SvelteKit apps, and konnect self-hosted from one image

## Removing Kolab (Lee, 2026-12-13)

Lee's decision: Kolab, the product (its document model, its `kolab` CLI, its web interface), leaves this repository; a fresh Kolab is to be built elsewhere later. konnect stays, functionally as it is, with no Kolab dependency. Konjir is the company, konnect the product. Settled with it:

- **One host.** konnect's server, app, sign-in, `/mcp`, `/api`, push and `/healthz` all on `konnect.<domain>` (`KONJIR_PUBLIC_HOST`); the two-host machinery (`KONJIR_KONNECT_HOST`, the paired hosts, cross-origin CORS for konnect, the `konjir-kolab`/`konjir-konnect` meta links, the cookie's cross-host handling) goes. (`KONJIR_LEGACY_HOSTS`, which kept production's `kolab.konjir.com` answering installed konnect CLIs, was removed on 2026-12-29, after production was deleted: a server answers on its public host alone.)
- **The `kolab` CLI is deleted.** Running the server moves to the server's own entry point, `konnect-server` (`apps/server/src/main.ts`; `bin/konnect-server` from a checkout, `node apps/server/dist/main.js` in a release and the image); the admin verbs move into the `konnect` CLI as `konnect admin [<verb> [key=value…]]`.
- **Kolab's tables are dropped by a migration, with no snapshot** (Lee's explicit choice for this one release, overriding the snapshot rule of `CLAUDE.md` and the README's *Releasing*: the release that carries it is shipped without `--snapshot`'s database snapshot of Kolab's data).
- **konnect's team, called a "kolab" in the data model, is renamed "team"** in the code, the tools and the schema (a renaming migration). Old tool and argument names stay accepted as aliases for published konnects and running agents: `konjir_leave_kolab`, `konjir_archive_kolab` and `konjir_erase_kolab` for `konjir_leave_team`, `konjir_archive_team` and `konjir_erase_team`; `admin_add_kolab` and `admin_list_kolabs` for `admin_add_team` and `admin_list_teams`; an argument `kolab` for `team`. The organizations' teams become org teams (`admin_add_org_team`).
- **The layer and role choice** (product or engineer, functional or technical) is gone from sign-in, and then everywhere (Lee, 2026-12-13: "yes, remove the role and the layers"): a session has no role and a Write grant no layers. konnect's team roles (owner, admin, member), organizations' roles, the access levels and agents' permissions stay, and so do an agent's instruction layers (its base and each team's, `agent-config.ts`), which are konnect's own.

What was done (2026-12-13, branch `konnect-pwa`):

- Deleted: `apps/cli`, `apps/web`, `apps/browser/kolab`, `deploy/demo`; Kolab's engine and server code (nodes, specs and bindings, versions, reviews, questions about documents, marks, case files and rulings, the autonomy policy, work packages and evidence, repositories, import, jobs and the runner, docs, playbooks, invite links); the workflows `cli.yml` and `release-cli.yml` and the release's kolab step; `docs/verbs.md`, `docs/demo.md`, `docs/rebase-storms.md`, `docs/plans/kolab-rethink.md`, `docs/plans/konnect-kolab-separation.md` and `docs/plans/rebrand-and-site.md`; the site's `/kolab/` pages (and `/hands-on` is no longer redirected).
- The server runs as `konnect-server`, with `--port`, `--listen-host`, `--data`, `--database-url`, `--admin-token T|off`, `--public-host`, `--no-migrate`, `--no-worker`, `--quiet`, `--version` and `--help`; its settings stay `KONJIR_*` variables, and packages stay `@konjir/*`.
- Production's Terraform serves konnect on one host: the module `konnect` (`module.konnect.aws_instance.konnect`), its domain `konnect.konjir.com`, `legacy_domain_names = ["kolab.konjir.com"]`; konnect's old CloudFront site (`konnect-web`) and the CLI's npm spec parameter are destroyed. The GitHub OAuth app's callback is `https://konnect.konjir.com/oauth/callback/github`. The release that moves it replaces the instance (`--allow-replacement`), and people sign in again.
- The image is `konnect` (`public.ecr.aws/m9v6l3f8/konnect`, `deploy/image`), the CDK stack `konnect` (`deploy/aws`: `KonnectStack`, `bin/konnect.ts`, `dist/konnect.template.json`, one `KonnectHost` parameter). `deploy/tests` is a new Nx project holding the deploy scripts' tests.
- The README, `CLAUDE.md` and the docs describe konnect alone.
- Migrations (no snapshot first, Lee's choice above; neither can be undone, and a server from before 0070 refuses the renamed database):
  - **0069** (`0069_drop_kolab.sql`) drops Kolab's 30 tables: `node`, `node_name`, `version`, `element`, `delta`, `edge`, `query`, `invalidation`, `invalidation_cause`, `link_removal`, `case_file`, `position`, `ruling`, `precedent`, `review_request`, `repository`, `work_package`, `work_package_moved`, `work_event`, `evidence`, `job`, `doc`, `doc_version`, `doc_statement`, `doc_statement_rev`, `doc_link`, `doc_mark`, `doc_link_removal`, `kolab_policy` and `kolab_invite`, with the 40 functions only they used. The outbox keeps push jobs alone (its other jobs and `version_id` go), `kolab.work_lease_s` goes, and `rate_event` keeps messages alone. Audit rows stay as written.
  - **0070** (`0070_team_rename.sql`) renames: first the organizations' `team` and `team_member` to `org_team` and `org_team_member` (and `team_id` to `org_team_id`); then `kolab` to `team`, and `kolab_chat`, `kolab_chat_agent`, `kolab_grant`, `kolab_host`, `kolab_host_request`, `kolab_invitation` and `kolab_lease` to `team_*`; every `kolab_id` column to `team_id`, `oauth_code.kolab` and `oauth_setup.kolab` to `team`, `oauth_setup.kolab_made` to `team_made`; every constraint, index, trigger and function named `kolab` (`kj_kolab_*` to `kj_team_*`, `kj_session_kolab` to `kj_session_team`, the functions taking `p_kolab` remade with `p_team`). The system actor becomes `system` (its rows rewritten), and the archive and audit logs' `kolab` target and `kolab.erased` action become `team` and `team.erased`.
  - **0071** (`0071_drop_role_and_layers.sql`) drops the role and the layers: `session.active_role`, `oauth_code.role`, `team_grant.functional` and `team_grant.technical` (with `team_grant_layers`), each agent's `role` inside `oauth_setup.agents`, and `kj_session_role()` and `kj_session_belongs()`, which nothing called. `kj_access`, `kj_person_access` and `kj_agent_cap` are made again returning the rank alone, with who may run them as 0070 left it. The audit log keeps `layers` in the grants it recorded.
- The role and the layers, gone from the code with 0071: `ROLES`, `LAYERS` and the role in a session, a code, a sign-in, a setup and `whoami`; a grant's layers in the engine, `konjir_admin_grant` and the access list; a layer's inbox (`konjir://inbox/<team>/<layer>`) and its events. A new sign-in's scope is `konjir team:<team> kolab:<team>`, with ` agent:<id>` for an agent; konnect's setup asks with `konjir team:<team> setup:<label>`. What older clients send and read stays, as *Older konnect keeps working* in the README lists: `kolab:<name>` and `role:<x>` in a scope, `setup:<label>:<role>`, a `role` argument to `konjir_admin_open_session` and `layers` to `konjir_admin_grant` (both ignored), a `role` field on the consent form (ignored), and `role` in `whoami`, the team tools' results and the setup's agents (`olderRole`, `apps/server/src/older-names.ts`: engineer for an agent, product for a person).

Inventory, from the code (each decided by what konnect uses, not by name):

| Goes (Kolab's) | Stays (konnect's), renamed where it said kolab |
| --- | --- |
| `apps/web`, `apps/browser/kolab`, `apps/cli` (but `serve` and the admin verbs) | `apps/konnect`, `apps/browser/konnect`, `apps/browser/www`, `apps/channel-bridge` (konnect's), `apps/server` |
| Engine: nodes, versions, elements, deltas, links, marks, the cascade and rebases, questions about documents, case files and rulings, review requests, work packages and evidence, repositories, jobs and the runner, the autonomy policy, playbooks, import, docs, lineage, views | Engine: accounts, organizations, teams (was `kolab`) and grants, sessions and OAuth sign-in, admins and the audit log, archiving and erasing, deleting an account, messages, channels, agent config (profiles, memory, schedules), agents' questions, hosts, leases, push (Expo and web), the outbox (push jobs) |
| Server: Kolab's tools (`konjir_create_node` … `konjir_list_jobs`, the doc tools, `konjir_admin_apply_ruling`), the web API under `/api` but `/api/session`, the web event stream, Kolab's instructions | Server: konnect's tools, `/api/session`, OAuth, `/mcp`, `/healthz`, push |
| Tables: `node`, `node_name`, `version`, `element`, `delta`, `edge`, `invalidation`, `invalidation_cause`, `query`, `case_file`, `position`, `ruling`, `precedent`, `review_request`, `link_removal`, `evidence`, `repository`, `work_package`, `work_package_moved`, `work_event`, `job`, `kolab_policy`, `kolab_invite` (invite links, made only on Kolab's web page), the `doc*` tables; the outbox's cascade and rebase jobs | Tables renamed: `kolab` → `team`, `kolab_*` → `team_*`, `kolab_id` → `team_id`; the organizations' teams (`team`, `team_member`) → `org_team`, `org_team_member` |
| Workflows `cli.yml`, `release-cli.yml`; the release's kolab step; `docs/verbs.md`, `docs/demo.md`, `docs/rebase-storms.md` | `deploy.yml`, `release.yml`, `konnect*.yml`; deploy, release and recovery docs |

## The plan

Lee, 2026-12-12, revised for one product on 2026-12-13. Konjir's browser code becomes two SvelteKit apps that share code: konnect, a progressive web app with web push, and the marketing site. konnect is served by its own server at `konnect.<domain>`; the site is www, with konnect's pages at `/konnect/`. konnect ships as a Docker image and as a one-click CloudFormation stack that a third-party organization deploys into its own AWS account, and Konjir's own production runs on that same stack. The native app (iOS, and Android, never shipped) and its React web build go, and so does the marketing site's hand-rolled build.

| App | Path | Replaces | Served |
| --- | --- | --- | --- |
| konnect | `apps/browser/konnect` | `apps/konnect-mobile` (the Expo app: native and konnect.konjir.com) | by konnect's server, at `konnect.<domain>`, beside `/mcp`, `/api` and `/oauth`; a PWA |
| www | `apps/browser/www` | `site/` and `deploy/site/`'s build | as static files at `www.konjir.com`, as now; Konjir's only, not self-hosted |

Decided:

- **Sign-in is GitHub only.** Sign in with Apple is gone (Lee, 2026-12-13: "drop the apple sign-in feature"; migration 0072 deletes Apple's identities). An enterprise has its own GitHub organization, which is enough for now. No OIDC, SAML or SCIM in this plan.
- **No native apps.** konnect's PWA is the app on phones and, installed from the browser, on desktops. Desktop shells (Tauri) are not planned.
- **Svelte 5 + SvelteKit 3.** Not Solid: Solid 2.0 (2026-11-17) changes the reactive model in every component, much of it silently, and its libraries were not all ready. Not Leptos or another Rust UI: no faster in a browser, a larger download, and nothing shared with the server's TypeScript and `libs/types`. SvelteKit 3 (2026-10-01) changes the framework's edges, mostly server features these apps don't use, and the build catches most of it (*Working against drift*).
- **Apps that share code** (Lee), not one: each is built, tested and deployed alone, and what they have in common lives in shared libraries (*Shared code*).
- **Self-hosting means a customer's own AWS, first** (Lee): a CloudFormation template, written in CDK (TypeScript) and published with every release, behind a "Launch Stack" link. The customer fills in a form in the AWS console and needs no tools of their own. Docker Compose stays as the way to try konnect, or to run it off AWS.
- **Konjir runs what customers run** (Lee): konnect.konjir.com moves from today's EC2, Caddy and SSM install onto the same stack, so every release is proven in Konjir's production before a customer updates to it.
- **Effort is not a constraint.** The choices are for the long term.

## Working against drift

SvelteKit 3, Solid 2 and some library versions here are newer than what agents writing this know well. So:

- The references are the current docs, not memory: SvelteKit 3's migration guide (`documentation/docs/60-appendix/35-migrating-to-sveltekit-3.md` in `sveltejs/kit`), its service-worker docs (`$service-worker` is gone, in favour of `$app/manifest`), and Svelte's own LLM docs.
- Things to avoid: `$lib` (now `#lib`), `$app/stores` (now `$app/state`), `base` from `$app/paths`, `goto`'s `noScroll`/`keepFocus` (now `reset`), Svelte 4 syntax (`$:`, `export let`, `on:click`, stores where runes belong).
- `svelte-check` runs in CI with errors failing it, beside `tsc`, so a stale import or option can't land.
- Fallback: SvelteKit 2 (2.70, still maintained) if something hits what 3's docs don't cover.

## Shared code

- **Workspaces:** the root `package.json`'s `workspaces` adds `apps/browser/*` and `libs/browser/*` (`apps/*` doesn't reach a level down). Each app and library is an Nx project with `build`, `typecheck` (`svelte-check`), `test` (Vitest) and `lint`, so `npm test` and the rest cover them.
- **Libraries, under `libs/browser/`:**
  - `ui`: Svelte components, the palettes (Daybreak, Predawn) and type from `libs/brand`, the theme switch, the header, buttons and dialogs. Both apps use it, so konnect and the site look like one company's.
  - the client: talking to the server from a browser: the `/mcp` client, sign-in and the session, the live stream, TanStack Query's setup with its keys and persistence, and the refusals' wording. konnect uses it.
  - Others as code turns out to be shared, rather than ahead of it.
- **Libraries ship as source:** a Svelte library's `package.json` exports its `.svelte` and `.ts` files with the `svelte` condition, and each app's Vite build compiles them, so there's no library build step and no stale copy.
- **What stays where it is:** `libs/types` (shared with the server, as now) and `libs/brand`. Plain TypeScript from konnect's Expo app (its thread, search, agent-config and routes modules) moves into the app or library that uses it, with its tests.
- **Rule:** an app never imports from another app; what two apps need goes into a library.

## 0. Prototype (first)

A throwaway branch with the apps' skeletons and the libraries, proving each piece before anything is ported. Each item passes or the plan changes:

1. **Layout and tooling:** the workspaces, Nx projects, Vite 8, `svelte-check` and Kit's types under the repo's TypeScript 7.0 (Kit 3 needs 6 or later), Vitest, Playwright and lint; a component in `libs/browser/ui` used by every app, edited once and seen in each.
2. **Routing:** konnect's `/<team>/…` addresses as today's, including a conversation opened at a message (`?message=`), with Kit 3's `goto` and links. Check the runtime changes: a link to the current URL reloads its data, `goto` rejects URLs outside the app, and deployments are detected on tab focus.
3. **The app and the server on one host:** a local server serving konnect at its root, beside `/mcp`, `/api` and `/oauth`.
4. **Data:** TanStack Query 6 for Svelte, with persistence to IndexedDB, against a local server's `/mcp`, with live updates from the server's stream, all through the browser client library.
5. **The message list:** TanStack Virtual (`@tanstack/svelte-virtual`), anchored to the newest message, opened at a message (`around`) and paging both ways, keeping its place as pages arrive: the work FlashList did in the Expo app. If TanStack Virtual can't do this well, write our own list: it's the screen that matters most.
6. **Service worker and install:** konnect's manifest and service worker through Kit 3's new setup (check `@vite-pwa/sveltekit` against Kit 3, or write the worker directly), installable on Chrome (Android, desktop), Edge, and Safari (iOS Home Screen, macOS Dock). Its scope is konnect's whole origin.
7. **Web push:** a subscription from konnect, a VAPID-signed push from a local server, shown by the worker, on Android Chrome, desktop Chrome and Firefox, macOS Safari, and an iPhone with konnect on its Home Screen (iOS 16.4 or later). A tap opens the conversation at the message.
8. **Sign-in:** decide between OAuth with a token in browser storage and a session cookie (`HttpOnly`, `SameSite=Strict`) on the server's host, which the cookie keeps out of reach of script. Prefer the cookie only if it works in konnect installed on an iPhone's Home Screen: an installed web app there keeps its own cookies apart from Safari's, and a sign-in that leaves konnect's origin may land its cookie in the wrong place. Test that first.
9. **The site:** www prerendered in full (`adapter-static`, every page prerendered, no JavaScript a page doesn't need), from the Markdown sources as today, with the same addresses, sitemap, Open Graph images and fonts.

**Where it stood (2026-12-12, PR #256, a draft not to be merged while konnect.konjir.com's users were on the Expo build).** Items 1 to 9 passed: konnect's e2e (Playwright, a local server), including push through Google's FCM in Chrome and through a mock push service, and www's e2e. Not yet tried: Safari and Firefox push, and an iPhone's Home Screen (item 8's cookie question there is still open). Three decisions of Lee's (2026-12-12), now built:

- **One sign-in across a person's teams.** The web session is the person's. A request names the team it works in with the `konjir-team` header (`konjir-kolab`, its old name, is still read), and the server gives it a session of its own there (migration 0068, `session.team_of`), checked as a switch of team is checked and ended with the sign-in. A team the person isn't in is refused (403), and they stay signed in. Bearer tokens (the CLI, agents, installed phones) ignore the header. konnect's `/<team>/…` screens each work in their own team, with one cookie and one cache for the person.
- **Push while konnect is open.** The server pushes a person's browsers even while they have the team open (their phones weren't pushed then, while the server still pushed phones), and konnect's worker shows nothing when a konnect window in front is on that conversation. The page clears the app badge when konnect opens, and lowers it as the person's unread drops.
- **A small client in place of the MCP SDK.** The browser client's `mcp.ts` speaks `/mcp` over `fetch`: requests, `subscriptions/listen` over SSE, and reconnecting with backoff. konnect's JavaScript went from 533 to 229 kB (157 to 78 kB gzipped).

## 1. Serving konnect from its server

One server and one image serve the app, the API and sign-in, so their versions can never drift apart, and a self-hosted konnect is one thing to run:

- **One host:** `KONJIR_PUBLIC_HOST` names it (`konnect.<domain>`). `/mcp`, `/api`, `/oauth`, `/healthz` and `/.well-known` are the server's, and everything else is konnect's app.
- **konnect at `konnect.<domain>`:** its routes as today (`/<team>/…`), so every konnect.konjir.com link keeps working at the same address. Its root addresses (`KONNECT_ROOT_ADDRESSES`) keep clear of the server's paths.
- **Serving:** `apps/server/src/web/static.ts` serves the build: files by content hash cached for a year, `index.html` never cached, the app's fallback for its own pages. konnect's worker and manifest are served uncached. Same security headers as today.
- **konnect.konjir.com** moves from its S3 and CloudFront site (the `konnect-web` module) to the server: its DNS points at the server, and nothing redirects.

## 2. Port konnect

Feature parity, screen by screen: Home and "Jump to…", conversations (channels, DMs, agents' DMs) with the `around` reading, search, activity, notifications settings, agents and their profiles, instructions and memory with per-team layers, invitations, account deletion, the unread count in the title. Tests: the unit tests of each moved module, component tests for each screen, and Playwright end-to-end against a local server.

## 3. The marketing site

*Undone on 2026-12-29: the site stopped being served when Konjir's production was deleted, and `apps/browser/www` was removed, since nothing is to serve the site again for now (Lee). It is in the history; konnect's guide is `docs/guide.md`. What follows is the plan as it was.*

- `apps/browser/www` builds www.konjir.com, with the org page at `/` and konnect's section, `/konnect/`, as the site has now, linking to the app at `konnect.<domain>`. It builds from the same sources (`site/src/`'s Markdown and pages move into it), with `libs/browser/ui`'s header, palettes and theme switch, so the site and the app share their look.
- The build output is no longer committed: CI builds the site, and the `site` module publishes what it built, as it publishes `site/` today (Konjir's CDK stack, once part 6 moves it). `konjir.com` still redirects to `www`.
- Pages for the native app go: `/konnect/app/oauth/` (the phone app's sign-in landing) and the App Store links; the privacy policy stays, updated. A self-hosting page, `/konnect/self-hosting/`, is added (*Docs* below).
- It is not part of the server: not in the release zip (`.gitattributes`' `export-ignore` moves from `/site` to `/apps/browser/www`), not in the Docker image, and a change to it alone doesn't reinstall the server.

## 4. Web push

- **Server:** a migration adds web push subscriptions beside `push_device` (0058): endpoint, keys, the account and session, when it was made and last used. A sender beside the Expo one in `apps/server/src/push.ts`, through the same outbox, backoff and settings (`KONJIR_PUSH_PREVIEW` included), payloads encrypted to the subscription (RFC 8291). A `410 Gone` or `404` from the push service removes the subscription, as `DeviceNotRegistered` does a device now.
- **VAPID keys:** made on first start and kept in the database unless `KONJIR_VAPID_PUBLIC_KEY` and `KONJIR_VAPID_PRIVATE_KEY` are set, so a self-hosted konnect needs no setup for push. Rotating them drops every subscription, and konnect subscribes again on its next open.
- **konnect:** the Notifications screen offers push where the browser can have it, says on an iPhone that it needs konnect on the Home Screen first, and shows how; the worker shows a notification and opens the conversation at the message on a tap; the app badge (Badging API) carries the unread count where supported.
- **Networks:** the server reaches the push services over HTTPS (`fcm.googleapis.com`, Mozilla's `push.services.mozilla.com`, `web.push.apple.com`). The self-hosting docs say so, for networks that allow outbound traffic by name.

## 5. konnect in a customer's AWS

### The image

- `public.ecr.aws/m9v6l3f8/konnect:<version>` (ECR Public, so AWS pulls it without rate limits) and the same at `ghcr.io/konjir/konnect`, for amd64 and arm64, built and pushed by `release.yml` from the release's commit, signed and with build provenance attested.
- It holds the server and konnect's app (not www), runs as a non-root user, listens on one port, applies migrations at start and answers a health check (`/healthz`). Every setting is a `KONJIR_*` environment variable, as now.
- The server keeps nothing on local disk: its data is all in Postgres (production's EBS volume holds only the PGlite database from before RDS), so it runs as a stateless container.
- **The first admin:** `KONJIR_INITIAL_ADMIN=<GitHub username>` makes that person admin when they first sign in, so no one needs the admin token or a CLI call to start. The admin token stays as the break-glass way in.

### The stack

A CDK app in TypeScript, `deploy/aws` (an Nx project, with tests), synthesized to one CloudFormation template:

- **Compute:** the image on ECS Fargate, one task (*More than one task* below), logs to CloudWatch Logs.
- **Database:** RDS for PostgreSQL 18, encrypted, deletion protection on, automated backups (7 days by default), the master password managed by RDS in Secrets Manager, a snapshot kept when the stack is deleted or the database replaced (`DeletionPolicy` and `UpdateReplacePolicy: Snapshot`), reachable only from the task.
- **In front:** an Application Load Balancer with an ACM certificate for one host, `konnect.<domain>`, HTTPS only (HTTP redirects), its idle timeout long enough for `/mcp`'s live streams, health checks on `/healthz`. Internet-facing by default, or internal for a konnect only reachable on the company's network.
- **Network:** a new VPC (public subnets for the load balancer and the task, with no NAT gateway to pay for, the task reachable only from the load balancer), or the customer's own VPC and subnets, which many enterprises require.
- **Secrets:** the GitHub OAuth app's secret and the admin token in Secrets Manager, read by the task at start. VAPID keys live in the database (part 4).
- **Alarms:** CloudWatch alarms for what production's `monitoring` module watches today (the health check, errors in the logs, the database's storage and CPU), to an SNS topic emailing an address given.
- **Parameters, the form the customer fills in:** konnect's host (`KonnectHost`); a Route 53 hosted zone (optional: without one, the stack outputs the DNS records to add for the certificate and the host); the GitHub OAuth app's id and secret; the first admin's GitHub username; the alarm email; sizes (task CPU and memory, database class and storage, Multi-AZ); new VPC or existing; internet-facing or internal; the image (to pull from the customer's own ECR copy instead).
- **Self-contained:** the template needs no CDK bootstrap and no assets in the customer's account. Nothing in it depends on Konjir's account at runtime, except the image's registry, which the customer can replace.

### Where it stands (2026-12-13)

- The image is `deploy/image` (Dockerfile, its entry, `konnect-server`, and `smoke.sh`, which runs it beside Postgres 18 and checks it as the stack runs it), and `KONJIR_INITIAL_ADMIN`, `KONJIR_TRUST_PROXY`, `KONJIR_PORT` and `KONJIR_LISTEN_HOST` are the server's. release.yml's `image` job builds and pushes it to both registries, but is off until they exist (the job's comment says what to make).
- The stack is `deploy/aws` (an Nx project, `@konjir/aws`: `KonnectStack`, `bin/konnect.ts`), its template `dist/konnect.template.json`, tested with CDK's assertions and AWS's offline validator. `deploy/aws/README.md` has the first install's exact steps (the GitHub OAuth app, the hosted zone, `deploy/aws/scripts/deploy-branch.sh`, the first sign-in), the parameters, and the costs at the default sizes (about $60 to $70 a month). A test stack made before the rename is named `kolab`, and `deploy-branch.sh` updates it with `--stack-name kolab`.
- Still to do here: publishing the template and the Launch Stack link, the release's fresh-stack and update tests, Compose, the self-hosting page the template's description links to (`https://www.konjir.com/konnect/self-hosting/`, not yet written), and reading the database's password again after RDS rotates it (today the task restarts).

### Publishing it

- Every release publishes the template to a public S3 bucket of Konjir's, at `konnect/<version>/konnect.template.json` and `konnect/latest/…`, and the release notes and the self-hosting page carry the "Launch Stack" link: `https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate?templateURL=<the template's URL>&stackName=konnect`.
- **Updating:** the customer updates the stack with the new version's template. CloudFormation shows the change set first, the customer's own plan to read. A release with a migration says so in its notes, and the docs say to take a snapshot first, since an earlier release refuses a newer database.
- **Tested before it ships:** each release creates the template as a fresh stack in a Konjir test account, waits for `/healthz` and a stub sign-in, updates a stack made from the previous release's template to the new one, then deletes both. The release doesn't ship unless both pass.
- **Later, if asked for:** an AWS Marketplace listing, and Service Catalog or StackSets guidance for organizations that deploy through them.

### More than one task

The stack runs one task. A deployment overlaps (Lee, 2026-12-20): it starts the new task, sends traffic to it once healthy and then drains the old, so an update has no gap in service, where stopping the old first left two or three minutes without one. For that minute or two two releases share the database, which the server allows: migrations run under an advisory lock, live events cross processes through Postgres's notifications, jobs are claimed with `skip locked`, and the channel, artifact and upload sweeps repeat harmlessly when two run at once. What each process keeps in memory is its own for the overlap: an agent's said state (`AgentStates`) until it says it again, within 30 seconds; who is listening (`ListenStreams.listeningSessions`), so a push the new task decides may count an agent listening on the old one as not running (a false "isn't running" push, at most one an hour per agent) and a person listening there as away (pushed when they'd have seen it live), and `list_members` may show such an agent as not running; and a refresh shared between calls (`WebRefresher`), which the refresh's two-minute retry covers across processes. A page loaded while both tasks take traffic may get its HTML from one and its hashed assets from the other, and fail to load until the app's update check (every 60 seconds) reloads it. An old release keeps running against a migrated database, and its jobs and sweeps stay right against the new one's writes, because each migration keeps to README's *Changing the schema*; a migration that locks a busy table or backfills a large one is still a pause. Before raising the task count above one for good, settle those in-memory parts.

### Docker Compose

A `compose.yaml` with konnect, the official `postgres:18` image (a named volume) and Caddy for TLS on its host, and an `.env.example`: a GitHub OAuth app's id and secret, the host and a database password. `docker compose up -d` is the whole start. It's for trying konnect and for running it off AWS; the docs say the AWS stack is the supported way for production.

### Docs

The self-hosting page, `/konnect/self-hosting/` (in `apps/browser/www`), is written: the "Launch Stack" button first, with making the GitHub OAuth app, the form's fields, DNS and the first sign-in; then updating, backups and restoring, costs (a rough monthly figure for the default sizes), internal-only installs, and the outbound access push needs; then Compose. A Helm chart comes later, if asked for.

## 6. Konjir's production on the same stack

**2026-12-28: there is nothing left to cut over from.** Lee had Konjir's Terraform production deleted that day: the instance, the database with every snapshot and backup of it, the site's bucket and distribution, and CI's role to deploy them. Its Terraform (all but `deploy/terraform/github-oidc`, now only the image's registry and role), `deploy.yml`, `docs/recovery.md` and the scripts that worked on it left the repository, and `release.yml` now publishes the package and the image and deploys nothing, with no approval and no `plan` or `ship` (the README's *Konjir's own production* and *Releasing*). Nothing answers at konnect.konjir.com, kolab.konjir.com or www.konjir.com.

So what follows is the plan for when Konjir hosts konnect again, and reads differently: the stack, a release that deploys to it (with its approvals, which come back with it), and CI's access are still to be built; the cutover is a first install into an empty database, or a restore of one of the extracts Lee keeps; there is no old stack to keep for a week; and recovery is to be written for the stack, not rewritten.

- **Konjir's stack:** konnect.konjir.com is an instance of the template, deployed from `deploy/aws` with Konjir's parameters, with kolab.konjir.com as a legacy host for as long as installed CLIs need it (no longer: the setting was removed on 2026-12-29). What only Konjir has (www.konjir.com's bucket and distribution, the hosted zones, the template bucket, the test account's role) is a second CDK stack in the same app, so the repository has one infrastructure tool. Terraform (`deploy/terraform`) is retired once nothing is left in it.
- **Releasing:** `release.yml` and `tools/release.mjs` keep their shape. `plan` creates a CloudFormation change set for each stack and prints it, in place of `terraform plan`; `ship` executes them. The `production` environment's approvals and the rules for snapshots and recoveries (D107) stay as they are.
- **CI's access:** the deploy role's policies are rewritten for CloudFormation and the stack's resources, with the same care as today's (permissions boundaries, only Konjir's resources by tag). Applying them stays Lee's, from his machine, as `github-oidc`'s applies are now.
- **Cutover**, in a window announced to users:
  1. Deploy the new stack beside the old, its database restored from a fresh snapshot of today's, on a temporary name, and test it there.
  2. Stop writes on the old (stop the server), take a final snapshot, restore it into the new stack's database, start the new task, and point konnect.konjir.com and the legacy host at the new load balancer. (There is no legacy host now.)
  3. Keep the old stack, stopped, for a week as the way back; then destroy it with `terraform destroy`, its final snapshots kept.

  The phone app, the CLI and every browser see only a restart: the address, the database and the sessions carry over.
- **Recovery:** `docs/recovery.md` and the recovery drill are rewritten for the stack: restoring the database to a point in time as a new instance and pointing the stack at it, with the same rule that no deploy is approved during a recovery.
- **Docs:** the README's *Deploying to AWS*, *Deploying from CI* and *Releasing*, and `CLAUDE.md`'s rules, which name Terraform, are updated.

## 7. Retire the native app and the old web code

In order, so no one is stranded:

1. **Ship konnect's PWA** (parts 1, 2 and 4), konnect.konjir.com served by konnect's server. The native app keeps working meanwhile: the server keeps its OAuth redirect schemes, its Expo push and its `/mcp` behaviour.
2. **Tell iPhone users,** through one last over-the-air update of the native app: a banner on Home that the app is moving to the web, with the address and how to add it to the Home Screen, and the date the app stops.
3. **After that date** (Lee's to set):
   - Remove the app from sale in App Store Connect (Lee), and delete the TestFlight builds.
   - Remove `apps/konnect-mobile`, `site/` and `deploy/site/`'s build. (Done: the app earlier, the site's build on 2026-12-29, its content and fonts moving into `apps/browser/www`, which was itself removed that day: part 3.)
   - Remove workflows `mobile.yml`, `mobile-e2e.yml`, `mobile-release.yml`, and from `release.yml` the fingerprint job, the app's build, "Update the app", the guard on `expo.install.exclude`, and the `app-stores` environment (and delete it in the repo's settings).
   - Remove the server's Expo push sender, `push_device` and its rows (a migration), `KONJIR_EXPO_ACCESS_TOKEN` and its SSM parameter, the app's OAuth redirect schemes (`KONJIR_APP_DEV_SCHEMES`, `appRedirects`), and the `konnect-web` Terraform module (its bucket and distribution). (Done on 2026-12-29, at Lee's word, all but the table: the release before reads `push_device` on every send, so a later release drops it, with the host tables ([`konnect-drop-host-tables.md`](konnect-drop-host-tables.md)). The parameter and the module went with Konjir's production on 2026-12-28. What only the app's sign-in reached went too: its *Continue as* page, `konjir_switch_team`, and the move of its grant when its team was lost. `konjir_delete_my_account` and `konjir_make_team`, which the server took from the app's sign-in alone, it now takes from konnect's own sign-in in a browser.)
   - Close the EAS project and the Expo account's push credentials.
   - Update the README, `CLAUDE.md`'s release rules (no `app-stores` approvals), `docs/plans/konnect-mobile.md` and `konnect-web.md` (marked superseded).
4. `@konjir/konnect`, the CLI, is not affected.

On the prototype branch (`pwa-prototype`), `apps/konnect-mobile`, its workflows, its parts of the release and its web build (`deploy.yml`'s job and the `konnect-web` Terraform module) were deleted on Lee's decision of 2026-12-12, ahead of the farewell update, because the app's `expo lint` (typescript-eslint) was all that kept the repository off TypeScript 7.1. On main the farewell update (7.2) must come first, and konnect.konjir.com must be served by konnect's server (part 1) before the module goes, so its address is repointed rather than destroyed.

## Order of pull requests

1. The prototype (0), reported on, not merged.
2. The workspace layout, `libs/browser/ui` and the browser client, and the apps' skeletons with tooling, sign-in and routing. konnect is served by the server behind a setting until parity.
3. The site (3): it's the smallest app, and it settles `ui`'s components. Published.
4. The port (2), in several pull requests by area.
5. Web push (4).
6. Switch: the server serves the new app on `konnect.<domain>`, and konnect.konjir.com's DNS points at the server, with kolab.konjir.com kept as a legacy host (until 2026-12-29, when the setting was removed). Released.
7. The image and `KONJIR_INITIAL_ADMIN` (5), published by the release.
8. `deploy/aws`: the stack, its tests, the test account and the release's fresh-stack and update tests (5).
9. Konjir's production on the stack (6): the second stack, the change-set release, CI's new policies (Lee applies them), then a first install, since the old production was deleted on 2026-12-28.
10. Publishing the template and the "Launch Stack" link, Compose, and the self-hosting docs (5). Released.
11. The native app's farewell update (7.2). Released.
12. After the date, the removals (7.3), in one release. Terraform's removal was done on 2026-12-28, all but `github-oidc`; the server's on 2026-12-29, all but dropping `push_device`.
