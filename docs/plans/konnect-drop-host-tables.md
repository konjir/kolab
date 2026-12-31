# konnect: drop the tables `konnect host` left

**To do.** Lee asked on 2026-12-24 for this to be a release of its own, after the one that removes `konnect host` (pull request 277), and after a database snapshot.

`konnect host` and agents' questions are gone from the CLI, the server and the app, but their tables are still in the database. Nothing writes them, and nothing clears old rows out as the removed code did: a row stays until its team, person or agent goes. The privacy page said so while there was one, and promised that a later update deletes them all. This is that update.

## What is left

| What | Where it came from | What it holds |
|---|---|---|
| `team_host` | migration 0055, as `kolab_host` | In plain form: a machine's name, its folder, its agents' names, when it was last seen |
| `team_host_request` | migration 0055, as `kolab_host_request` | Requests to start or stop an agent, and their results, sealed |
| `agent_question` | migration 0063 | Questions and answers, sealed; the agent, the machine and the times in plain form |

With them go the functions only they use: `kj_host_labels_valid` (0055) and `kj_agent_question_asker` (0063). Check their names, and the triggers', in the database as it is now, since the tables have been renamed.

Also left, since 2026-12-25, when Lee had the hourly limit on messages removed: `rate_event` (migration 0025), which counted a person's and their agents' sends, with the three functions only it uses, `kj_rate_take`, `kj_rate_use` and `kj_rate_release`. It holds an owner's id and a time for each of their sends in the day before their last one under the limit (a take pruned only that owner's rows, and only those over a day old), and nothing prunes it now: a row stays until its account is deleted. No server from that release on reads or writes it, but one on an earlier release calls the functions on every send, so they can't go in the release that stops using them. Drop it here, or in a release of its own, under the same rules.

Also left, since 2026-12-29, when the server's support for konnect's retired phone app was removed (the PWA plan's step 7.3): `push_device` (migration 0058), which holds each phone's Expo push token, its person, its platform and the sign-in it was registered from. Nothing reads it or adds to it; a row goes only when its person deletes their account. It couldn't go in the same release: the release before read it on every send (*Changing the schema* in `README.md`). Its trigger's function, `kj_push_device_person()`, stays, since `web_push_subscription`'s trigger runs it too (migration 0067).

## Before it

1. The release with pull request 277 is deployed and works, so that no running server writes these tables. For `push_device`, the stack must already run a release that carries pull request 294 (the first after `release-2026-12-29.18`): an older server reads the table in every send, so a stack updated straight from one to this release fails its sends until the old task drains.
2. Look at how many rows production has, reading counts only, and tell Lee. Not checked as of 2026-12-24. If there are recent rows, someone used the feature: ask Lee before going on. (Konjir's own database was deleted on 2026-12-28, so this and the next step are now for whichever stack's database the release reaches: ask Lee which.)
3. Take a database snapshot, as `deploy/aws/README.md` (*Updating*) says how. Lee asked for one here: the earlier permission to release without a snapshot doesn't cover this. A dropped table comes back only from it.

## The change

- A new migration that drops the three tables, then the two functions, with its test in `libs/engine/test/migrations.cases.ts`.
- `libs/engine/src/konnect.ts`: the deletes from these tables (a member or an agent removed, an account deleted, a team archived), their names in the lists of a team's tables, and the case in `pushJob` that drops a queued question push. Have the migration delete any such push still in `outbox` first.
- For `rate_event`: drop the table and its three functions in the migration, and take out the delete from it when an account is deleted (`libs/engine/src/konnect.ts`), the counts of it in `messages.test.ts` and `limits.test.ts`, and its line in `delete-account.test.ts`'s list of columns. As with the host tables (below), a server still on the earlier release runs that delete, so deleting an account fails, and can be tried again, for the moments between the migration and the new server taking over.
- For `push_device`: drop the table alone (not `kj_push_device_person()`), and take out the delete from it when an account is deleted (`libs/engine/src/konnect.ts`) and the rows `delete-account.test.ts` inserts. Keep the audit action `push_device.unregistered`, as `host.ended` is kept. A server still on the earlier release runs that delete, so deleting an account fails there, and can be tried again, for the same moments. Then take the sentences about the table out of `README.md` (*Self-hosting*), `docs/konnect.md`, `CLAUDE.md`, the PWA plan's step 7.3 and its order of work, and the comment on `AccountDeleted` in `libs/types/src/index.ts`.
- The tests that insert leftover rows (`erase.test.ts`) or list these columns (`delete-account.test.ts`).
- Keep the audit action `host.ended`: the audit log is never edited, and may hold it.
- The privacy policy needs nothing: it went with the marketing site on 2026-12-29.
- `docs/konnect.md`, *Starting agents*: take out the paragraph on the tables. Then delete this plan.

A server still on the earlier release fails to delete a team, an account or an agent once the tables are gone, so those can fail for the moments between the migration and the new server taking over.

## After it

The snapshot still holds the rows. Once the release has proved itself, ask Lee whether to delete it.

`konnect host uninstall`, the silent `_ask` and `konnect doctor`'s note clean up people's machines, not the database. They stay until Lee decides nobody needs them.
