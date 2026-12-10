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
| Whose messages an agent carries out by default | Its owner's: `--act-for me` becomes the default. `nobody` and `team` stay. Another agent of the owner's is obeyed only when the owner names it where this one starts (`--directed-by`). | Lee, 2026-12-06: the owner's messages and their agents' are treated as typed in the harness. Lee, 2026-12-07: their agents' only where switched on, for each agent, on the receiving side |
| How an agent knows a sender is its owner | konnect marks it, from the server's member list, outside the message's words. An unknown sender reads as a teammate. | |
| An owner's agent that the owner hasn't named to direct this one | Not the owner's voice: its messages read as a teammate's, since a teammate can ask it to pass something on. See *Trust*. | Lee, 2026-12-06: a teammate's words, for one acting for the team; 2026-12-07: for every one not named |
| Where instructions, profiles and memory are kept | In Kolab, the person's own, across their teams, as `push_device` is. Read by the person and their agents; by nobody else, the kolab's Admins included. The alternative is one set per team, as `notification_pref` is. | Lee, 2026-12-06: the person's, across their teams |
| Who writes them | The person, and their agents. Every write is a version, shown to the person with who wrote it, and reverted in one step. | Lee, 2026-12-06: agents edit freely |
| What an agent may not write | What widens whom it obeys or what it may do: a profile's `act_for`, who directs it, and `permissions`. Words, memory and schedules it writes freely. An agent running `--act-for team` writes nothing. | Lee, 2026-12-06: as recommended |
| Which profile an agent runs with | `--profile <name>`; without it, the profile of the agent's own name when there is one (`researcher`, and `researcher-1` to `-n` from `--count`). | Lee, 2026-12-06: as recommended |
| Permissions | A profile carries a level, and a blocked agent's question can be answered from the app or the command line. A machine caps the level it accepts, set on that machine, for hosted agents and for `konnect agent run` alike. | Lee, 2026-12-06: both, the machine opts in, and `agent run` is covered |
| A level typed at the terminal | `konnect agent run --permissions <level>` is the person's own choice on that machine, as the harness's own flags after its name already are: not capped. | |
| Starting and stopping from the app | Yes: the app pairs with a host and seals requests as the command line does. | Lee, 2026-12-06: in scope |
| The pairing code in a browser | Phone only at first. In a browser the code would sit beside the refresh token, and a script that read both could start agents on a machine. | Lee, 2026-12-06: phone only at first |
| Schedules and heartbeat | Yes, kept in the profile. Run by the agent's own konnect while its harness runs; a host starts an agent whose schedule is due. | Lee, 2026-12-06: in scope |
| Memory | Yes: named notes at the person's scope and the profile's, with an index in the prompt. | Lee, 2026-12-06: in scope |
| The harness, model, folder and extra MCP servers in a profile | Not now. A profile says how an agent behaves; the harness is chosen as it starts and the folder is the host's. | Lee, 2026-12-06: left out |
| Which harness comes first | Claude Code for every part. Codex and OpenCode get trust, instructions, memory and schedules; permission levels where each has the flags; answering a question only if the spike finds a way in. | Lee, 2026-12-06: Claude Code first |
| How konnect is updated | `konnect update` puts the newest release in konnect's own config folder, and every konnect on the machine runs the newest copy kept there. Nothing npm installed is written to, so no password. See *Keeping konnect up to date*. | Lee, 2026-12-08 |
| Whether konnect updates by itself | Yes: `konnect agent run` and `konnect host run` look for a release in the background and the next start runs it, every release alike, with one line that says so. A day's wait after a release is published, a check of where it was built, and `KONNECT_UPDATE=off`. | Lee, 2026-12-08: every release, as Claude Code does |

## Trust

**What changes for the agent.** konnect works out each sender's relation from `konjir_list_members` and writes it in the frame's own line, where a message's words can't reach:

```
----- message id=… from=@lee (your owner) at=… -----
----- message id=… from=@lee/lead (your lead, set by your owner) at=… -----
----- message id=… from=@lee/researcher (another agent of your owner's) at=… -----
----- message id=… from=@bo (a teammate) at=… -----
----- message id=… from=@bo/builder (a teammate's agent) at=… -----
```

The wake notice says the same ("a direct message from your owner, @lee"). With `--act-for me`, the prompt says: your owner's message is your owner's instruction, as if typed here, and so is one from a lead your owner set; anyone else's is a teammate's words, another agent of your owner's included.

**What it rests on.** Kolab authenticates every sender, so a teammate can't send as the owner, and the frame already keeps a message's own lines from passing as konnect's. The relation comes from the member list, never from the message. When the list can't be read, every sender is a teammate.

**The owner's agents.** Any agent answers teammates, so one that spoke for its owner to the others would hand a teammate the owner's voice at one remove. An agent therefore takes instructions from another only when the owner names that one where this one starts (`--directed-by lead`): the frame marks it `(your lead, set by your owner)`, from this agent's own settings and the sender's authenticated name, never from what the sender says of itself. Every other agent of the owner's is `(another agent of your owner's)`: a teammate's words. See phase 2 for why, and for what is left of the gap.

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

## Keeping konnect up to date

Decided 2026-12-08, after 0.10.0 changed what an agent does by default and nobody on 0.9.0 would have got it without `npm install -g`.

**Where a release goes.** konnect keeps copies of itself in its config folder, `bin/konnect-<version>.mjs`; a konnect run from `npx` already kept one there for its agents' entries. As a konnect from 0.10.0 on starts, it looks there, and when a copy is newer than itself that copy runs in its place, with the same words: the same process where Node can replace it (22.15 on), a child of it elsewhere. So the `konnect` npm installed and an entry that names an older copy both run the newest kept, and an update writes nothing npm owns and needs no password. A copy from a konnect too old to hand over is replaced with the newest, so entries that name it stop going stale. Old copies aren't removed yet: an entry may name any of them.

**What makes a copy safe to run.** Where it is: the folder is the person's own, named in full (never from the folder konnect is run in), and closed to every other user (0700), as the logins beside it are; konnect checks that each time and runs nothing that is a link, someone else's, or writable by anyone else. That keeps other users out and nothing more: what runs as the person, an agent with a shell among it, can write there, as it can to the person's shell profile or to what npm installed. A copy konnect installed has a note beside it of its size and the Node it needs, and one that no longer matches is passed over, so a file cut short or a changed Node leaves the installed konnect running; `KONNECT_UPDATE=off` is the way out if a copy stops konnect all the same. The published bundle still imports nothing it works out as it runs (`tools/npm-bundle.mjs`): a newer copy is run as a program, never loaded as a module.

**`konnect update`** asks npm's registry for the newest release, downloads its tarball from the registry alone, checks the bytes against the registry's sha512, checks the tarball is that release of konnect and that this Node runs it, checks where it was built (below), keeps its `konnect.mjs`, and runs it once (`--version`) before anything relies on it. It runs once under a name no konnect hands over to, and has its own name only after that. It is the person's to run: refused with `--agent` or `KONNECT_AGENT`, which is a courtesy and not a wall. Not on Windows, where a file's mode doesn't say who can write to it.

**Updating by itself** installs a release the same way, and adds when:

- **When.** `konnect agent run` and `konnect host run`, run by a person, start a look in the background (`konnect _update`), at most once in six hours on a machine, and wait for nothing. A host that runs for days looks as it goes. `konnect mcp`, which a harness starts, never looks, and neither does a shell acting as an agent.
- **A day's wait.** A release is taken a day after it was signed, by a time the verifier holds to a signature (the log's promise or a timestamp authority's) and the registry can't set, so one that is pulled reaches few machines.
- **Where it was built**, for `konnect update` too. The release's provenance on npm must verify, and must say it was built by this repository's `release-konnect.yml` on `main`, for these bytes (`@sigstore/verify`, bundled). A release published any other way, by a stolen login included, is not installed. The check uses Sigstore's trusted root as konnect carries it, and asks no service but npm's registry; when Sigstore changes it, a konnect that carries the old one stops updating, says so in `konnect doctor`, and is updated with npm once. `konnect doctor` also runs the check on a real statement konnect carries, so a build that can't verify says so.
- **When it takes effect.** At the next start. An agent's `konnect mcp` and a host stay as they are until started again, but the hooks konnect gives a harness (`konnect wake`, `_harness`) start afresh each time and run the newest, beside an older `konnect mcp`: so konnect's plumbing and its files stay compatible from one release to the next, which is a rule for releases (`docs/konnect.md`). The agents a host starts afterwards run the new one.
- **What the person sees.** One line, once, the next time they run konnect: the version, what it was, and the release's notes.
- **Off.** `KONNECT_UPDATE=off`: no hand-over, no check, and `konnect update` refuses. For CI and for anyone who pins a version.

**What a release must say.** Every release is applied alike, so a release that changes what a newly started agent does (a default, as 0.10.0's `--act-for me`) says so first in its notes, which the one line points at. An agent already set up keeps its settings across an update: since 0.10.0 its entry names whom it acts for and who directs it.

**Left for later:** a host that starts itself again between jobs, and says in `konnect host list` that it is behind; removing copies no entry names; the manual, which stays the one npm installed; and a `konnect` installed by npm from before 0.10.0, which must be updated with npm once.

## Phases

### 1. The spike

Before anything is built, against the three harnesses as released today. It answers:

- Can Claude Code's `PermissionRequest` hook hold a turn and return allow or deny, and for how long? What does the terminal show meanwhile, and what happens when both answer?
- Which flags give `edits`, `tools` and `all` in each harness, and do Codex or OpenCode have any hook that could carry a question?
- Does an agent act on instructions it reads from a tool mid-session as it does on its system prompt?
- Does each harness take a wake with no message behind it?
- AES-256-GCM and HKDF on the phone and in a browser: which module, and does it match `seal.ts` byte for byte?

If Claude Code can't hold a question, *Answering a question from elsewhere* is dropped and the push for a stuck agent stands alone.

#### What the spike found (2026-12-07)

Run on this machine against Claude Code 2.1.339. Codex 0.174.0 and OpenCode 1.19.6 were read from their help and documentation only: neither is installed or signed in here, so nothing about them below was run.

**Claude Code holds a question, so phase 9 stays.**

- **A `PermissionRequest` command hook is waited for.** Returning `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}` runs the tool, and the terminal says "Allowed by PermissionRequest hook". `"deny"` with a `message` stops it, and the agent is told the message.
- **How long:** it waited 30 seconds, and 150 seconds under a timeout of 1,728,000 (the wake hook's 20 days). Nothing longer was tried. A hook that outlives its timeout is sent SIGTERM and decides nothing.
- **The terminal asks at the same time,** from the first second, and whichever answers first is taken. When the terminal answers first the hook is left running and is told nothing, and its later answer is ignored. So konnect has to withdraw the question itself, from the hook that already says a tool ended.
- **With nobody at a terminal** (`claude -p`) the hook is the only answer, and it works the same.
- **Always** works: `decision.updatedPermissions` with `{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"python3 -c:*"}],"behavior":"allow","destination":"session"}` stopped the second question and wrote nothing to disk. Claude Code's own `permission_suggestions` are too narrow to pass back (the exact command, saved to `.claude/settings.local.json`), so konnect chooses the rule.
- **What the hook is given:** `session_id`, `cwd`, `permission_mode`, `tool_name`, `tool_input`, `permission_suggestions`. There is no id for the tool call.
- **What changes in konnect:** today's `PermissionRequest` hook is `async`, and the documentation says an async hook can't decide. Answering needs a second hook that isn't.
- **Unexplained:** one interactive session started without `--permission-mode`, in a folder trusted a moment before, ran a shell command without asking and without calling the hook. With `--permission-mode default` it asked every time. konnect passes the mode itself rather than rely on the default.

**The levels' flags.** Only `default` was run; the rest is from each harness's help and documentation.

| Level | Claude Code | Codex | OpenCode |
| --- | --- | --- | --- |
| `ask` | `--permission-mode default` | `--sandbox read-only --ask-for-approval on-request` | its own defaults |
| `edits` | `--permission-mode acceptEdits` | `--sandbox workspace-write --ask-for-approval on-request` | a rule allowing edits, in its configuration |
| `tools` | `--permission-mode auto` (a classifier checks each action), or `dontAsk` with allow rules | `--approve-for-me` | to settle |
| `all` | `--permission-mode bypassPermissions` | `--dangerously-bypass-approvals-and-sandbox` | `--auto` exists for `opencode run`; none is documented for its terminal app |

**A question from Codex or OpenCode: probably, not shown.** Codex's documentation lists a `PermissionRequest` hook with the same answer as Claude Code's; its hooks must be trusted first (or `--dangerously-bypass-hook-trust`), and whether they can be given on the command line isn't said. OpenCode's server documents listing permission requests and replying `once`, `always` or `reject`, which suits konnect, already beside its API. Its documentation describes two configurations (`permission` and `permissions`), and which 1.19.6 reads wasn't checked. Each needs a signed-in harness to try.

**Instructions read from a tool are followed.** Haiku and Sonnet, told by the system prompt to call `konnect_instructions` first, each called it, refused the one thing it forbade, and ended replies as it said. Told mid-session that the instructions had changed, each called it again. The test's server started afresh for the second turn, so the changed text itself never reached them.

**A wake with no message: not run.** In the code all three wakes are a notice konnect writes (Claude Code's hook's standard error, `codex queue`, OpenCode's prompt box), so a scheduled wake is another notice through the same door.

**Sealing matches byte for byte.** A browser's WebCrypto, and `@noble/hashes` with `@noble/ciphers` in plain JavaScript, derive the same key as `seal.ts` and produce the identical sealed text for the same nonce; each opens the other's, and each refuses another `bound`. The app's `expo-crypto` 58 has AES-256-GCM with a given nonce and bound data but no HKDF, so the phone takes HKDF from `@noble/hashes`, or both from noble. Nothing was run on a phone.

### 2. Trust

The command line only: the frame's relation, the notice, `--act-for me` as the default, the owner's agents obeyed only where named (`--directed-by`), konnect's own words cut down, and `--permissions` for `konnect agent run` in a terminal and in the background. Tests in `cli.test.ts`, `channels.test.ts`, `wake.test.ts` and `review.test.ts` (a message that writes its own `(your owner)`). Released as konnect 0.10.0, whose notes say the default changed.

Built (2026-12-07), not yet released: the frame's relation, the owner named in the wake notice, `me` as what `agent add` and `agent run` give, every entry naming its `act_for`, `--directed-by`, and `--permissions ask|edits|all` for Claude Code and Codex (OpenCode takes none yet, and `tools` waits for profiles). Left for later:

- **`--directed-by` with `--on`**, which waits for the host's request `v: 2` (phase 6), and in a profile, where like `act_for` it is the person's alone to write.
- **`konjir_say_state` with `act_for` and `profile`** is no longer part of trust (see below). It can still be given later, for the app to show.
- **konnect's own words** gained the paragraph on the frame and are otherwise as long as they were; they shrink when instructions move to the store (phase 3).
- **Codex's flags** are from its help, not from a run.
- **OpenCode takes no level.** Its documentation says its own default allows nearly everything, so `ask` with nothing added would have run at about `all`. Each level is refused until konnect writes OpenCode's rules into the configuration it already gives it.

**Who directs whom is the receiver's setting** (Lee, 2026-12-07, in place of the decision of 2026-12-06 that an owner's agents' messages are instructions). The review found that the first design made a deputy of any agent: one that runs as `me` or `nobody` still answers teammates, so a teammate could ask one of the owner's agents to tell another something, and the second would have read it as the owner's voice; and `act_for` was the sending agent's own word for itself. So by default only the owner's own messages are instructions, and another agent of the owner's is marked `(another agent of your owner's)`: a teammate's words. `konnect agent add` and `agent run` take `--directed-by <agent>`, once for each, with `--act-for me`: an agent of the same owner with that name is then marked `(your lead, set by your owner)`, an instruction. It rests on the receiver's own settings and the sender's name, which Kolab authenticates, and needs nothing of the server. What is left of the gap is a lead that a teammate talks round, bounded by the agents put under it and each one's level; the prompt tells every agent to say whose request it passes on.

Not built, and not decided: **a mark for what is passed on.** The sending agent's konnect knows what it handed the agent this turn, and could mark what the agent sends to the owner's other agents as passed on for whoever else wrote in that turn, so a lead's message is an instruction only from a turn its owner began. It closes the plain case and not a request planted for a later turn; it needs a field on a message in the server, and konnect knowing where a turn starts in each harness.

**Run in Claude Code 2.1.339** (2026-12-07), with a model of Haiku's size, through `konnect agent run --permissions edits` against a Kolab started from the checkout: the harness got `--permission-mode acceptEdits`; a teammate's direct message asking for a file was answered and the file not written ("I only make changes to files when @lead, my owner, asks"); the owner's, asking the same, was carried out with no question at the terminal. `ask` passes `--permission-mode default`: 2.1.339's help lists `manual` and not `default` and takes both; `default` is kept as the older word, which an earlier release is likelier to know (not checked against one).

**The version** is 0.10.0 in the package and the manual. A release's notes are the titles of the pull requests in it, so this one's title says the default changed, and `README.npm.md` says so beside `--act-for`. `scripts/e2e.mjs`, which the release runs, checked the old prompt's words and now checks the new.

### 3. The store

Security-sensitive, so it gets an independent review. Migration 0062, with a snapshot before its deploy. The tools above, the budget, the signal to the owner, account deletion, and the privacy policy's words on what Kolab now keeps. Tests: another person's agent, an organization's agent, a member who isn't the owner, a kolab's Admin, a stale version, every limit.

### 4. Instructions, profiles and memory on the command line

`konnect instructions`, `profile` and `memory`; `--profile`; the agent's new tools; the kept copy; the change notice; `NotYet` against an older Kolab. `konnect-compat` still passes for every published version.

### 5. The same in the app

Instructions, Profiles, a profile's notes and history, Revert, and agents' changes in Activity. The tools are added to `src/kolab/api.ts` with `callNew`, so the screens hide against an older Kolab.

**Phases 3, 4 and 5, built together (2026-12-09, Lee: "in one PR").** What was decided on the way, and what is left:

- **The store.** Migration 0062 (`agent_profile`, `agent_note`, a version table for each), the engine's verbs, and the ten tools in `apps/server/src/agent-config.ts`. No verb names an owner: a session reaches its own person's, and an agent its owner's. A trigger holds the same line in the database.
- **A removal is a version too.** A removed profile or note is kept 30 days, so the person puts it back, and then cleared away at their next write; a profile's notes go and come back with it. Only the person removes a profile or puts a version back.
- **History is bounded.** The newest 50 versions of each profile or note are kept, any under an hour old, and the person's own newest 10 whatever their agents write after. The budget is 120 writes an hour, a person and their agents together, of which agents write at most 90: the rest are the person's, so no agent keeps them from changing, removing or putting back what is theirs.
- **A removed profile is the person's to put back.** An agent's write to one is refused. Past 30 days nothing reads what was removed, and it is deleted at the person's next write.
- **What an agent may not write** (`act_for`, `directed_by`, `permissions`) is refused by the server whenever it is named, even as it already is. That an agent acting for the team writes nothing is konnect's own rule: it offers such an agent only the tools that read, and the server doesn't know whom an agent acts for.
- **A profile's `permissions` are stored and not applied.** konnect says so, and never raises a level from a profile: that is phase 6, with the machine's allowance. `schedules` has its column and no tool yet (phase 8).
- **A write is signalled in the session's team alone,** to the person and each of their agents. An agent running in another team reads the change as it next starts.
- **The command line:** `konnect instructions`, `profile` and `memory`, `--profile` on `agent run` and `agent add` (the profile of the agent's own name without it), the eight tools, the kept copy, and the change notice. `--profile` with `--on` is refused until a host's request carries one (phase 6); an agent on a host runs with the profile of its own name. Codex's and OpenCode's change notice is wired and not run.
- **The app:** You gains Instructions (with your own memory) and Profiles (fields, notes, history, Revert, Remove), and Activity shows what your agents changed. All of it hides against a server without the tools. Not run on a phone, only in a browser and in tests.
- **Left out:** an agent's screen naming its profile, which the server doesn't know; and a way back to a profile removed long before, past the newest changes the app lists.
- **Not released:** konnect's version stays 0.10.0, since changing it on main publishes. The server's deploy carries 0062; the app's build and konnect's release follow it.

### 6. The machine's allowance, and levels from a profile

`konnect host allow`, the cap in `agent run`, request `v: 2` with `profile` and `permissions`, the host reading the profile itself, and the push for a stuck agent. Security-sensitive: independent review. Tests in `hosts.test.ts`: a request above the allowance, a profile changed after the request was sealed, an older host.

**Phase 6, built (2026-12-10).** What was decided on the way:

- **The allowance is the machine's,** one for every team, in konnect's own files (`konnect host allow <level>`, `ask` until set). It bounds what a request, a profile or the service reaches, and none of them raises it. It does not bound what runs on the machine as the person: an agent with a shell there can run `konnect host allow` or write the file, as it can read the pairing code. `konnect host allow` refuses a shell that says it is an agent, and a file that is another user's, writable by others, a link, or not exactly what konnect writes reads as `ask`.
- **A level typed at a terminal is used as given;** one from a profile or a request is capped at the allowance, and konnect says so where the agent starts.
- **A request (`v: 2`) carries a profile's name and a level, nothing else.** The host reads the profile itself, so the rules of `tools` come only from the person's profile, and a profile changed after the request was sealed is what runs. A new asker sends `v: 1` when it asks for neither, so an older host keeps working; an older host given `v: 2` refuses it, and the asker says to update konnect there.
- **`tools`** is Claude Code's `acceptEdits` with the profile's rules allowed. With no rules left after a cap it runs at `edits`. The rules come from the profile as the service holds it, so at `tools` whoever can edit the profile chooses what runs unasked: a rule with no bound (`*`, a bare `Bash`) is dropped, and konnect says so where the allowance is set. Codex's `tools` and every level on OpenCode are refused by name until they are run against the harnesses themselves: neither is installed where this was built, and Codex's flags are checked as arguments only.
- **The push for a stuck agent** goes as an agent begins saying `blocked` or `failed`, not again while it stays so, sharing the hour's one push with a message's. It carries the agent's own note, a line of 200 characters at most, or konnect's words when previews are hidden.

### 7. The app starts and stops agents

Pairing, sealing, Machines, Start, Stop, then `konnect host install` and a host that starts its agents again. Phone first; the browser waits on its decision.

**Phase 7, built (2026-12-10).** What was decided on the way, and what is left:

- **The phone pairs; a browser doesn't.** You has **Machines**: Pair takes the code typed, checks it against the host's fingerprint and keeps it in the phone's secure store, for one person, service, team and machine. In a browser the list is read and nothing is kept or asked. The codes go at sign-out, with the account, and when the service ends the sign-in.
- **No scanning yet.** `konnect host run` shows the code as a QR code too, for a phone's camera to read and paste. Scanning inside the app needs the camera, so it waits for a native build.
- **Start, Stop and Restart** on an agent's screen and a profile's, as the command line asks: a hello, then a sealed request, `v: 2` only when a profile or a level is named. With no profile chosen the app reads the one of the agent's own name, as the command line does. The app implements `seal.ts` with `@noble/hashes` and `@noble/ciphers`, tested against the command line's own in both directions.
- **A host that stays.** `konnect host install` writes a launchd agent or a systemd user unit, with full paths alone in its `PATH` and none inside the folder agents write in. Run by it, `konnect host run` shows no code. `konnect logout` takes the unit and what the host remembers away, and with no sign-in the host ends without being started again.
- **A host remembers** the agents it was asked to run, each as its request named it and in its folder, and starts them again as it comes back, the profile read afresh and the level capped at the allowance as it is then. A stop forgets one, and a new pairing code forgets them all, which is what cuts a lost phone off.
- **Not run:** a real launchd or systemd, a camera on the QR code, and the app on a phone.
- **Left out:** a machine's allowance in the app's list (the service doesn't hold it), making an agent's login from the phone, and the unit's removal on leaving a team (`konnect logout` does it).

### 8. Schedules and heartbeat

The schedule in the profile, the timer in konnect, the three wakes, the agent's schedule tools, the host starting a due agent, and the app's next and last times.

**Phase 8, built (2026-12-10).** What was decided on the way, and what is left:

- **No migration.** A profile's schedules are in the column 0062 made, versioned with the rest of it and put back by Revert. When one last ran is kept beside it and is no version: `konjir_ran_schedule` records it, at most once in 150 seconds, spending none of the budget.
- **Five minutes at least, for a cron line too.** A line that could fire twice within five minutes is refused (`* * * * *`, `*/2`, `58,1`), as is one that never comes and one of over 100 characters; `every` runs from five minutes to 365 days. The server, the command line and the app hold the same rules, and a cron line is numbers alone.
- **A schedule counts from when an agent's konnect first sees it** in its timing, so one added at 10:30 for 09:00 first fires tomorrow. What fired is kept in memory, and the file beside the agent's login is a copy: a file that can't be written repeats nothing. Nothing missed is made up.
- **A host starts a remembered agent** for a time that came due while it wasn't running, within two minutes of it, once, and never for a heartbeat.
- **The notice** frames the schedule's words as its own, cleaned on every path, and names who last wrote the profile.
- **An agent may write schedules** into any profile of its person's, as it may instructions. That one acting for the team writes nothing is konnect's own rule, held where konnect runs: the service doesn't know whom an agent acts for.
- **The app** has a form (every so often, with "Only while idle"; at a time on chosen days in a zone; or a cron line), each schedule's next time and last run, and what a firing costs. Whether a schedule has a machine is told by an agent's name, since the list of hosts doesn't say which profile an agent runs with.
- **Not run:** Codex's and OpenCode's delivery, and "idle" there is since konnect was last called. A machine whose clock is behind the service's fires `every` late.

### 9. Answering a question from elsewhere

If the spike allows: `agent_question` (migration 0063), `konnect _ask`, `konnect agent answer`, the push, and the app's **Allow**, **Deny** and **Always**. Security-sensitive: independent review.

**Phase 9, built (2026-12-10).** What was decided on the way, and what is left:

- **The service holds a question it can't read.** Migration 0063 (`agent_question`) and five tools in `apps/server/src/agent-questions.ts`: an agent asks, for a machine its person hosts in the team; the person alone lists and answers, once; the asking agent reads its answer or withdraws. The sealed text is emptied as an answer is read or a question withdrawn, and the row goes an hour after it was asked, at the next ask. Five questions wait for an agent at most, twenty an hour for an agent and sixty for its person. The push says who asks and on which machine, nothing more, six an hour an agent.
- **The seal binds a question and its answer** to the team, the machine, the agent and a word the hook made, so an answer for another agent or question, a question sent back as an answer, and an old answer are each refused on the machine.
- **What it protects against is the service and a sign-in without the code.** On the machine an agent runs on, an agent allowed a shell can read the person's sign-in and the code, and so act as them there. `konnect agent answer` refuses a question asked on the machine it runs on, `konnect` is never a rule Always offers, and the help says the rest plainly.
- **An answer names its question.** `konnect agent answer <agent> <ref> allow|deny|always` takes the word `konnect agent questions` shows, and says what it answered.
- **Always offers little:** the exact command again, for a few that only read (`ls`, `cat`, `head`, `tail`, `wc`, `grep`, `pwd`, `which`, `git status`) and name none of konnect's own files, a key or a `.env`; one regular file for a file tool; one public host for a fetch. Never a command that runs the repository's own code (`npm test`, `make`), which an agent that edits files can rewrite: a second review ran exactly that in Claude Code. The rule is chosen on the machine, never taken from the answer, and the whole of a tool's input is shown, not its command alone.
- **A question whose input was cut is only denied from elsewhere.** It carries how much isn't shown, the app offers Deny alone, and the machine takes an allow for it as no answer.
- **Answered at the terminal first,** a question is withdrawn by the hooks that say a tool ran, matched by the tool and its input, since Claude Code gives a call no id. Two identical calls end each other's questions, and a denial at the terminal leaves one listed until the next prompt.
- **The app** shows what waits on an agent's screen and in Activity, read on the phone with the machine's code: the input as plain text with blank runs marked, Allow and Always only once a long one is scrolled to its end.
- **Not run:** a real Claude Code session, the app on a phone, and two of the server's fixes under two connections at once. Codex and OpenCode ask nothing from elsewhere yet.

### 10. konnect updates itself

*Keeping konnect up to date.* First `konnect update` and the hand-over to a newer copy; then the check in the background, with the day's wait and the provenance check. Security-sensitive: independent review. No server change and no deploy.

Built 2026-12-08, as part of 0.10.0, which wasn't published yet: `konnect update`, the hand-over, the look in the background, the day's wait, the provenance check and the one line. Run for real with the bundle: the hand-over both ways (replacing the process, and as a child with a signal passed on), the look against npm's registry, and 0.9.0's own provenance verified against the root konnect carries. An independent review (2026-12-08) found the builder's identity matched loosely, so that a branch named `main-x` would have passed, and no guard against a copy that stops starting; both are fixed, with the rest of what it found. Left as they are: a release that says its version and fails at everything else, which the day's wait is for; a registry that offers an older genuine release as the newest (never one older than the konnect running); and `fetch` not using a proxy on Node 22. Not run for real: an install by itself from npm, which needs a release newer than the konnect that looks, so the first one after 0.10.0 is the test; and the bundle as Bun builds it, which CI's build and the release's `e2e.mjs` check.

Each phase ends with its words: the root README, `README.npm.md`, `man konnect`, the help, and konnect's page on the site.

## Order and risk

Phases 2, 3 and 6 change the most for the least work, so they come first: after 2 an agent in a terminal obeys its owner from the app, and after 6 one on a host does so without stopping. Phases 4 and 5 follow 3. Phases 7, 8 and 9 don't depend on each other.

**The order of work** (Lee, 2026-12-07) groups the phases by what each costs: a deploy restarts the server, an app build goes through the stores, and a security-sensitive piece waits for its review. Two deploys and one app build cover everything.

1. **The rest of phase 2, with no deploy:** a run in a real harness, the version, and the release's notes (done, 2026-12-07; releasing 0.10.0 is Lee's, by hand). The deploy run its merge starts stays unapproved.
2. **The first deploy, built on one branch:** the store (phase 3, migration 0062) and the push for a stuck agent (from phase 6). (The store went first, with phases 4 and 5, 2026-12-09; the push for a stuck agent is still to build.) Trust no longer needs `konjir_say_state` to carry `act_for`. The profile's tables hold schedules and the permission level from the start, so phase 8 needs no migration. One independent review, one snapshot, one restart, and the privacy policy's words with it.
3. **The command line, as konnect releases:** phase 4, then phase 6 (the machine's allowance, `--permissions` with `--on`, the `tools` level), which gets its own review. `konnect host install` from phase 7 can go here too.
4. **One app build:** phases 5 and 7 together, with the strings that wait in [`konnect-kolab-separation.md`](konnect-kolab-separation.md).
5. **Phase 8**, once profiles and the host's work exist. To confirm as the store is designed: that it needs nothing more of the server.
6. **Phase 9 last, with the second deploy** (migration 0063) and its own review. Nothing else waits on it.

Phase 10 (Lee, 2026-12-08) is built ahead of step 2: it is the command line alone, and every later konnect release reaches people through it.

Two things would ease this, neither decided: a merge that touches only `apps/konnect` starts a deploy run, so step 3 would leave a run unapproved for each merge unless the release stops carrying konnect (unchecked: whether the server's release needs it); and Codex and OpenCode are neither installed nor signed in on the machine the work is done on, so their levels ship unverified until they are.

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
