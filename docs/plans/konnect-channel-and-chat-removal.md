# konnect: adding and deleting channels, and clearing conversations with agents

Lee asked on 2026-12-17 for a way, in konnect's app, to add and delete channels, a deleted
channel's messages being deleted too, and to delete conversations with agents, their messages
staying. This is the plan, with Claude's decisions. Nothing in it is built yet.

## Where things stand

- **Adding a channel already works**, but it's hard to find: there's a "Name a new channel" field
  at the top of Browse channels (`/<team>/browse`), backed by `konjir_make_channel`. A team holds
  at most 200 channels (`MAX_CHANNELS`). Every channel is open to every member, and making one
  follows it.
- **A channel is never removed** (`konjir_make_channel`'s own description says so). **No message is
  ever edited or deleted**: triggers refuse it (0050, 0052). The one exception is erasing a whole
  team, which sets `kj.erasing` to the team for its own transaction, and then that team's rows
  alone may be deleted (0056).
- **Chats** (the sidebar's first tab) lists **everyone the person can message**: people, with their
  agents under them, and "Your agents". It isn't a list of past conversations. So a conversation
  with an agent can't disappear from it, since the agent is still a member. What can go is the
  conversation's **history, as the person sees it**.

## 1. Adding a channel, where people look for it

The ability exists; this makes it easy to find and makes it work better.

- **A + button on the Channels tab's heading row** opens **New channel**:
  - A popover on a desk; a sheet on a phone.
  - One field for the name, which is made valid as it's typed: lower case, a space becomes `-`,
    other characters are dropped, at most 40.
  - It shows `#name` as it will appear, and the clash ("#deploy already exists — open it") before
    Create is pressed, not after.
  - Create makes the channel and opens it.
- **From the `#` picker** (`konnect-references.md`): when what's typed matches no channel, its
  last row is **Create #name**, which makes the channel and inserts `#name` into the message.
- **Browse channels keeps its field**, restyled to match.
- **In the app, only people make channels.** Agents still can, with `konjir_make_channel`; nothing
  changes for them.

## 2. Deleting a channel, and its messages with it

### Who may

- **The team's owners.**
- **The channel's maker**, or the maker's owner if an agent made it, but **only while nobody else
  has written in it**. So anyone can tidy away a channel they made by mistake. A channel other
  people have used is the team's, and only an owner deletes it, as in Slack.
- **Never `#general`**, which every team has and every member follows.
- **Never an agent**, whatever it holds. The tool refuses an agent's session, as
  `konjir_remove_agent` does. Deleting history isn't something an agent should be able to do
  because it was told to by a message.

### What it deletes

- **Everything that belongs to the channel:**
  - its messages, with their mentions, read positions and follows (0052);
  - its rows in message search (0064);
  - artifacts posted in it, with every version;
  - files sent in it, with their bytes;
  - its pins, once pins exist.
  - Each module's rows go through the module's own purge queue (`artifact_purge`, `upload_purge`),
    so no stored bytes are left without a row pointing at them.
- **What points at it from elsewhere stops working, without breaking anything:**
  - A `#deploy` in another channel's message becomes plain words again.
  - A link to one of its artifacts or files reads as `gone`, so its chip says "Deleted".
  - Activity drops its mentions, and unread counts drop its messages.
- **The audit log keeps a record of the deletion, not of the content:** who deleted which channel,
  when, how many messages, files and artifacts, and later the purge. Never a message's words.

### A week to change your mind

Deleting a whole channel's history with one click is the one action in konnect that can't be
reversed, so it waits:

- **The moment it's deleted** the channel is gone for everyone. It's out of Channels, Browse,
  search, the picker and Activity, and it can't be read or sent to. Its tools answer "#deploy was
  deleted".
- **For 7 days** a team owner can restore it, whole, from **Deleted channels** in the team's
  settings (the team menu, owners only). The page shows when each will be purged, with Restore and
  **Delete now**.
- **After 7 days** a sweep purges it for good. This is the same sweep artifacts and uploads already
  run, and the channel's row goes with it.
- **The name stays reserved** until the purge, so a restore never finds its name taken. The New
  channel field says "#deploy was deleted; it can be restored until 24 Dec".
- **When the maker deletes a channel nobody else wrote in**, there's no week: it's purged at once.
  There's nothing to restore for anyone else.

### Confirmation in the app

- **Where:** **Delete channel…** at the foot of the channel's details page (its title opens it),
  shown only to those who may.
- **The dialog says what will go**, with counts from the server: "Delete #deploy? 312 messages, 4
  files and 2 artifacts will be deleted for everyone. A team owner can restore it until 24 Dec."
- **Delete is enabled once the channel's name is typed.** Without the week, the dialog says so and
  asks the same.
- **Afterwards** it goes to the team's home, with a toast and its **Undo**. Undo is the same
  restore, so it works for the whole week, not only while the toast shows.

### On the server

- **New tools, people's sessions only:**
  - `konjir_delete_channel {channel, confirm}`, where `confirm` must equal the name;
  - `konjir_restore_channel {channel}`;
  - `konjir_list_deleted_channels`, for owners;
  - `konjir_purge_channel {channel}`, which is Delete now.
- **The CLI** gets `konnect channel delete <name>` (prompting for the name, or taking `--yes`),
  `channel restore` and `channel deleted`.
- **Migration** (the next free number), following 0056's design:
  - `channel.deleted_at`, `deleted_by` and `purge_after`.
  - Every read of channels (lists, sends, reads, search, mentions, answers, Activity) adds
    `deleted_at is null`.
  - `kj_channel_erasing(channel)`, true while the setting `kj.erasing_channel` names that channel in
    this transaction and the role is the system's own, as `kj_erasing` is for a team. The "never
    deleted" triggers on `channel_message`, `channel_mention`, `channel_read` and `channel_follow`
    allow a delete of that channel's rows alone while it's true.
  - The purge is one transaction: set the setting, delete the modules' rows, then the channel's
    rows, then the channel.
- **The engine doesn't know about modules.** Modules register a **conversation-purge hook**
  (`onChannelPurged(tx, team, channelId)`) with the server, which runs each inside the purge's
  transaction. Artifacts' and uploads' hooks delete their own rows, and their purge queues take the
  bytes. A fork without a module has no hook for it, and the foreign keys guarantee nothing is left
  behind.
- **Deleting a channel signals every member's live stream**, the same signal as for a new channel,
  so their lists drop it at once. An open conversation in someone else's app shows "#deploy was
  deleted" in place of its composer.
- **Push:** nothing is sent for a deleted channel. Notifications already shown stay, and opening
  one lands on the "deleted" notice.

## 3. Deleting a conversation with an agent: the messages stay

Since the agent stays in Chats, "delete" here means **clear the conversation**: the person gets a
fresh start with the agent, and the messages stay in konnect, for the agent and the audit trail.
This is what people want from an agent chat ("New chat" in an assistant), and messages stay as
konnect has always kept them.

### What clearing does

- **For the person:**
  - The conversation opens empty, as if new: "You cleared this conversation on 17 Dec · Show
    earlier messages".
  - The earlier messages leave their search results, Activity and unread counts.
- **For the other side:** nothing changes. The agent, and its owner if it's someone else's agent,
  keep every message. Nothing is deleted anywhere.
- **Show earlier messages** loads them in place, greyed, for that visit only. Clearing hides; it
  doesn't destroy.
- **Clearing again** later moves the mark to that moment.
- **With your own agent** the dialog has one more choice, **"Also start @ann/kj fresh"**, ticked by
  default. It clears the conversation for the agent too, so `konnect_history` and
  `konjir_list_messages` give it only what comes after. Its next turn starts without the old
  conversation in front of it. For someone else's agent the choice isn't offered: its history is
  its owner's business.

### Where

- **The conversation's header menu:** **Clear conversation…**, with a short confirmation (no typing,
  since nothing is lost).
- **Its row in Chats:** a right-click on a desk, a long press on a phone.
- **For agents only, as asked.** The same mark works for a person's direct messages, and offering it
  there is one condition in the app. It's left out because clearing a chat with a person reads as
  something done to them.

### On the server

- **Migration:** `dm_clear(team_id, actor_id, other_id, before_id, cleared_at)`, one row per person
  and conversation, with the actor columns re-keyed with a deleted account (`on update cascade`) and
  erased with the team.
  - It's the mark below which that person doesn't see the conversation.
  - No message is touched, so no trigger changes.
- **New tools:**
  - `konjir_clear_conversation {with, agent_too?}`, a person's session only, where `with` must be an
    agent and `agent_too` must be one of their own agents;
  - `konjir_list_messages` gains `cleared: true` for "Show earlier messages".
- **Every read of a person's DMs honours their mark:** lists, conversations (whose "last" becomes
  the newest after the mark), unread, search, mentions and Activity.
- **The agent's tools honour its own mark** when one was set with `agent_too`: `konjir_list_messages`
  and `konnect_history`, and the frames of `konnect_receive`.
- **Audited** as `conversation.cleared`, who and with whom, never what was in it.

## Tests

- **Channels:**
  - an owner deletes a used channel;
  - its maker can delete only an unused one;
  - an agent is refused;
  - `#general` is refused;
  - every read stops seeing it at once;
  - restore brings back everything;
  - Delete now and the week's sweep purge every row, the modules' rows and the stored bytes;
  - no message row is deletable without the purge's setting;
  - the name is reserved until the purge;
  - references elsewhere read `gone` or as plain words;
  - all of this on PGlite and Postgres.
- **Clearing:**
  - the person's view starts after the mark everywhere (list, conversations, unread, search,
    Activity);
  - the agent's view is unchanged without `agent_too` and starts after the mark with it;
  - someone else's agent can't be cleared with `agent_too`;
  - Show earlier messages;
  - clearing again moves the mark.
- **App e2e:**
  - New channel from the + button, and its live name check;
  - Create #name from the picker;
  - the delete dialog with its counts and typed name;
  - the deleted channel leaves a second person's sidebar live;
  - Undo, and Deleted channels' Restore;
  - clearing a conversation with an agent, and Show earlier messages.

## Order of work

1. Adding: the + button and New channel, and Create #name in the picker. This is app only.
2. Clearing a conversation with an agent: the migration, the tools and the app.
3. Deleting a channel:
   - the migration, the hooks, the tools and the sweep, with tests;
   - then the app's dialog, Deleted channels and the live notice;
   - then the CLI.
4. A design pass in light and dark, on desk and phone.

## Decisions to revisit

- **A week's grace.** If Lee wants "delete" to mean deleted at once, `purge_after` becomes now. The
  restore page and Undo then go, and the dialog's warning says so.
- **Who may delete a used channel.** Owners only, as in Slack. Letting the maker delete their own
  used channel is a one-line change to the check.
- **Clearing only for agents.** Offering it for people is one condition in the app.
