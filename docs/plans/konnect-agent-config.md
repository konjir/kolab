# konnect: an agent's configuration, one copy in a team, the same in every harness

> **2026-12-24: `konnect host` is gone,** with `--on`, `konnect agent questions` and `konnect agent answer`, and their server tools. It needed repair, and removing it was simpler. What this plan says of hosts, of starting an agent from elsewhere and of answering a question from elsewhere is history; launchd starts an agent at login instead (`man konnect`). `--act-for`, `--directed-by`, `--wake-on` and `--system-prompt` are gone from `konnect agent run` and `add` too: they are the profile's to say.

Lee asked on 2026-12-18 for the agent configuration to be made simpler to use and to control, for
`konnect agent run` first: one place that says how an agent behaves, whichever harness it runs in
and whichever machine it runs on. This plan is the answer, as one piece of work.

It reverses part 3 of `konnect-links-search-layers.md` (Lee, 2026-12-11; migration 0065), which
added a layer for each team over a person's own. Parts 1 and 2 of that plan stand. Nothing here is
built yet, and nothing in it is left to decide.

In short:

- **One copy, in one team.** A person's instructions, profiles and memory are theirs in a team.
  The every-team layer goes: nothing is merged, and nothing has two version numbers.
- **A profile says the same thing in Claude Code, Codex and OpenCode:** what the agent is told,
  how far it goes without asking, which MCP servers it has, and which model it runs.
- **Three levels, set in one place.** Ask, edits and all, from the profile. The fourth level, its
  allow rules, the machine's allowance and `--permissions` all go.
- **An agent has a profile, kept by the service.** The app shows it and changes it, and shows what
  a running agent started with. An agent no longer gets a profile by being named like one.
- **OpenCode 2 works.** konnect starts and wakes it by the interface 2.x has; OpenCode 1 keeps
  today's. One command serves both.
- **The app shows the command to run.** Choose an agent, a profile and a harness; copy the line.
- **One migration,** with no snapshot and no preflight (Lee, 2026-12-18).

## Decisions

Lee's, on 2026-12-18:

1. `konnect host allow` and `--permissions` on `konnect agent run` are removed. The level comes
   from the profile, and an agent with no profile runs at ask.
2. The `tools` level and its allow rules are dropped. The levels are ask, edits and all.
3. An agent named like a profile no longer runs with it for that reason.
4. One command for OpenCode 1 and 2: konnect finds the version on the machine.
5. An MCP server in a profile has a switch for whether its tools run without asking, and a
   secret it needs is named, never stored (section 10).
6. A profile names a model for each harness.

And: the every-team layer is the one that goes; the release takes no database snapshot for this
migration; nothing is counted in production before it (2.6).

## Order of work

Each line is one pull request or a few, in this order. The numbers are the sections below.

1. **OpenCode 2** (12). The CLI alone. It is the only thing broken today, so it ships first.
2. **The migration, with one copy in a team** (2, 3 and 4): the whole schema change, and the
   engine and the server's tools for sections 1 to 4. The columns sections 8 to 10 need arrive
   here, unused.
3. **The CLI and the app without layers** (5 and 6), in either order.
4. **Levels** (8): the service, then the CLI, then the app's editor.
5. **An agent's profile, and what it started with** (9).
6. **MCP servers and the model** (10), and **the same in every harness** (11), which is where the
   CLI turns a profile into each harness's own settings.
7. **The command to run** (13).
8. **Copy from another team** (7).

Line 2's server serves the CLI and the app as they are today (section 4), so line 3 needn't ship
with it. Lines 4, 5 and 6 each need line 2 and nothing of each other. Line 7 needs line 5.

This plan and `konnect-streamline.md` meet in one file, `apps/server/src/agent-config.ts`:
streamline (1.7) shortens every tool's description and gives the tools only a person uses the
`person` scope, and this plan rewrites the same descriptions without layers. Whichever lands
second is rebased over the first. The tools this plan adds for a person alone
(`konjir_set_agent_profile`, `konjir_copy_agent_config`) take that scope, and every description
it writes keeps to streamline's 600 characters. The migration takes the next free number: 0080
once streamline's 0079 is in.

## Where things stand

### Two layers

Four tables keep a person's agent configuration (migrations 0062 and 0065): `agent_profile` and
`agent_note`, and a version table for each. Every row has a `layer`: `''` for the base, which is
the person's own in every team, or a team's id for their layer in that team.

An agent in a team is given both, merged:

- **Instructions:** the base's, then the team's under a heading naming the team.
- **A profile:** the base's fields, with each field the team's layer sets (`sets`) over them. It
  has two versions, `version` for the base and `team_version` for the team's layer, and `from`
  says which layer each field came from.
- **Memory:** both indexes as one, a team's note hiding the base's of the same name.

What that costs:

| Where | What carries the layer |
| --- | --- |
| The engine (`libs/engine/src/konnect.ts`) | 261 lines: `mergedProfile`, `profileLayers`, `noteLayers`, `layerKey`, `setsOf`, `checkUseBase`, and a layer argument on all eleven verbs |
| The server's tools (`apps/server/src/agent-config.ts`) | 44 of 184 lines, most of them tool descriptions every agent session reads |
| The CLI | `--here`, `layerFor` and its "set them one command each" refusal, two version numbers in what an agent last read |
| The app | `LayerSwitch.svelte`, and a layer on the instructions page, the note page, the profile editor and the profiles list |
| Every write to the base | told to the person and each of their agents (up to 200) in every team they are in (`signalConfig`) |

Three things it gets wrong, besides the cost:

- **An agent's write crosses teams.** `konjir_set_profile` writes the base unless told otherwise,
  and an agent may write instructions, `wake_on` and schedules. An agent misled in one team
  changes what that person's agents are told in all of them.
- **A base profile names things that belong to one team.** A channel in `wake_on` or an agent in
  `directed_by` exists in one team and is carried to all of them.
- **Memory already had to be the team's.** An agent's new note goes to the team's layer, "so
  nothing an agent learns in one team reaches another unless its person moves it". The base is
  the exception that rule works around.

### What a profile does in each harness

`toolCommand` (`apps/konnect/src/agents.ts`) builds each harness's command:

| | Claude Code | Codex | OpenCode |
| --- | --- | --- | --- |
| Instructions | Its system prompt | Only what konnect's MCP server says of itself | The same as Codex |
| Level | All four | No `tools` | Refused at every level (`levelArgs`) |
| MCP servers, model | Not in a profile | Not in a profile | Not in a profile |
| Starts | Yes | Yes | 1.x; 2.x fails at `--port` |

### Where a level comes from

Three places (`allowance.ts`): `--permissions` typed on the machine, used as given; a request
from another machine; and the profile, capped by the machine's allowance, which is `ask` until
`konnect host allow` raises it. With none of them konnect sets nothing, and the harness's own
default stands. `tools` adds allow rules in Claude Code's own words, which no other harness reads.

### Which profile an agent runs with

The one `--profile` names, else the profile named as the agent is, and for `researcher-2` the
profile `researcher` in some cases and not others (`configFor`). The service isn't told, so an
agent's page in the app can't say which profile it has.

## 1. What it becomes

A person's instructions, profiles and notes are kept for (person, team). An agent runs in one
team, and is given what its owner keeps there: their instructions, the profile it runs with, and
the memory index of both. Nothing else is read.

- **Whose they are** doesn't change: the person's, read and written by them and their own agents,
  and by nobody else. A team's Admins don't read them, and an organization's agent has none.
- **Limits** are per team where they were per layer: 50 profiles, 200 notes in a scope. The
  hourly write budget and the lock stay the person's, across their teams.
- **Leaving a team** keeps what they had there, for when they come back, and **erasing a team**
  removes it. Both are what a team's layer does today.
- **A team they join later starts empty.** Section 7 is how they bring something over.
- **A schedule** belongs to its team's copy of the profile, with its own last run.

## 2. The migration

One file, plain SQL, in the runner's one transaction. It runs as the login that owns the
database's functions, so it may call `kj_person_access`. Its order is 2.3's, and every rule here
was read against the engine by a second reviewer (2.7).

### 2.1 Which teams get a copy

Every team the person is tied to, archived or not:

- a team they own, a team of an organization they are a member of, or a team they or one of
  their organization teams holds a grant in (`reachableIn`'s candidates, with the organization's
  internal teams added), where `kj_person_access` gives them rank 1 or more;
- and every team where they already have a row in any of the four tables.

Why not simply "the teams they reach" (`reachableIn`), which is where a base write is told today:

- **Archiving.** `kj_access` answers 0 for an archived person or an archived team, and archiving
  is undone. An archived person's base would be copied nowhere and deleted.
  `kj_person_access` has no test for it.
- **An organization's internal teams.** `reachableIn` leaves them out, but a member opens a
  session there, their agent can run there, and both read the base today.
- **A team they left** that still holds their layer. Its rows hold only the fields that layer
  set, and its notes may belong to a profile only the base has. Without the base folded in, the
  first would read as a profile emptied, and the second would be cleared away at the person's
  next write. With it, the team is whole if they come back.

A public team someone only reads gets no copy unless they wrote a layer there: no agent of theirs
runs there.

### 2.2 The fold

For each person, in each of those teams. "Live" is not removed: every read today leaves removed
rows out.

| Today | After, in that team |
| --- | --- |
| Live in the base alone | Copied there, with its version number and its history |
| Live in the team's layer alone | Untouched |
| Their own instructions, in both | The base's text, a blank line, the team's text. When one is empty, the other alone |
| A profile live in both | Each field from the layer that sets it, which is what agents there run with today; its schedules, with their last runs, from the layer that sets them |
| A note live in both | The team's stays, as it hides the base's today; the base's isn't copied there |
| A profile's notes in the base | Copied where the base's profile is live, as they are shown today |
| Live in the base, removed in the team (a profile or a note) | The base's, copied. The team's removed row goes first, and for a profile so do that layer's notes of it, which are hidden today |
| Removed in the base, live in the team | The team's alone. The base's notes of that profile aren't copied |
| Removed in the base, with the team holding only notes of that profile | Those notes are deleted: nothing shows them today, and the base's removal becomes final |

Then every base row is deleted.

- **Versions.** Something live in both becomes one version, numbered the two versions added, so
  it is newer than either that a running konnect has read. It keeps who wrote the later of the
  two rows, and when: not the migration's time, which would count against the hour's budget. Its
  earlier versions aren't kept: a team's layer's version holds only the fields it set, so
  reverting to one would empty the rest.
- **Removals.** Something removed in the last 30 days is still put back only where the team's own
  layer removed it and nothing live takes its place. Any other removal is final at the fold.
  Removed rows can be older than 30 days, since they are cleared only when their person next
  writes; the migration treats them the same.
- **The heading is lost.** Today an agent is given the team's instructions under a line naming
  the team, and told that they win where the two disagree. Folded, they are one text, in that
  order, and the person rewords it if the order no longer says enough.
- **Instructions over the limit.** Two texts of 16,000 characters each fold into one that is over
  the limit. It is kept whole and read whole: the length check is dropped before the fold and
  added back `not valid`, so it holds for every later write and not for the folded row. Nothing
  but a write of the instructions themselves ever updates that row, and that write must fit.
- **Counts over the limit.** A team may come out with more than 50 profiles or 200 notes in a
  scope. Nothing is dropped. The engine counts only before it adds one, so the person removes
  some before adding more.
- **The hour's budget.** Copied versions keep their times, so someone who wrote often in the hour
  before the release, and is in several teams, may be refused writes for the rest of that hour.

### 2.3 The order, and the schema

The generated column 0065 added is already called `team_id` (0070 renamed every `kolab_id`), and
the checks on `sets` refuse the rows a fold writes. So:

1. **Drop what the fold would break:** `agent_profile_sets_layer`, `agent_profile_own_sets` and
   `agent_profile_instructions_check`. `sets` itself stays until the fold has read it.
2. **Delete what the fold replaces:** each team's removed row whose name the base has live, with
   its versions; a team's notes of a profile that team removed; and the notes of the table's
   last line.
3. **Fold** what is live in both, then **copy** what the base alone has: each row before its
   versions.
4. **Delete** every base row. Its versions go with it.
5. **Levels (8):** every `permissions` at `tools` becomes `edits`, the next narrower, and every
   `allow` list is dropped, in `agent_profile` and in every kept version's `content`: putting an
   old version back writes its content as kept, so one left at `tools` would be refused by the
   database.
6. **The columns:**
   - the generated `team_id` goes from all four tables, with its foreign key and its index;
   - `layer` is renamed `team_id`, loses its default, and references `team(id)` with `on delete
     cascade`. Every value left in it is a live team's id: the generated column's own foreign
     key saw to that. The keys keep their shape: (owner, team_id, name) for a profile, (owner,
     team_id, profile, name) for a note, and each version's with its number;
   - an index on `team_id` on each table, which erasing a team needs;
   - `sets` goes from `agent_profile`, with `agent_profile_sets_check`;
   - the instructions' length check comes back `not valid`, and a check keeps the level to ask,
     edits or all;
   - **MCP servers and models (10):** `agent_profile` gains `mcp jsonb not null default '[]'`
     and `models jsonb not null default '{}'`. The person's own instructions hold neither
     (`agent_profile_own_is_words`).
7. **An agent's profile (9):** a new table, `agent_runs_with (team_id, agent_id, profile, set_by,
   set_at)`, keyed by (team_id, agent_id), read and written as the four tables are, by
   `kj_system` alone.
   - `team_id` references `team(id)` with `on delete cascade`.
   - `agent_id` and `set_by` reference `actor(id)` with `on update cascade`: deleting an account
     gives its agents new ids, it doesn't delete them. That path deletes the person's
     instructions, profiles and notes by hand, and deletes these rows with them.
   - Like the four tables, it is the person's own and not the team's, so it is left out of the
     rule that every table with a `team_id` refuses writes in an archived team
     (`archive.test.ts`).

### 2.4 Which agents start with a profile

Today's rule is the CLI's (`configFor`): the profile `--profile` names; else the live profile
named as the agent is; else, only for an agent started with `--count`, in the background or on
a host, the profile named as the agent is without its `-<n>`. The migration can't know how an
agent is started, so it writes a row in `agent_runs_with` for the second case alone:

- for each agent whose id is its owner's id, a hyphen and a name (an agent an Admin added can
  have any id, and gets none);
- in each team the agent holds a grant in;
- where its owner has a live profile of exactly that name there, after the fold.

An agent that gets a profile today only by its `-<n>` has none kept for it. Seeding it would
give `review-2` the profile `review` where a plain start gives it none today, and with the
machine's allowance gone that is also its level. Its person gives it one, once: `konnect agent
run --profile researcher --count 3` does it for all three. Installed konnect releases go on
choosing by name themselves, so nothing changes for them on the day.

### 2.5 What changes for someone on the day

- **A running agent is told once that its instructions changed** when any of them were in a
  team's layer, since what its konnect compares is written differently (`0+3` before, `3`
  after). Only an agent whose configuration was all in the base is told nothing.
- **Schedules fire as they do today.** Each agent's konnect decides for itself when a schedule
  is due, from what it keeps beside its login, and reports after. So every agent with a profile
  already fires its schedules, in every team. One thing moves: a schedule set to run `every` so
  long counts from the last run in its own team, where a base profile's counted from the last
  run in any.
- **A profile at `tools`** starts its next agent at edits, and konnect says so as it starts.

### 2.6 No snapshot and no preflight

Lee, 2026-12-18: skip the database snapshot, and skip the preflight count against production.

- **No snapshot.** Don't take, confirm or ask for the snapshot `README.md` and `CLAUDE.md` require
  before a release with a new migration. That holds for this migration whichever release carries
  it. `tools/release.mjs ship` refuses a release with a new migration without `--snapshot <id>`.
  It gains `--no-snapshot "<why>"`, which `konnect-streamline.md` (2.2) needs too: `ship` then
  skips the check, and writes the reason in the approval it gives, where "snapshot … is
  available" is written today.
- **No preflight.** No `deploy/preflight/0080.sql` is written, `deploy/konjir-ops.sh preflight`
  isn't run for it, and nobody queries production for how many rows the fold will touch.
- **What that asks of the migration:** it is right for every case in 2.2 without anyone having
  looked, and it can't fail on what a row holds. The migration's test (below) is the only check
  of the fold before it runs.
- **What it costs:** the fold can't be undone. What it doesn't carry (earlier versions, the
  removals 2.2 makes final, and allow rules) is gone once the release is applied.
- **Unchanged:** no deploy is approved while a recovery is under way.

### 2.7 How this section was checked

A second reviewer, given the plan and the code and none of the reasoning, read sections 1 to 4
against the migrations, the engine and the CLI. It found the plan's first draft wrong in nine
places and silent in four, all now corrected above: the generated column's name, the set of
teams, the rows a left team would have been stranded with, the order the checks force, removed
rows in the way of a copy, the versions' authors, the levels inside kept versions, the new
table's foreign keys, the seed for `-<n>` names, how schedules fire, who is told on the day, and
two lines of section 4. What it confirmed is unchanged. Nobody has looked at production's rows,
by 2.6, so the migration's test carries each line of 2.2's table.

## 3. The engine and the server's tools

- **Reads are one row.** `readAgentConfig` returns `{ owner, team, instructions: { text,
  version }, profile, notes }`. `profile` has no `from`, `team_version` or `sets`, and a note's
  line has no `from`.
- **Writes** go to the session's team (`s.team`), under the person's lock, as now. The refusals
  that exist only for two layers go: the profile "in this team's layer alone", and "removed from
  the other layer".
- **Gone:** `mergedProfile`, `profileLayers`, `noteLayers`, `layerKey`, `fromOf`, `setsOf`,
  `checkLayer`, `checkUseBase`, `profileVersionContent`, and the layer argument of every verb.
  `configPurge` loses its two cross-layer cases. `CONFIG_LAYERS` and `ConfigLayer` leave
  `@konjir/types`.
- **A write is told in its own team.** `signalConfig` tells the person and their agents in the
  session's team, and no longer looks up every team they are in.
- **Tool descriptions lose their words on layers:** a paragraph in three of the eleven tools, and
  what each layer argument says in all of them.

## 4. Installed konnect releases

Published konnect CLIs send `layer` and read the merged shape. They also read a service from
before layers, and the server answers as one:

| An installed konnect | The server |
| --- | --- |
| Sends `layer: base`, or none | Reads and writes this team |
| Sends `layer: team` (`--here` on a profile or a note) | The same |
| Runs `konnect instructions … --here` | It reads with no layer and looks for `team_instructions`, which is no longer sent: it shows none, and its write, which names no version, is refused with "there is one copy of your instructions now: run it without --here". Sending `team_instructions` to make this work would give every agent its instructions twice |
| Sends `use_base` | Refused: "there is one copy now: set the field to what you want" |
| Reads a profile with no `from` | Writes it with `version` and no layer, as before layers (`layerFor`) |
| Reads no `team_instructions` and no `from` | Gives its agent the prompt it gave before layers, byte for byte |
| An agent passes `everywhere: true` to `konnect_memory_write` | The note is written in this team. That konnect's answer still says "in every team", which is wrong until it is updated |
| Sets a profile's level to `tools`, or sends `allow` | Refused: "the levels are ask, edits and all" |
| Reads a profile's level | `ask`, `edits` or `all`, which it applies under its own machine's allowance, as it does today |
| Picks a profile by the agent's name | Unchanged: it names the profile it reads, and the service gives it |
| Reads a profile with `mcp` or `models` | Ignores them (`isConfig` refuses no key it doesn't know) |

The server refuses an argument it doesn't know (`apps/server/src/args.ts`, a strict object), which
decides two things:

- **What an installed konnect sends stays in the schemas:** `layer`, described as kept for
  installed releases and read as this team; and `use_base` and `allow`, kept so that each gets
  the refusal in the table and not "unknown argument". They are removed once those releases are
  no longer supported, with the other aliases kept for them.
- **What a new konnect sends is refused by an older service:** `agent` on
  `konjir_read_agent_config`, and `runs` on `konjir_say_state` (9). konnect takes that refusal as
  "this service doesn't have it" and goes on without, as it already does for a service older than
  a tool or a state (`newer`, `NotYet`, and the plain state in `mcp.ts`).

A new konnect against a service that still has layers (a fork not yet upgraded) reads
`team_instructions` when it is sent and gives it to the agent after `instructions`, as today.
That one read is all it keeps of layers. Its writes name no layer, and that service puts them in
the base: it refuses one to a profile only a team's layer has, and one to a field a team's layer
sets changes nothing an agent there reads. So a fork upgrades its service before its konnect.
Against such a service konnect finds no profile kept for an agent (9), and runs with the one
`--profile` names or none.

## 5. The CLI without layers

- `--here` goes from `konnect instructions`, `profile` and `memory`. Given, it is refused with one
  line: there is one copy now, this team's. Every command already acts in one team (`--team`).
- `layerFor`, `inTeamLayer`, `routed` and the "set them one command each" refusal go.
- **What an agent last read** (`config.ts`) compares one version each for instructions and the
  profile.
- **The system prompt** (`system-prompt.ts`) loses the paragraph on two layers and the "in every
  team" wording of the memory index.
- **The agent's own tools** (`mcp.ts`): `konnect_memory_write` loses `everywhere`, and
  `konnect_profile_set` and the schedule tools stop choosing a layer.
- **What it prints** says the team: "Your instructions in acme".
- `help.ts` loses `--here` and its paragraph.

## 6. The app without layers

- `LayerSwitch.svelte` is deleted, with `layerLabel` and the layer helpers in
  `lib/agent-config.ts`.
- **Instructions:** one editor, where there are two texts under a switch.
- **A profile:** every field is the profile's own. The marks for where a field came from and the
  "leave to every team" action go.
- **The profiles list and a note's page** lose the layer and its badge.
- **Wording:** "for every team or for {team} alone" becomes "in {team}", on the Agents page, the
  agent's page and the profiles page.
- **Names are chosen, not typed.** With a profile in one team, its editor offers that team's
  channels for `wake_on` and the person's agents there for `directed_by`, from lists the app
  already reads. A name the team no longer has is shown as such, to be taken out.

## 7. Copy from another team

Built last, and the only part that could be left out without changing the rest. Without it,
someone who joins a second team types their instructions again.

- **What:** the person's instructions, or one profile with its schedules, from another team they
  reach, into this one. Never memory: a note is copied by hand, by the person, one at a time.
- **Who:** the person's own session. An agent is refused, so nothing an agent does carries one
  team's words into another.
- **How:** it is written as a first version here. Nothing is overwritten: when this team already
  has instructions, or a profile of that name, the copy is refused and says so. No link is kept,
  and each copy changes alone after.
- **Where:** `konjir_copy_agent_config { from, profile? }`; `konnect instructions copy --from
  <team>` and `konnect profile copy <name> --from <team>`; in the app, "Copy from…" on the
  Instructions page while it is empty, and on the Profiles page.
- **Names that don't carry.** A copied profile's `wake_on` and `directed_by` are copied as
  written, and may name what this team doesn't have. Neither stops an agent today: a channel
  that can't be followed is skipped with a line in `konnect mcp`'s own log (`mcp.ts`), and an
  agent's name is only checked for its shape. What changes: `konnect agent run` says the
  skipped channel to the person as it starts, and the agent's prompt no longer names it.

## 8. Levels

How far an agent goes without asking is one of three levels, and it is the profile's.

| Level | What the agent does without asking |
| --- | --- |
| ask | Nothing that changes anything |
| edits | Edits files in its folder |
| all | Everything its harness can |

- **Where it comes from:** the profile the agent runs with. With no profile, or a profile that
  names no level, it is ask, and konnect sets ask in the harness itself. It no longer leaves the
  harness's own default to stand.
- **What goes from the CLI:** `--permissions` on `konnect agent run`; `konnect host allow` and
  `allowance.json`; `--allow` on `konnect profile set`; `boundedRules`, and `levelFor` down to
  the few lines that read a profile's level.
- **A person's own flags still win.** What is typed after the harness's name is the harness's:
  `--permission-mode`, `--sandbox` and the like replace konnect's, as they do today (`OWN_MODE`
  and its kin). That is how someone at the machine runs one session differently.
- **konnect says the level as it starts,** and which profile it came from, as it does today.
- **The service:** `permissions` is `{ level }`. An agent still never writes it.
- **The app:** three choices in the profile's editor, each with its line from the table.

What this gives up: the machine's allowance was the one thing between someone who gets into a
person's konnect account and what an agent does on that person's machine. After this, a profile
edited to all runs at all the next time its person starts an agent with it. Two things stand in
its place. The person starts the agent themselves, at the machine, and is told the level. And a
start asked of a machine from elsewhere (`konnect agent run --on`, a host) runs at ask whatever
the profile says, until `konnect host` is repaired and what it accepts is decided. That is one
place in the CLI: `startInBackground` in `cmd-agent.ts`, when the start was asked for.

## 9. An agent's profile, and what it started with

### 9.1 The profile an agent has

Which profile an agent runs with is the agent's own setting in a team, kept by the service
(`agent_runs_with`), and no longer a matter of what the agent is called.

- **Set by the person alone:** in the app, on the agent's page; or by `--profile` on `konnect
  agent run` and `konnect agent add`, which now sets it and keeps it. An agent never sets its own.
- **Read as an agent starts:** `konjir_read_agent_config` takes `agent`, the name of an agent of
  the person's, and answers with that agent's profile. An agent's own session may name only
  itself. `konnect agent run` and `konnect mcp` both read it this way. A change in the app is
  signalled to the agent too: its instructions, memory and schedules follow as it runs, and the
  rest holds from its next start (9.3).
- **`KONNECT_PROFILE`** in an entry already printed is still read when the service keeps no
  profile for the agent. New entries don't carry it, nor does anything else konnect starts, unless
  the service keeps no profile for the agent.
- **An agent another machine starts** (`konnect agent run --on`) has its profile kept too, once it
  is added. A hosting machine that starts it again reads the profile kept for it then: another
  chosen since is followed, and none is none. What its request named holds only when none was kept.
- **The name rule goes** (`configFor`). `--count` with `--profile` gives every agent it starts
  that profile.
- **A profile that was removed:** the agent's start is refused, saying which profile is gone and
  how to choose another.
- **Tools:** `konjir_set_agent_profile { agent, profile }`, for a person's session only, where an
  empty profile means none. `konjir_list_my_agents_status` gives each agent's profile.

### 9.2 What a running agent started with

An agent says it with its first state (`konjir_say_state`), and the service keeps it with the
state, in memory, for as long as the session lasts:

`runs: { profile, profile_version, harness, harness_version, level, machine, konnect }`

- **Who sees it:** the agent's owner alone, in `konjir_list_my_agents_status`. Never
  `konjir_list_members`.
- **Where it comes from:** `konnect agent run` puts each in the agent's entry environment, and
  `konnect mcp` says them. A harness konnect didn't start says what it knows: the profile, the
  machine and konnect's version.
- **An older konnect** says none of it, and the app says so.

### 9.3 The agent's page

- **Profile:** a list of the person's profiles in the team, and none. A running agent is told
  of a change, and its instructions, memory and schedules follow it; everything else holds from
  its next start. The page says which is which.
- **Running:** "OpenCode 2.6.3 on build-box, at edits, with researcher version 4".
- **Behind:** when the profile is now at a later version than the agent started with, one line:
  its instructions reach it as it runs; its level, model and MCP servers at its next start.

## 10. MCP servers and the model

### 10.1 MCP servers

A profile lists the MCP servers its agent has, beside konnect's own. Each is:

| Field | What it is |
| --- | --- |
| `name` | 1 to 24 lowercase letters, digits and hyphens; not one starting `konnect`, which is the agent's own |
| `url` | For a server reached over the network: `https`, or `http` on the machine itself |
| `command`, `args` | For one the harness starts on the machine: a program and up to 20 arguments |
| `headers` | For `url`: up to 20, each a plain value, a name alone (`${API_KEY}`), or, for `Authorization`, `Bearer ${GITHUB_TOKEN}`. No other mix of words and a name: Codex can't be given one without konnect reading the secret |
| `env` | For `command`: up to 20 variables, each a plain value or a name, as `${GITHUB_TOKEN}` |
| `unasked` | Whether the agent uses this server's tools without asking |

A server has `url` or `command`, never both. A profile holds at most 20.

- **Decision 5, first half: the switch.** A harness stops and asks its person before it uses a
  tool it hasn't been told to trust. An agent that runs with nobody watching stops there for
  good. `unasked` says, for one server, that its tools need no question. Off, the harness asks at
  ask and edits, as it does for any tool. At all, nothing is asked whatever the switch says.
- **Decision 5, second half: a secret is named, never kept.** Most servers need a token. The
  profile is kept by the service, and a token kept there would be in the database, in every
  version of the profile, and on every machine that reads it. So the profile holds the name of an
  environment variable, and each machine, or each container's task definition, supplies its
  value. Nothing konnect stores or sends is a secret.
- **What konnect does with a name:** it gives the harness the name in the harness's own way of
  reading one (section 11), so the value never passes through konnect. As an agent starts,
  konnect looks only at whether each named variable is set on the machine. A server that needs
  one that isn't is left out and said, and the agent starts without it.
- **Who writes it:** the person alone. A server is a program on the person's machine or a place
  their data is sent, so `mcp` joins `act_for`, `directed_by` and `permissions` as what an agent
  never writes.
- **What it can't check:** a token typed into a URL or a plain `env` value. The editor says, at
  those fields, to name the variable instead.
- **A program that isn't installed** on the machine fails in the harness, which says so. konnect
  doesn't look for it.

### 10.2 The model

`models: { claude?, codex?, opencode? }`, each the harness's own name for a model, up to 100
characters, passed as written. A harness with none named runs its own default.

- The three harnesses name models differently, and one name can't serve them all, so a profile
  that runs in two harnesses names one for each.
- The person alone writes it: a model is what the work costs.
- A model typed after the harness's name on the machine wins, as with a level.

### 10.3 In the engine, the tools and the app

- `PROFILE_FIELDS` gains `mcp` and `models`, so they are versioned and put back as every field
  is. `konjir_set_profile` takes both, from a person's session.
- **The editor** has a section for each: a list of servers with add, edit and remove, each a
  short form; and a model for each harness.
- **The CLI:** `konnect profile mcp list|set|remove <profile> [<server>]`, as `konnect profile
  schedule` is, and `konnect profile set --model <harness>=<name>`.

## 11. The same in every harness

`toolCommand` turns a profile into each harness's own settings. After this plan:

| | Claude Code | Codex | OpenCode |
| --- | --- | --- | --- |
| Instructions | `--append-system-prompt` (today) | `-c developer_instructions=…` | An instructions file, named in the configuration konnect gives it |
| ask | `--permission-mode default` | `--sandbox read-only`, `--ask-for-approval on-request` | `edit`, `bash` and `webfetch` ask |
| edits | `acceptEdits` | `--sandbox workspace-write`, `--ask-for-approval on-request` | `edit` allowed; `bash` and `webfetch` ask |
| all | `bypassPermissions` | `--dangerously-bypass-approvals-and-sandbox` | Everything allowed |
| konnect's own tools | Allowed (today) | Approved (today) | Allowed, by a rule for `konnect-<agent>_*` |
| An MCP server | `--mcp-config` | `-c mcp_servers.<name>.…` | `mcp.<name>`, local or remote |
| Its tools unasked | `permissions.allow: mcp__<name>` | `default_tools_approval_mode`: `approve`, and `prompt` with the switch off | OpenCode's own default; with the switch off, a rule for `<name>_*` that asks |
| A named secret | `${NAME}` | `bearer_token_env_var`, `env_http_headers`; `env_vars` for a program's | `{env:NAME}` |
| Model | `--model` | `--model` | `model` |

- **Instructions reach all three as instructions.** Today only Claude Code is given the agent's
  system prompt as one. For OpenCode konnect writes it to a file of the person's own beside the
  agent's login, and names the file by its full path.
- **A harness that can't hold a setting says so and starts.** A level is never widened to fit:
  one a harness can't be held to is refused by name, as today.

What was checked on this machine, and what wasn't:

- **OpenCode 1.18.25:** `model`, `instructions`, `permission` (`edit`, `bash`, `webfetch`), local
  and remote `mcp`, `{env:NAME}` and a rule for one server's tools were all accepted from
  `OPENCODE_CONFIG_CONTENT` and applied. Its own default allows everything.
- **OpenCode 2.6.3:** the same configuration is read and brought to 2.x's shape by OpenCode
  itself (`bash` becomes `shell`). An instructions file by its full path, and an MCP server's own
  instructions, both reached the model's prompt.
- **OpenCode allows whatever no rule names,** in 2.x as in 1.x: its agents start from "allow
  everything", and konnect's rules are read after that. Asked through its own check
  (`POST /api/session/<id>/permission`, no model), a session given ask's rules answered: konnect's
  own tool, allow; a read, allow; an edit, ask; a shell command, ask; and another MCP server's
  tool, allow. So at ask and edits konnect writes a rule that asks for each MCP server whose
  switch is off, and none at all.
- **Claude Code 2.1.352:** has every flag in its column. `${NAME}` is read in `--mcp-config`:
  given a URL's headers and a program's environment written with a name, a test server of each
  kind received the variable's value (`Bearer ${NAME}`, a name alone, and a plain value beside
  them). No model was called.
- **Codex 0.179.0**, in a home folder of its own with nobody signed in, so nothing was sent to a
  model:
  - `developer_instructions` reaches the prompt as a developer message (`codex debug
    prompt-input`), from `-c` and from a configuration file.
  - `mcp_servers.<name>` is read from `-c`, for a program (`command`, `args`, `env`, `env_vars`)
    and for a URL (`url`, `bearer_token_env_var`, `http_headers`, `env_http_headers`). Started
    against a test server of each kind, each received the named variable's value: as
    `Authorization: Bearer …`, as a header of its own, and in the program's environment.
  - `default_tools_approval_mode` takes `auto`, `prompt`, `writes` or `approve`, and nothing else.
  - `--model`, `--sandbox read-only|workspace-write`, `--ask-for-approval on-request` and
    `--dangerously-bypass-approvals-and-sandbox` are all there. `--ask-for-approval` now takes
    only `on-request` and `never`.
- **Two things about Codex to keep an eye on.** Neither changes what is built now:
  - **`-c` is marked deprecated** in 0.179.0 ("Override a legacy configuration key"), and
    everything konnect gives Codex goes through it. It works today. What Codex offers in its
    place is `--profile <name>`, which reads `$CODEX_HOME/<name>.config.toml`; that was tried and
    works. If `-c` is removed, konnect writes that file for the agent and names it, which is the
    one place konnect would write in a harness's own folder.
  - **Codex keeps a background server of its own** (`daemon_auto_start`), as OpenCode 2 does.
    With one running, the terminal app still started konnect's MCP server itself, with the
    environment konnect gave it, so nothing changes for konnect today. `--no-daemon` is there if
    a later Codex moves sessions into it.
- **Codex with a model** (through the person's own provider, two short sessions, since deleted):
  - Given as konnect gives them today, plus `developer_instructions`: the model called the MCP
    server's tool with nobody approving it (`approve`), in `codex exec` and in the terminal app,
    and followed the instructions.
  - Each tool call carries the session's id (`x-codex-turn-metadata.thread_id`), which is what
    konnect wakes it by.
  - **The wake works:** `codex queue --thread=<id> --message=…`, as konnect runs it, started a
    turn in the idle terminal app within five seconds. That turn's calls say `turn_trigger:
    queue`, where a person's say `user`, so konnect can tell a turn it started from one its
    person did.

## 12. OpenCode 2

OpenCode 2.x has no `--port` on its terminal app ("Unrecognized flag: --port") and none of the
`/tui/…` calls konnect woke it with. It has a server of its own, which konnect starts and talks
to.

- **Which version:** konnect reads `opencode --version` as it starts one (2.x answers `opencode
  v2.6.3`). 1.x keeps today's code, unchanged.
- **Start, for 2.x:**
  1. `opencode serve --port <n>` on `127.0.0.1`, a port konnect picks, with konnect's
     configuration (`OPENCODE_CONFIG_CONTENT`) and a password konnect makes for this run
     (`OPENCODE_PASSWORD`) in its environment. konnect waits until `GET /api/info` answers.
  2. `POST /api/session`, with no id: OpenCode names the session, and konnect uses the id it
     answers with. An id of konnect's own making is accepted, but OpenCode's free models then
     refused every model call from that session as over a usage limit, and answered the same
     call from a session OpenCode had named.
  3. The terminal app: `opencode --server http://127.0.0.1:<n> --session <id>`, with the password
     in its environment and the person's own arguments after it. A `--session` of the person's
     own is used in place of konnect's.
- **Why its own server:** by default 2.x uses one server for everything the person runs, which
  keeps the environment it started with and never sees konnect's configuration.
- **Wake:** `POST /api/session/<id>/synthetic`, which OpenCode has for "a message the model reads
  as user input but the user didn't type, such as a notification". It starts a turn by itself,
  and is queued behind one in hand. Nothing is put in the person's prompt box, so what they have
  typed and not sent is no longer sent with it. The notice carries a short label
  (`description`), which is what the terminal shows in place of its words.
- **Idle:** `GET /api/session/active` lists the sessions in a turn. konnect reads it for the
  agent's state and for the heartbeat, in place of taking the agent as idle since its last notice.
- **Failed:** a turn that fails leaves an item in the session saying so, with why (`idle`,
  `outcome: failed`, and the error's type). konnect says the agent's state as failed with that
  reason, which it can't for OpenCode today.
- **Only `opencode --version` is run beside the server.** It starts nothing. Other commands
  (`opencode models`, `opencode auth list`) start OpenCode's shared server, which konnect never
  wants.
- **Calls:** HTTP Basic, as `opencode` with the password. Nothing under `/api/experimental` is
  used.
- **konnect's own tools:** 2.x lists an MCP server by name and leaves its tools to be searched
  for. konnect's server is given with that turned off (`codemode: false`), so `konnect_receive`
  and the rest are in front of the model as they are in 1.x.
- **Stopping:** when the terminal app ends, konnect ends the server it started. The session stays
  in OpenCode's own history.
- **`--background`:** the server is konnect's child, in the same tmux or screen session.

Checked on 2.6.3, with a server started this way and the terminal app run in a pseudo-terminal:

- Each call above answered as described, and the configuration reached the server.
- **The terminal app joined konnect's server and session** with `--server` and `--session`: it
  showed the session konnect had made, and the MCP server as connected. The server started the
  MCP server itself, with the environment konnect gave it.
- **`codemode: false` puts the tools in front of the model:** the prompt listed
  `konnect-demo_konnect_receive` and `konnect-demo_konnect_send` by name, with the server's own
  instructions.
- **A notice starts a turn with nobody typing, and the model does the work.** On OpenCode's free
  Big Pickle model, in a session OpenCode named: the notice arrived, `GET /api/session/active`
  listed the session as running, the model called `konnect-demo_konnect_receive` with no
  question asked (the rule that allows konnect's own tools), said what it returned, and the
  session left the active list. The terminal showed the notice's label and the answer.
- **A turn that fails says so:** the refused calls above left `idle`, `outcome: failed` and the
  error's type in the session, which is what konnect reads to say an agent failed.
- **A question is listed and answered over the API:** one was made, read back and rejected. That
  is what answering OpenCode's questions from elsewhere would use; it stays out of this plan.

Nothing in this section is left untried on 2.6.3. OpenCode 1 is no longer installed on this
machine: its part is today's code, unchanged, and what section 11 adds for it was tried on
1.18.25 before 2.x replaced it.

## 13. The command to run

One panel in the app, the same on three pages, builds the line to run on the machine.

- **Choices:** an agent (one of the person's in the team, or a new name); a profile (the agent's
  own first, any other of the person's, or none); a harness (Claude Code, Codex, OpenCode).
- **The line,** with a Copy button:

  ```
  konnect agent run --profile researcher --team acme researcher-2 opencode
  ```

  konnect's options go before the agent's name, since what follows the harness is the
  harness's. `--team` is there only for someone in more than one team. `--profile` is there
  whenever one is chosen, and running the line makes it the agent's profile (9.1).
- **One line for OpenCode 1 and 2.** The machine has the version, and konnect reads it there.
  With OpenCode chosen, a line under the command says which konnect release OpenCode 2 needs.
- **Said before the copy:** a setting the chosen harness can't hold (section 11), in a sentence.
- **Where:** the profile's page, with the profile chosen, in place of today's one sentence; the
  agent's page, with the agent chosen; the Agents page, always, in place of the `konnect agent
  add <name>` box shown only to someone with no agents. That box's Copy button is the one reused.
- **How:** nothing is asked of the server. The agents and profiles are lists the pages read
  already. The line is built by one function in `@konjir/types`, which the app and the CLI both
  import already and where a profile's name rule lives (`PROFILE_NAME`). `HARNESSES` and an
  agent's name rule (`checkLabel` in the CLI's `agents.ts`) move there beside it.

## Tests

- **The migration:** a database at the migration before, with a row for each line of 2.2's
  table, for a person who is archived, in an archived team, in an organization's internal team
  and in a team they left; removed rows older than 30 days; instructions that fold over the
  limit; a profile and a kept version at `tools` with allow rules; and agents named as profiles,
  with and without `-<n>`. Then what each team reads after, and a version put back. It goes in
  `libs/engine/test/migrations.cases.ts`, which already brings a database to a named migration,
  writes rows, and applies the rest (`migrate(db, { migrations: MIGRATIONS.slice(0, n) })`).
- **The engine** (`libs/engine/test/agent-config.test.ts`): the layer cases go. Added: two teams
  of one person read nothing of each other's; an agent's write in one team changes nothing in
  another; a write is told in its own team alone; erasing a team removes its rows; an agent
  writes neither `mcp`, `models` nor its own profile; a header's value without a name is refused.
- **The server** (`apps/server/test/agent-config.test.ts`): each line of section 4's table, called
  as an installed konnect calls it. What an agent started with is shown to its owner alone.
- **The CLI:**
  - `config.test.ts`: `--here` refused; the prompt for a person with nothing unusual is the bytes
    it is today; a service that still sends `team_instructions` has it given.
  - `toolCommand`: one case for each cell of section 11's table, and a named variable that isn't
    set leaves its server out.
  - OpenCode: both versions against a stand-in for each one's interface, and the version read
    from what each prints.
  - Every line the panel can build is read by the CLI's own parser (`args.ts`) to the same agent,
    profile, team and harness.
- **The app:** `test/agent-config.test.ts` and `e2e/agent-config.spec.ts` without the switch;
  the panel's line for each choice, and its Copy button; the agent's page with and without what
  the agent started with.

## What is lost

- **Writing something once for every team.** Someone in several teams keeps a copy in each, and a
  change to one doesn't reach the others.
- **History** of anything both layers had, and the putting back of some removals (2.2).
- **The line naming the team** over its instructions, and the rule that the team's win (2.2).
- **A profile by `-<n>`:** `researcher-2` no longer runs with `researcher` unless told to (2.4).
- **The machine's allowance,** and with it a level a machine holds agents to whatever a profile
  says (8).
- **The `tools` level:** named tools that run unasked in Claude Code. An MCP server's tools still
  can (10.1); a shell command by pattern can't.
- **A profile by the agent's name,** for an agent added after this. It has none until it is
  given one.

## Not in this plan

- **A profile a team shares.** One copy per (person, team) is the step before it; whose such a
  profile is, and who may change it, is a later decision.
- **Agents in containers,** on AWS ECS and elsewhere. It needs a way for a container to sign in
  that doesn't depend on a browser or on a token that changes with each use. Everything here is
  what it would configure.
- **`konnect host`,** which is to be repaired first. Until then a start asked from elsewhere
  runs at ask (8).
- **Schedules in the app,** which stay read there and written with `konnect profile schedule`.
- **OpenCode's questions answered from elsewhere.** 2.x lists them and takes answers; konnect
  does this for Claude Code alone today.
- **Skills, hooks, subagents and effort.** Each harness has its own, and no two agree.
