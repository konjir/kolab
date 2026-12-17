# konnect: links with the team in them, search, and per-team layers

Lee, 2026-12-11. Three changes before the next release:

1. Every screen has an address that names its team.
2. Messages can be searched across a team's conversations.
3. Instructions, profiles and memory stay the person's, and each team can have its own layer over them, as a subclass has over its base class.

They ship as three pull requests, in this order, and go out together in one release. Opening konnect.konjir.com links in the installed phone app (Universal Links and App Links) is left for later: it changes the native build, and so needs a new App Store submission (Lee, 2026-12-11).

## 1. Links that name the team

**Today.** An address names a screen, never a team: `/c/channel/general` opens in whichever team the sign-in holds. A shared link can land in the wrong team. A message has no address, and the team menu changes no URL.

**The shape.** Every screen that shows a team's data moves under `app/[team]/`:

| Address | Screen |
| --- | --- |
| `/<team>` | Home, the first tab |
| `/<team>/dms`, `/<team>/activity`, `/<team>/agents`, `/<team>/you` | the other tabs (Agents since 2026-12-17: your agents, and what they are told, which You held before) |
| `/<team>/c/<kind>/<name>` | a conversation: `?message=<id>` opens it at that message, highlighted, and keeps `as` and `only` |
| `/<team>/search?q=…` | search (part 2) |
| `/<team>/agent/<actor>`, `/<team>/profile/<actor>`, `/<team>/details/<name>`, `/<team>/browse`, `/<team>/new`, `/<team>/forward`, `/<team>/team` | as today, in that team |
| `/<team>/instructions`, `/<team>/agent-profiles`, `/<team>/agent-profile/<name>`, `/<team>/note`, `/<team>/config-version`, `/<team>/machines` | as today; part 3 gives them a layer for the team |

These stay at the root, because they belong to no team: `/sign-in`, `/server`, `/oauth`, `/about`, `/delete-account`, `/notifications` and `/dev/*`.

**How the URL drives the team.** `app/[team]/_layout.tsx` compares `team` with the sign-in's team:

- If they are the same, it shows the screen.
- If they differ and the person is in that team, it switches the sign-in (`auth.switchTeam`), shows a "Switching to <team>…" screen meanwhile, then shows the screen. The Gate's reset to `/` on a team change is skipped when the address already names the new team.
- If the person isn't in that team, it says so, with a button to the team they're in.

The team menu navigates to `/<team>` rather than switching first, so the address and the sign-in never disagree.

**Old addresses keep working.** A path without a team, such as `/c/channel/general`, from a bookmark, a notification or an older app's link, redirects to `/<current team>/c/channel/general` (`+not-found` and `+native-intent`). A notification tap builds `/<team>/…` from its payload, which already names the team. It now opens at the message too, through the payload's `message`. That replaces `notification-open.ts`'s holding of the target.

**Every tab follows.** The sign-in is shared by every browser tab, so opening a link for another team switches the other tabs too. Each `[team]` layout sees its address no longer matches the sign-in and shows "This tab is in <team>; you switched to <other>", with a button to switch back. Two tabs can't show two teams at once. That is a limit of one sign-in, and the cost of making it otherwise (a sign-in per tab) isn't worth paying now.

**Names that clash.** A team named like a root address (`about`, `oauth`, `server`, `sign-in`, `delete-account`, `dev`, and the site's `assets` and `index`) couldn't be reached by its address. Those names become reserved for new teams (`KONNECT_ROOT_ADDRESSES`). Before merging, we check that no existing team has one. A team named like one of a team's own screens (`team`, `note`, `new`) is not reserved: the app reads a first part that is one of the person's teams as that team, and only one that is none of theirs as an old address.

**Tests.**
- Unit tests for the route helpers (`src/routes.ts`), the redirect of old paths and `routeOf`.
- e2e-web: a link to another team's channel switches teams and lands there; a reload keeps the address; the team menu changes the address; a link with `?message=` shows that message.

## 2. Search

**Server.** A new verb, `konjir_search_messages {query, in?, cursor?, limit?}`, in the session's team:

- It searches every channel the caller can read, which in a team is all of them; the caller's own DMs; and the DMs of the caller's own agents, which an owner can already read (`readersAmong`). Nothing else: the rules are the list verbs' rules, written once and shared.
- `in` narrows the search to one conversation (`#channel` or `@member`).
- It uses Postgres's built-in full-text search, which works in RDS and in PGlite with no extension: `websearch_to_tsquery('simple', query)`, so quotes and `-word` work. The last word is matched as a prefix, so results come while typing.
- Results are newest first, keyset-paged like every list (`paging.ts`). Each result gives the message as the list verbs give it, plus `conversation {kind, name, as?}` and a short `excerpt` with the matched words marked.
- Migration 0064 adds expression GIN indexes on `to_tsvector('simple', body)` for `message` and `channel_message`. Both tables are append-only. An index changes no row, so it needs no preflight.
- Search is limited per session, as other reads are (`MAX_SEARCHES_PER_MINUTE`, say 30).

**Known costs.**
- A search reads at most `SEARCH_SCAN_CAP` (5,000) matches on each side from the words' index. Past that, the words are common, and the side walks its messages newest first instead (`searchSql`).
- That walk is short while the matches are among the newest messages. Words with 5,000 matches or more, all of them old, are reached only through every newer message, which takes time that grows with the team (about 130 ms at 60,000 messages). This is accepted for now.
- For a prefix, the words' index lists every team's matches before the cap applies. Listing them is cheaper than reading the rows, but it still grows with the number of matches.
- A person with more than `SEARCH_SPLIT_ACTORS` (16) agents has their agents' direct messages read as one array, which plans fast but can't walk each agent's messages in order.
- Text inside `<…>` tags may not be found, because Postgres's parser reads it as markup.

**Opening a result at its message.** The list verbs gain `around: <message id>`, which returns a page centred on that message, so a conversation can open at an old message. The app's infinite query then pages both ways from there.

**CLI.** `konnect search <words> [--in #channel|@member] [--limit n]`.

**App.** Search sits in the Home header, in "Jump to…": a field that shows conversation names as you type, as now, and, once you press Enter (or its "Search messages for …" row, or the magnifier beside it), messages too. That is `/<team>/search?q=…`: results grouped by conversation (`#channel`, `@member`, or `@agent and @member` for one of your agents' DMs), in the order they come, each with its sender, its time and its excerpt, the matches in bold from the server's offsets, paged as the list is scrolled; `in` narrows it, shown as a chip. The query is in the address, kept there as it is typed, so a search can be reloaded and shared. On the search screen typing searches once a word of two letters has rested 300 ms, and waits while the app has searched 15 times in the last minute, half the server's limit; Enter searches at once, and a refusal shows the server's words. Live updates don't re-run searches. On a phone it is a screen of its own, reached from the same field. A tap opens `/<team>/c/…?message=<id>`, where the conversation reads one page around the message and pages both ways from it; against a server without `around`, it reads back as part 1 did.

**Tests.**
- Engine: who can see what. Never another pair's DM, an agent's DM only for its owner, a refused non-member, and the `in` filter. Also paging, prefix matching and the per-session limit.
- PGlite and Postgres both run the engine tests already.
- App unit tests for the results screen, the excerpt's marks (characters of two code units, overlapping and edge marks), grouping, paging, the address both ways and opening a result, and conversations opened `around` a message; e2e-web for typing a query, opening a result and landing on the message.

## 3. A layer per team for instructions, profiles and memory

**Today.** Instructions, profiles and notes are the person's alone, keyed by `owner`, and the same in every team (0062; Lee, 2026-12-06).

**The rule** is the one Claude Code uses for CLAUDE.md files and Codex uses for AGENTS.md files (Lee, 2026-12-11). Every layer that applies is read, the broader one first. Nothing is replaced, and where two disagree, the more specific one wins. An agent's prompt says so: "Where your instructions for <team> and your general instructions disagree, follow <team>'s."

**The model.** The person's own stays as it is: the base. Each team the person is in can have a layer over it, as a subclass over its base class:

| | The base, the person's in every team | A team's layer | What an agent in that team gets |
| --- | --- | --- | --- |
| **Instructions** | the person's own | words added for this team | the base's, then the team's, under a heading naming the team (a subclass extending a method and calling `super`) |
| **A profile** | the profile | its fields set for this team, any of them; unset fields come from the base. A team may also have a profile the base hasn't | the base's fields with the team's over them, field by field (overriding) |
| **Memory**, the person's or a profile's | its notes | notes for this team | both indexes as one; a team note of the same name hides the base's (shadowing) |

**Where a write goes.**
- **From the app and the CLI:** to the layer chosen. Each screen has a switch, "All teams" or "<team> only", and the CLI has `--here` for the team's layer. A field set in the team's layer says so, with "Use the base" to clear it.
- **From an agent:**
  - Editing a note writes to whichever layer that note is in.
  - A new note goes to the team's layer, so nothing an agent learns in one team reaches its agents in another unless the person moves it. `konnect_memory_write` takes `everywhere: true` to write to the base, and the person can move a note from one layer to the other in the app.
  - Instructions and profiles stay the person's to change, as today, in either layer.

**Schema.** Migration 0065:
- Adds the team's id to `agent_profile`, `agent_note` and their version tables. It is null for the base, and otherwise references the team, on delete cascade, so erasing a team removes its layers.
- The keys become unique indexes on `(owner, coalesce(<team id>, ''), name)` and `(owner, coalesce(<team id>, ''), profile, name)`.
- No row changes: today's rows are the base.
- The `agent_profile_own_is_words` check holds for every layer.
- The lock, the hourly budget, the version history and the purge stay per person, across all of their layers.

**Leaving a team.** The layer is kept, so it is there again if the person comes back, and they can remove it from the app. Archiving keeps it; erasing removes it.

**Server.**
- Every config verb takes an optional `layer: 'base' | 'team'`.
  - Reads default to the merged view in the session's team, and say which layer each field and note came from (`from: 'base' | <team>`).
  - Writes default as described in "Where a write goes" above.
- `konjir_read_agent_config` returns the merged view an agent runs with.
- `signalConfig` tells the base's listeners in every team the person is in. Today it tells only the writing session's team, so a change in another team goes unheard until a restart.

**konnect (the CLI and its MCP server).**
- The memory tools show the merged index with each note's layer, and write as described in "Where a write goes".
- The system prompt names the team's layer: "Memory: yours in every team, and yours in <team>".
- `konnect config` and `konnect memory` take `--here`.
- The man page, `help.ts` and `README.npm.md` change where they say "yours in every team".

**App.** The Instructions, Profiles and Note screens get the layer switch, and they mark what the team's layer sets or hides (built: `apps/konnect-mobile/README.md`, *A layer per team*):
- Instructions: two fields, every team's and "<team> only", with the line that the team's are read after and win.
- A profile: the merged view, each field the team's layer sets marked, with "Use every team's" (`use_base`); a switch, "Every team" or "<team> only", for where Save writes. One only the team has says so; making one asks which layer.
- Memory: the merged index, each note's layer marked, a team's note that hides every team's saying so, the hidden one still opened. Moving a note to the other layer is a write there, then a removal here.
- History: each version's layer, opened and put back in it.
- Against a server before layers, none of it shows, and no `layer` is sent.

**Tests.**
- Engine:
  - Merging: instructions extended, profile fields overridden, notes shadowed.
  - Where writes go.
  - Isolation between two teams: a team note is never seen in another team.
  - Erasing a team removes its layer.
  - The budget and the lock span all layers.
  - The undo of 0065.
- The test that pins "the same in every team" (`agent-config.test.ts:375`) becomes one that pins the base being the same in every team and the layer not.
- The konnect and app tests follow.

## Order of work and what's out of scope

1. Links first, because they move every screen's file, and part 2's search screen and part 3's switch build on the new routes.
2. Search second, then layers. Each is a pull request with an independent review and green CI, as always.
3. One release, with the snapshot that a release with new migrations needs.

Left out for now:
- Threads: a reply is still a pointer. Search finds replies like any message.
- Searching across teams.
- Opening the app from a web link.
- A tab per team on the web.
