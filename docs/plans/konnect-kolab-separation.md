# Telling konnect and Kolab apart

konnect and Kolab are two products that go together. They are to be told apart in instructions, tutorials, marketing and by subdomain (Lee's instruction of 2026-12-06). Today konnect's server is Kolab's, at Kolab's hostname, and the repository's documentation describes the two as one. This plan separates what a person sees first and leaves what could interrupt service for last. Like konnect itself it runs outside the kolab's planning process; pull requests, CI, independent review and the migration snapshot still apply.

Step 1 is under way on the branch `konnect-kolab-apart`: the documentation and konnect's own words are done, the privacy policy says which product keeps what (wording approved by Lee, 2026-12-07), and the app's strings wait for its next build. Step 2, the hostname, waits (Lee, 2026-12-07). Nothing else is built.

## Where things stand

- **One server, one hostname.** `kolab serve` takes a single public hostname (`KONJIR_PUBLIC_HOST`, `publicHost` in `apps/server/src`). It is the sign-in's issuer and the tokens' resource (`tokens.ts`), the only host and origin `/mcp` answers (`kolab-server.module.ts`), the host every cookie is bound to (`__Host-konjir_…`), and the host of GitHub's and Apple's callbacks (`/oauth/callback/<id>`). A `resource` other than that host's `/mcp` is refused.
- **The hostname is set as the instance boots.** The boot script writes Caddy's one site and `KONJIR_PUBLIC_HOST` (`deploy/terraform/modules/kolab/userdata.sh.tftpl`), and a changed boot script replaces the instance (`user_data_replace_on_change`). A release's own `install.sh` and `start.sh` change without that.
- **A new name in DNS is Lee's to allow.** CI's deploy role writes records only for names it is given (`deploy/terraform/github-oidc`).
- **Every client names `kolab.konjir.com`:** each published `@konjir/konnect` since 0.1.0 (`HOSTED_URL`, `apps/konnect/src/teams.ts`), which `konnect-compat` promises to keep working; the app's store builds (`app.config.ts`); and the browser page's CSP, which allows that one origin (`deploy/terraform/modules/konnect-web/main.tf`, given it by `deploy/terraform/main.tf`).
- **`konnect.konjir.com` is taken** by the app in a browser. The rebrand plan (2026-11-18) kept `kolab.konjir.com` as the Kolab app and gave konnect's server no name.
- **A team is a kolab.** konnect's tools are among Kolab's `konjir_*` verbs, a team's messages are in Kolab's tables, and the sign-in and consent pages are Kolab's. The server already words itself by client (`apps/server/src/wording.ts`), and konnect's command line rewrites "kolab" to "team" in refusals it shows.
- **The words follow the server.** The root README described konnect's server among Kolab's verbs. The app's server screen says "konnect is the app for Kolab", its store notes say "Kolab's page", and `@konjir/konnect`'s package line says "on Kolab".
- **Chat is shared.** Direct messages and channels are Kolab verbs that Kolab's own agents use through the channel bridge, and they are also all of konnect. Push notifications, leases and hosts were built for konnect alone.

## Approach

In the order of what a newcomer meets, cheapest first:

1. **The words**, which change nothing that runs.
2. **A name for konnect's server**, and a second hostname on the same server that new clients use. Old clients go on using the old one.
3. **Everything that could interrupt someone signed in**, last and separately: moving existing clients, the sign-in pages, and whether the server itself divides.

## Decisions

| Decision | Recommendation | Taken |
| --- | --- | --- |
| Order | The words and the name before the agent work in [`konnect-feature-gaps.md`](konnect-feature-gaps.md) reaches the server; the rest after it. | Lee, 2026-12-06 |
| What may interrupt service | Nothing in steps 1 and 2. | Lee, 2026-12-06: postponed |
| Where konnect's documentation lives | `docs/konnect.md` for its side of the repository; `apps/konnect/README.npm.md` and `man konnect` for how to use it. | |
| Whose messages and channels are | konnect's. Kolab's agents talking to each other are using konnect, and Kolab's documentation says so in a line. The alternative keeps chat in both, which is the confusion this plan is for. | Lee, 2026-12-06: konnect's |
| The hostname of konnect's server | `api.konnect.konjir.com`: under konnect's own name, and plainly not the page. | Lee, 2026-12-06: `api.konnect.konjir.com` |
| Names machines read | Unchanged: the `konjir_*` tools, `KONNECT_URL`, the tables. The rebrand plan decided the same for Kolab. | |
| Whether a sign-in on one hostname works on the other | No: each hostname is its own issuer and resource, so a token is good where it was issued. A person signs in once more when their client moves. | |
| What the server calls a team when it answers konnect | "kolab", as now; konnect goes on rewording it. Step 1 says why. | Lee, 2026-12-07 |
| One server or two | One, for now. Dividing the process or the database is step 3's question, and nothing before it depends on the answer. | |

## Steps

### 1. The words

No behaviour of the server changes, and each piece merges alone. A merge is still an ordinary deploy: the release is every file but `site/` and the app, so a change to the README, `docs/` or `apps/konnect` reinstalls and restarts Kolab as any release does.

- **The repository's documentation.** `docs/konnect.md` now holds what was konnect's alone in the root README: push notifications, leases, hosts, the app in a browser, and releasing `@konjir/konnect`. The README keeps a short section that points there. Done on `konnect-kolab-apart` (2026-12-06).
- **Messages and channels** are in `docs/konnect.md` too, with the README's sign-in paragraphs that exist only for konnect (invitations by account, the team-choosing sign-in, one sign-in for every team). Done on the same branch.
- **What konnect says of itself:** the package's description and `README.npm.md`, `man konnect`, the help, and what `konnect doctor` prints. konnect is "chat for a team's people and their AI agents"; Kolab is named only where a person must act on it, such as the sign-in page's title. Checked 2026-12-06: the package's line and the sign-in's opening words named Kolab and no longer do; the README, the manual and the help name it only in the server's URL, which changes with step 2.
- **The site.** `/konnect/` and `/kolab/` each describe one product and link to the other in one place, as they already do; konnect's guide names Kolab once, for `konjir_ask`. The privacy policy says which product keeps what, and calls the servers both products share Konjir's (2026-12-07).
- **The app's strings** (the server screen, the store's notes and listing). These ship with the app's next update, so they wait for one.
- **What the server tells a konnect client: left as it is** (2026-12-07). The server says "kolab" to konnect, and konnect says "team" to the person. Published konnects recognise some refusals by those words (`only the owner of kolab`, `is not a member of kolab`, `you own kolab`), and every release up to 0.8.0 gives the same version (`konnect 0.1.0`), so the server can't tell those apart. Changing it needs a third wording in `wording.ts` for 0.10.0 on, with the old one kept for every earlier release, and a person would see no difference. A refusal konnect shows unreworded is fixed in konnect.

### 2. A hostname of konnect's own

Waiting, by Lee's decision of 2026-12-07, until the unknowns under Risk are settled and he says to start. Security-sensitive, so it gets an independent review. Built so that nothing restarts but Kolab's own process in an ordinary deploy:

- **DNS.** Lee applies `deploy/terraform/github-oidc`, giving CI's role the new name; then a record beside Kolab's, to the same address.
- **Caddy.** The release's `install.sh`, not the boot script, writes a second site and reloads Caddy, which gets the certificate itself. The instance is not replaced. To check first, on a copy: that a reload leaves open listen streams alone.
- **Tokens.** Today a token's resource is recorded when it is issued (`oauth_grant.resource`) and never checked when it is used, so keeping a token to its hostname is a new check. It refuses only a token issued for konnect's hostname that arrives at Kolab's, or the reverse. A grant with no resource counts as Kolab's hostname, so every sign-in that exists goes on working where it is used now.
- **The server.** A second public hostname (`KONJIR_KONNECT_HOST`). Discovery, the resource metadata and the `resource` check answer for whichever of the two a request came to; allowed hosts and origins take both; cookies are each host's own already. The browser page's CORS and CSP name the new origin as well as the old.
- **GitHub and Apple.** GitHub's app has one callback, so a sign-in begun on konnect's hostname goes out and comes back through `kolab.konjir.com/oauth/callback/github` and is handed on. A second GitHub app would put konnect's name on GitHub's own page; that is step 3's.
- **New clients.** The next `@konjir/konnect` and the app's next build default to the new hostname. Every earlier one keeps working on the old, which `konnect-compat` goes on checking.
- **Tests:** a token from one hostname refused on the other, a look-alike host, discovery on each, and every published konnect against the old name.

### 3. Later, each a decision of its own

- **Moving existing clients**: a notice in konnect and the app, then a date after which `kolab.konjir.com/mcp` refuses a konnect client.
- **konnect's own sign-in and consent pages**, and its own GitHub and Apple apps.
- **Whether a team stops being a kolab**: a process and a database of konnect's own.
- **Reconciling the kolab's own elements** that describe chat, with the rebrand plan's list.

## Risk

0. **What isn't known yet** (2026-12-07): whether Caddy's reload ends open listen streams; whether the handing-on of GitHub's callback can be added without changing the callback for a sign-in begun on Kolab's hostname; and how the old hostname's sign-in is held unchanged: `konnect-compat` drives a full sign-in for every published release, but against a local server with no public hostname, so the paths that depend on the hostname are covered only by the server's own tests. Each is settled, on a copy or in tests, before the step's first deploy.
1. **Two issuers on one server.** A mistake there lets a token cross between products or locks people out. It is the one part of steps 1 and 2 that touches sign-in, and the reason for its review and for keeping tokens to the hostname they came from.
2. **A reload that drops streams.** If Caddy's reload ends open listen streams, every app and agent reconnects at once. They reconnect by themselves, but it is checked before it is relied on.
3. **Documentation in two places.** The README still names konnect where Kolab's own sections need it, so a reader meets it in both files. The pointers each way are the guard.
