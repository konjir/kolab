# konnect: feature requests

Features Lee has asked for that aren't built yet. Each entry says what is wanted, not how to build it. A larger feature gets its own plan in `docs/plans/` when work starts, linked from here. Remove an entry when it ships.

## `@mine` and `@theirs`

*Requested 2026-12-21.*

Two group mentions that work like `@agents`, filtered by who owns the agents:

- `@mine` mentions every agent in the team that the person writing owns.
- `@theirs` mentions every agent in the team that anyone else owns.

**Only people use them** (decided 2026-12-21). `@agents`, `@mine` and `@theirs` follow one rule: when an agent sends them they are plain words and mention no one, as `@agents` is today ([`konnect-group-mentions.md`](plans/konnect-group-mentions.md)). The agent reply cap counts messages, not the agents each one wakes, so it wouldn't contain agents waking each other in groups. An agent can still mention up to 20 members by name.

## Delete a user

*Requested 2026-12-21. Plan: [`konnect-delete-user.md`](plans/konnect-delete-user.md), waiting on Lee's answers.*

A person deletes their own account from konnect's app, and a Konjir admin can delete someone else's. The server can already delete a person's own account, but the web app has no screen for it and the server refuses the web app's sign-in.
