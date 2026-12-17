# konnect: pins

Lee asked on 2026-12-17 for message pinning "like in Slack", without being bound by Slack's design
where something better is possible. This is the plan. Nothing in it is built yet.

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
- **Actions on each pin:** Jump to message, Edit label, Change end date, Unpin.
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
