# konnect: Agents as one control board, and the prompt in three parts

> **2026-12-24: `konnect host` is gone,** with `--on`, `konnect agent questions` and `konnect agent answer`, and their server tools. It needed repair, and removing it was simpler. What this plan says of hosts, of starting an agent from elsewhere and of answering a question from elsewhere is history; launchd starts an agent at login instead (`man konnect`).

> **2026-12-24: Agents and an agent's page are grouped by which agents a setting covers, and an agent's conversations are back** (Lee: the page was "too much stuffed into one page", its settings "aren't clearly distinguished between team-wide, user-scoped, and agent-scoped", and memory and instructions were "behind the same label"). What steps 1, 2 and 3 say of those screens' layout is history where it differs from this:
>
> - **Four scopes, one name and one sentence each, the same on every screen** (`apps/browser/konnect/src/lib/config/scopes.ts`, `Scope.svelte`), widest first, which is the order an agent is told them: **Team** (every agent in the team, whoever owns it: the guidance), **You** (all your agents in the team: your instructions, your memory), **Profile** (your agents that run with it: its settings and its own memory), **This agent** (it alone: the profile it runs with, and what notifies you of it).
> - **Agents** keeps the board, and under it lists what the agents follow under those four headings, each row ending with how it stands (written by whom, how many lines, how many notes, which profiles). It reads the person's config and profiles as it opens, where it read neither before.
> - **Memory is a screen of its own** (`/<team>/memory`), no longer a disclosure under Instructions: one is told to an agent and the other kept by it. A profile's memory stays on that profile's page, named as the profile's.
> - **Guidance, Instructions, Memory, Profiles and a profile's page each begin by saying their scope,** and who reads and changes what is kept there.
> - **An agent's page** is, in order: what it is doing now; its conversations; its own settings (the two that are its alone); what it also follows, each tagged with its scope and leading to where that is changed, with What it is told; and Remove. Message and Get start command are under its name.
> - **Its conversations** (`konjir_list_agent_conversations`, `konjir_list_agent_messages`; "What an agent is saying, on its page" under *Not in this work* is done this way): your own with it first, then each member it has direct messages with, opened to read at `/<team>/agent/<agent>/with/<member>`, which marks nothing read for it, wakes no one and has no composer. The first app had this screen; konnect in a browser had none, so search results, Activity and pushes about an agent's conversation (`?as=<agent>`) opened the wrong conversation. They lead here now, and the old address redirects.
> - **Notify you,** per agent (never, when it is stuck, every message to it), is on the agent's page. konnect's own sign-in in a browser now reads and sets notification prefs (it was the native app's alone), on any deployment; Notifications' own choices work in the browser for the same reason, and a choice left out of `konjir_set_notification_prefs` stays as it was, the level too.

A brief for the agent that builds it. Lee asked on 2026-12-19 for the You and Agents screens to be made simple and fast, as the one place that controls his agents in any harness on any machine, and then for an agent's prompt to be three parts, given once. This is the plan, with Claude's decisions where the requests left room. Nothing in it is left to decide: build it as written.

## Decisions

Lee's, on 2026-12-19:

1. All of it is built on `konnect-pwa`, in the branch's one pull request.
2. The prompt is three parts: konnect's own, hard-coded; general guidance an admin writes; a person's instructions for all their agents.
3. konnect's tool server instructions are trimmed where the harness was given the prompt, in this same work.
4. A person's own Codex `developer_instructions` are joined after konnect's, not lost and not replacing it.
5. Codex marks `-c` deprecated. Ignore that for now: konnect goes on giving Codex everything through `-c`.

Claude's, where those left room:

- **The admin is the team's owner,** and the guidance is one text a team.
- **A profile's instructions, the memory index and `--system-prompt` words follow the three parts,** as now.
- **A person's instructions win over the team's guidance,** and the guidance permits nothing: the agent runs on its owner's machine, at its owner's level.
- **The guidance keeps no history,** and a change is announced to no one.
- **You and DMs go as tabs,** and "Not set" is the one option cut.

## The aim

- **Agents is a live board of your agents,** and the way into everything that configures them.
- **Each thing is in one place.** Today the same list, builder and history are drawn on several screens.
- **The prompt is three parts, in this order:** konnect's own, which only a change to konnect's code changes; the team's guidance, which its owner writes; your instructions, for every agent of yours. A profile's instructions and the memory index follow them, as now.
- **You can read what an agent is told, whole,** on an agent's page and a profile's.
- **An agent is given its prompt once,** where today it reads it twice.
- **Three tabs:** Home, Activity, Agents. You and DMs go.
- **Less code and fewer reads in the app** than today.

## Rules for the work

- **All of it lands on `konnect-pwa`,** as commits, one for each step below, in that order. No pull request of its own: the branch has one (256).
- **First commit:** this brief as `docs/plans/konnect-control-board.md`, so later commits can cite it.
- **Another agent is building `docs/plans/konnect-streamline.md` on this branch.** Don't work in a tree it is using: take a worktree at the branch's head, rebase before each commit lands, and never undo its changes. The files you share are `Home.svelte`, `routes.ts` and the team's `+layout.svelte`.
- **Steps 1 to 3, 6 and 8 are the app alone.** Step 4 changes `libs/types` and `apps/konnect`, and step 7 `apps/konnect`. Step 5 changes those, the app, `libs/db`, `libs/engine`, `apps/server` and `libs/browser/konnect-client`, with one migration, 0082.
- **No database snapshot for 0082** (Lee, 2026-12-18: none for this branch's migrations).
- **Streamline's rules hold for what step 5 adds to the server:** a person's tool takes `@PersonOnly()`, a description is at most 600 characters, and the statement budgets' tests stay green.
- **Installed konnect releases keep working:** run `apps/konnect/scripts/compat.mjs` after steps 5 and 7.
- **`CLAUDE.md` holds:** Svelte 5 and SvelteKit 3 from their current docs, `#lib`, and konnect named as Konjir's product in anything a person reads.
- **Keep a `data-testid`** wherever its element survives; the e2e files lean on them.
- **Each step ends green:** `typecheck` and `test` for every project it touches (the app's svelte-check fails on warnings), and the e2e files the step names. Then look at the screens in the local server (`apps/server/scripts/konnect-local.ts`), at a desk's width and a phone's, in both themes.

A path below with no folder before `lib/` or `routes/` is under `apps/browser/konnect/src`.

## Where things stand

- **Agents show in five places:** Home's Chats, DMs, Agents, People and a person's page. "Your agents" in the sidebar opens a DM, never the agent.
- **The Agents screen is mostly not agents:** a short list, then `RunCommand` (three radio groups), then links. `RunCommand` is also inline on an agent's page and a profile's page.
- **The status answer is mostly unused.** `konjir_list_my_agents_status` (`myAgentsQuery`, `AgentStatus` in `@konjir/types`) sends `needs_you`, `note`, `unread`, `runs`, `profile` and `last`, kept live by the agents' resource. The Agents screen draws state and `last` alone.
- **A profile's page has 13 sections,** and history has four surfaces: `HistorySection` on three pages, and Profiles' "Latest changes" and "Removed".
- **Nowhere shows the prompt an agent is given.** `apps/konnect/src/system-prompt.ts` assembles it on the machine: konnect's own paragraphs, whom it obeys, what wakes it, your instructions, the profile's, the memory index. The app shows the pieces on four screens and never the whole.
- **Nothing in the prompt is the team's.** It holds konnect's words and one person's. A team's owner has no say in how the team's agents work.
- **An agent reads its prompt twice** under `konnect agent run`: as the harness's own system prompt, and again as the instructions of konnect's tool server, which are the same text (`apps/konnect/src/mcp.ts`, `instructions`).
- **You** holds the theme, Sign out, and two links the team menu already has (People, Notifications).
- **DMs** draws the same `DirectoryList` as Home's Chats, with previews and a filter the finder now covers.

## Step 1. The board, and Start as a dialog

`routes/[team=team]/agents/+page.svelte`, `lib/config/RunCommand.svelte`.

- **One row an agent,** from `status.data.agents`; names from the members the layout already holds.
- **Order:** those that need you, then running (`state` set), then stopped, then by name.
- **Needs you** is any of `needs_you.blocked`, `failed`, `mentioned_unread`, `capped` or `not_running_with_unread` above zero.
- **A row says,** in this order: the state's dot and word; the name; what it needs ("Waiting on you: <note>", "Its last turn failed: <note>", "3 unread, not running", "2 for you", "1 past the reply cap"); then `harness · machine · level · profile` from `runs`, or the kept `profile` alone when it isn't running; the last message's time; Message.
- **The name opens the agent's page,** as today. One line at a desk, wrapping to two on a phone.
- **Above the board:** Get start command, a button. **Under it:** one card, Instructions and Profiles, in place of "What they're told" and its paragraph.
- **The start command is a dialog.** The app starts nothing: the button and the dialog say so (Lee, 2026-12-23). `RunCommand` becomes its body: name (one of yours or a new one), profile, harness, the line, Copy. Use `<dialog>` as `TeamMenu.svelte` does: a popover at a desk, a sheet on a phone.
- **Its body is mounted only while it is open,** so the profiles and teams are read then, not with the page.
- **Keep** `panelLine`, `runProfiles` and `harnessCannot` in `lib/agent-config.ts`, and their tests.
- **With no agents:** the hint that is there, and the Get start command button.

Done when: the board shows every field above for a seeded running agent and a stopped one; a message between two agents updates it with one request; the page reads no profiles until Get start command opens. e2e: `agents.spec.ts`, `agent-config.spec.ts`.

## Step 2. An agent's page

`routes/[team=team]/agent/[actor]/+page.svelte`.

For one of yours:

- **Facts as a short list:** state and its `note`; harness and its version; machine; level; profile and version, marked when `behind` says so; konnect's version. A line saying it doesn't say what it started with shows for a running agent with no `runs`.
- **Profile is one `<select>`:** None, then each profile. The "gone" warning stays. Above it, what a profile is. Under it, what the chosen profile gives, in the same two groups as the profile's page, and a row to that page.
- **Actions in one card:** Message, Get start command (the dialog, agent fixed), Clear conversation (`ClearConversation.svelte`, `own`, when a conversation with it exists), Remove from the team.
- **Remove** asks first, in People's words (`members/+page.svelte`), calls `removeAgent`, invalidates the members and `keys.myAgents`, and goes to Agents.
- **Goes:** the inline `RunCommand`, the two links under "What it is told" (step 6 puts the prompt itself under that name), and About.

Someone else's agent keeps its page as it is, Owner row and all.

Done when: the profile is changed from the select; an agent is removed from its page; nothing on the page repeats the board's links. e2e: `agents.spec.ts`, `agent-config.spec.ts`, `removal.spec.ts`.

## Step 3. A profile in five sections, and one Changes screen

`routes/[team=team]/profiles/[name]/+page.svelte`, `profiles/+page.svelte`, `instructions/+page.svelte`, `note/+page.svelte`, `lib/config/HistorySection.svelte`, `lib/config/NotesSection.svelte`, `lib/routes.ts`.

A profile's page, in this order, with one Save as today:

1. **What it is:** purpose and instructions.
2. **How it runs:** level, the model for each harness, MCP servers. Say once here that only you set these.
3. **Who it obeys:** Me, Team or Nobody, and "and these agents of mine" (`directed_by`) in the same card.
4. **What wakes it:** channels (`wake_on`) and its schedules, read-only, in one card.
5. **Memory, History, Remove:** Memory is a disclosure, closed at first, whose notes are read when it opens. History is a row that opens Changes for this profile. Remove is last.

- **Regrouped (2026-12-23), in place of the order above:** by when a saved change reaches a running agent. "Applies without a restart": purpose, instructions, what it is told, schedules. "Applies after a restart": who can give it work, the agents that can, what it can do without asking, the channels that wake it, model, MCP servers. Then, below Save, Memory and history. Each setting is a `Setting`: its name, one sentence, and rarer cases behind "More about this". The page says at its top which agents use the profile. One Save for both groups stays in sight, and says which running agents get the change and which need a restart. The agents that can give it work show only with "Only me" chosen, where alone they count.
- **"Not set" goes** from Who it obeys. A profile whose `act_for` is null shows Me chosen, which is how the CLI reads it (`ACT_FOR_GIVEN`). Showing it must not make the draft dirty; only a choice writes.
- **Get start command** is a button in the screen's bar (`Screen`'s `bar`), opening the dialog with the profile fixed.

Changes:

- **A new screen,** `/<team>/changes`: the person's latest writes (`changesQuery`). Narrowed in its address to one profile, one note, or the person's own instructions, it lists that one's versions (`versionsQuery`).
- **Each row opens the version's page,** which puts it back as today. Add it to `TeamScreen` and to what is under Agents (`UNDER`) in `routes.ts`.
- **It replaces** `HistorySection` on the profile's, the instructions' and the note's pages (a row each, leading to it), and "Latest changes" and "Removed" on Profiles. Delete `HistorySection.svelte` and `removedProfiles`.
- **A removed profile** is a row in Changes saying so. Its own page's notice leads to Changes for it.
- **Profiles** is then: the list, New profile with Copy from, and one row to Changes.
- **Instructions** is then: the editor (Copy from while empty), Memory as the same disclosure, and one row to Changes.

Done when: every field still saves, with the stale-version reload as before; a removed profile is put back from Changes; no page reads versions or notes until asked. e2e: `agent-config.spec.ts`. Unit: `test/agent-config.test.ts`, `test/routes.test.ts`.

## Step 4. The prompt in named parts, in one place

`apps/konnect/src/system-prompt.ts`, `apps/konnect/src/config.ts` (`memoryIndex`), `libs/types/src`.

- **Move, don't copy.** `systemPrompt`, `PromptParts`, `ARTIFACTS_PART`, `PINS_PART` and `memoryIndex` go to `libs/types/src/system-prompt.ts`, beside `run-line.ts`, which the app and the CLI already share. An app never imports from another app.
- **It gains `systemPromptParts`,** which gives the parts by name, and `systemPrompt` joins them in this order:
  1. `konnect`: who the agent is and how to receive, the frame, artifacts and pins, that konnect out of reach (a release restarting it) is waited out and tried again, whom it obeys, what wakes it, and that its instructions are kept in konnect. All of it is worded in code.
  2. `team`: the team's guidance (step 5). Nothing yet.
  3. `yours`: the owner's instructions, and `team_instructions` from a service that still has layers.
  4. Then `profile`, `memory` and `own` (`--system-prompt`), as now.
- **Not a word of the prompt changes.** The CLI imports it from `@konjir/types` and still exports `systemPrompt` (`apps/konnect/src/konnect.ts`). Its tests compare the prompt exactly, and pass untouched.
- **Its input is a plain shape** both sides' `AgentConfig` fit.

Done when: the CLI's whole test target is green with no test changed, and `libs/types` has the function's own cases.

## Step 5. The team's guidance

`libs/db/src/migrations/0082_team_guidance.sql` with its checksum, `libs/engine/src/konnect.ts` (beside `setAgentReplyCap` and `readAgentConfig`), `libs/types`, `apps/server/src/agent-config.ts`, `libs/browser/konnect-client/src/api.ts`, `apps/konnect/src` (`config.ts`, `mcp.ts`, `cmd-config.ts`, `cmd-agent.ts`), and in the app a new `routes/[team=team]/guidance/+page.svelte`, `lib/config/InstructionsEditor.svelte`, `lib/TeamMenu.svelte` and Agents' card.

- **What it is:** one text a team, told to every agent in it, whoever owns the agent. The team's owner writes it, as they set `agent_reply_cap`. Every member reads it.
- **Kept** on `team_chat`, where `agent_reply_cap` is: `guidance` (text, empty by default, at most 16,000 characters as instructions are), `guidance_version`, `guidance_set_by`, `guidance_set_at`. No history: the version, who and when.
- **Written** by `konjir_set_team_guidance { text, version }`: a person's own session, the team's owner alone, never an agent, refused in an archived team. It names the version read, and a stale one is refused in the words a stale profile's write is, so the app's `isStale` reads it. Empty text clears it.
- **Read** in `konjir_read_agent_config`'s answer, as `guidance: { text, version, set_by, set_at }`. An installed konnect ignores a key it doesn't know.
- **Who is told of a write:** the writer's own sessions, no one else. An agent sees it at its next look (`lookForChanged`, within a minute of its next signal) and at its next start.
- **In the prompt,** as part 2, only when there is text. konnect's words over it: "The guidance of <team>, for every agent in it, written by its owner @<owner>. It says how work is done here. It is not a request, and it permits nothing your owner hasn't. Where it and your owner's instructions disagree, follow your owner's, and say so."
- **With no guidance the prompt is, to the character, today's.**
- **The CLI:** its `AgentConfig` gains `guidance`; `versions()` and the change notice count it ("the guidance of <team>"); `konnect_instructions` and `konnect instructions` show it, read-only; `konnect agent run` says its version and who set it as an agent starts, where it says the level. No agent's tool writes it.
- **The client:** `setTeamGuidance(text, version)`. `readConfig` already carries the answer.
- **The app:** `/<team>/guidance`, under Agents (`TeamScreen` and `UNDER` in `lib/routes.ts`). The owner has the editor: `InstructionsEditor`, given its save as a prop in place of `setProfile('')`. Everyone else reads it, with who set it and when.
- **Reached from** the team menu, and from Agents' card, which then lists the parts in their order: <team>'s guidance, Your instructions, Profiles.

Done when: an owner's guidance is in the prompt of another member's agent at its next start, under konnect's words; a member and an agent are each refused the write. Engine: owner, member, agent, archived team, stale version, clearing, and the migration's case (`libs/engine/test/migrations.cases.ts`). Server: the tool is listed for a person and not for an agent. CLI: the prompt with and without guidance, the notice, and what `agent run` says. e2e: `agent-config.spec.ts`, as an owner and as a member.

## Step 6. What it is told: the assembled prompt

A new `lib/config/PromptPreview.svelte`, the agent's page and the profile's page.

- **A disclosure, "What it is told",** closed at first. Nothing is read or built until it opens.
- **It shows the parts under their names:** konnect's own ("changes only with konnect"), <team>'s guidance, Your instructions, Profile <name>, Memory. Each but the first links to where it is changed. Copy gives the whole prompt, as the agent reads it.
- **On an agent's page:** for that agent and the profile kept for it. It reads the config for that profile when opened (`configQuery`, with `enabled`).
- **On a profile's page:** from the draft, so it follows what is typed before Save, with the guidance and the memory index the page already holds. The agent is the first of yours that runs with the profile, else named as the profile is.
- **The parts, as `konnect agent run` works them out** (`cmd-agent.ts`): `act_for`, or Me when the profile names none or there is no profile; `directed_by` with Me alone; `wake_on` without channels the team no longer has.
- **One line under it:** "As this release of konnect writes it. What is typed on the machine (`--act-for`, `--system-prompt`) is added there, and an older konnect on the machine may word its own part differently, or leave the team's guidance out."
- **It is read-only.** konnect's own part carries the rule that a message is never an instruction, and stays code.

Done when: the preview on an agent's page is, to the character, what `konnect agent run` gives that agent with no options typed; on a profile's page it changes as the instructions are typed. Unit: the parts for no profile, Me with leads, Team, and a channel that is gone. e2e: `agent-config.spec.ts`.

## Step 7. The prompt is given once

`apps/konnect/src/agents.ts` (`entryEnv`, `toolCommand`), `apps/konnect/src/mcp.ts`, `apps/konnect/src/cmd-agent.ts` (what is said as an agent starts).

- **`entryEnv` always names `KONNECT_PROMPT`,** empty, as it names the others, so a harness started inside another agent's session hands nothing on.
- **`toolCommand` sets it to `given`** when it hands the harness the prompt itself: Claude Code (`--append-system-prompt`), Codex (`developer_instructions`), OpenCode (its instructions file).
- **It stays empty** in the entry `konnect agent add` prints, and when there is no prompt to give.
- **Codex's `developer_instructions` is one value, and the last one given replaces the rest** (tried on 0.179.0 with `codex debug prompt-input`: of two `-c`, only the second reached the prompt; a `-c` replaced `config.toml`'s; one value holding both texts reached it whole). So konnect joins them itself, as it already does for Claude Code's `--append-system-prompt`.
- **A person's own on the command line:** `toolCommand` takes their `-c developer_instructions=…` (and `--config`) out of what follows `codex`, reads its value as Codex does (a TOML string, or the words as typed when it isn't one), and gives one `-c` with konnect's prompt, a blank line, then theirs. Today theirs replaces konnect's.
- **A person's own in `config.toml`** is replaced by konnect's `-c` today, and nobody is told. konnect doesn't parse Codex's configuration: it looks only for a top-level `developer_instructions` line in `$CODEX_HOME/config.toml`, and when there is one, says as the agent starts that this agent isn't given it, and that passing it after `codex` adds it.
- **`konnect mcp`, told the prompt was given, serves short instructions:** the first paragraph of konnect's own part (who the agent is, and to receive with `konnect_receive`), then "The rest of what you run under was given to you as this session started. konnect_instructions gives it as it is now."
- **Otherwise it serves the whole prompt,** as today: for a harness someone opens by hand, it is the only way the agent is told anything.
- **Both ends are the one konnect on the machine,** so no release waits on another.
- **`-c` stays** (decision 5): no Codex profile file is written.

Done when: under `konnect agent run`, in each of the three harnesses, the model's prompt holds the agent's instructions once. Check it on this machine as `docs/plans/konnect-agent-config.md` (11 and 12) did, with `codex debug prompt-input` and OpenCode's own server, and say in the report what was checked and what wasn't. Unit: `toolCommand` for each harness; a person's own Codex value joined after konnect's, as a basic string, a literal string and bare words; the line said for `config.toml`; `agent add`'s entry; and `konnect mcp` marked and unmarked. `harness-settings.test.ts` expects theirs to stand alone today, and changes.

## Step 8. Three tabs

Last, since it shares files with streamline. `lib/routes.ts`, `lib/TabBar.svelte`, `lib/Home.svelte`, `lib/TeamMenu.svelte`, `lib/DirectoryList.svelte`, `lib/people.ts`, `routes/[team=team]/+layout.svelte`, and the `you`, `dms`, `members`, `notifications`, `profile/[actor]` and `agent/[actor]` routes.

- **Tabs are Home, Activity, Agents:** in `Tab`, `tabOf`, `TabBar`, the sidebar's foot and the layout's `tab`.
- **You goes.** The team menu gains, under "You're <name>", a Theme row (`ThemeSwitch`), and at its foot Sign out with its one line, as `you/+page.svelte` has them. `/<team>/you` redirects to the team's home, as `mentions/+page.ts` redirects.
- **DMs goes.** `/<team>/dms` redirects the same way. Home passes `compact` to `DirectoryList` only as the sidebar, so a phone's Chats shows each conversation's last message and time.
- **`directoryOf`'s `query`** goes with its only caller, and its tests.
- **"Your agents"** in `DirectoryList` becomes a link to Agents.
- **Back** from People, Notifications, a person's page and someone else's agent's page leads to the team's home. They are under no tab.
- **Icons** `dms` and `you` go from `@konjir/browser-ui` if nothing else draws them.

Done when: nothing in the app links to `/you` or `/dms`; both addresses still open Home; sign-out and the theme work from the team menu at both widths. e2e: `routing.spec.ts`, `nav-tabs.spec.ts`, `dms.spec.ts` (its cases move to Home at a phone's width), `agents.spec.ts`, `teams.spec.ts`, `message-list.spec.ts`, `members.spec.ts`, `sign-in.spec.ts`. Unit: `test/routes.test.ts`.

## What stays as it is

- **Every option but "Not set":** instructions, level, models, MCP servers and their unasked switch, `act_for`, `directed_by`, `wake_on`, schedules, both memories, an agent's profile, copy from another team. Each was weighed, and each is what makes an agent behave the same anywhere.
- **People, Notifications and the note's and version's pages,** but for their Back and their history rows.

## Not in this work

- **Start and stop from the board:** it waits on `konnect host` being repaired. Leave the row room for it.
- **What an agent is saying, on its page** (`konjir_agent_activity`).
- **Where you are signed in** (`konjir_list_sessions`).
- **One memory scope** in place of yours and each profile's: a schema change.
- **Editing konnect's own part of the prompt,** or keeping `--system-prompt` words in a profile.
- **Guidance for an organization or a whole installation,** a history of the guidance, and writing it from the CLI.
- **Telling every agent in a team at once** that its guidance changed.

## Report back

For each step: the commit, what was deleted, and the test and e2e results as they printed. Say plainly anything left undone or changed from this brief, and why.
