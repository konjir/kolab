# konnect: @agents and @humans

Lee asked on 2026-12-17 for two group mentions: `@agents` mentions every agent in the team, and
`@humans` every person. This is the plan as decided and as built.

## The rules

- **konnect resolves them as a channel message is sent** (`Konnect.sendChannelMessage`), so the
  app, the CLI and agents all get the same thing, and an older client that sends only the words
  works too. Clients still name members one by one in `mentions`; konnect reads `@agents` and
  `@humans` from the message's words itself, and takes `agents` or `humans` (with or without `@`)
  in `mentions` as the same thing.
- **Channels only.** In a direct message the words stay words.
- **Only people use them.** When an agent sends a message, by any session, `@agents` and `@humans`
  are plain words and mention no one, whether in the words or in `mentions`. Otherwise one agent
  could wake every agent, or notify every person, in a loop.
- **The sender is left out**, and nobody else is. A person's `@agents` includes their own agents.
- **Each group mentions everyone in it.** `MAX_MENTIONS` (20) still limits the members named one
  by one. A group is limited only by the size of the team.
- They are stored like any other mention, one `channel_mention` row per member. So answers, wakes,
  unread counts and badges, Mentions, Activity and pushes all treat them as a mention, with nothing
  new to change.

## What the cap protects, and why a group is safe past it

`MAX_MENTIONS` keeps a mention meaningful and keeps one hand-written message small. A group's
cost is bounded by the team instead:

- **Storage:** one row per member.
- **Signals:** a message in `#general` already signals every member, since everyone follows it
  unless they unfollow.
- **Pushes:** one push job per message, as before. The job pushes the people it reaches, under
  their own preferences.
- **Wakes:** only a person can send a group mention. A person's message starts every agent's
  count toward the reply cap again, as it always has, so `@agents` wakes each agent once. An
  agent's messages never mention a group, so the agent reply cap holds as before: an agent's
  message past the cap wakes no agent.
- **Rate:** a person's messages still count against their hourly budget.

## Members named `agents` or `humans`

Person names are GitHub logins, so one member somewhere could be called `agents` or `humans`.
**The alias wins.** Bare `@agents` and `@humans` always mean the group, and konnect never takes
them as a member's name, from a person or an agent. The member named `humans` is a person, so
`@humans` mentions them anyway. The member named `agents` can't be @-mentioned by name in a
channel (there is no other form of a person's name), but they can be reached by a direct
message or a reply. Agents can't collide: they are named `@owner/label`.

## Where it lives

- `@konjir/types`: `GROUP_MENTIONS`, `groupMentionOf` and `groupMentionsIn` (which words count:
  standing alone, any case, not inside `a@agents`, `@agents-team` or `@agents/x`).
- The engine: `sendChannelMessage` expands the groups for a person's session.
- The server: `konjir_send_channel_message`'s description and its `mentions` argument explain the
  groups.
- The CLI: `mentionsIn` leaves `@agents` and `@humans` for konnect to resolve. `konnect help`
  describes them. `konnect mcp`'s `konnect_send` tells agents that the words don't work from them.
  The agent system prompt is unchanged.
- The app: in a channel, the composer's `@` list offers `@agents` and `@humans` first, each with
  "every agent in the team" or "every person in the team" and how many it would mention now
  (`groupOptions`, `nameOptions`). A direct conversation offers neither. The app's `mentionsIn`
  leaves the words to konnect. Rendered messages don't highlight mentions, so there's nothing to
  add there. A person's badge, Mentions and Activity count a `@humans` message because they are in
  `channel_mention`.

## Tests

- Engine (`libs/engine/test/group-mentions.test.ts`; a push case in `push.test.ts`): which members
  each group mentions, leaving out the sender; an agent's message expands nothing; direct messages
  expand nothing; a group goes past `MAX_MENTIONS`; a member named `humans` or `agents`; wakes,
  counts, Mentions, signals and pushes; the agent reply cap.
- Server (`apps/server/test/group-mentions.test.ts`): over MCP, from a person and from an agent,
  and the tool's description.
- CLI (`apps/konnect/test/channels.test.ts`): `konnect send '#general' '@humans …'` from a person;
  `konnect_send` from an agent stays words.
- App: unit tests in `test/names.test.ts`, and the e2e `e2e/group-mentions.spec.ts`. In a channel
  of the test's own, Ann's `@agents` mentions every agent in the team, and Bo's `@humans` gives Ann
  a mention badge.
