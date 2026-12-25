# konnect: Activity as a grid of mentions

Lee asked on 2026-12-17 for an Activity feed in two dimensions:

- The **vertical axis** is the chats and channels where the person was mentioned. Scrolling down
  moves from one mention's conversation to the next. A conversation can appear more than once,
  once for each mention.
- The **horizontal axis** is that conversation itself, newest first. Scrolling sideways moves
  through time around the mention.
- Whether something has been read **plays no part**.

This is the plan, with Claude's decisions where the request leaves room. It is built: see *As built* at the end.

**Changed on 2026-12-22 (Lee): a row's newest messages are on the right**, oldest on the left, so
time runs left to right. Everything sideways below is the other way round from how it is written:
the mention opens about a third in from the right, with the newer card peeking there; scrolling left
loads older messages and right newer ones; ← goes to the older card and → to the newer; Home goes to
the oldest card shown and End to the newest. A live message comes in at the right, and a row at its
newest end scrolls along to show it. Search's Show context draws the same row, so it changed too.

## Where things stand

- **Activity** (`/<team>/activity`, `#lib/activity.ts`) is a list built from what's waiting for the
  person (the answers resource): **unread** mentions, replies to them, and messages past an agent's
  reply cap. Opening one goes to its conversation.
- **Mentions** (`/<team>/mentions`) lists everything that mentions the person, read or not, newest
  first, from `konjir_list_mentions`. That covers channel messages that mention them and direct
  messages to them (each counts as a mention). It's paged and virtualized.
- `konjir_list_channel_messages` and `konjir_list_messages` with `around=<id>` return a page
  centred on a message, with cursors for older and newer pages. Neither moves anyone's read
  position.
- So the data mostly exists. What's new is the shape: one row per mention, each row a horizontal
  window onto its conversation.

## What a row is

**One row per mention**, newest mention at the top. The row's conversation shows once per mention,
so `#deploy` can be row 1 and row 4. That is what the request asks for: each row is anchored on its
own moment.

What counts as a mention, from the person's side:

| In            | A row for                                                                 | Why                                                     |
|---------------|---------------------------------------------------------------------------|---------------------------------------------------------|
| A channel     | each message that `@`-mentions them                                       | The plain case.                                         |
| A channel     | each message that replies to one of theirs                                | A reply is addressed to them as surely as an `@`.       |
| A direct chat | each **turn** of the other member's: their messages since the person last wrote, anchored on the turn's first message | Every DM counts as a mention, so one row per message would flood the grid with rows of the same chat a few seconds apart. A turn is the unit people read. |

- **A burst becomes one row.** Consecutive messages in a channel from **one sender** that each
  mention the person ("@ann can you…", "@ann also…") become one row anchored on the first, with each
  of them marked. The same rule as DM turns, for the same reason.
- **Rows are only for conversations the person can still read.** A channel they've left drops out
  of the grid; its messages are no longer theirs to see.
- **Their own agents' mentions are not included.** Activity is the person's own; an agent has its
  own inbox.
- **No read state.** There's no bold, no badges, no "mark as read", and nothing in this view moves a
  read position. Unread badges elsewhere (DMs, channels) are unchanged by visiting Activity.
- **Messages past an agent's reply cap**, which Activity lists today, aren't mentions. They move to
  a line under the grid's header, "3 messages went past an agent's reply cap", linking to a list.

## What a row shows

```
┌ #deploy · bo mentioned you · 2h ─────────────────────────────── [↺] [Open] ┐
│ ◀ newer                                                       older ▶     │
│ ┌──────────┐ ┌──────────┐ ┏━━━━━━━━━━┓ ┌──────────┐ ┌──────────┐         │
│ │ cy  14:09│ │ you 14:05│ ┃ bo  14:02┃ │ di  13:58│ │ bo  13:40│  …      │
│ │ shipped  │ │ on it    │ ┃ @ann can ┃ │ main is  │ │ preview  │         │
│ │          │ │          │ ┃ you look ┃ │ red      │ │ is up    │         │
│ └──────────┘ └──────────┘ ┗━━━━━━━━━━┛ └──────────┘ └──────────┘         │
└────────────────────────────────────────────────────────────────────────────┘
```

- **The header**, which stays put while the cards scroll:
  - the conversation's title and glyph (`#deploy`, or the member's avatar for a chat);
  - who mentioned them and when;
  - **↺ Back to mention**, shown only once the row has been scrolled away from it;
  - **Open**, which opens the conversation at that message (`?message=<id>`, which search already
    uses).
- **Cards** are the conversation's messages, **newest on the left**, as asked. Scrolling right goes
  back in time, to what led up to the mention; scrolling left goes forward, to what came after it.
  - Each card shows the sender's avatar, name and time, then the message as the conversation
    renders it, with its markdown, files and references, sized for a card.
  - A card is fixed width and fixed height. A longer message fades at the bottom, and **Show all**
    expands it in place, so the row grows for that card alone.
- **The mention's own card** is marked with the accent edge and tint (`--accent-soft-strong`, as
  the open conversation is in the sidebar). Every card in a burst or turn is marked.
- **Where a row starts:** its mention card sits about a third of the way in from the left, with the
  first newer card peeking in on its left. So it's obvious at once that there's more both ways.
- **Time gaps.** Between two cards more than an hour apart there's a slim divider with the gap
  ("3h", "Tue").
- **Another mention of the person in the same window** (one that has its own row further down) is
  marked more faintly, and clicking its marker scrolls the grid to that row.
- **Sizes:**
  - Desk: cards 300px wide, rows about 240px tall, so three or four rows and four cards are in view.
  - Phone: a card is 82% of the screen's width, so the next one peeks in, and a row is about 45% of
    the screen's height, so two rows are in view.

## Scrolling and moving around

- **Native scrolling on both axes.** Each row scrolls sideways itself (`overflow-x: auto`) with
  snap points on cards (`scroll-snap-type: x proximity`). The page scrolls vertically.
  - A trackpad's diagonal swipe goes to whichever axis the browser locks it to, as it does
    everywhere else.
  - A mouse wheel scrolls rows vertically; Shift and the wheel scroll the row under the pointer
    sideways.
- **No accidental back navigation.** `overscroll-behavior-x: contain` on each row stops a sideways
  swipe at a row's end from going back a page (Safari, and Chrome on a Mac).
- **Rows don't snap vertically**, so a long jump down is one fling. On a phone,
  `scroll-snap-type: y proximity` settles the nearest row's top under the header.
- **Keyboard:** the grid is one Tab stop, as messages are now.
  - **↑ / ↓** move between rows.
  - **← / →** move between cards, newer and older.
  - **Home** goes to the row's newest card, **End** to the oldest loaded.
  - **Escape** goes back to the mention.
  - **Enter** opens the conversation at the focused card.
  - **J / K** move between rows for anyone used to them.
- **A screen reader** hears the ARIA feed pattern: the grid is `role="feed"`, each row an
  `article` labelled "#deploy, bo mentioned you, 2 hours ago", and the cards a list inside it. A
  setting offers a **list view**: one row per mention, without the cards, as Mentions is today.
- **Each row keeps its sideways position** while it's off screen and its DOM is let go (the rows
  are virtualized), and when the person comes back to Activity from a conversation it opened.

## Loading

- **Rows** come a page at a time as the person scrolls down (about 20 a page). The vertical list is
  virtualized, as Mentions is, with `#lib/virtualizer.svelte.ts`.
- **Each row's first window** comes with the row: its mention, 6 newer and 6 older messages. So the
  first screen is one request, not one per row.
- **More cards** load when a row's scroll gets within two cards of a loaded end, using the
  conversation's own paging (`cursor=next` for older, `cursor=newer` for newer). A row holds at most
  about 200 cards; past that the far end is let go and loaded again if scrolled back to.
- **Rows of the same conversation share messages in the cache**, keyed by message id. So two rows
  of `#deploy` show the same card the same way, and a message loaded for one isn't fetched again
  for the other.

## Live

- **A new message in a conversation** that's on screen is added at the **newer** (left) end of each
  of its rows. If the person has scrolled that row away from its newest end, its `scrollLeft` is
  corrected, so what they're looking at doesn't move. If the row is at its newest end, the new card
  slides in.
- **A new mention** adds a row at the top. If the person is at the top, it appears; if they've
  scrolled down, a pill "1 new mention ↑" appears instead and the view doesn't jump.

## The server

`konjir_list_activity {cursor?, limit?, context?: {newer, older}}`, a member's tool, returns:

```
{ rows: [{ id,                                    // the anchor message's id; the row's key
           kind: 'mention' | 'reply' | 'turn',
           conversation: { kind: 'channel', name } | { kind: 'dm', with },
           anchor, marked: [ids],                 // the burst or turn
           by, at,
           window?: { messages: [...], next, newer } }],   // with context
  next }
```

- Rows are worked out on the server, so every client (the app, `konnect`, an agent) gets the same
  rows with the same grouping. Doing it in the browser would make the paging boundaries wrong: a
  burst could be split across two pages.
- **What it reads:**
  - `channel_mention` for mentions;
  - `channel_message.reply_to` joined to the person's own messages, for replies;
  - `message` for DM turns.

  Each is an index range per page (indexes 0025, 0050, 0057 and `channel_mention`'s key). A
  `channel_message(team, reply_to)` index is added if the replies query needs it, as migration 0076,
  only if so.
- **It skips any conversation the person can no longer read**, filtered in the query rather than
  after the page is read, so a page is never short.
- `window` messages have the same shape as `konjir_list_channel_messages` and `konjir_list_messages`
  give, so the app renders them with what it already has.
- Nothing is marked read, as with `konjir_list_mentions`.
- `konjir_list_mentions` stays as it is, for the list view and for installed `konnect` CLIs.

## In the app

- **Where it goes:** Activity (`/<team>/activity`) becomes the grid; the tab bar's Activity tab
  and its place don't change. Mentions (`/<team>/mentions`) becomes the list view, which a toggle in
  Activity's header switches between, remembered per person.
- **What's new:**
  - **`ActivityGrid.svelte`**: the feed, vertical virtualization, keyboard, and the new-mention pill.
  - **`ActivityRow.svelte`**: the header, sideways scrolling, the anchor position, loading at the
    ends, keeping its position, and live additions.
  - **`MessageCard.svelte`**: one message at card size. It uses `Markdown`, `MessageUploads` and the
    reference chips, so a card renders as a message does.
- **The existing Activity unread list** goes. The answers resource still drives the tab bar's badge,
  which is the one place read state still shows, as the request leaves it.

## Tests

- **Server, on PGlite and Postgres:**
  - a burst groups into one row, and a DM turn ends where the person wrote;
  - replies count;
  - a channel the person left drops out, and a page is never short because of it;
  - `context` windows are right at both ends of a conversation;
  - paging is stable while new messages arrive;
  - nothing is marked read.
- **App e2e:**
  - rows appear in mention order, and a channel mentioned twice appears twice;
  - a row starts at its mention, with the newer card peeking;
  - scrolling right loads older cards and left loads newer;
  - ↺ comes back to the mention;
  - the keyboard on both axes;
  - Open goes to the message;
  - a new message slides into its row without moving a scrolled row;
  - a new mention shows the pill;
  - a phone-sized page scrolls on both axes;
  - visiting Activity changes no unread badge.

## Order of work

1. `konjir_list_activity` on the server, with its tests.
2. The grid in the app, without live updates: rows, cards, scrolling, loading at the ends, the
   keyboard, the list-view toggle.
3. Live updates. Then a design pass in light and dark, on desk and phone, with screenshots.

## Decisions to revisit

- **DM turns and bursts.** If Lee wants one row per message even in DMs, it's a flag on the server
  tool; the grid doesn't change.
- **Replies as mentions.** The request names mentions; replies are included because they're
  addressed to the person just as surely. Dropping them is one `union` arm on the server.
- **Newest on the left.** That's the request's "reverse chronological" read left to right. It's
  the opposite of how the conversation itself reads (newest at the bottom). If it feels backwards in
  use, flipping a row is a CSS change (`flex-direction`) plus the anchor's side.

## As built

Built on 2026-12-17, in the order above, all three steps.

**The server.** `konjir_list_activity {cursor?, limit?, context?: {newer, older}}` (agent-tools.ts) is
`Konnect.activityPage` in the engine. Rows are worked out in one query, `ACTIVITY_SQL`, with three arms,
each an index range read newest first that keeps only the messages that *start* a row and stops at
`limit + 1`. So a page is never short and a burst is never split:

- **mention:** `channel_mention` (`channel_mention_in`, 0059);
- **reply:** the channel messages answering one of the person's, by whose message they answer:
  `channel_message.reply_to_by`, set by the database as a message is inserted and backfilled by
  migration **0078**, read from `channel_message_replies_to` on `(reply_to_by, team_id, id)`. (0077
  first joined the person's own messages to their answers through `channel_message_replies` on
  `reply_to`, which walked every message the person ever sent on each page; that index stays, for a
  channel purge's foreign-key checks.) A message that both mentions and answers the person is one
  row, a mention;
- **turn:** `message` to the person (`message_to`, 0050). A message starts a turn unless the other
  member's message before it is newer than the person's own last message there (two `max(id)` probes
  on 0057's indexes).

A channel message starts a row unless the message before it in its channel is the same sender's and
also addressed to the person (`CHANNEL_ROW_START`, one step back on `channel_message_in`). A row's
`marked` is then read forward from its anchor, up to `ACTIVITY_MARKED_MAX` (50). Rows carry `message`
(the anchor as its list gives it) beside the plan's fields. `window` comes from `windowOf` (page.ts),
with cursors those lists accept. A page's anchors, bursts and windows are read for all its rows at
once (`activityChannelRows`, `activityTurnRows`: a `lateral` read per side over the page's anchors), so
a page takes about nine queries whatever its size; a row whose anchor went between the queries (a
channel deleted, a conversation cleared) is left out. Defaults: 20 rows a page, at most 30; `context`
0 to 12 each side.

Where a conversation stops being readable plugs in in one place per arm:

- `ACTIVITY_CHANNEL_READABLE(c)`, used by both channel arms: `c.team_id = $1 and c.deleted_at is
  null`, so a deleted channel's mentions and replies leave Activity at once, from the query, and come
  back when an owner restores it (docs/plans/konnect-channel-and-chat-removal.md). The channel is
  joined in both arms already, so this tests its row rather than taking the team's deleted channels
  as a parameter, as reads without the join do;
- `ACTIVITY_DM_FLOOR(other)`, used by the turn arm both for the messages it lists and for the message
  before them, so a cleared stretch neither makes a row nor starts one late: the person's `dm_clear`
  mark for that member (a lookup on its key, as `CLEARED` is in the direct messages' reads), else `''`.
  A turn's row (`activityTurnRows`) reads after the mark too, its marked messages and its window, so a window
  stops at the mark as `konjir_list_messages` does.

Every member reads every channel that isn't deleted, so "a channel the person left" has nothing to
test yet. `libs/engine/test/activity.test.ts` covers a deleted channel leaving and coming back, and a
cleared conversation's turns and windows.

**The app.**

- `ActivityGrid.svelte`, `ActivityRow.svelte` and `MessageCard.svelte` as planned.
- `MessageBody.svelte` is the message rendering (words, reference cards and chips, attachments)
  factored out of `MessageList.svelte`, which now uses it too.
- `activity-store.svelte.ts` keeps the signed-in person's loaded messages by id, a store for each of
  their teams (at most four kept; all let go on signing out or when someone else signs in, since it
  holds their direct messages). Each conversation's loaded
  *stretches* (`activity-grid.ts`'s `Piece`) are contiguous runs with an edge each way: a cursor,
  `around` a message, or the end. Rows of one conversation whose windows overlap share one stretch, so
  a card is read once and loaded once for all of them. The store also keeps each row's span (at most
  `ROW_CAP` 200 cards, the far end let go) and where each row was scrolled (the card at its left edge
  and the offset into it). These survive virtualization and going to a conversation and back, as does
  the grid's own scroll, kept as the row at its top and how far into it, so coming back finds that
  row though rows came or went above it (and newer rows still wait behind the pill).
- **Where a row starts:** the anchor sits at `min(width / 3, (width - card) / 2)`. That is a third in on
  a desk; on a phone it centres the 82%-wide card so both neighbours peek. `scroll-padding-inline-start`
  is set to the same inset, so every snap puts a card there.
- **Live updates** come from the existing invalidation of the team's queries: the Activity query
  re-reads its pages, and each fresh window merges into its stretch. A stretch that said it was at its
  conversation's newest end is marked stale (`around` its newest) unless a fresh window reaching that
  end starts from it: one no window reached now, and one older than the newest a window now reached
  (so a mention six messages on doesn't leave a gap behind the old one). A row showing that end reads
  it again when it is near it.
  - Cards added at the left keep the card at the row's left edge where it was. Only live messages
    (`store.arrived`) arriving while the row is at its newest end slide in, unless the person asked
    for reduced motion.
  - A card's fade and "Show all" follow what loads late (an image, a reference's card): its
    `ResizeObserver` watches a wrapper that grows with the content, as a pin's card does.
  - New rows wait behind the "N new mentions ↑" pill while the grid is scrolled down.
- **The list view** was `/<team>/mentions`, with a Grid/List switch in Activity's header. It is gone
  (docs/plans/konnect-streamline.md, 2.1), with `konjir_list_mentions`: Activity has a row for
  everything it listed. `/<team>/mentions` opens Activity, for an address someone kept.
- **Capped messages** are a line under the header ("N messages went past an agent's reply cap"),
  leading to `/<team>/activity/capped`, a list from the answers resource.
- **A new icon,** `cards`, in @konjir/browser-ui, for the Grid switch while it was there.

**Replying** (Lee, 2026-12-24). A message is answered from its card, without leaving the grid.

- **Reply on every card,** the row's own mention or any other: always drawn on the mention's card and
  on a touch screen, and on the others when pointed at or focused. `R` answers the focused card. There
  is none in a direct conversation with a deleted account, nor in one of the person's agents'
  conversations, which they only read (`activity-grid.ts`'s `answerable`).
- **One composer, docked under the grid** (`ReplyDock.svelte`), not in the row: a row's DOM is let
  go as it is scrolled away, and on a phone the foot of the screen is where a conversation's composer
  is. It says whose message it answers and where. It is the conversation's own `Composer`, so `@` and
  `#` complete, and a reply to an agent's message in a channel mentions it.
- **What is written** is kept by the person's Activity store (`reply-dock.svelte.ts`), by
  conversation, so words for one are never offered to another, and are there after going to a
  conversation and back. Escape goes back to the card, keeping them, and Reply or `R` there comes
  back to them. The composer takes the focus only when asked to, never for a live update. A reply konnect doesn't take comes
  back with its words and why, and goes again under the same nonce, so it is never kept twice.
- **Sent,** it comes in at the newest end of its row and takes the focus, if the row's stretch reaches
  that end; the toast's Open goes to it either way. Nothing of others' is marked read that sending in
  the conversation wouldn't mark.
- **Not here:** attaching files. The row's Open leads to the conversation, which has it.

**Replying wherever a message is shown** (Lee, 2026-12-25). The grid and the conversation itself
were the only places a message could be answered. Now every list that shows one has Reply, and
answers it where it is:

- **Search:** Reply beside each result, and on each card of its Show context (`R` on one focused).
  The same dock, at the screen's foot (`Screen`'s `foot`), as under the grid.
- **A message's replies:** Reply on the message, on each reply, and on a card of a reply's context.
  The dock is at the dialog's foot. A toast would be under the dialog, so the dock says what became
  of the reply in a line of its own (`notice="line"`). An answer to the message shown comes in at
  the list's end, and the conversation behind the dialog reads it at once. Closing the dialog puts
  the reply away; its words stay the conversation's.
- **The list past the reply cap:** Reply beside each message. A reply to an agent's message
  mentions it, so the agent the cap left asleep wakes for it.
- **The Pins panel:** Reply on each pin, for whoever can send there. It answers in the
  conversation's own composer (`answer-here.svelte.ts`), which is beside the panel on a desk; a
  phone's sheet closes for it; and from the channel's details the conversation opens first, and
  takes the message as its page opens (nothing waits once that navigation is over).
- **Each list keeps its own reply** in the person's Activity store (`replyAt`), as the grid keeps
  its (`reply`): what is written under Search is still there on coming back to Search, and is never
  offered under the grid.
- **Not answered anywhere:** a message in a direct conversation with a deleted account, and one in
  an agent's conversation that its owner reads (its page, its results in Search, its replies). The
  owner has no part in that conversation, so there is nothing of theirs to send into it.

**Not as planned, or left for later.**

- **A conversation the person neither follows nor was mentioned in** sends their sessions no signal.
  So a new message there (a reply thread's channel, say) reaches its row at the next re-read: a
  mention, a DM, focus, or 30 seconds' staleness. The e2e test has Ann follow the channel.
- **Over 50 new messages arriving** in a conversation between re-reads are read in by the `around`
  edge, a page at a time, as the row's newest end is scrolled to.
- **Faint marks** lead to another row only when that row is loaded. A channel message mentioning the
  person whose row hasn't loaded yet is marked faintly without the link.
- **The `konnect activity` CLI command** isn't built (it wasn't required).

**Tests.**

- `libs/engine/test/activity.test.ts`: rows and grouping, the ends of a burst, windows at both ends
  of a conversation with their cursors read on, stable paging while messages arrive, and nothing marked
  read.
- `apps/server/test/activity.test.ts`: the tool over MCP.
- `apps/browser/konnect/test/activity-grid.test.ts`: stretches, spans and labels, and what can be
  answered; `reply-dock.test.ts`: the reply being written; `answer-here.test.ts`: a pin's reply
  handed to its conversation.
- `apps/browser/konnect/e2e/reply-anywhere.spec.ts`: Reply in Search, a message's replies, the Pins
  panel and the list past the reply cap.
- `apps/browser/konnect/e2e/activity.spec.ts`, covering every e2e case the plan lists.
- `e2e/mentions.spec.ts` reaches the list through the switch now.

## Replies

Built 2026-12-24 (Lee: flag the messages that have replies, and read those when a button is clicked).
A message with replies has a **Replies** button, under it in its conversation and at the foot of its
card in Activity and in Search's Show context. It opens a dialog, a sheet on a phone, drawn once in the
team's layout (`replies.svelte.ts`, `Replies.svelte`, `RepliesList.svelte`): the message, then what
answers it, oldest first, 50 at a time, in Search's rows.

- **The flag** is `has_replies` on the message, from the server (one look in the index on `reply_to`
  for each message listed). A message a loaded one answers counts too, so a reply that comes live
  shows the button with nothing read again. In a conversation opened at an older message, short of
  its newest, a new reply isn't loaded, so its button waits for the next read of that page.
- **The replies** are read when the dialog opens, never before (`konjir_list_replies`), and again by a
  live update while it is open. They are direct replies alone: one with its own has Replies, a level
  down, with Back.
- **Each reply** has Reply (above, *Replying wherever a message is shown*), Open (its conversation
  at it) and Show context, Search's own, now shared (`MatchContext.svelte`,
  `match-context.svelte.ts`). One in an agent's conversation has no Reply (its Open is the
  conversation as its owner reads it), one in a conversation with a deleted account neither, and one
  the person cleared (Show earlier messages) no Show context.
- Going anywhere closes it, and closing puts the focus back on the button. Nothing is marked read.
