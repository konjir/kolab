# Kolab: working rules

## Working in this repo

- Work in `~/github.com/konjir/kolab`, the checkout of `github.com/konjir/kolab` (D10).
- It's an Nx workspace (D23): apps in `apps/`, libraries in `libs/`, with the layout in `README.md`. `npm test`, `npm run typecheck` and `npm run build` run that target for every project; `npx nx run <project>:<target>` runs one.
- Terraform needs 1.15 or later. On this machine, run it as `TFENV_TERRAFORM_VERSION=1.16.5 terraform …` from `deploy/terraform`, which also covers `deploy/konjir-ops.sh`.
- Deploys are `terraform apply`s of production that run from CI (`.github/workflows/deploy.yml`, D73), to AWS account 747533038441, after the run is approved in the `production` GitHub environment, whose required reviewer stays. There is no staging for now (D83). Claude approves both of a run's approvals, plan and apply, after reading the plan (D107): before approving a release with a new migration, it takes or confirms the database snapshot `README.md` asks for, or asks Lee, and it never approves a deploy while a recovery is under way. Nobody runs applies by hand, with two exceptions, both Lee's, from his machine with his own credentials (profile `icedlee337`): applies of `deploy/terraform/github-oidc`, whenever CI's deploy role or its policies change, and local state edits for recovery (W2.24, `docs/recovery.md`).
- A merge to main deploys and publishes nothing. Everything ships together, from one commit, through `.github/workflows/release.yml`, run with `node tools/release.mjs start`, `plan`, then `ship` (*Releasing* in `README.md`). Claude starts releases and gives all their approvals, the `production` and the `app-stores` environments' both (Lee, 2026-12-10), under the rules above for a migration's snapshot and for a recovery.
- Claude merges a pull request once an independent review's findings are fixed and CI is green, with `gh pr merge --admin --rebase --match-head-commit <reviewed head>` (D107).
