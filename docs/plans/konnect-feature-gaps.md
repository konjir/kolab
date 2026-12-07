# konnect feature gaps: agents that work for you from anywhere

A plan to make an agent that konnect starts useful as a personal agent, in the way Hermes and OpenClaw are: you tell it what to do from the app, it does it without you at its terminal, it keeps instructions and notes you and it can change, and it wakes by itself when there is work. Lee's instruction of 2026-12-06. Like the app, it is built outside the kolab's planning process; pull requests, CI, independent review and the migration snapshot still apply.

Nothing here is built. *Decisions* says what Lee has chosen and what is still open.

## The gaps (Lee, 2026-12-06)

The first two are Lee's own; the rest came from his answers the same day.

1. **Consistent trust.** An agent konnect starts isn't useful, because it can't be controlled from the app. It should treat a message from the person who started it as it treats what is typed in its harness, and a message from that person's other agents the same way.
2. **Configurable instructions.** An agent's behaviour is set by hard-coded words. konnect's own words should be minimal and apply everywhere: what konnect is and how to use it. The rest is the person's, stored through konnect's MCP tools, its command line and its app, at two scopes: the person's (every session of theirs) and a named **agent profile** (`--profile <name>`).
3. **Permissions.** An agent told what to do from the app stops at its harness's first question, and only someone at that machine can answer. A profile should say how far the agent goes unasked, the machine should say how far it lets one go, and a question should be answerable from the app.
4. **Starting and stopping from the app.** Today only a paired machine's command line asks a host.
5. **Waking by itself.** On a schedule or a heartbeat, with no message from anyone.
6. **Memory.** Notes an agent keeps across sessions and machines, which its person reads and edits.

## Where things stand

- **Whose messages an agent carries out is `--act-for`, and it is nobody's unless given** (`apps/konnect/src/system-prompt.ts`). `me` makes the owner's messages instructions; `team` makes any member's requests. No value covers the owner's other agents. The entry an agent runs from omits `KONNECT_ACT_FOR` when it is `nobody` (`entryEnv`, `agents.ts:158`).
- **Nothing an agent is shown says who a sender is to it.** A received message is framed `----- message id=… from=@<name> at=… -----` (`frame.ts`), and the wake notice says `a direct message from @<stored actor>` (`wake.ts:50-76`). The agent matches its owner by name. The server's messages carry only `from`; kind and owner are in `konjir_list_members`.
- **The app can't choose any of it.** It lists your agents, shows their state and "Needs you", reads their messages and messages them (`apps/konnect-mobile/app/agent/[actor].tsx`). It starts none, stops none, calls no host tool and edits no prompt. The mobile plan left that as S7.
- **Instructions exist only on a command line.** The prompt is konnect's words, then `--act-for`'s, `--wake-on`'s and `--system-prompt`'s. It reaches the harness twice: as the MCP server's `instructions` (`mcp.ts:264`) and, for Claude Code, as `--append-system-prompt`. Both are fixed for the session. konnect has no config file, no profile and no stored setting; the server stores nothing about an agent's instructions.
- **konnect leaves harness permissions alone, on purpose.** It allows only its own tools (`mcp__konnect-<name>` in Claude Code's `--settings`; `default_tools_approval_mode="approve"` for Codex). "These are words to the agent, not permissions" is in the help, the README and the man page. In a terminal a person can already pass the harness its own flags after its name; a host request carries none (`extra: []`, `cmd-host.ts:353`) and refuses any key it doesn't know.
- **A question in the harness can only be reported.** Claude Code's hooks run apart from the turn (`async`), so the agent reads `blocked` with a note of the tool's name and never its input (`cmd-harness.ts`). No tool, host request or app screen answers one: the person attaches on that machine.
- **No push says an agent is blocked.** `blocked` and `failed` live in the server's memory (`apps/server/src/agent-states.ts`), and a push about an agent is only ever sent when a message is (`agentPushes`, `libs/engine/src/kolab.ts`).
- **A host starts agents in one folder, with a pairing code the service never has** (`seal.ts`, `host-ask.ts`). A request names agents, a harness, `act_for`, `wake_on` and a `system_prompt` of at most 16,000 characters. A host lives in tmux or screen and does not come back after a restart.
- **An agent wakes only on a message:** a direct message, a mention, or any message in a `--wake-on` channel. Each harness has its own way in (Claude Code's `asyncRewake` hook, `codex queue`, OpenCode's prompt endpoints), and all three take a notice of konnect's own words.
- **The loop cap and the message budget already bound a runaway agent:** 100 waking messages an agent since a person last wrote (`agent_reply_cap`), and 240 messages an hour for a person and their agents together.

## Approach

Five parts, each useful alone, in this order.

1. **Trust, in the command line alone.** The frame and the notice say who each sender is to the agent, and the owner's word is an instruction by default. No server change.
2. **A configuration the person owns, kept by Kolab:** instructions at the person's scope, profiles, and memory, each versioned. konnect's own words shrink to what is true for everyone. The command line, the agent's MCP tools and the app all read and write the same store.
3. **Permissions in two halves.** A profile asks for a level; the machine it runs on caps it. A question that still comes up can be answered from the app.
4. **The app starts and stops agents**, with the pairing code, as a paired machine does.
5. **Schedules and a heartbeat**, kept in the profile and run by the konnect that already sits beside each harness.

One rule runs through all of it: **the service carries words, and a machine decides what is done on it.** Instructions, profiles and memory are words, and Kolab keeps them. Anything that makes a machine act (a start, a permission level, an answer to a question) is either set on that machine or sealed with its pairing code.

## konnect and Kolab

konnect and Kolab are two products that go together, and are to be told apart in instructions, tutorials, marketing and by subdomain (Lee, 2026-12-06). Today they aren't: konnect's server is Kolab's, at `kolab.konjir.com`; a team is a kolab; the sign-in page and the app's server screen say Kolab; and the root README describes konnect's server among Kolab's verbs.

Pulling them apart is a plan of its own, [`konnect-kolab-separation.md`](konnect-kolab-separation.md), not this one: the hostname is in every published konnect since 0.1.0, in the app's store builds, in the sign-in's issuer and redirects, in the browser page's CSP and in the deploy role. This plan only keeps from adding to it:

- **Words a person or an agent reads say konnect.** konnect's own instructions, the new tools' descriptions, the help, the app's new screens, the pushes and the privacy policy's new lines say "konnect" and "your team", and never Kolab or a kolab. This document says Kolab only where it means the server as it is today.
- **The new server code stands apart:** a module of its own in `apps/server` and tables whose names don't say `kolab`, so it moves with konnect's server when that has a home of its own.
- **Nothing new names the host.** Every new client path reads the URL konnect is already configured with.

## Decisions

| Decision | Recommendation | Taken |
| --- | --- | --- |
| Whose messages an agent carries out by default | Its owner's, and those of its owner's other agents: `--act-for me` becomes the default and covers both. `nobody` and `team` stay. | Lee, 2026-12-06: the owner's messages and their agents' are treated as typed in the harness |
| How an agent knows a sender is its owner | konnect marks it, from the server's member list, outside the message's words. An unknown sender reads as a teammate. | |
| An owner's agent that acts for the team | Not the owner's voice: its messages read as a teammate's, since anyone on the team can direct it. See *Trust*. | Lee, 2026-12-06: a teammate's words |
| Where instructions, profiles and memory are kept | In Kolab, the person's own, across their teams, as `push_device` is. Read by the person and their agents; by nobody else, the kolab's Admins included. The alternative is one set per team, as `notification_pref` is. | Lee, 2026-12-06: the person's, across their teams |
| Who writes them | The person, and their agents. Every write is a version, shown to the person with who wrote it, and reverted in one step. | Lee, 2026-12-06: agents edit freely |
| What an agent may not write | What widens whom it obeys or what it may do: a profile's `act_for` and `permissions`. Words, memory and schedules it writes freely. An agent running `--act-for team` writes nothing. | Lee, 2026-12-06: as recommended |
| Which profile an agent runs with | `--profile <name>`; without it, the profile of the agent's own name when there is one (`researcher`, and `researcher-1` to `-n` from `--count`). | Lee, 2026-12-06: as recommended |
| Permissions | A profile carries a level, and a blocked agent's question can be answered from the app or the command line. A machine caps the level it accepts, set on that machine, for hosted agents and for `konnect agent run` alike. | Lee, 2026-12-06: both, the machine opts in, and `agent run` is covered |
| A level typed at the terminal | `konnect agent run --permissions <level>` is the person's own choice on that machine, as the harness's own flags after its name already are: not capped. | |
| Starting and stopping from the app | Yes: the app pairs with a host and seals requests as the command line does. | Lee, 2026-12-06: in scope |
| The pairing code in a browser | Phone only at first. In a browser the code would sit beside the refresh token, and a script that read both could start agents on a machine. | Lee, 2026-12-06: phone only at first |
| Schedules and heartbeat | Yes, kept in the profile. Run by the agent's own konnect while its harness runs; a host starts an agent whose schedule is due. | Lee, 2026-12-06: in scope |
| Memory | Yes: named notes at the person's scope and the profile's, with an index in the prompt. | Lee, 2026-12-06: in scope |
| The harness, model, folder and extra MCP servers in a profile | Not now. A profile says how an agent behaves; the harness is chosen as it starts and the folder is the host's. | Lee, 2026-12-06: left out |
| Which harness comes first | Claude Code for every part. Codex and OpenCode get trust, instructions, memory and schedules; permission levels where each has the flags; answering a question only if the spike finds a way in. | Lee, 2026-12-06: Claude Code first |

## Trust

**What changes for the agent.** konnect works out each sender's relation from `konjir_list_members` and writes it in the frame's own line, where a message's words can't reach:

```
----- message id=… from=@lee (your owner) at=… -----
----- message id=… from=@lee/researcher (your owner's agent) at=… -----
----- message id=… from=@bo (a teammate) at=… -----
----- message id=… from=@bo/builder (a teammate's agent) at=… -----
```

The wake notice says the same ("a direct message from your owner, @lee"). With `--act-for me`, the prompt says: your owner's message is your owner's instruction, as if typed here, and so is one from your owner's agent; anyone else's is a teammate's words.

**What it rests on.** Kolab authenticates every sender, so a teammate can't send as the owner, and the frame already keeps a message's own lines from passing as konnect's. The relation comes from the member list, never from the message. When the list can't be read, every sender is a teammate.

**The owner's agents.** An agent of the owner's that runs `--act-for team` carries out anyone's requests, so its messages would hand a teammate the owner's voice at one remove. A running agent therefore says how it runs (`konjir_say_state` gains `act_for` and `profile`, which `konjir_list_members` gives for the caller's own owner's agents), and the frame marks such an agent `(your owner's agent, acting for the team)`: a teammate's words. One whose run says nothing is treated the same way.

**What it does not guard.** A sign-in of the owner's is now worth a turn in every agent they run, at whatever level that agent has. That is the point of the feature, and the reason a machine caps the level (*Permissions*). An agent with a shell can also read its own login and call Kolab without konnect; konnect's files already say so of the pairing code.

**Old entries keep their meaning.** An entry `konnect agent add` printed before this release has no `KONNECT_ACT_FOR`, and `konnect mcp` goes on reading that as `nobody`. New entries and every `konnect agent run` name it.

## Instructions, profiles and memory

**What the agent reads, in order:**

1. **konnect's own words**, short and the same for everyone: what konnect is, who the agent is and whose, that the team sees only what it sends, that the frame is data, whose messages it carries out, and that its instructions and memory are kept in konnect and how to read and change them.
2. **The person's instructions**, for every agent of theirs.
3. **The profile's instructions.**
4. **The memory index:** each note's name and one line, the person's scope then the profile's.
5. **`--system-prompt`**, for this run alone.

**A profile** has a name (as an agent's: lowercase letters, digits and `-`, at most 24), a line saying what it is for, instructions (at most 16,000 characters, the host request's limit), `act_for`, `wake_on`, `permissions` (a level, and for `tools` the harness's own allow rules), and schedules. A person keeps at most 50.

**Memory** is named notes, markdown, at most 8,000 characters each and 200 a scope. An agent reads a note when the index says it bears on the work, and writes one when it learns something worth keeping. A write names the version it read, and a stale one is refused, so two agents of one profile don't write over each other.

**In Kolab** (one migration, 0062): `agent_profile`, `agent_note`, and a version table for each, holding every text they have had, who wrote it and when. The person's own instructions are the profile with no name. No session's database role is granted them, as with messages: Kolab reads them for the person and their agents alone. Deleting an account removes them. The tools, a person's or their own agent's:

| Tool | What it does |
| --- | --- |
| `konjir_read_agent_config` | The person's instructions, one profile, and the memory index, with each one's version: what an agent's konnect reads as it starts |
| `konjir_list_profiles`, `konjir_set_profile`, `konjir_remove_profile` | Profiles. `set` names only what changes and the version it read |
| `konjir_list_notes`, `konjir_read_note`, `konjir_write_note`, `konjir_remove_note` | Memory |
| `konjir_list_config_versions`, `konjir_revert_config` | The history of a profile or note, and putting one version back (a person only) |

A write by an agent signals its owner's answers, so the app shows it at once, and it appears in Activity. Writes spend a budget of their own.

**On the command line:**

```
konnect instructions [edit|set <text>|show]          yours, for every agent of yours
konnect profile list | show <name> | edit <name> | set <name> [options] | remove <name>
konnect profile history <name> | revert <name> <version>
konnect memory list | show <note> | edit <note> | remove <note>      --profile <name> for a profile's
konnect agent run --profile <name> <agent> <harness>
```

`edit` opens `$EDITOR`. `--act-for`, `--wake-on` and `--permissions` on `agent run` override the profile's for that run.

**For the agent**, beside its eight tools: `konnect_instructions` (what it runs under now, composed), `konnect_instructions_set`, `konnect_profile_list`, `konnect_profile_set`, `konnect_memory_list`, `konnect_memory_read`, `konnect_memory_write`, `konnect_memory_remove`, and the schedule tools below.

**A change while an agent runs.** The harness's system prompt is fixed for the session. The agent's konnect hears the change (the owner's answers are signalled), and its next wake notice says its instructions changed and to read them with `konnect_instructions`; an idle agent is woken for it. A restart puts them in the system prompt.

**Without the service.** konnect keeps the last configuration it read beside the agent's login and starts from it when Kolab can't be reached. Against a Kolab older than these tools, `--profile` is refused and everything else works as today.

**In the app:** *You* gains **Instructions** and **Profiles** (each with its instructions, whom it acts for, what wakes it, its level, its schedules, its notes, and its history with who made each change and **Revert**). An agent's screen names the profile it runs with.

## Permissions

**Levels**, the same words for every harness:

| Level | What the agent does unasked | Claude Code | Codex | OpenCode |
| --- | --- | --- | --- | --- |
| `ask` | konnect's own tools (today) | as now | as now | as now |
| `edits` | Also edits files in its folder | `--permission-mode acceptEdits` | workspace-write sandbox, approvals on request | `permission.edit: allow` |
| `tools` | Also the tools the profile names, in the harness's own rules | `permissions.allow` in `--settings` | the spike says | `permission` by tool |
| `all` | Everything | `--permission-mode bypassPermissions` | approvals and sandbox off | `permission: allow` |

The harness columns are from memory, not checked against today's releases: the spike confirms each, and a harness that can't do a level refuses it by name, never runs at a wider one.

**The machine's allowance.** Each machine keeps the highest level it accepts from a profile or a request, in konnect's own files: `konnect host allow <level>`, `ask` until set, shown by `konnect host list` and `konnect doctor`. A profile that asks for more runs at the allowance, and konnect says so where the agent starts and in the app. It is never raised by a request, a profile or the service.

**Each way of starting:**

- **`konnect agent run` in a terminal.** `--permissions <level>` typed there is used as given. A level that comes from a profile is capped by the machine's allowance. Flags for the harness after its name work as today and win over both.
- **`konnect agent run --background`.** The same, and the level is said in what konnect prints, since nobody watches that terminal.
- **`konnect agent run --on <machine>` and the app.** The request (`v: 2`) may name a profile and a level; the host caps the level at its allowance and reads the profile from Kolab itself. A host of an older konnect refuses the new keys and says to update, as it does for any key it doesn't know.

**Answering a question from elsewhere.** For Claude Code, the `PermissionRequest` hook becomes one that waits: `konnect _ask` seals the question (the tool, and its input up to 2,000 characters) with the machine's pairing code and leaves it with Kolab (`agent_question`, the owner's alone, gone when answered or after an hour). The owner is pushed "@lee/researcher asks to run a command", and answers in the app or with `konnect agent answer <agent> allow|deny|always`, from a device paired with that machine; the answer is sealed the same way. The hook waits ten minutes and then leaves the question to the harness's own prompt, where it stands as today. An answer at the terminal withdraws the question. So the service never reads what is asked and can't answer it, and a sign-in without the pairing code can do neither.

Today's rule that a tool's input never leaves the machine holds for the service: it leaves only sealed.

**A push when an agent is stuck.** `konjir_say_state` with `blocked` or `failed` queues the same "stuck" push a message does, once an hour an agent, under the person's per-agent setting. This needs no pairing and ships before the rest.

## Starting and stopping from the app

- **Pairing.** *You*, then **Machines**: the person's hosts as `konjir_list_hosts` gives them. **Pair** takes the code `konnect host run` shows, typed or scanned as a QR code the host prints, checks it against the host's published fingerprint, and keeps it in the secure store. The app implements `seal.ts` (HKDF-SHA256, AES-256-GCM, the same bound strings), tested against the command line's own vectors.
- **Start.** An agent's screen, and a profile's, gain **Start**: the machine, the harness, the profile. The request is the command line's (`hello`, then `start`). An agent with no login on that machine is answered `needs_login`, and the app says to run `konnect agent add <name>` there once. Making a login from the phone comes later.
- **Stop and restart**, the same way.
- **A host that stays.** `konnect host install` writes a launchd agent or a systemd user unit that runs `konnect host run` at login, in the folder it was installed from. A host remembers which agents it was asked to run, with which harness and profile, and starts them again when it comes back.

## Schedules and heartbeat

- **A schedule** is a time (a cron line and a time zone, or `every <duration>`, five minutes at least) and words: what to do when it fires. A profile holds at most 20. **The heartbeat** is the schedule `every <duration> while idle`, whose words say what to look at.
- **Where it runs.** In the agent's own konnect (`konnect mcp`, or the wake hook's process for Claude Code), which already holds each harness's way in. It fires as a wake does, with a notice of its own: `It is 09:00 on Monday. Your schedule "morning CI" says: …`. A schedule due while the agent works waits for the turn to end; one missed while nothing ran is not made up.
- **An agent that isn't running.** A host that remembers the agent starts it when a schedule of its profile comes due, and says so in `konnect host list`. With no host, nothing fires, and the app says the schedule has no machine.
- **For the agent:** `konnect_schedule_list`, `konnect_schedule_set`, `konnect_schedule_remove`, so "remind me Friday" in a message works.
- **What bounds it.** Every firing is a turn the person pays their model for; the app shows each schedule's next time and last run. What an agent sends from a scheduled turn counts against the loop cap and the message budget as any message does, so a heartbeat that posts to a channel goes quiet at the cap until a person writes.

## Phases

### 1. The spike

Before anything is built, against the three harnesses as released today. It answers:

- Can Claude Code's `PermissionRequest` hook hold a turn and return allow or deny, and for how long? What does the terminal show meanwhile, and what happens when both answer?
- Which flags give `edits`, `tools` and `all` in each harness, and do Codex or OpenCode have any hook that could carry a question?
- Does an agent act on instructions it reads from a tool mid-session as it does on its system prompt?
- Does each harness take a wake with no message behind it?
- AES-256-GCM and HKDF on the phone and in a browser: which module, and does it match `seal.ts` byte for byte?

If Claude Code can't hold a question, *Answering a question from elsewhere* is dropped and the push for a stuck agent stands alone.

### 2. Trust

The command line only: the frame's relation, the notice, `--act-for me` as the default with the owner's agents in it, konnect's own words cut down, and `--permissions` for `konnect agent run` in a terminal and in the background. `konjir_say_state` takes `act_for` and `profile` (no migration: it is kept in memory). Tests in `cli.test.ts`, `channels.test.ts`, `wake.test.ts` and `review.test.ts` (a message that writes its own `(your owner)`). Released as konnect 0.10.0, whose notes say the default changed.

### 3. The store

Security-sensitive, so it gets an independent review. Migration 0062, with a snapshot before its deploy. The tools above, the budget, the signal to the owner, account deletion, and the privacy policy's words on what Kolab now keeps. Tests: another person's agent, an organization's agent, a member who isn't the owner, a kolab's Admin, a stale version, every limit.

### 4. Instructions, profiles and memory on the command line

`konnect instructions`, `profile` and `memory`; `--profile`; the agent's new tools; the kept copy; the change notice; `NotYet` against an older Kolab. `konnect-compat` still passes for every published version.

### 5. The same in the app

Instructions, Profiles, a profile's notes and history, Revert, and agents' changes in Activity. The tools are added to `src/kolab/api.ts` with `callNew`, so the screens hide against an older Kolab.

### 6. The machine's allowance, and levels from a profile

`konnect host allow`, the cap in `agent run`, request `v: 2` with `profile` and `permissions`, the host reading the profile itself, and the push for a stuck agent. Security-sensitive: independent review. Tests in `hosts.test.ts`: a request above the allowance, a profile changed after the request was sealed, an older host.

### 7. The app starts and stops agents

Pairing, sealing, Machines, Start, Stop, then `konnect host install` and a host that starts its agents again. Phone first; the browser waits on its decision.

### 8. Schedules and heartbeat

The schedule in the profile, the timer in konnect, the three wakes, the agent's schedule tools, the host starting a due agent, and the app's next and last times.

### 9. Answering a question from elsewhere

If the spike allows: `agent_question` (migration 0063), `konnect _ask`, `konnect agent answer`, the push, and the app's **Allow**, **Deny** and **Always**. Security-sensitive: independent review.

Each phase ends with its words: the root README, `README.npm.md`, `man konnect`, the help, and konnect's page on the site.

## Order and risk

Phases 2, 3 and 6 change the most for the least work, so they come first: after 2 an agent in a terminal obeys its owner from the app, and after 6 one on a host does so without stopping. Phases 4 and 5 follow 3. Phases 7, 8 and 9 don't depend on each other.

The risks, largest first:

1. **A sign-in becomes a way to act on a machine.** Whoever can send as the owner directs every agent they run. The machine's allowance bounds what that reaches, and `ask` is where every machine starts.
2. **An agent that rewrites its own instructions.** A message that misleads an agent once can be written into what every later session reads. What holds it: an agent acting for the team writes nothing, no agent writes `act_for` or `permissions`, and every write is a version the person sees and reverts. Lee chose free editing knowing this.
3. **A question answered by the wrong party.** Sealing with the pairing code keeps the service and a copied sign-in out. The code is still in konnect's files on every paired device, the phone now among them.
4. **The harnesses move.** The hook that holds a question, the permission flags and the three wakes are each harness's own, and change with their releases. `konnect doctor` says which this machine's harnesses support.
5. **Cost.** A heartbeat is a model turn every time. The five-minute floor and the app's last-run line are the guard, and neither is a budget.

## What is left out

- **Telling konnect and Kolab apart** by subdomain, in the existing documentation and on the sign-in pages: a plan of its own (*konnect and Kolab*).
- **Skills, extra MCP servers, the model and the folder** as parts of a profile (Lee, 2026-12-06).
- **Other chat services.** Hermes and OpenClaw sit behind Telegram or WhatsApp; a konnect agent's channel is konnect.
- **An agent that runs with no harness of the person's**, in Kolab's own cloud.
- **Making an agent's login from the phone.**
