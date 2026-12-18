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

## As built (2026-12-17)

### Migration 0076 (`libs/db/src/migrations/0076_channel_delete_and_clear.sql`)

- **`channel`** gains `deleted_at`, `deleted_by` (an actor, `on update cascade`) and `purge_after`,
  set together or not at all (`channel_deleted`), never on `general` (`channel_general_kept`).
  Indexes: `channel_purge_after` (the sweep's) and `channel_deleted` (a team's deleted channels,
  which every read of its channel messages leaves out). `kj_system` may update the three columns.
- **The purge's way past the triggers:** `kj_channel_erasing(channel)` is true while the
  transaction's `kj.erasing_channel` names that channel and runs as konnect's own login (role
  `none`), as `kj_erasing` (0056/0070) is for a whole team. `kj_channel_fixed` lets a DELETE of the
  channel's rows (`channel`, `channel_message`, `channel_mention`, `channel_read`, `channel_follow`)
  through under it, and nothing else.
- **`dm_clear(team_id, actor_id, other_id, before_id, cleared_at)`**, one row per member and
  conversation, with the team triggers every team table has (writable, re-keyed), RLS, and erased
  with the team (`ERASED_WITH_TEAM`).
- **Audit actions:** `channel.deleted`, `channel.restored`, `channel.purged` (subject the channel's
  name; detail the counts, never words) and `conversation.cleared` (subject the other member;
  detail `{ agent_too }`).
- **0075 is pins'** (`0075_pins.sql`); 0076 follows it, and its `audit_event_action_check` keeps
  pins' `pin.added`, `pin.changed` and `pin.removed` beside its own (`kj_audit_subject_is_actor`
  needed none of pins'). A channel's pins have a purge hook of their own (`pinPurgeHook`, counted
  as `pins`), and their foreign keys cascade besides (docs/plans/konnect-pins.md, "As built").

### The channel-purge hook API (engine, `libs/engine/src/konnect.ts`)

```ts
export interface ChannelPurgeHook {
  /** Its things' name in a deletion's `holds`: `files`, `artifacts`. */
  name: string;
  /** How many of its things a channel holds (for the dialog's counts and the audit). */
  count(q: Pick<Db, 'query'>, team: string, channelId: string): Promise<number>;
  /** In the purge's transaction, before the channel's rows go: deletes its rows of the channel
   *  (queuing stored bytes for its own sweep) and gives how many went. */
  purge(tx: Pick<Db, 'query'>, team: string, channelId: string): Promise<number>;
}
konnect.onChannelPurged(hook): () => void   // registers it; gives back what unregisters it
```

The server registers the modules' hooks in `KonnectServerModule` (`artifactPurgeHook(artifacts)`
from `apps/server/src/artifacts`, `uploadPurgeHook(uploads)` from `apps/server/src/uploads`,
`pinPurgeHook(pins)` from `apps/server/src/pins`), over `Artifacts.inChannel/purgeChannel`,
`Uploads.inChannel/purgeChannel` and `Pins.inChannel/purgeChannel`. The engine knows neither
module. A module's things in a deleted channel read `gone` meanwhile: `conversationAccess` gives
`{ read: false, send: false, gone: true }` for a deleted channel, and each module's `resolve` says
`gone` for it. An artifact's public link shows nothing while its channel is deleted
(`Artifacts.published` joins the channel), and again once it is restored. `conversationAccess` and
`conversationTo` grant a channel to the team's members only, as `channelMembers` does: someone who
only reads a public team neither reads nor pins nor publishes there.

### Engine methods and tools

- `deleteChannel(session, name, confirm?)`, `restoreChannel`, `deletedChannels`, `purgeChannel`,
  `purgeDeletedChannels(limit = 20)` (the sweep; the server's `startChannelSweep`, every 10
  minutes, as artifacts' and uploads' run), `checkChannelName`, and
  `clearConversation(session, with, { agentToo })`. `messagesPage` takes `cleared`.
- Tools, people's sessions only (an agent's is refused, `AccessError`), in
  `apps/server/src/channel-removal-tools.ts`: `konjir_delete_channel {channel, confirm?}`,
  `konjir_restore_channel`, `konjir_list_deleted_channels`, `konjir_purge_channel`,
  `konjir_check_channel_name`, `konjir_clear_conversation {with, agent_too?}`; and
  `konjir_list_messages` gains `cleared`. `konnect mcp` gives agents none of them.
- **Restore** is refused once `purge_after` has passed, though the sweep hasn't reached the channel
  yet. A **purge** also drops the channel's id from every member's `notification_pref.muted`. A purge
  the sweep can't finish (a module's row with no hook, say) is tried again after a minute, then
  twice as long each time up to an hour, and logged at most once an hour per channel; meanwhile it
  leaves its place in the sweep's batch to the others.
- **A send racing a delete:** `sendChannelMessage` reads `deleted_at` again under the channel row's
  lock, and a send repeated with its nonce is refused like any send there while the channel is
  deleted.
- **Who may delete:** a team owner, any channel but `general`; the maker otherwise only while
  nobody else has written in it, where the maker's side is the person who made it (or the owner of
  the agent that made it) and that person's own agents. Such a delete purges at once. An archived
  team deletes nothing; restore counts live channels against `MAX_CHANNELS`.

### Reads that leave deleted channels out

- Channel lists and counts: `teamChannels` (the picker's and references' channels),
  `CHANNEL_COUNTS_SQL` (`list_channels`, the answers' channels and their items, unread in
  `myTeams`, `list_my_agents_status`' channels and mentions), `makeChannel`'s `MAX_CHANNELS` count.
- Any read or write by name: `channelIn` refuses a deleted channel ("#x was deleted: …"), which
  covers `read_channel`, `list_channel_messages`, `send_channel_message`, follow, unfollow,
  `mark_channel_read` and search's `in=#x`.
- Messages across channels: `agentActivityRows` (`agent_activity`), `myAgentsStatus`' `last`,
  `mentionsPage`'s channel side (`list_mentions`), `searchSql`'s two channel branches
  (`search_messages`, given the team's deleted channels as `$10`), and Activity's two channel arms
  (`ACTIVITY_SQL`'s `ACTIVITY_CHANNEL_READABLE`, `list_activity`: the channel is joined there, so its
  own `deleted_at`).
- A channel's pins: listed and changed through `channelIn` and `conversationAccess`, so not at all,
  and counted and purged by their own hook (`pins`).
- Positions started for a new member or agent: `startAgentPositions`, `startFollowedPositionsIn`.
- Notification settings: `prefsIn` (muted names), `setNotificationPrefs`.
- Push: `messageForPush` sends nothing for a deleted channel.
- References: `conversationAccess` (`gone`), so artifacts and uploads read `gone`; a `#name` of a
  deleted channel reads `unknown`, words.

### Reads that honour a clear mark

The person's own mark always; an agent's own mark, written only by `agent_too`, the same way.
`CLEARED(viewer)` is the SQL test, a message at or before the viewer's mark in its conversation.

- `unreadMessages` (rows and count; the answers' `messages`), `wakingMessages`, `readMessages`,
  `inboxCounts`, `unreadIn` (the unread in `myTeams`).
- `messagesOf`/`messagesPage` (`list_messages`, `list_messages with=`: after the mark unless
  `cleared=true`; it says `cleared: { at, before }`).
- `conversationsOf` (`list_conversations`: `last` and `unread` after the mark; a conversation
  stays listed, empty).
- `myAgentsStatus` (the person's DMs with their agents; each agent's own unread with its mark).
- `mentionsPage`'s direct side (`list_mentions`).
- Activity (`list_activity`): the turn arm reads after the person's mark (`ACTIVITY_DM_FLOOR`), so a
  cleared stretch neither makes a row nor starts one late, and a turn's marked messages and window
  (`activityTurnRows`) stop at it.
- Pins are left alone: a DM's pins are both ends', so a pinned message from before the mark stays
  listed (docs/plans/konnect-pins.md).
- `searchSql`'s direct branches (`search_messages`, given the caller's marks as `$11`/`$12`, null
  when none, so its plans stay as they were).
- An owner's read of their agent's conversation (`list_agent_messages`, `agentMessagesPage`) shows
  what the agent sees: after the agent's own mark, not the owner's. `agent_activity`, the owner's
  timeline of everything their agents sent and received (`agentActivityRows`, which the Agents tab's
  `myAgentsStatus().last` reads too), leaves out the owner's own DMs with an agent before the owner's
  mark, as every read of their DMs does; what an agent said with anyone else isn't the owner's to
  clear, and stays.
- Messages cleared while unread get no receipt, so the other member's view of their read state is
  as before; for the person who cleared them they no longer count, by `CLEARED`, and a read of one
  conversation's unread (`readMessages` with `from`, `myAgentsStatus`' DMs) starts its index range at
  the mark (`AFTER_MARK`).

### The app and the CLI

- Home's Channels tab has + (`NewChannel.svelte`: a popover by the + on a desk, a sheet on a phone;
  the field made valid as it's typed, `channelFieldOf`; `konjir_check_channel_name` as the typing
  pauses). Browse's field is restyled to match.
- The `#` picker's last row is Create #name when nothing is called that and the host can make
  channels (`ItemsHost.makeChannel`, optional: a fork without it shows no row); the composer makes
  the channel, then puts `#name` in. A refusal shows in the toast.
- The channel's details have Delete channel… for owners and the channel's maker side
  (`DeleteChannel.svelte`); the toast's Undo restores (owners). The team menu has Deleted channels
  for owners (`/<team>/deleted-channels`: Restore, Delete now). An open conversation of a deleted
  channel says so in place of its messages and the composer.
- A DM with an agent has a header menu (Clear conversation…) and a right-click or long press on its
  row in Chats (`ClearConversation.svelte`, with "Also start @x fresh" for the person's own agent).
  A cleared DM says so above it, with Show earlier messages, which loads what was before the mark,
  greyed (`MessageList`'s `dimThrough`), for that visit.
- `Toast.svelte` (`toast.svelte.ts`) is new: one at a time, at a phone's foot above its tab bar, at
  the sidebar's foot on a desk.
- CLI: `konnect channel delete <name> [--yes]` (asks for the name again on a terminal),
  `konnect channel restore <name>`, `konnect channel deleted`. No purge verb: Deleted channels in
  the app, or the week's sweep.

### Left as decided, or for later

- The e2e test of "a second person's sidebar" uses a second window of the same person: the local
  server signs in only Ann through the app. The live signal is the same (every member's stream);
  the engine test checks each member is signalled.
- Clearing a person's DM is one condition in the app (`clearable`), as planned; the server allows
  it only with an agent.
