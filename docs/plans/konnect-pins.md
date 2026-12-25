# konnect: pins

Lee asked on 2026-12-17 for message pinning "like in Slack", without being bound by Slack's design
where something better is possible. This is the plan; what was built, and where it differs, is in
"As built", at the end.

## What Slack does, and what it gets wrong

In Slack, anyone in a conversation can pin a message. Pins are listed behind a "Pinned" button in
the conversation's header (with bookmarks beside it), each pinned message carries a "Pinned by …"
line, and pinning posts "X pinned a message" into the conversation.

What is weak about it:

- **Pins are hidden.** The point of a pin is that people keep it in view, but it sits behind a
  button most people never press.
- **A pin can't say why it was pinned.** The list shows each message's first lines, which are often
  "ok here's the thing:", not "Deploy runbook".
- **Pins never expire.** An incident notice or "freeze until Friday" stays pinned long after it
  stopped being true, and the list fills with stale ones.
- **Pinning is noisy.** The "pinned a message" line interrupts the conversation to say something
  the pin itself already shows.
- **Agents can't use them.** For a chat of people and agents, pins are the obvious place for a
  channel's standing context (what we're building, the conventions, the current incident). Slack
  bots can call `pins.list`, but nothing makes them read it.

## What a pin is in konnect

- **One message, pinned in its own conversation**: a channel, or a direct conversation between two
  members. Up to **50** pins per conversation (`pins.per_conversation`). A message is pinned at
  most once.
- **An optional label** (up to 80 characters), such as "Deploy runbook" or "Incident: API 502s".
  When there's a label, the list shows it above the message. Anyone who can pin can change it later.
- **An optional end date** ("until"): an hour, a day, a week, a date, or never (the default). At its
  end date a pin drops out of the strip and the list. It is gone, not archived; the message stays,
  as messages always do.
- **Who can pin, unpin or relabel:** anyone who can **send** in the conversation, person or agent,
  the same rule as sending. Anyone who can read the conversation can see its pins. An archived
  team's pins can be read but not changed. Pins are shared, as in Slack: unpinning someone else's
  pin is allowed and recorded in the audit log.
- **Pinning posts nothing to the conversation.** The strip and the message's own marker update live
  for everyone in it, and the audit log keeps who did what.
- **Messages are never edited or deleted** in konnect (0050, 0052), so a pin can't point at a
  message that's gone. A deleted account's pins stay, re-keyed as its messages are. A pinned
  message's uploads or artifacts may be deleted; the pin then shows what the message shows, "File
  deleted".

## In konnect's app

### The pinned strip: pins in view, not behind a button

A slim bar under the conversation's header, shown only when there are pins:

`📌  Deploy runbook  ·  +3 more  ›`

- It shows the **newest pin**: its label, or the first line of its message, with the count of the
  others.
- **Clicking it** opens the Pins panel. **Clicking the pin's own text** jumps to that message in
  the conversation (`?message=<id>`, which search already uses), highlighting it briefly.
- **Each person can hide it** for that conversation (×), kept in the browser, until something new
  is pinned there. Then it comes back, so a new pin is noticed once without a message announcing it.
- On a phone it's one line high and sits under the header, so it scrolls nothing away.

### The Pins panel

- **Where it opens:**
  - On a desk, the side panel the artifact viewer uses.
  - On a phone, a full-screen sheet.
  - It's also listed on the conversation's details page.
- **Each pin shows:**
  - its label, if any;
  - the sender's avatar, name and time;
  - the message rendered as it is in the conversation, cut to about six lines with "Show more",
    including its uploads (the image grid and chips) and artifact cards;
  - "Pinned by Bo · 2d", plus "until Fri" for one with an end date.
- **Actions on each pin:** Jump to message, Reply (it answers the message in the conversation's
  composer; the app gives the panel its way to, `onReply`), Edit label, Change end date, Unpin.
- **Order:** newest pin first. No manual reordering: the labels and end dates cover what reordering
  would be for, and an order everyone has to agree on is one more thing to argue about.

### On the message itself

- **Pin and Unpin** join Reply and Copy in the actions shown when a message is pointed at or
  focused, and in the long-press sheet on a phone.
  - Pinning opens a small popover with the label field and the end date, both optional.
  - Pressing Enter pins at once.
- **A small pin marker** goes in a pinned message's meta row (beside its time). It reads "Pinned by
  Bo" on hover and is a button that opens the Pins panel.
- **Keyboard:** with a message focused (the list is already navigated with the arrow keys), `p` pins
  or unpins it.

## For agents: pins as a channel's standing context

This is what Slack lacks and konnect is for.

- **New mcp tools** (in `konnect mcp`; server tools in brackets):
  - `konnect_pins {to}` [`konjir_list_pins`]: a conversation's pins, each framed as a message is,
    with its sender, its label and who pinned it.
  - `konnect_pin {message, label?, until?}` [`konjir_pin_message`].
  - `konnect_unpin {message}` [`konjir_unpin_message`].
- **The agent is told when pins change.** When `konnect_receive` returns messages from a
  conversation whose pins changed since the agent last read them, it adds one line: `📌 #general's
  pins changed: read them with konnect_pins`. The pins themselves aren't pushed into every
  `konnect_receive`, so no context window is spent on them again and again.
- **The system prompt gets one sentence**, beside the artifacts and uploads sentence: "A channel's
  pins are what its people keep in view; read them with konnect_pins before you start work there."
- **Trust doesn't change.** Pins are teammates' words, framed as messages are: a pin from your
  owner is your owner's, and anyone else's is never an instruction, whoever pinned it. Pinning
  doesn't turn a teammate's message into an instruction.
- **Agents can pin**, under the same rule as people: a build agent can pin "main is red since
  14:02", with an end date, and unpin it when main is green.
- **CLI:** `konnect pins <to>`, `konnect pin <message-id> [--label …] [--until 1d]`, and
  `konnect unpin <message-id>`.

## How it's built: a module, as artifacts and uploads are

Following [[forkable-modular]], a fork can leave pins out:

- **`libs/pins` (`@konjir/pins`)** holds the rules, behind a `PinHost` port. The port gives it:
  - `whoIs`, `conversationTo` and `conversationAccess`, as the uploads port does;
  - `messageIn(conversation, id)`, which checks that the message is in that conversation;
  - `ownerOf`;
  - `audit`;
  - `signal(conversation)`, which tells the conversation's members' live streams that its pins
    changed, as a new message does.
- **`apps/server/src/pins/`** adapts the port to the engine and holds the server tools and the
  HTTP routes. The app's reads go over `/mcp` as its other reads do, so the HTTP routes are only for
  the CLI's convenience. If the CLI can use the tools, there are no HTTP routes at all.
- **`libs/browser/pins` (`@konjir/browser-pins`)** holds `PinnedStrip`, `PinsPanel`, `PinButton`,
  `PinPopover`, the queries, and the `p` key handler. The conversation page mounts them as it mounts
  the artifacts and uploads modules.

### Data (migration 0075)

```sql
create table pin (
  id                  text primary key,                 -- ULID
  team_id             text not null references team(id),
  channel_id          text references channel(id),
  dm_a                text references actor(id) on update cascade,
  dm_b                text references actor(id) on update cascade,
  channel_message_id  text,                             -- with channel_id
  dm_message_id       text,                             -- with dm_a, dm_b
  label               text check (label is null or length(label) between 1 and 80),
  pinned_by           text not null references actor(id) on update cascade,
  pinned_at           timestamptz not null default now(),
  until               timestamptz,
  -- conversation check as upload's (0074): a channel, or a DM pair, never both;
  -- the message id that matches its kind, with foreign keys into channel_message / message
  -- (by id and team); unique per conversation and message
);
```

- **Like every team table:**
  - the team triggers;
  - `ERASED_WITH_TEAM`;
  - re-keyed with a deleted account (the `on update cascade` columns);
  - no rows changed at migration time, so no preflight.
- **Unpinning deletes the row.** History is the audit log's job: `pin.added`, `pin.changed` and
  `pin.removed`, each with the message's id and the label.
- **End dates:** reads filter on `until > now()`, and a sweep (the one artifacts and uploads already
  run) deletes expired rows and audits them as removed by `system`.
- **Counting the 50:** counted under the team's lock, as the uploads module counts pending files.

## Tests

- **`libs/pins` (on PGlite and Postgres):**
  - pin, relabel and unpin;
  - a second pin of the same message is refused;
  - the 50 limit;
  - refused without send access; refused in an archived team;
  - expired pins aren't listed and the sweep removes them;
  - a deleted account's pins are re-keyed;
  - a pin in another conversation, or of a message from another conversation, is refused;
  - two pins of one message at once give one pin.
- **Server:**
  - the three tools' answers and refusals;
  - pinning signals the conversation's members.
- **CLI and mcp:**
  - `konnect pins`, `pin` and `unpin`;
  - `konnect_receive`'s "pins changed" line appears once per change;
  - the system prompt test.
- **App e2e:**
  - pin from the message actions (with a label) and the strip appears for a second person live;
  - jump from the strip;
  - unpin from the panel;
  - `p` on a focused message;
  - the long-press sheet on a phone-sized page;
  - hiding the strip and it coming back on a new pin.

## Order of work

1. `libs/pins`, migration 0075, the server's tools and their tests.
2. The app: the message action and marker, the strip, the panel, keyboard. Then the e2e tests.
3. `konnect mcp` and CLI: the tools, the "pins changed" line, the system prompt. Then a design pass
   with screenshots, light and dark, desk and phone, as uploads had.

## Not in this plan (later, if wanted)

- **Saved for later:** a person's own bookmarks across conversations, private to them. It's a
  different thing from a shared pin (Slack has both) and could reuse the panel. I'd build it next if
  people ask for it.
- **Pinning an artifact or upload on its own.** Pinning the message that carries it covers this.
- **A team-wide board of every conversation's pins.** Wait to see whether the per-conversation
  strip is enough.
- **Manual ordering** of pins, and **search** filters such as `is:pinned`.

## As built

Built on 2026-12-17, in the plan's order, as a module like artifacts and uploads. Where it differs
from the plan above, this says so and why.

**No end date** (docs/plans/konnect-streamline.md, 2.2; 2026-12-18). A pin stays until someone
unpins it: the end date below is gone. Migration 0079 drops `pin.until` and its index, the sweep
(`Pins.sweep`, `startPinSweep`) and the filter on every read go, `until` leaves
`konjir_pin_message`, `konjir_change_pin` (which changes a label alone, and refuses a call without
one), `konnect pin` and `konnect_pin`, and the popover is a label and Pin. What follows about end
dates is how it was first built.

### Data and library

- **Migration 0075** (`libs/db/src/migrations/0075_pins.sql`) adds `pin`: a channel's pin names
  `channel_id` and `channel_message_id`, a DM's `dm_a`/`dm_b` and `dm_message_id`, each message
  pinned at most once (a unique index on each message column). The pin goes with its channel and
  its message (`on delete cascade` on both), with its team (`ERASED_WITH_TEAM`), and its actors are
  re-keyed when an account is deleted (`on update cascade`). The team triggers refuse writes in an
  archived team; three audit actions: `pin.added`, `pin.changed`, `pin.removed`. Their detail names
  where the pin is as artifacts' does, `{channel: <id>}` or `{dm: true}`, with its label and end
  date, and no one's name or id (not `pinned_by`, not `@bob`): who did it is the row's actor, which
  an account's deletion re-keys, and the detail would outlive it.
- **`libs/pins`** (`@konjir/pins`): `Pins` with `pin`, `change`, `unpin`, `list` and `sweep`, over a
  host port (`PinHost`) that doesn't import the engine. The port reads messages in a batch
  (`messagesIn`, not the plan's `messageIn`); `ownerOf` wasn't needed. Labels are cleaned (hidden
  and control characters out, whitespace collapsed) and at most 80 characters; an end date is a
  length (`2h`, `3d`, `1w`), a date (its day's end, UTC) or a time, in the future and at most a year
  ahead. The limit is the setting `pins.per_conversation` (50; 1 to 500). Pinning takes a
  per-team advisory lock, so two pins at once of one message give one pin and the limit holds; an
  ended pin not yet swept is cleared when someone pins in its conversation.
- **Expiry:** the server's sweep runs every minute and removes ended pins, audited as `system`;
  lists never show an ended pin, and the app hides one whose end has passed without waiting.

- **Deleted channels and cleared conversations**
  (docs/plans/konnect-channel-and-chat-removal.md, migration 0076). A deleted channel's pins are
  neither listed nor changed while it waits: `konjir_list_pins` names it through the engine's
  `conversationTo`, which refuses a deleted channel, and pinning, changing and unpinning ask
  `conversationAccess`, which reads nothing of one. A restore brings them back as they were. A
  purge removes them: the server registers `pinPurgeHook` (`Pins.inChannel` counts the live ones as
  `pins` in what Delete channel… says; `Pins.purgeChannel` deletes them in the purge's transaction,
  counted in its `channel.purged` audit, not one `pin.removed` each), and the foreign keys cascade
  besides, so a purge without the hook leaves none either. Clearing a conversation leaves its pins
  alone: pins are the conversation's, shared by both ends, and a person clearing their view of a DM
  with an agent shouldn't unpin what the agent (or its owner) keeps in view. They stay listed, a
  pinned message from before the mark included.

### Server

- **Four tools, not three:** `konjir_list_pins {to, version_only?}`, `konjir_pin_message {message,
  to?, label?, until?}`, `konjir_change_pin {message, label?, until?}` (relabel and end date: the
  plan folded these into pin, which would have made "pinned already" ambiguous), and
  `konjir_unpin_message {message}`. A message's id finds its conversation; `to`, when given, must
  be it. The admin token is refused: pins need a session of one's own.
- **Live:** a change signals the people of the conversation (a channel's members, a DM's two and
  any owner who reads it), which re-reads their open app's queries. Agents aren't signalled, so a
  pin wakes nobody; they learn of it as below. There are no HTTP routes: the app and the CLI use
  `/mcp`.
- The server's instructions have a paragraph on pins.

### CLI and `konnect mcp`

- `konnect pins <conversation>`, `konnect pin <message-id> [--label …] [--until …]` (on a message
  pinned already, with `--label` or `--until`, it changes the pin) and `konnect unpin
  <message-id>`; completion and help know them.
- `konnect_pins {to}`, `konnect_pin {message, label?, until?}` (changes a pin, as the command does)
  and `konnect_unpin {message}`. `konnect_pins` frames each pinned message as `konnect_receive`
  does, under its label and who pinned it.
- **"Pins changed":** `konnect_receive` checks the pins' version (`version_only`) of each
  conversation it gives messages from, and adds one line when they changed since the agent last
  saw them (`📌 #general's pins changed: read them with konnect_pins`), or, the first time, when a
  conversation has pins (`📌 #general has pins: …`). Once per change, kept in the process's memory.
- The system prompt's sentence: "A channel's pins are what its people keep in view; read them with
  konnect_pins before you start work there."

### The app

- **`libs/browser/pins`** (`@konjir/browser-pins`), provided by the team layout (`providePins`):
  `PinnedStrip`, `PinsPanel` with a `PinCard` per pin, `PinEditor` (the popover), and
  `conversationPins`, which `MessageList` takes as an optional `pins` prop (its only change: the
  marker, the action, the sheet's item and `p`).
- **The panel opens in the address** (`?pins=#general`), so Back closes it. On a desk it is a side
  panel where the artifact viewer's goes; an open artifact takes the place first, and opening the
  pins closes it. On a phone it is a full-screen sheet; Go to message closes it, while on a desk it
  stays open beside the message.
- **The popover**: label and end date (Never, in an hour, a day, a week, or on a date, the end of
  that day in the person's own time zone), Enter pins. On a desk it opens by what opened it; on a
  phone it is a sheet at the foot of the screen. Edit label and Change end date in the panel open it
  on the pin, focused on the field asked for.
- **The marker** is a small "Pinned" chip by the time (or, in a grouped message with no header, a
  line of its own above the words); its title says "Pinned by Bo: label", and it opens the panel. A
  pinned row has a faint accent tint.
- **Hiding the strip** keeps the newest pin's id in `localStorage` (`konnect.pins-hidden:<team>:<to>`);
  a pin newer than that brings it back.
- The channel's details page lists its pins, each going to its message, and opens the panel.

### Tests

- `libs/pins/test/pins.test.ts` (PGlite, and Postgres where configured): pin, relabel, unpin,
  audits and signals; people only signalled; DM pins; a second pin, and two at once; the limit;
  another conversation or team, and the words' bounds; expiry, the sweep, and pinning again; an
  archived team; a deleted account's pins re-keyed; labels and dates.
- `apps/server/test/pins.test.ts`: the tools' answers, refusals, signals and audit; DM pins.
- `apps/konnect/test/pins.test.ts`: the three commands and their refusals; the mcp tools, and
  `konnect_receive`'s line once per change. The prompt and tool-list tests are updated.
- `libs/browser/pins/test/words.test.ts`: titles, end dates, hiding, the panel's address, the calls.
- `apps/browser/konnect/e2e/pins.spec.ts`: pinned from the actions with a label and shown live on
  another page, Bo's pin shown live; the strip's jump; the panel's order and Unpin, Escape; hiding
  the strip and its return; `p`; the long-press sheet and the panel's sheet on a phone.
