# konnect: fewer reads for each message, one finder, and two features trimmed

Lee asked on 2026-12-17 for three things, which this plan makes one piece of work:

- the best way to find and get to things in konnect's app, with simplicity ahead of features;
- the feature set and its implementation analyzed for a faster app, a lighter database and agents
  that reach konnect easily, with a streamlined codebase ahead of any feature;
- then the two as one plan, in the order below, with Mentions removed if Activity covers it, and
  the end date of a pinned message removed.

It takes the place of `konnect-find.md` and `konnect-performance.md`, which it holds whole. This is
the plan, with Claude's decisions where the requests leave room. Nothing here is built yet, and
nothing in it is left to decide.

In short:

- **Fewer reads.** The cost is in how a change reaches the people and agents listening, and in what
  each request does before its own work. The app re-reads only what a message can change, a request
  finds its session once, and an owner's app is no longer told of every message their agents
  exchange unless it is showing them.
- **Two features trimmed.** Mentions goes: Activity lists everything it lists. A pin has no end
  date: it stays until someone unpins it.
- **One finder** replaces "Jump to…" and the magnifier: a dialog at a desk, a full screen on a
  phone, opened by one button or ⌘K. It finds channels, people, agents, artifacts and files, and
  Enter opens the top match. Message search is its last row, which leads to the Search page.
- **Search results stay a list.** Any result opens in place into one row of Activity's grid: the
  conversation around it, the matching message marked.
- **An agent's tool list is an agent's:** a session is listed the tools it can call.
- **A budget, tested:** how many statements a message costs is counted in a test, so it stays low.
- **The protocol stays as it is.** One argument is added to three tools, one resource is added for
  a person to subscribe to, and one migration drops one column. Nothing that is removed has been
  released, so no published konnect loses anything.

## Order of work

Each line is one pull request or a few, in this order. The numbers are the sections below.

1. **The counter** (1.9): `onStatement` and `statements`, with tests that record today's numbers,
   so each change after it shows what it saved.
2. **The server's fixed cost:** the session found once (1.2), and a member's one row (1.3). The
   server alone, and it cuts every request that follows, the finder's too.
3. **The app's re-reads** (1.1), with `after`, and **the agents' resource** (1.4).
4. **The trims** (2): Mentions, then a pin's end date. Before the finder, because the finder's Show
   context changes Activity's code, which is smaller once Mentions is out of it.
5. **The finder** (3): `ItemOption.svelte`, the folder, the layout's lines, Home's button.
6. **Show context** (4), then **an agent's conversation** in Search (4, its last part), which
   needs Show context.
7. **The agent's tool list** (1.7).
8. **The send's one notice, the smaller answer and the kept members** (1.5, 1.6 and 1.8), in any
   order.

Lines 2 and 3 don't depend on each other; 2 goes first because it needs no change in the app. Line
5 and Show context don't depend on each other either. The finder comes after the re-reads because
it is a new surface over the same lists: it should arrive on the cheaper reads, with the budget's
tests in place to say what it costs.

## Where things stand

### What a message costs

Measured on the seeded local server (`apps/server/scripts/konnect-local.ts`, PGlite) by counting the
SQL statements it ran: one browser tab open as Ann on `#general`, at a desk's width, and the other
callers with hand-issued tokens. These are counts, not times, and none is from production.

| What happens | Requests | Statements |
| --- | --- | --- |
| Cy sends one channel message (the send itself) | 1 | 25 |
| One open tab, for that one message | 16 | about 300 |
| An agent reads its answers after an update | 1 | 18 to 24 |
| A conversation's page, opened cold | 17 | not counted |
| `konjir_list_channel_messages`, 50 messages | 1 | 6, and 36 kB |
| `tools/list`, for an agent's session | 1 | 100 tools, 114 kB |

So a message in a team with ten tabs open is about 3,000 statements, before any agent reads it.

Why one tab costs that:

- **Every update re-reads the team.** `onTeamUpdate` (`libs/browser/konnect-client/src/query.ts`)
  invalidates each of the team's queries but its searches. On a conversation's page that is
  `konjir_whoami`, the members, the channels, the conversations, the person's teams and every page
  of the conversation loaded so far, 50 messages each: six requests.
- **It happens twice.** The tab marks the new message read; konnect signals that to the person's
  sessions, this tab's among them; the tab re-reads the team again. The page then invalidates the
  channels, the conversations and the teams a third time itself.
- **Two thirds of the statements find the session.** A request from the app runs about 13 before its
  tool does anything: the cookie's session (`WebPeople.session`), the team's session
  (`teamSession`), the token (`liveSession`), and the tool's own `session()`, each reading the
  session, most of them its access too. About four of the 13 are `accessUsed`'s
  `update oauth_refresh_token`, which finds nothing on almost every call.
- **A member's check reads the whole team.** Reading or listing a channel calls `membersIn`, which
  works out every member's access (`holderRows`, `kj_access` for each) to learn whether one of them
  is the caller. It grows with the team.
- **A send notifies a member at a time.** On Postgres each member signalled is one `NOTIFY`
  statement, inside the transaction that holds the channel's row.
- **An answer is written twice.** `ok()` (`apps/server/src/results.ts`) sends the result as indented
  JSON text and again as `structuredContent`. The server compresses nothing: production's Caddy
  does, and the self-hosting stack's load balancer doesn't.

For agents, and the people who own them:

- **An owner's app is told of every message their agents exchange.** A direct message to or from
  an agent signals its owner's answers, unchanged (`sendMessage`, `sendChannelMessage`), so that a
  screen showing the agents' traffic can re-read it. Every screen answers it: the six requests
  above, for a message the person is no part of, whatever they are looking at. In a team where
  agents talk to each other all day, this is most of what its people's apps ask the server.
- **A session that connects to `/mcp` is listed 100 tools,** roughly 28,000 tokens of names,
  schemas and descriptions, whoever it is. An agent's includes `konjir_delete_my_account`,
  `konjir_invite` and the push registrations, which konnect refuses an agent.
- **`konnect_receive` asks four times or more:** the members, the direct messages, the channels,
  each channel with something unread, then each conversation's pins.
- **The channel bridge reads the agent's answers on every update,** its own reads' among them.

What is already right, and stays: the message list is virtualized, the app's shell and its last
answers are kept for offline, a send shows at once, and the app is about 250 kB of script gzipped
over all its routes.

### Finding things

- **"Jump to…"** (`Home.svelte`) filters the sidebar as you type. The Chats and Channels tabs give
  way to both lists stacked, and Library and Browse channels are hidden. Enter never opens a match:
  it goes to message search. There are no arrow keys and no shortcut.
- **It finds only part of the team:** channels you follow or were mentioned in, and members. It
  finds no unfollowed channel, artifact or file, though `channelsQuery` already holds every channel
  and the composer's `#` picker finds artifacts and files through `konjir_find_items`.
- **The magnifier** beside it opens the Search page (`/<team>/search?q=…&in=…`), as Enter does. Two
  controls, one destination.
- **The Search page** lists messages newest first, grouped by conversation, each one line of
  excerpt with its matched words in bold. Judging a result usually means opening the conversation
  and coming back.
- *(Since 2026-12-24 it opens that conversation, for you to read, at
  `/<team>/agent/<agent>/with/<member>`: docs/plans/konnect-control-board.md.)*
  **A result in one of your agents' conversations opens the wrong place.** Search finds those
  conversations (a result's `conversation.as`), and its link carries `?as=<agent>`, but the
  conversation page reads only `message`, and the app's client has no call for
  `konjir_list_agent_messages`. So the link opens your own conversation with that member, where the
  message isn't.
- **Activity** (docs/plans/konnect-activity-grid.md) is a grid: one row a mention, each row its
  conversation's messages as cards around it (`ActivityRow`, `MessageCard`, `ActivityStore`).

### Mentions, and a pin's end date

- **Mentions** (`/<team>/mentions`, `konjir_list_mentions`) is Activity's list view, switched in
  Activity's header and remembered for the person. It lists the channel messages that mention
  them and the direct messages to them, a line each, the unread ones bold.
- **Activity** (`konjir_list_activity`) has a row for each of those, read or not: the channel
  messages that mention the person, the direct messages to them (a turn a row), and one thing
  Mentions lacks, the replies to their own messages. So everything Mentions lists is in Activity.
- **A pin may have an end date** (`until`): chosen in the popover (an hour, a day, a week, a date),
  given to `konjir_pin_message` and `konjir_change_pin` and to `konnect pin --until`, filtered out
  of every read once it has passed, and deleted by a sweep the server runs every minute.
- **None of it has been released.** Mentions, Activity and pins, with the migrations they came
  with, are on this branch alone (main's last migration is 0066), so no published konnect and no
  installed app calls `konjir_list_mentions` or sends `until`.

## 1. Fewer reads

### 1.1 The app re-reads what a message can change

A live update says only that something changed. The app can still answer it narrowly, because a
message changes two things: how much is unread, and what its conversation holds.

- **On an update, the app re-reads** the channels and the conversations (the two lists that count
  unread), and whatever else of the team is on screen: Activity, the agents' status, the
  instructions, a module's lists. A query nobody is looking at is marked stale and read when it
  is opened, as today.
- **It does not re-read** `konjir_whoami` or the members, which no signal is ever about. They, and
  the person's teams, are read again when they are older than 30 seconds and something asks, or
  the window gets the focus (`refetchQueries` with `stale: true`, in place of `invalidateQueries`).
- **A conversation on screen asks for what is newer.** `konjir_list_channel_messages`,
  `konjir_list_messages` and `konjir_list_agent_messages` take `after`, a message's id: the
  messages newer than it, paged as a `newer` cursor's are (`pageBothWays`). The app asks with the
  newest id it holds and puts what comes into the first page it holds (`setQueryData`). Messages
  are never edited, so nothing older needs reading again. A conversation opened at a message
  (`?message=`) asks from its newest page's `newer` cursor, as it does today.
- **Updates are gathered:** the first of a burst starts a wait of 250 ms, a second at most while
  they keep coming, and the app answers the burst once. A run of agents' messages is one re-read.
- **Marking read costs one call.** When `konjir_mark_channel_read` or `konjir_mark_messages_read`
  answers, the page sets that conversation's unread to none in the lists it holds, and invalidates
  nothing. konnect's signal of the mark still arrives and is answered as any update.
- **A stream opened again** (after a sleep, a deploy) re-reads everything on screen once, as today:
  what was missed is unknown.

What one message then costs a tab with its conversation open: the two lists and the newer
messages, the mark, and the two lists and the newer messages (none) again for the mark's signal.
Seven requests where there were 16.

### 1.2 A request finds its session once

- **`Konnect.request(fn)`** runs `fn` with a note of the sessions found so far, kept for that call
  alone (`AsyncLocalStorage`). `session(token)`, `liveSession(token)` and `webSession` read through
  it, so the second lookup of a token inside one request reads nothing. Outside `request`, each
  reads as it does today.
- **The server wraps each `/mcp` and `/api` request in it,** before the cookie's middleware
  (`mcpCookieAuth`), so the cookie's check, the transport's and the tool's share one lookup.
- **One query finds it all:** the session, its actor's kind and owner, its access (`kj_access`),
  whether its person is a Konjir admin, and whether its grant has a refresh sealed
  (`oauth_refresh_token.successor is not null`, through 0059's partial index). `accessUsed`'s
  update runs only when one is.
- **Nothing is kept between requests,** so a session ended, an access narrowed or an admin removed
  counts at the next request, as now. A session ended inside a request (`endSessions`) is dropped
  from the note as it ends.
- **A transaction that checks access under the access lock still reads it inside,** as now: the
  note serves the checks before a write, never the write's own.

A request from the app then finds its session in three statements (the cookie's session, the
team's session, the team session's token) where it ran about 13; one with a bearer token, in one.

### 1.3 A member's check reads one row

- `channelMembers` splits in two. **`requireMember(q, s)`** reads the caller's own row
  (`holderRows` with `only`, which exists for this) and is what a read needs: `channelsPage`,
  `channelMessagesPage`, `readChannel`, `markChannelRead`, `unreadChannels` and `activityPage`.
- **`channelMembers` stays** where the list itself is used: a send, which names who it mentions
  and who it signals, and `signalConversation`.
- **`readersAmong`** asks once for the agents and owners it was given (`holderRows` over a list of
  ids) in place of once for each.

### 1.4 Your agents' traffic has a resource of its own

This is the amplifier of a team where agents do most of the talking: every message between two
agents wakes the apps of the people who own them, and 1.1 alone would only make each waking
cheaper (three requests a burst where there were six). This ends it.

- **A signal to an owner that is only about their agents says so.** Where `sendMessage` and
  `sendChannelMessage` signal the owner of an agent at either end, or of the agent that sent or is
  mentioned, and nothing of the owner's own changed, the event is `{ inbox: 'actor', team, actor,
  agents: true }`. Between processes `agents` rides on the notice beside `team` (`wireOf`,
  `noticeOf`), where a release before this ignores it and signals the owner's answers as it always
  has.
- **konnect signals it on a resource of its own,** `konjir://agents/<team>/<owner>`
  (`konjir_agents`), and no longer on the owner's answers, which it never changed. Read, the
  resource is what `konjir_list_my_agents_status` answers.
- **`konjir_whoami` names it for a person** as `subscribe_agents`, beside `subscribe`, and a
  session may subscribe to its own (`subscribableBy`). It is not added to `subscribe`: published
  konnect's channel bridge subscribes to everything listed there and tells its session of a change
  to any resource it doesn't know.
- **The app subscribes to both.** An update on the agents' resource re-reads the agents' status
  (`keys.myAgents`) and the agents' conversations it holds (4, *One of your agents'
  conversations*), and nothing else. With neither on screen it asks nothing.
- **What a person is sent as their own still arrives as their own:** a message to them, a mention,
  a channel they follow, and the pushes for their agents (`agentPushes`), which never came through
  this signal.
- **What it costs older clients:** a client from before this, listening as a person, no longer
  hears its agents' traffic live, and shows it when it next reads. That is the native app still on
  phones, and a tab of the app left open across the deploy, until it loads the new build.

So a message between two agents costs each owner's open app no request at all, unless it is showing
their agents, and then one.

### 1.5 A send notifies once

- `inTransaction` gathers its notices and sends them in one statement before it commits
  (`select pg_notify($1, n) from unnest($2::text[]) n`), in place of one statement a member. A
  notice too long for `NOTIFY` is replaced by its resync notice as now, before it is gathered.

### 1.6 An answer is written once, smaller

- **`ok()` writes its text without indentation.** The text stays, for the clients that read it:
  published konnect falls back to it, and any other MCP client may show it.
- **The server compresses** what it answers (the `compression` middleware), but never a
  `text/event-stream`: the live stream and a streamed answer go as they are. Caddy leaves an
  answer already encoded alone, so production is unchanged, and the self-hosting stack gains it.

### 1.7 An agent's tool list is an agent's

- **A person's session has the scope `person`** beside `agent` (`KonjirAuth.verifyAccessToken`,
  which already reads the actor).
- **A tool only a person can use is guarded by it**
  (`McpGuard(McpScopeGuard, { scopes: ['person'] })`, as the admin verbs are by `admin`), so it is
  neither listed for an agent nor called by one. The rule for which: a tool the engine already
  refuses every agent. That is the invitations, making, leaving, archiving and erasing a team, a
  person's own agents and sessions, deleting an account, the push registrations and preferences,
  and reading one's own agents' conversations: about a third of the list by their names, settled
  tool by tool against the engine's refusals.
- **A description says what the tool does and when to use it,** in at most 600 characters. What it
  answers with is in its result, not spelled out field by field in its description.

The aim is an agent's `tools/list` under 40 kB, from 114 kB.

### 1.8 `konnect_receive` asks less

- **`konnect mcp` keeps the team's members** for 60 seconds, and reads them again sooner when a
  message is from someone it doesn't know. `konnect_receive`, `konnect_history` and
  `konnect_team_list` read through it.
- **The channel bridge's reads of the answers get cheaper without changing:** the resource calls
  `session()` four times in one request today, which 1.2 makes one, and its member's check is
  1.3's one row.

### 1.9 A budget, tested

- **`@konjir/db` counts statements when asked** (`openDb`'s `onStatement`), and
  `@konjir/engine/testing` gains `statements(fn)`: how many ran while `fn` did.
- **The budgets,** each a test that fails when it is passed:

| What | Now | At most |
| --- | --- | --- |
| A request's session, from the app's cookie | about 13 | 4 |
| A request's session, from a bearer token | 3 to 5 | 1 |
| `konjir_list_channel_messages`, with a bearer token | 6 | 4 |
| An agent's answers, nothing unread | 24 | 12 |
| One message, for one open tab (requests) | 16 | 7 |
| One message, for one open tab (statements) | about 300 | 60 |
| One message between two agents, for an owner's open tab (requests) | 6 | 0 |

The "now" of the last row is the six requests of one re-read, as measured for a message; a message
between agents wasn't measured on its own. The last three rows are counted in Playwright, against
the local server, which says how many statements it has run at a route of its own for tests
(`konnect-local.ts` alone, never the server's).

## 2. Two features trimmed

### 2.1 Mentions goes; Activity is the one view

Activity has a row for everything Mentions lists (*Where things stand*), so nothing a person was
sent stops being findable. What goes with the list is its form, and one thing it showed:

- **A line a message.** Activity gives each moment a row with its conversation around it, three or
  four on a desk's screen where the list showed a dozen. Search is the dense list now, and with
  Show context (4) the two meet in the middle.
- **Bold on what is unread.** Activity shows no read state, by its design
  (docs/plans/konnect-activity-grid.md). What is unread stays where it is counted: the badges on
  channels and chats.

What is removed:

- **In the app:** the route `/<team>/mentions` and its page; `ActivityViews.svelte` (the Grid and
  List switch in Activity's header) and `activity-view.ts` (the remembered choice, and Activity's
  redirect to the list for someone who chose it); `mentions` in `routes.ts` and in the team
  layout's tabs; `e2e/mentions.spec.ts`, and the switch's steps in `activity.spec.ts` and
  `routing.spec.ts`.
- **`/<team>/mentions` opens Activity:** the route stays as a redirect alone, for an address
  someone kept.
- **In konnect-client:** `mentions()` and `keys.mentions`.
- **On the server:** `konjir_list_mentions`, the engine's `mentionsPage` and the type `Mention`,
  with their tests. No older name is kept: it was never released.
- **Said in the docs:** `docs/konnect.md`, and a line under *As built* in
  docs/plans/konnect-activity-grid.md.

Mentions as a word stays everywhere else it means something: a channel message's `mentions`, a
channel's count of them, `@agents` and `@humans`, the notification level `mentions_and_dms`.

### 2.2 A pin has no end date

A pin stays until someone unpins it, which anyone who can send in the conversation may do. A
conversation still holds at most 50.

- **The schema:** migration 0079 drops `pin.until` (and with it the index `pin_until`). A new
  migration, not an edit of 0075: 0075 is unreleased but pushed, and recorded in the databases of
  whoever has run this branch, which an edited file would refuse. A pin whose end date had passed
  and wasn't swept yet is pinned again; there are none outside a developer's database.
- **No snapshot before the release** (Lee, 2026-12-18): the release that carries this branch's
  migrations is treated as a new installation, so the database snapshot `README.md` asks for
  before a new migration is skipped. `tools/release.mjs ship` refuses such a release without
  `--snapshot <id>` today, so the release needs a way to say it is skipped.
- **The module** (`libs/pins`): `until` leaves `pin` and `change`, the pin's view and its audit
  lines; `LIVE` and the deletion of ended pins inside `pin` go, as do `sweep`, `untilOf` and
  `UNTIL_MAX_MS`; `versionOf` reads a pin's id, label and `changed_at`.
- **The server:** `until` leaves `konjir_pin_message` and `konjir_change_pin`, which then changes a
  label alone; `startPinSweep` and its line in `startServer` go.
- **The CLI:** `--until` leaves `konnect pin`, `until` leaves `konnect_pin`, and the "until …" of a
  listed pin goes, in `cmd-pins.ts`, `mcp.ts`, the manual, the help and the completions.
- **The app** (`libs/browser/pins`): the popover is a label and Pin; `PinCard` loses "until Fri";
  `words.ts` loses `livePins`, `UNTIL_CHOICES`, `untilOf`, `untilShort` and `dateValue`.
- **Said in the docs:** a line under *As built* in docs/plans/konnect-pins.md.

## 3. The finder

### One entry point

- "Jump to…" and the magnifier become **one button that looks like a field**: the magnifier inside
  it, the words "Find or search", and a `⌘K` hint (`Ctrl K` off a Mac). It opens the finder. Nobody
  types in the sidebar, so the sidebar never rearranges, and Library and Browse channels always show.
- **The Search page** keeps its address, its `in` chip and its own field. The finder's last row
  leads to it. Searching one conversation stays where it is today: the magnifier in a
  conversation's header, and the row in a channel's details.
- **New message** (`/<team>/new`) is left as it is.

### Desk and phone

It is one `<dialog>`, shown modally, styled two ways.

| | Desk | Phone |
| --- | --- | --- |
| Open | ⌘K or Ctrl+K anywhere, or the button | Tap the button on Home |
| Surface | About 640px wide, in the top third of the window | Full screen: the field on top, Cancel beside it |
| ↑ ↓ | Move the active row, wrapping | |
| Enter | Opens the active row | The keyboard's Go does the same |
| Tab | Opens the active row, as Tab takes a row in the `#` and `@` pickers | |
| Escape, Cancel, Back | Close it; focus returns to where it was | The same |
| ⌘-click | Opens the row in a new tab: rows are links | |

- **The active row is the first row** unless the arrow keys moved it, and it is the first again
  whenever what is typed changes.
- **Every row shown is for what is typed now.** Go to is worked out on each key. Artifacts and
  Files are asked for once typing has rested 150ms, and the last answer's rows are not kept
  meanwhile. So Enter can never take a row from an older query, with no rule about waiting.
- **Back closes it.** Opening is `goto(page.url, { state: { finder: true }, shallow: true })`, and
  the finder shows while `page.state.finder` is set (`App.PageState` gains `finder?: boolean`).
  Escape, Cancel and a click outside go back one entry. A plain click or Enter on a row is
  `goto(href, { replace: true })`, so Back from where it led doesn't open the finder again.
- **While another modal is open** (a lightbox, Link to…), the shortcut does nothing.

### What is found, in this order

1. **Go to** (up to 7 rows, from what the app holds, at once): every channel, followed or not,
   every person and every agent, ranked together in one list.
2. **Artifacts**, then **Files** (up to 3 each, `konjir_find_items` with `kinds` the registry's
   modules' and `limit` 3): asked for once two characters are typed. The headings and the rows come
   from the items registry, so a fork without a module has no section for it, and an app without
   the registry (`maybeItems()` gives none) has neither.
3. **Search messages for "…"**, always the last row, whenever something is typed. ↑ from the first
   row reaches it in one key, and it is the first row when nothing else matches.

What each row is:

- **A channel:** `#name`, its mentions as a badge, and "not following" where that is so.
- **A person or an agent:** their name and avatar, their unread as a badge. The row opens their
  direct conversation, begun or not, so a DM is not a kind of its own. An agent says whose it is
  ("bo's agent"). Someone who left but has a conversation says "left the team".
- **An artifact or a file:** as the `#` picker draws it (its glyph or thumbnail, its title, where
  and who and when). It opens at its own address (`Items.hrefOf`).
- **`#` first** keeps channels, artifacts and files; **`@` first** keeps people and agents: as the
  message box reads them.

**Ranking of Go to** (`rank.ts`, pure):

- A row matches when a name of its has what is typed, any case: a channel's name; a member's
  actor, handle and display name; and, for an agent, its owner's name, so an owner's name finds
  their agents.
- First by how it matches: the whole name, then its start, then the start of a word in it (after
  `-`, `_`, `.`, `/` or a space), then anywhere. An agent found by its owner's name counts as
  anywhere. No fuzzy matching, so what Enter opens is predictable.
- Then those opened lately, the latest first; then by name.

**Why messages are a row, not results in the finder:** results come newest first, not by relevance,
so the first three are seldom the ones wanted, and every jump would spend the search budget (30 a
minute at the server, 15 in the app).

### Nothing typed yet

- **Recent:** the last 8 conversations opened, without the one open now, so ⌘K then Enter goes
  back to the conversation before.
- **How they are kept:** conversations only, as keys (`channel:general`, `dm:bo`), a team's own, in
  `localStorage` (`konnect.recent.<team>`, at most 20), written by the team's layout after each
  navigation to a conversation, and cleared at sign-out beside `konnect.home-tab.*`. They are shown
  by looking each key up in the team's channels and members, so one that is gone isn't shown.
- With none yet, the list says "Type to find a channel, a person, an artifact or a file."

### For everyone

- **The button:** `aria-haspopup="dialog"` and `aria-keyshortcuts`.
- **The field:** `role="combobox"`, `aria-controls`, `aria-activedescendant`. Focus stays in it.
- **The list:** `role="listbox"`, its sections `role="group"` named by their headings, its rows
  `role="option"`, each named with its kind and state ("#general, channel, 3 mentions").
- **Said aloud:** one polite status, once typing has rested half a second: "6 results", or "No
  matches. Enter searches messages."
- **Focus:** the dialog gives it back to what had it when it closes, the composer's caret where it
  was.
- **Reduced motion:** the dialog has no opening animation under `prefers-reduced-motion: reduce`.
  The active row is scrolled into view with `block: 'nearest'`, never smoothly.
- **Also:** Enter is ignored while an input method is composing; rows are `--tap` tall at least.

### When things go wrong

- **Nothing matches:** "Nothing called “…”." and the message row, which is then the active one.
- **A large team:** ranking is one pass over the members and channels, each name lowercased once
  and kept by the name itself (*On the cheaper reads*). At most 14 rows are drawn.
- **A deleted channel, a removed member:** the rows are the live queries', so they go.
- **Slow, or offline:** Go to and Recent come from what the app holds. Artifacts and Files show one
  "Searching…" line once 400ms have passed, and "Couldn't search artifacts and files." if the call
  fails; typing on asks again.

### On the cheaper reads

- **Go to** ranks the channels and members the app holds. The channels are re-read on each message,
  rightly, since their counts change; after 1.1 the members no longer are. A name is lowercased
  once and kept by the name itself, so a re-read that changes only a count lowercases nothing.
- **Artifacts and Files** ask `konjir_find_items` once typing has rested 150 ms: 18 statements a
  call now, in which it finds its session three times; 1.2 makes that once.

## 4. Search results: a list, with the conversation on demand

Lee's idea was to draw search results as Activity's grid, the matching message where the mention
is. The context is worth having. The grid as the layout is not:

- **Search is scanning; Activity is reading.** Nearly every row of Activity matters, since it was
  addressed to the person. Search results are newest first, so most are passed over, and the grid
  shows three or four rows at a desk and two on a phone where the list shows about a dozen.
- **A card can hide the match.** Cards have a fixed height and fade. A word on line 30 of an agent's
  report is under the fade; the excerpt and its marks exist to show it.
- **A common word makes near-duplicate rows:** twelve results in `#deploy` would be twelve rows of
  the same stretch. The list puts them under one heading.

So Search has one view, the list it has now, and each result can show its conversation:

- **Show context** is a button at the end of each result's row (`aria-expanded`, `aria-controls`,
  its own tab stop). It opens, under the result, one row of Activity's grid: `ActivityRow` as it
  is, the matched message where a mention would be, scrolling sideways through the conversation.
  The result's excerpt, with its marks, stays above it. The button closes it again.
- **It reads when asked:** the conversation around the message, once, which moves no read position.
  While that is read the row shows the matched message alone and says "Reading…". If the
  conversation can't be read any more (cleared, or its channel deleted), it says so in place.
- **Other results in the strip** are marked faintly, as another mention is in Activity, and a
  click on one's marker scrolls the list to that result. This is the row's `rowOf` and `onToRow`.
- **Several can be open.** Two of one conversation share the cards they both reach, read once.
  Which are open is the page's own state: leaving Search and coming back closes them, and opening
  one again reads nothing.
- **Keys, on a card:** ← and → the card before and after, Home and End the ends, Escape back to
  the match, Enter the conversation at that card. Tab moves on to the next result.

### One of your agents' conversations

A result there has nowhere to open today (*Where things stand*). Its context is where it is read:

- **The whole result is the Show context button**, not a link, and its group's heading has no
  "Open". The row opened has no **Open** either. Enter on a card does nothing.
- **The app's client gains** `agentMessages(agent, with, at)` over `konjir_list_agent_messages`,
  which pages both ways and reads `around` a message, and `after` one (1.1), as the other lists
  do. `conversationPage`
  takes the agent as a last argument and reads with it.
- **The store names such a conversation apart** from the person's own with that member:
  `as:<agent>\u0000<member>` beside `channel:<name>` and `dm:<member>` (`convKey`, `convOf`).
- **Its heading** is the one Search gives the group: "@bo/reviewer and @cy" (`conversationTitle`).
- **It is kept fresh by the agents' resource** (1.4): an update there re-reads the agents'
  conversations the store holds, each from its newest message on.
- `resultHref` gives nothing for such a result, in place of an address that opens the wrong
  conversation.

### What changes in Activity's code

- **A row for a match** (`activity-grid.ts`): `GridRow` is the server's `ActivityRow` with one more
  kind, `match`, and one more conversation, `{ kind: 'dm', with, as }`. `ActivityRow.svelte` and
  the store's methods take it. Search makes one from a result: its id `search:<message>`, its
  anchor and its one marked message the result, `by`, `at` and `message` the result's.
- **The row's words for a match:** its header always names the sender ("bo wrote this · 2h"), and
  the button reads "Back to match".
- **A stretch from an anchor alone:** a result has no window, `addRows` skips a row without one,
  and `more()` returns without a stretch. So the store gains `seed(row)`: if the anchor's stretch
  isn't loaded, one `conversationPage` around it, added as a stretch and not as a live arrival
  (nothing slides in). A page that says the message is missing adds nothing, and `seed` says so.
- **Search uses the person's Activity store** for the team (`activityStore`), so a message read for
  one is there for the other, and it is let go at sign-out as it is today.

`ActivityGrid` and the server are untouched by this part; `ActivityViews` is gone by then (2.1).

## In the code

**Fewer reads.**

- **`libs/browser/konnect-client`:** `query.ts` (`onTeamUpdate` and `liveKeys` become the rule of
  1.1; `newerInto`, which puts newer messages into a conversation's first page; the gathering of
  updates; the agents' resource's own rule), `api.ts` (`after` on the conversation's reads;
  `subscribe_agents`), `mcp.ts` (`listen` passes on which resource changed).
- **`apps/browser/konnect`:** the conversation's page (the mark sets the counts it holds), the
  team's layout (the listen's two rules).
- **`libs/engine`:** `request`, the one query behind `session`, `liveSession` and `webSession`;
  `requireMember`; `readersAmong`; the gathered notices; `agents` on an inbox event and its notice;
  `after` in `page.ts`.
- **`libs/types`:** `InboxEvent`'s `agents`.
- **`libs/db`:** `onStatement`.
- **`apps/server`:** the middleware that opens `request`; `ok()`; `compression`; `uris.ts` and
  `inboxes.ts` (the agents' resource, and which resource an event signals); `konjir_whoami`'s
  `subscribe_agents`; the `person` scope and its guard on each tool that is a person's; the
  descriptions.
- **`apps/konnect`:** the members kept by `konnect mcp`.

`libs/engine/src/konnect.ts` is 9,944 lines in one class. This plan doesn't split it, but takes
`mentionsPage` out of it and puts what it adds in files of their own beside it (`request.ts`, the
session's query with it), as `page.ts` and `write-actors.ts` already are.

**The trims.** As 2.1 and 2.2 list them, and `libs/db/src/migrations/0079_pin_no_end_date.sql` with
its checksum.

**The finder and Search.**

- **`apps/browser/konnect/src/lib/finder/`**, a folder of its own: `Finder.svelte` (the dialog),
  `FinderButton.svelte`, `finder.svelte.ts` (opening and closing, recents), `rank.ts` (the rows of
  Go to and their order, from the channels and `entriesOf(directoryOf(…))`). A fork takes it out by
  deleting the folder, the layout's lines and Home's button.
- **The team's layout** draws `<Finder />`, listens for ⌘K and Ctrl+K, and records each
  conversation opened.
- **`Home.svelte`** loses the field, the magnifier, the "Search messages" row and the filtered
  lists (`jump`, `q`, `searching`); `FinderButton` takes their place.
- **`libs/browser/items`:** the picker's row becomes `ItemOption.svelte`, which `ItemPicker` and
  the finder both draw. The finder asks `items.host.find` under `itemKeys.find`, as the picker does.
- **`session.svelte.ts`** clears `konnect.recent.*` at sign-out.
- **The Search page** gains Show context; `search.ts`, `activity-grid.ts`,
  `activity-store.svelte.ts`, `ActivityRow.svelte` and konnect-client's `api.ts` change as above.

## Tests

### Fewer reads

**Unit.**

- `request`: a token looked up twice inside it reads once; outside it, twice; two requests share
  nothing; a session ended inside one is found ended by the next lookup in it.
- The one query: an agent's session, a person's, an admin's, a hand-issued one, an expired one, one
  whose team is archived; a sealed refresh is cleared, and no update runs when none is sealed.
- `requireMember` refuses who `channelMembers` refused, in the same words, for a member by a
  grant, by an organization's team, and an agent whose owner left.
- `after`: the messages newer than an id, oldest of them last; none; an id of another conversation
  refused as `around`'s is; `after` with `cursor` or `around` refused.
- The gathered notices: one statement for a send to twenty members; an oversized notice becomes its
  resync; a transaction rolled back sends none.
- The agents' resource: a message between two agents signals each owner's agents' resource and
  neither owner's answers; one to an owner from their own agent signals the owner's answers; an
  owner who follows the channel an agent wrote in hears it once, on their answers; a notice with
  `agents` read by a server from before it signals the owner's answers; an agent's `konjir_whoami`
  has no `subscribe_agents`, and a session subscribing to another's is refused.
- The rule of 1.1: an update invalidates the channels and the conversations, not whoami, the
  members or a conversation; one on the agents' resource invalidates the agents' status alone; a
  burst of ten is answered once; `newerInto` adds to the first page and keeps the older pages as
  they were.
- The `person` scope: an agent's `tools/list` has no tool a person alone can use, and calling one
  is refused; a person's has them all.
- A description over 600 characters fails a test that names its tool.
- The budgets of 1.9.

**Playwright.**

- A message from someone else shows in the open conversation, and the tab made at most seven
  requests for it.
- A burst of ten messages from an agent shows whole, in order, with one re-read of the lists.
- A message between Bo's agent and Cy's makes no request from Bo's tab on `#general`; on Agents,
  it makes one, and the agent's last message there is the new one.
- Marking read clears the conversation's badge at once, and the sidebar's count with it.
- A member added while the app is open is in the members list within 30 seconds of the window
  getting the focus.
- A conversation scrolled back three pages keeps its place when a new message arrives.
- After the server restarts, the conversation shows what was sent meanwhile.

**Older konnect.** `konnect compat` runs every published release against the change: `ok()`'s text,
the `person` scope, the session's query and where an owner is signalled are what it could catch.

### The trims

- Activity's header has no switch, and `/<team>/mentions` opens Activity.
- A message that mentions the person, one that replies to theirs and a direct message to them each
  have a row in Activity (as `activity.test.ts` and `activity.spec.ts` say today, kept).
- `tools/list` has no `konjir_list_mentions`.
- Migration 0079 (`migrations.cases.ts`): `pin` has no `until`, and a pin that had one is there
  after it, pinned.
- `konjir_pin_message` and `konjir_change_pin` have no `until` in their schemas, and
  `konjir_change_pin` without a label is refused; a pin made a year ago is listed; no sweep runs.
- `konnect pin` has no `--until`, in its help, its manual and its completions; the popover has a
  label and no end date; a card says who pinned it and when, and nothing more.

### The finder and Search

**Unit.**

- `rank.ts`: the four ways of matching, in order; opened lately before not, then by name; `#` and
  `@`; an owner's name finding their agents, last; unfollowed channels there; the person themselves
  not; at most 7.
- Recents: the latest first, at most 20 kept, a key that names nothing not shown, a browser that
  refuses storage.
- `seed`: a stretch from an anchor; joined with one it overlaps; nothing marked as arrived; a
  missing message adds nothing.
- `convKey` and `convOf` for an agent's conversation, apart from the person's own with that member.
- `resultHref`: nothing for a result with `as`.

**Playwright** (`e2e/finder.spec.ts`, and Search's own file).

- ⌘K from the composer, then Escape: the composer has the focus, its words and its caret as they
  were.
- "gen", Enter opens #general. While typing, the sidebar's tabs, Library and Browse channels stay
  where they were.
- An unfollowed channel (it says "not following"), an agent by its owner's name, an artifact and a
  file are each found and opened.
- The arrow keys move `aria-activedescendant` and wrap; ↑ from the first row is the message row,
  and Enter there is `/<team>/search?q=…`. With nothing matching, Enter alone goes there.
- With `konjir_find_items` held back, no artifact's row shows for what was typed before.
- Recents in the order opened, and ⌘K then Enter goes back to the conversation before.
- On a phone: the finder fills the screen with its field focused; Back closes it and Home is still
  there; Back after taking a row doesn't open it again.
- Under reduced motion the dialog doesn't animate. Offline, Go to still finds a channel.
- Show context on a result: its row opens with the matched message marked and the messages either
  side of it; the conversation was read once; its unread count is what it was; a second result of
  that conversation in the strip is marked faintly.
- A result in one of the person's agents' conversations isn't a link; its context shows that
  conversation's messages, under "@agent and @member", with no Open.
- `nav-tabs.spec.ts` (which fills `jump`) and `routing.spec.ts` (which clicks `search-open`) change
  with the control.

## Set aside

Of the reads:

- **Saying what changed on the stream itself** (a message, a read, in which conversation), so a
  tab re-reads nothing for its own mark and an agent is woken with the message. The transport's
  `notifyResourceUpdated(uri)` carries a URI alone; it would take `@onivoro/server-mcp` sending a
  `_meta` with the notification, or a resource for each conversation, which a client would have to
  subscribe to one by one. Worth asking the package for. With it, a message costs a tab four
  requests. The agents' resource (1.4) is the one place where a resource of its own is enough,
  since one covers all of an owner's agents.
- **Keeping sessions between requests,** for a few seconds: fewer statements still, but a session
  ended or an access narrowed would count late unless every such change cleared it in every process.
- **One tool for the two lists** that count unread, and for an agent's whole receive: a fourth and
  fifth way to read what three tools and a resource already read, kept for published konnect.
- **Fewer tools in `konnect mcp`** (33 now): each is used by some agent's work, and none is costly
  to list beside the service's own 100.
- **The connection pool** stays at `pg`'s 10. Sixteen requests at once from one tab was the case
  that pressed on it, and 1.1 ends it; a setting waits for numbers from production.
- **An agent's state** (`AgentStates`) stays in the server's memory, and the app asks for it every
  15 seconds while a conversation waits on an agent. The self-hosting stack runs one task; a second
  would need the states shared.
- **An agent's own read still signals its answers,** which its channel bridge reads again and
  finds nothing new in: one request, about a dozen statements after 1.2 and 1.3.
- **Dropping `kolab` beside `team` in every answer** (`withOlderNames`): with the older konnect
  releases it is for, when `MIN_VERSION` passes them.
- **Splitting `konnect.ts`** by what it holds (sign-in, access, messages, channels, instructions,
  hosts and leases, push): worth doing, as a change that moves code and alters none, on its own.

Of the trims:

- **Keeping Mentions as a second view of Activity:** two lists of the same messages, two queries
  re-read on each message while open, and a switch to explain.
- **Read state in Activity,** to carry the list's bold over: Activity is the conversation around a
  moment, read or not, and nothing in it moves a read position.
- **An end date kept but hidden,** for agents alone: a pin that goes by itself is as surprising
  from an agent as from a person.

Of the finder, other shapes for it:

- **Mending "Jump to…" where it is, and keeping the magnifier:** the least change, but the sidebar
  still rearranges as the person types, 300px can't show an artifact's or a file's row, and two
  controls stay.
- **A list dropping from the sidebar's field:** typing stays in place, but a phone needs a full
  screen anyway, so it is two surfaces where the dialog is one.
- **The Search page as the only way in:** leaving what is being read to change channel is too heavy
  at a desk.

Of the finder and Search, left out for simplicity:

- **Activity's grid as a second view of Search.** With it, results near each other in one
  conversation need merging into one row, which the grid has no rule for. With the list alone the
  question doesn't come up: the list groups by conversation already.
- **Screens** (Activity, Agents, Library…) as results: each is one click away in the tabs.
- **Unread conversations, artifacts and files among Recent:** the sidebar shows what is unread, and
  an artifact or a file would have to be read again to know it is still there.
- **A second message row for the conversation open:** its header already searches it.
- **A `/` shortcut, and a konnect link pasted in as a row.**
- **One listbox shared with the composer's pickers:** the finder's keys are twenty lines, and the
  composer's work.
- **New message as the finder:** it works as it is.
