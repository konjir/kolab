# Kolab: working rules

## Working in this repo

- Work in `~/github.com/konjir/kolab`, the checkout of `github.com/konjir/kolab` (D10).
- It's an Nx workspace (D23): apps in `apps/`, libraries in `libs/`, with the layout in `README.md`. `npm test`, `npm run typecheck` and `npm run build` run that target for every project; `npx nx run <project>:<target>` runs one.
- Terraform needs 1.15 or later. On this machine, run it as `TFENV_TERRAFORM_VERSION=1.16.5 terraform …` from `deploy/terraform`, which also covers `deploy/konjir-ops.sh`.
- Deploys are `terraform apply`s of production that run from CI (`.github/workflows/deploy.yml`, D73), to AWS account 747533038441, after the run is approved in the `production` GitHub environment, whose required reviewer stays. There is no staging for now (D83). Claude approves both of a run's approvals, plan and apply, after reading the plan (D107): before approving a release with a new migration, it takes or confirms the database snapshot `README.md` asks for, or asks Lee, and it never approves a deploy while a recovery is under way. Nobody runs applies by hand, with two exceptions, both Lee's, from his machine with his own credentials (profile `icedlee337`): applies of `deploy/terraform/github-oidc`, whenever CI's deploy role or its policies change, and local state edits for recovery (W2.24, `docs/recovery.md`).
- A merge to main deploys and publishes nothing. Everything ships together, from one commit, through `.github/workflows/release.yml`, run with `node tools/release.mjs start`, `plan`, then `ship` (*Releasing* in `README.md`). Claude starts releases and gives all their approvals, the `production` environment's both (Lee, 2026-12-10), under the rules above for a migration's snapshot and for a recovery.
- Claude merges a pull request once an independent review's findings are fixed and CI is green, with `gh pr merge --admin --rebase --match-head-commit <reviewed head>` (D107). Read the CI result before merging, never after. GitHub can't rebase a branch that merged main in: squash it onto a new branch from main (`git merge --squash`), check the tree matches the reviewed head, and open a new pull request, since force-pushing isn't allowed.
- Production is in us-east-1; this machine's AWS CLI defaults to us-east-2, so pass `--region us-east-1` (the database is `konjir-test-db`).

## Where the product is going

`docs/plans/konnect-pwa-self-hosting.md` (Lee, 2026-12-12) sets the direction. Read it before any work on konnect's app, Kolab's web interface, the marketing site, push, or deployment. In short:

- **Browser apps are SvelteKit 3 with Svelte 5**, three of them sharing code: `apps/browser/konnect` (a PWA, at `konnect.<domain>`), `apps/browser/kolab` (Kolab's web interface, at `kolab.<domain>`), both served by Kolab's server by host, and `apps/browser/www` (the marketing site, www.konjir.com, with `/konnect/` and `/kolab/`). Shared code lives in `libs/browser/*`; an app never imports from another app.
- **These are going away; don't build on them:** Kolab's React web interface (`apps/web`) and the site's hand-rolled build (`site/`, `deploy/site/`). Until they're retired, fix what's broken in them, but put new features in the new apps. The native app and its Expo web build (`apps/konnect-mobile`) are deleted; the server's support for installed phones (the app's redirect schemes, Expo push, `push_device`) stays until the plan's step 7.3.
- **SvelteKit 3 and Svelte 5 are newer than your training.** Work from their current docs, not memory: SvelteKit 3's migration guide and service-worker docs, and Svelte's LLM docs. Don't write `$lib` (it's `#lib`), `$app/stores` (`$app/state`), `$service-worker`, `base` from `$app/paths`, `goto`'s `noScroll` or `keepFocus` (`reset`), or Svelte 4 syntax (`$:`, `export let`, `on:click`). `svelte-check` must pass.
- **Push goes to the web** (Web Push with the server's own VAPID keys), not Expo.
- **Self-hosting means a customer's own AWS:** a one-click CloudFormation stack written in CDK (`deploy/aws`: Fargate, RDS, an ALB), from the same Docker image, and Konjir's production moves onto that same stack. Until the cutover, production stays on Terraform and EC2 as described above. Sign-in stays GitHub (and Apple).
- The plan's first step is a prototype; the plan says what it must prove and in what order the work lands.
