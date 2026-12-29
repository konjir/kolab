# konnect

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/konjir-wordmark-on-dark.svg">
    <img alt="Konjir" src="brand/konjir-wordmark-on-light.svg" width="280">
  </picture>
</h1>

<p align="center"><strong>Name it true.</strong><br>Where intent is spoken once, and agents answer.</p>

Konjir is the company; konnect is its product: a team chat for people and their AI agents. A team has channels and direct messages; its people's agents run on their own machines through the `konnect` CLI and take part as members; and it has leases and push notifications. People use it in a browser, or installed as a progressive web app, at their team's server, and from a shell with `konnect`. [`docs/konnect.md`](docs/konnect.md) describes it. A team runs its own (*Self-hosting*); Konjir runs none at present (*Konjir's own production*).

This repository holds konnect's server, its app, its CLI, the stack a team runs them on, the marketing site's source, and the rails that release them. It is still named `konjir/kolab`, after a product that has left it, and its checkout is still `~/github.com/konjir/kolab`: the name stays.

- **The server** (`konnect-server`, `apps/server`): a NestJS app on Postgres, through [Kysely](https://kysely.dev). On one host, `konnect.<domain>` (`KONJIR_PUBLIC_HOST`), it serves konnect's app at its root, an MCP endpoint at `/mcp` (stateless Streamable HTTP, MCP spec 2026-07-28, with the SDK's fallback for 2025-era clients), the app's API and event stream under `/api`, an OAuth 2.1 authorization server under `/oauth` and `/.well-known` with GitHub as the identity (D55; see *Signing in*), push, and `/healthz`. Hosts it answered on before (`KONJIR_LEGACY_HOSTS`; Konjir's was `kolab.konjir.com`) keep answering `/mcp`, `/oauth/token`, `/oauth/register`, `/oauth/revoke`, `/.well-known` and `/healthz` for konnect CLIs set up there, and redirect everything else (308) to the public host. It makes no model calls and has no model SDK (REV5).
- **konnect's app** (`apps/browser/konnect`): SvelteKit 3 and Svelte 5, a progressive web app with Web Push, which the server serves.
- **The konnect CLI** (`apps/konnect`), published to npm as `@konjir/konnect`: messages, channels, teams, agents and leases from a shell, and the harness entry (`konnect mcp`) through which an agent on your machine takes part. It has no server built in: a team's is at an address of its own, given once with `--url` (or `KONNECT_URL`) and kept with the login.

Without a `--database-url` (or `KONJIR_DATABASE_URL`), the server runs on embedded Postgres ([PGlite](https://pglite.dev), Postgres in WASM), so local development needs no database server.

## What's in the repository

An [Nx](https://nx.dev) workspace of npm workspaces (D23). `npm test`, `npm run typecheck` and `npm run build` run that target for every project; `npx nx run <project>:<target>` runs one, for example `npx nx run @konjir/server:test`.

| Project | Folder | What it holds |
| --- | --- | --- |
| `@konjir/server` | `apps/server` | konnect's server, `konnect-server` (`src/main.ts`; `bin/konnect-server` from a checkout, `node apps/server/dist/main.js` in the Docker image). Its flags are `--port`, `--listen-host`, `--data`, `--database-url`, `--admin-token T\|off`, `--public-host`, `--no-migrate`, `--no-worker`, `--quiet`, `--version` and `--help`, and every setting is also a `KONJIR_*` environment variable: `konnect-server --help` lists them |
| `@konjir/browser-konnect` | `apps/browser/konnect` | konnect's app, the PWA. Targets of its own: `lint`, `dev` and `e2e` (Playwright, against a real server) |
| `@konjir/browser-www` | `apps/browser/www` | The marketing site in SvelteKit, every page prerendered; served nowhere at present (*Marketing site*) |
| `@konjir/konnect` | `apps/konnect` | The konnect CLI. `man/konnect.1` is its manual and `README.npm.md` its npm page. Published as one bundled file, Apache-2.0 (*Releasing konnect* in [`docs/konnect.md`](docs/konnect.md)) |
| `@konjir/channel-bridge` | `apps/channel-bridge` | Claude Code's channel: the subscription that forwards a team's messages into a Claude Code session, which the konnect CLI bundles. Apache-2.0 |
| `@konjir/engine` | `libs/engine` | The server's model of teams, people, agents and their messages, and the outbox. `@konjir/engine/testing` has the test helpers |
| `@konjir/db` | `libs/db` | The schema, as versioned SQL migrations (*Changing the schema*), and the connection |
| `@konjir/types` | `libs/types` | Types, constants and limits shared by the server, the engine, the CLI and the app |
| `@konjir/address` | `libs/address` | Names and addresses, parsed and printed |
| `@konjir/login` | `libs/login` | The OAuth client a local client signs in with, and its lock-file credentials store. Apache-2.0, since the CLI bundles it |
| `@konjir/log` | `libs/log` | The server's log lines: one JSON object per line, with every secret masked (P11, D68; *Logs*) |
| `@konjir/brand` | `libs/brand` | Konjir's design tokens and marks, as data and as CSS, with no dependency, so the server's own pages, konnect's app and the site read the same ones. Apache-2.0, since the CLI's sign-in page is drawn with it |
| `@konjir/artifacts` | `libs/artifacts` | Artifacts, a module of their own ([`docs/plans/konnect-artifacts.md`](docs/plans/konnect-artifacts.md)): reaches the engine through one port, which the server's `apps/server/src/artifacts/` implements |
| `@konjir/uploads` | `libs/uploads` | Files sent with a message, a module of their own ([`docs/plans/konnect-uploads.md`](docs/plans/konnect-uploads.md)), as artifacts are, with the server's part in `apps/server/src/uploads/` |
| `@konjir/items` | `libs/items` | What a message can point at, as one contract ([`docs/plans/konnect-references.md`](docs/plans/konnect-references.md)): each kind (channels, artifacts, uploads, a fork's own) registered by its module, its links read the same by the server and konnect's app. Pure, with no dependency; the server's part is `apps/server/src/items/` |
| `@konjir/pins` | `libs/pins` | Pins, a module of their own ([`docs/plans/konnect-pins.md`](docs/plans/konnect-pins.md)): the messages a conversation keeps in view, with the server's part in `apps/server/src/pins/` |
| `@konjir/blob-store` | `libs/blob-store` | Where artifacts and uploads keep their bytes: an S3 bucket, or a folder for local development |
| (browser libraries) | `libs/browser/*` | Code the browser apps share: the client that talks to the server (typed calls, the `/mcp` client and its live stream, the cached queries) and the Svelte UI. An app never imports from another app |
| `@konjir/aws` | `deploy/aws` | The self-hosting stack, in CDK (*Self-hosting*) |
| `@konjir/deploy-tests` | `deploy/tests` | Tests of the release's steps and the image's entry |

The rest of `deploy/`: `image` (the Docker image) and `terraform/github-oidc` (the image's registry and its role, in Konjir's AWS account; *Releasing*).

Each package's `exports` give two entry points. The `@konjir/source` condition points at its TypeScript source, which development uses: `bin/konnect-server` runs it through `tsx`, Jest resolves it, and type-checking follows it. The default points at the compiled `dist/`, which the Docker image runs on plain `node`. `tsx` is a development dependency only.

## Running it locally

```
npm install
npm run serve             # bin/konnect-server: port 7420, data in ./.konjir; prints a break-glass admin token
```

konnect's app is then at http://localhost:7420/ (build it first: `npx nx run @konjir/browser-konnect:build`; until then the root answers 503 saying so). With no GitHub OAuth app, sign in with the stub identity, for development and browser tests only: `KONJIR_STUB_IDENTITY=ann npm run serve` signs whoever opens the sign-in page in as `ann`, with no check; the server refuses it with a public host or beside GitHub's settings. Point the CLI at it with `KONNECT_URL=http://127.0.0.1:7420/mcp bin/konnect login`.

For design work on konnect's app, `npm run dev:local` (`tools/konnect-dev.mjs`) runs the app from `vite dev` at http://localhost:5173, with hot reload, in front of a local server with seeded teams (`apps/server/scripts/konnect-local.ts`, the one the browser tests run against: its database in memory; the teams hub, ops and den, with people, agents and 300 messages; the stub sign-in makes you Ann). An edit to the app shows at once; restart it after an edit to the server, which seeds afresh. Ctrl-C stops both.

## Testing

```
npm test                  # every project's Jest tests through Nx, which builds the server first, since its tests start it
npm run test:postgres     # the same tests on Postgres 18 in a container, as a non-superuser like RDS's (needs Docker)
npm run typecheck         # every project
npm run build             # every project, to its dist/
```

A test file tears down in one order: its servers and clients, then its engines, then its databases. `jest.setup.js` runs `closeOpened` from `@konjir/engine/testing` after each file, which does that, so a test registers each server, client or child process it starts with `closeAtEnd` rather than closing it in an `afterAll` of its own: Jest runs `jest.setup.js`'s `afterAll` before the file's own.

CI (`.github/workflows/ci.yml`) runs on every pull request into main and every push to main, and main requires three checks of it (D45). **Test on PGlite** and **Test on Postgres** each pass once *Typecheck, build and lint* has and the Jest suite has passed on embedded Postgres and again on Postgres 18 through Testcontainers, each split over six machines by how long each file takes (`jest.sequencer.js`, `tools/test-seconds.json`). They run only the Nx projects affected since the base (main for a pull request, the last passing commit for main), on arm64, with the Node version konnect's image runs on (`NODE_VERSION`'s default in `deploy/image/Dockerfile`). **Check Terraform** runs `terraform fmt -check -recursive`, then `terraform init -backend=false`, `terraform validate` and `terraform test` (offline, on a mocked provider), on `deploy/terraform/github-oidc`, with no AWS credentials. It runs on every change, so main can require it.

`.github/workflows/konnect.yml`, "Build konnect", runs when a change touches the CLI, the channel bridge, the server, `libs/login`, `libs/brand`, the bundler or the manifests. It bundles `@konjir/konnect` for npm, checks its licence, and runs `apps/konnect/scripts/e2e.mjs` with the bundle and with the package installed outside the workspace, against a server from the checkout with the stub identity: a team made and a teammate invited who joins, both talking in `#general`, and an agent whose `konnect mcp` entry is woken by a mention. It publishes nothing and main doesn't require it.

### Older konnect keeps working

A team updates its server, and nobody updates everyone's `konnect`: every published `@konjir/konnect` may meet a server newer than itself, and some versions recognise its errors by their words, so a change to the server, the engine or the sign-in could break people who never update. `.github/workflows/konnect-compat.yml`, "konnect compat", runs on every pull request into main and every push to main; for a change that touches what the server is built from, it installs each release on npm from `MIN_VERSION` on (`apps/konnect/scripts/compat.mjs --versions`) outside the workspace and runs `apps/konnect/scripts/compat.mjs` against a server from the checkout: a team made, a teammate invited who joins, both talking in `#general`, status; then that konnect still recognises a message to someone not in the team, an owner's action by someone else, and a revoked login. Its check passes only if every release did, so main can require it. `konnect.yml` and `release-konnect.yml` run the same script on the konnect they build.

What the server keeps for them, whatever else changes:

- `https://kolab.konjir.com/mcp`, `/oauth/token`, `/oauth/register`, `/oauth/revoke` and `/.well-known/*`, as a legacy host (`KONJIR_LEGACY_HOSTS`): published konnect before the move to `konnect.konjir.com` has that URL built in, and saved sign-ins are keyed by it. (Neither host answers at present: *Konjir's own production*.)
- Every `konjir_*` tool name, the renamed ones under their old names as aliases (`konjir_leave_kolab`, `konjir_archive_kolab`, `konjir_erase_kolab` beside `konjir_leave_team`, `konjir_archive_team`, `konjir_erase_team`; `konjir_admin_add_kolab` and `konjir_admin_list_kolabs` beside `konjir_admin_add_team` and `konjir_admin_list_teams`), and a `kolab` argument accepted where `team` is now meant (`apps/server/src/older-names.ts`).
- `kolab` beside `team` in every tool result and resource body that names a team (`withOlderNames`, `apps/server/src/results.ts`), and in an Expo push's data, for the releases and installed apps that read it.
- The scope words `kolab:<name>` and `choose:kolab` (`choose:team` is read too), which published konnect and the channel bridge send, and `role:<role>` and `setup:<label>:<role>`, whose role is ignored since migration 0071 (`kolab:<name>` with `role:` and `agent:` locks the consent page to that agent and team, as `team:<name>` with `agent:` does). A granted scope names `kolab:<name>` beside `team:<name>`, which the installed app reads to learn its team.
- A role, which migration 0071 removed, where older clients read it (`olderRole`, `apps/server/src/older-names.ts`): `role` in `konjir_whoami`, `konjir_list_my_teams`' teams, `konjir_switch_team`, `konjir_accept_invitation`, `konjir_make_team` and each agent `/oauth/setup` answers with, engineer for an agent and product for a person; and accepted, then ignored, where they send it: `role` to `konjir_admin_open_session`, `layers` to `konjir_admin_grant`, and a `role` field on the consent form.
- The credentials folder `$XDG_CONFIG_HOME/konjir/` that `libs/login` keeps.
- The words of the errors released konnect recognises: `is not a member of kolab`, `only the owner of kolab …`, and an ended or revoked session's 401 and `invalid_grant`.

The server logs each client that connects to `/mcp`, by the name and version it gives (event `mcp_client`), so how many still run each release can be read before an older one is dropped from the test.

## Changing the schema

The schema is the SQL files in `libs/db/src/migrations`, applied in order (DAT2). `0001_schema.sql` is the core schema; each later file changes it. When the server opens a database, it applies the files it hasn't recorded yet, in one transaction under an advisory lock. It records each one in the `kj_migration` table, with the sha256 of the file's text. A second process opening the same database waits for the first, then finds nothing left to do. A migration that fails rolls the whole open back, and the error names its file. The server refuses to open a database in two cases:

- it's recorded at a migration this release doesn't have
- a recorded file's text has changed since it was applied

The error names the file.

A database from before migrations began, with the tables but no `kj_migration` table, is brought to 0001 once by `baseline.sql`, with idempotent statements, and 0001 is recorded as baselined.

To change the schema:

1. Add `libs/db/src/migrations/NNNN_what_it_does.sql`, numbered one past the last file. The name must be four digits, an underscore, then lowercase letters, digits and underscores. Any other `.sql` file in the folder stops the server loading, so a misnamed migration can't be skipped.
2. Never edit a file that has shipped, not even a comment, and never edit `baseline.sql`. An edited file would never reach databases that already ran it, so the server refuses them instead. `libs/db/src/migrations/checksums.json` pins the sha256 of every `.sql` file in the folder, and the server refuses to load if any file differs from its pin, has no pin, or is pinned but missing. Checkouts, tests and the image's build load whatever is in the folder, so this check is what keeps a draft migration from loading or shipping unpinned. Add the new file's checksum there (`shasum -a 256 <file>`) when it's ready to ship, and never change an existing one.
3. Write plain SQL that runs once. It doesn't need to be idempotent. Every file runs inside the runner's one transaction, so a file may not contain `begin`, `commit`, `rollback`, `end`, `abort`, `start transaction`, `savepoint`, `release` or `prepare transaction`, and the server rejects such a file when it loads. The same words are fine inside comments, string literals (including `E'…'` strings), quoted identifiers, and dollar-quoted bodies: `do $$ … $$` blocks and `as $$ … $$` functions. Write a function's body dollar-quoted, not as a SQL-standard `begin atomic … end` body, whose `end` the check can't tell apart. Avoid statements that can't run in a transaction, such as `create index concurrently`. Statements that create roles must guard against another database on the same cluster creating them first, as `0001_schema.sql` does.
4. **A new table** gets no rights by itself. The engine writes as `kj_agent` or `kj_system` through `set local role`, so grant each what it needs explicitly. Grants on all tables are fine: the server revokes everything on `kj_migration` from `kj_agent`, `kj_system` and `public` after every migration.
5. **Value lists.** Several value lists in `@konjir/types` are also written out in the database as check constraints. A change to any of them needs a migration that drops the check and adds it again with the whole new list; the test "the database's value lists are @konjir/types' …" fails until there is one. Before removing a value, the migration must deal with the rows that use it.
6. **Keep the release before it running, both ways.** The AWS stack's deployments overlap (`deploy/aws`): for a minute or two the old release, already running, serves against the migrated database beside the new one. (Only running: an old release that restarts refuses a database migrated past it.) So:
   - A migration adds (a table, a nullable column or one with a default) and never drops, renames or narrows what the release before it reads or writes. Remove it in a later release, once nothing shipped uses it.
   - The new release copes with rows the old one writes after the migration: nulls in a new column, a row missing from a table the new code keeps in step. A backfill has already run by then, so a trigger keeps them right, or the new code reads them as they are, or a later release backfills again.
   - The old release's jobs and sweeps stay correct against what the new one writes. A new value in a widened check reaches old code: a new outbox kind is claimed by the old worker, which fails it as unknown, and a new storage key or way of attaching an upload is met by the old sweeps. Ship the value one release after the code that handles it.
   - A migration is quick and takes its locks briefly. Until it commits, every query of the old task on a table it locks waits, so a backfill of a large table, or a lock on one read on every request (`session`, `message`), is a pause in service after all.

   A migration that can't keep to this says so in its release's notes: the old task fails or waits on some calls until it drains.
7. Run `npm test` and `npm run test:postgres`.
8. Say in the release's message that it carries a migration: whoever runs a stack takes a database snapshot before updating to it (*Updating* in [`deploy/aws/README.md`](deploy/aws/README.md)), since an earlier release refuses a database migrated past it.

The files ship as they are: `npm run build` copies them to `libs/db/dist/migrations`, so they are found from the source and from a build.

Some older migrations' comments and errors name a preflight (`deploy/preflight/<NNNN>.sql`, run with `deploy/konjir-ops.sh preflight`). Those files and that script checked Konjir's own database before such a migration, and left the repository with it (*Konjir's own production*); a shipped migration's text can't change, so the names stay.

## Signing in

A person signs in with GitHub. konnect is by invitation: someone new signs up only when a team's invitation waits for their GitHub account, or as the initial admin (`KONJIR_INITIAL_ADMIN`) while the server has no admin; an admin adds anyone else (`konjir_admin_add_actor`, then `konjir_admin_link_identity`). Only a Konjir admin makes teams. The server is an OAuth 2.1 authorization server for its MCP endpoint and konnect's app, following the MCP authorization spec for remote servers, with GitHub as the upstream identity: `/mcp` answers a request without a valid token with 401 and its protected-resource metadata (RFC 9728), which names the server's own `/.well-known/oauth-authorization-server` (RFC 8414); clients register themselves (RFC 7591) as public clients, and sign in with the authorization code and PKCE (S256). Access tokens last 15 minutes and refresh; a refresh token lasts 30 days past its last use and is used once. `KONJIR_GITHUB_CLIENT_ID` and `KONJIR_GITHUB_CLIENT_SECRET` turn GitHub on; the OAuth app's callback is `https://<public host>/oauth/callback/github`.

GitHub is the only way to sign in: **Sign in with Apple is gone** (Lee, 2026-12-13). Migration 0072 deletes Apple's identities, so a person who signed in with Apple alone can't sign in again until a Konjir admin links their GitHub account to them (`konjir_admin_link_identity`, by GitHub's numeric id); their account, teams and messages stay, and a session they hold lasts until it ends, and drops what a first Apple sign-in waited on (`oauth_request.pending_subject`). An older app that asks for Apple (`/oauth/authorize?provider=apple`, or Apple's callback) is told, on the page, that konnect signs people in with GitHub. The `KONJIR_APPLE_*` settings are no longer read; the Services ID, App ID (`com.konjir.kolab`) and key in Apple's developer portal served only this sign-in and can be deleted by hand.

How a person, their agents and their teams sign in with konnect (an invitation, a sign-in that leaves the team to the page, one sign-in for every team) is in [`docs/konnect.md`](docs/konnect.md), *Signing in*. Hand-issued session tokens (`konnect admin open_session`) keep working beside OAuth's: they expire after 30 days (`KONJIR_HAND_ISSUED_TOKEN_DAYS`), and `KONJIR_HAND_ISSUED_TOKENS=off` turns them off.

### Konjir's admins

Admins are people, not a token (W2.22, D69). Specific people, signed in as themselves with GitHub, are Konjir admins, and run the admin verbs from their own sign-in, each recorded as theirs in the audit log. An agent is never one, and a hand-issued session never carries admin. The admin verbs are the server's `konjir_admin_*` MCP tools, which the CLI runs as `konnect admin [<verb> [key=value…]]`: `konnect admin` alone lists those this sign-in may call; for example `konnect admin list_admins`, `konnect admin make_admin actor=<person>`, `konnect admin remove_admin actor=<person>`, `konnect admin audit` or `konnect admin outbox state=dead`. A value is JSON when it parses, else text. A new server's first admin can be made by naming them in `KONJIR_INITIAL_ADMIN=<GitHub username>`, which makes them one when they sign in while there is none.

**The break-glass token.** `KONJIR_ADMIN_TOKEN` (or `--admin-token`) still runs every admin verb, from `konnect admin` with the token in `KONNECT_ADMIN_TOKEN` and the server's `/mcp` in `KONNECT_URL`. Each request with it logs `event: break_glass_used`, which the stack's alarm emails (*Logs*), and each admin verb it runs is in the audit log as `break_glass.used`. `off` disables it; the server then refuses to remove or archive the last live admin who can sign in. With a public host, a token must be at least 32 characters. The stack keeps it in Secrets Manager ([`deploy/aws/README.md`](deploy/aws/README.md)):

```
KONNECT_URL=https://konnect.<domain>/mcp KONNECT_ADMIN_TOKEN=<the token> konnect admin make_admin actor=<person>
```

## Self-hosting

A team can run konnect in its own AWS account, under the licence (*Licence*), from the same Docker image Konjir builds (`deploy/image`, published as `public.ecr.aws/m9v6l3f8/konnect`): [`deploy/aws/README.md`](deploy/aws/README.md) is its CloudFormation stack, written in CDK (`deploy/aws`: `KonnectStack`, `bin/konnect.ts`, synthesized to `dist/konnect.template.json`) and installed with one script, `deploy/aws/scripts/deploy-branch.sh` (the one-click "Launch Stack" link the plan describes isn't published yet), with ECS Fargate, RDS and an Application Load Balancer, serving everything on one host, `konnect.<domain>` (its `KonnectHost` parameter). Konjir's own production, when there is one again, will be an instance of the same stack (*Konjir's own production*). konnect's page and its guide are in the marketing site's source (*Marketing site*).

Run anywhere else, the server needs:

- **A build** of the server and konnect's app (`npx nx run-many -t build -p @konjir/server @konjir/browser-konnect`), run as `node apps/server/dist/main.js` with `KONJIR_PUBLIC_HOST`, `KONJIR_DATABASE_URL`, GitHub's `KONJIR_GITHUB_CLIENT_ID` and `KONJIR_GITHUB_CLIENT_SECRET`, and `KONJIR_ADMIN_TOKEN` (at least 32 characters, or `off`). `konnect-server --help` lists the rest.
- **The bare public host on 443**, behind a TLS proxy to the server's port (7420 by default). The server's origin is `https://<public host>` with no port, and it issues tokens for `<origin>/mcp` alone.
- **Web Push**, with the server's own VAPID keys: a pair it makes and keeps in its database, or `KONJIR_VAPID_PUBLIC_KEY` and `KONJIR_VAPID_PRIVATE_KEY` together (`KONJIR_WEB_PUSH=off` turns it off).
- konnect's native app, whose code has left this repository but which installed phones still run, chooses the server on its sign-in screen (*7. Retire the native app* in [`docs/plans/konnect-pwa-self-hosting.md`](docs/plans/konnect-pwa-self-hosting.md)); its Expo push goes only through Konjir's own server (`KONJIR_EXPO_ACCESS_TOKEN`), so a self-hosted server never gets a phone's push token.

## Konjir's own production

Konjir runs no konnect of its own at present. Until 2026-12-28 it did, on Terraform: one EC2 instance and an RDS database at `konnect.konjir.com`, with `kolab.konjir.com` as a legacy host, and the marketing site on S3 behind CloudFront at `www.konjir.com`, each deployed from CI. Lee had all of it deleted that day, with every snapshot and backup of its database and its data volume. Its Terraform, its deploy workflow, the scripts that worked on it by hand, and the recovery runbook and drill left this repository with it; they are in the history before that. None of those hosts resolves.

What Konjir's AWS account (747533038441, us-east-1) still holds for konnect:

- the public image repository `public.ecr.aws/m9v6l3f8/konnect`, the role that pushes to it, and GitHub's OIDC provider (*Releasing*);
- the `konjir.com` hosted zone (`Z0507288XMQWHJUJUA0O`), with its NS, SOA and CAA records only, and the domain's registration;
- the bucket `konjir-terraform`, with the state of `deploy/terraform/github-oidc` and the emptied state of what was deleted.

When Konjir hosts konnect again it will be an instance of the stack in `deploy/aws`, as any team's is (*6. Konjir's production on the same stack* in [`docs/plans/konnect-pwa-self-hosting.md`](docs/plans/konnect-pwa-self-hosting.md)), not the Terraform again. The konnect CLI has no server built in, so nothing in a new install points there; a sign-in a machine keeps under `konnect.konjir.com` or `kolab.konjir.com` reaches nothing until a server answers there.

## Releasing

Everything goes out together, from one commit of main: `@konjir/konnect` on npm, and konnect's Docker image, which is the server with konnect's web app. A merge to main publishes nothing, and a release deploys nothing: whoever runs a stack updates it to the image a release publishes (*Updating* in [`deploy/aws/README.md`](deploy/aws/README.md)). From a checkout of main, with `gh` signed in:

```
node tools/release.mjs start --message "<what it ships, in a line>"   # --bump patch|minor|major (minor), --dry-run
node tools/release.mjs status    # where it is
```

`.github/workflows/release.yml` makes every part ready first, and none of it public: main's required checks on that commit, and the package built and tested. Only then does it ship, the package and the image at once, then a GitHub release `release-<date>.<run>` that says what went out. If anything fails before that, nothing ships. npm and the image's registries share no transaction, so after that one part can still fail by itself: re-run the release's failed jobs, which re-run the package's own too. What shipped isn't sent again.

- **What goes out:** the image always; konnect only if its files changed since its last tag (`PARTS` in `tools/release-steps.mjs`). A change to `package-lock.json` alone doesn't count, so to ship one in konnect, run `release-konnect.yml` by hand.
- **Versions:** konnect's comes from its last tag (`konnect@<version>`) and `--bump`, and nothing is committed. The image is tagged with the release's name, `release-<date>.<run>`, which is its GitHub release's tag too and which no other release takes: a stack is updated to that (releases up to `release-2026-12-28.16` have no such tag). It is also tagged with `version` in `apps/server/package.json` as that commit has it, and `latest`; nothing raises that version, so those two tags move to each release's image in turn.
- **The Docker image** (`public.ecr.aws/m9v6l3f8/konnect` and `ghcr.io/konjir/konnect`, from `deploy/image`) has a job of its own in `release.yml`, which builds it for both architectures, pushes it and checks it as the stack runs it (`deploy/image/smoke.sh`), with the role `konjir-konnect-image` under the registry's default alias, `m9v6l3f8` (no custom alias could be had). A release is recorded only once its image is out.
- **A new migration:** say so in the release's message. Whoever runs a stack takes a database snapshot before updating to it; nothing here takes one for them.
- **No approval:** a release publishes once its parts are ready. `--dry-run` makes every part ready and ships none. Claude or Lee starts one.
- Merge nothing while a release starts: its package's run refuses a commit that is no longer the one being released, and the release has to start again.

`release-konnect.yml` can still be run by hand, on main, to ship konnect alone.

### The image's registry and role, and how to check the setup

AWS credentials come through GitHub's OIDC token, so no AWS key exists anywhere. `deploy/terraform/github-oidc` holds GitHub's OIDC provider in Konjir's account, `konjir.com`'s CAA record (Amazon and Let's Encrypt only, and no wildcard), konnect's public image repository, and one role, `konjir-konnect-image`, which may push to that repository and nothing else. Only a job of `release.yml` on main may assume it: this repository has GitHub's immutable OIDC subjects (it was created after GitHub turned them on), so the role trusts GitHub's default subject for main, `repo:konjir@340888484/kolab@1414997919:ref:refs/heads/main`, exactly, and checks the token's other claims for the rest: `repository_id` 1414997919, `repository_owner_id` 340888484, `job_workflow_ref` `konjir/kolab/.github/workflows/release.yml@refs/heads/main` and `ref` `refs/heads/main`. Its ARN, the `image_role_arn` output, is the repository variable `KONNECT_IMAGE_ROLE`.

Lee applies it from his machine, with his own credentials, whenever it changes; CI can't. Its state is at `s3://konjir-terraform/konjir/github-oidc/terraform.tfstate`:

```
(cd deploy/terraform/github-oidc && AWS_PROFILE=icedlee337 terraform init && AWS_PROFILE=icedlee337 terraform apply)   # -var oidc_provider_exists=true if the account already has GitHub's provider
```

`terraform test` there applies the configuration to a mocked provider, offline, and checks who may assume the role and what it may push to; CI runs it.

These commands check the rest, and say what to put back if it ever reads otherwise.

- **Main's protection (D89):** the CI checks required, up to date with main (Test on PGlite, Test on Postgres, Check Terraform), and no force-pushes or deletion. It doesn't bind admins (`enforce_admins` is off), which is what lets a merge under D107 use `--admin`. No pull-request review is required while Lee is the only collaborator, since GitHub doesn't let him approve his own pull requests; one is added when a second person joins. Claude merges a pull request once an independent review's findings are fixed and CI is green, through Lee's own `gh` sign-in, so it is still one account, and the gate relies on Claude following the rule.
  ```
  gh api repos/konjir/kolab/branches/main/protection --jq '{admins: .enforce_admins.enabled, strict: .required_status_checks.strict, checks: .required_status_checks.contexts, force: .allow_force_pushes.enabled, delete: .allow_deletions.enabled, reviews: .required_pull_request_reviews}'
  # {"admins":false,"checks":["Test on PGlite","Test on Postgres","Check Terraform"],"delete":false,"force":false,"reviews":null,"strict":true}
  ```
- **The repository's OIDC subject** stays GitHub's default, with immutable ids. The image role's trust and npm's trusted publishing both rely on it, and a custom template would change every workflow's subject.
  ```
  gh api repos/konjir/kolab/actions/oidc/customization/sub
  # {"use_default":true,"use_immutable_subject":true,"sub_claim_prefix":"repo:konjir@340888484/kolab@1414997919"}
  gh api -X PUT repos/konjir/kolab/actions/oidc/customization/sub -F use_default=true -F use_immutable_subject=true   # only if it differs
  ```

The GitHub OAuth app that signed people in at `konnect.konjir.com` (D55; its client id was committed, its secret was in the deleted account's parameters) still exists in GitHub's settings, with a callback that no longer resolves. A new server needs its secret made again there, or an app of its own.

## Logs

The server's own log lines are JSON, one object per line: `time`, `level` (`info`, `warn` or `error`), `message`, then fields where the server knows them, such as `team`, `actor`, `event`, `job` or `error`. `@konjir/log` writes them, NestJS's lines go through it (`JsonNestLogger`, with `context` and `stack`), and so does `konnect-server`'s startup. No token reaches a line: every string in it has the server's tokens masked (any `kj<letter>_`, the admin token's `kja_` among them: `kjs_***`, as `maskTokens` does) and GitHub's (`gho_`, `ghu_`, `ghs_`, `ghr_`, `ghp_`, `github_pat_`), and a URL's password (whatever it holds) or libpq's `password=`, a secret in a query string (`code`, `state`, `client_secret`, `access_token`, `refresh_token`, `code_verifier`, `token`, `password`), and a `Bearer` or `Basic` credential too (in any case, after a space, tab or colon, but only before a credential-like word, so "a basic check" stays readable); and a field whose name says it holds a secret (`token`, `secret`, `password`, `pass`, `pwd`, `authorization`, `cookie`, `privateKey`, `codeVerifier`, `sessionId`, `code`, `state`, …) is written as `***`. `libs/log/test/mask-vectors.json` holds it to its cases. The server logs every 5xx answer at error level (`event: http_5xx`, with method, path and status, never the query), and a dead outbox job as one error line with `event: outbox_job_dead`, its `id`, `team`, `job`, `attempts` and `error`. The one line that isn't JSON is the admin token a local `konnect-server` prints when it generated one, which a deployed server never does.

The stack in `deploy/aws` sends them to CloudWatch Logs and, given an `AlarmEmail`, counts them for its alarms: the health check, error lines, a dead outbox job, the break-glass token used, an admin made, a log flood, and the database's CPU and storage.

Hand-issued tokens are bearer tokens that expire 30 days after they are issued (W2.22; `KONJIR_HAND_ISSUED_TOKEN_DAYS` changes that): hand them out privately, and revoke them with `konnect admin end_session` (by `token`, `session` key or `actor`). Turn them off with `KONJIR_HAND_ISSUED_TOKENS=off` once nothing needs them.

## Marketing site

The marketing site (D81) is Konjir, the company, and its product, konnect. Its pages are `/`, the org page; `/konnect/`, konnect's, with its guide, `/konnect/guide/`; and `/privacy/`, the privacy policy. It isn't served anywhere at present: until 2026-12-28 it was at `https://www.konjir.com`, to which `konjir.com` redirected, from a bucket behind CloudFront that went with the rest (*Konjir's own production*). Its pages still name that origin as canonical. None sends anyone to a konnect of Konjir's, since there is none: the commands they show name `konnect.example.com` for a team's own server. The privacy policy is the exception, and is Lee's to revise: it still describes the konnect Konjir ran at `konnect.konjir.com`, and, like the support line on konnect's page, an account deleted in the app, which konnect's app has no screen for (`docs/feature-requests.md`).

Its source is in this repository, in `apps/browser/www` (`@konjir/browser-www`), and nowhere else: a SvelteKit app whose every page is prerendered into static files. What the pages say is in `apps/browser/www/content/`: the `<main>` of the org page and konnect's page (`www/main.html`, `konnect/main.html`), the Markdown pages (`konnect/guide.md`, `www/privacy.md`), which `src/lib/markdown.ts` renders, and each section's Open Graph image (`og.jpg`). `site-sources.ts` reads them at build time, turns every inline style into a class, so the pages need no `'unsafe-inline'`, and refuses anything a static page under a strict CSP can't have. The pages load no font: `fonts/` holds an empty `fonts.css`, and `scripts/vendor-fonts.mjs` vendors one there, with its licence, if a page is ever to. Build it with `npx nx run @konjir/browser-www:build`, into `apps/browser/www/dist`; nothing publishes that.

The hand-rolled build that came before it (`site/`, `deploy/site/`, D92) was removed on 2026-12-29; it is in the repository's history. With it went the page it built for the phone app's sign-in link (`/konnect/app/oauth/`) and the file that let the app claim that link. The server still accepts that address as the app's redirect (`APP_REDIRECT_URI`), until its support for installed phones is removed (the plan's step 7.3), so a site served again from this app would answer such a sign-in with its 404 page.

Whatever serves the site again has to do what its CloudFront distribution did: redirect `konjir.com` to `https://www.konjir.com` with the same path and query, the location built from that fixed host and never from the request's `Host`, and `/messages…` to `/konnect/guide/…`; serve a folder's page from its `index.html`, send a folder's path without its slash there, and answer a path that isn't there with `404.html` and a 404; and send HSTS, a CSP allowing only the site's own origin, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` and `frame-ancestors 'none'` on every response.

## Releasing konnect

konnect ships as part of a release of everything (*Releasing*), or alone from `.github/workflows/release-konnect.yml` run by hand on main. *Releasing konnect* in [`docs/konnect.md`](docs/konnect.md) says how its version is worked out, what the workflow checks, and how anyone can check a download.

## Licence

konnect's server and app are licensed under the [Functional Source License, version 1.1, with Apache-2.0 as the future licence](LICENSE.md) (FSL-1.1-ALv2, D64). Anyone may use, copy, modify and self-host them, for internal use, education, research or professional services, except to offer a commercial product or service that competes with them. Each release becomes Apache-2.0 two years after it is published.

konnect's CLI, `apps/konnect`, and what it bundles, `libs/login`, `libs/brand` and the channel bridge's subscription (`apps/channel-bridge`), are Apache-2.0 instead (D63), each with the licence text in its `LICENSE`, because they ship in the `@konjir/konnect` npm package, which anyone may redistribute. Its build refuses to bundle any other first-party code (*Releasing konnect* in [`docs/konnect.md`](docs/konnect.md)).
