# Profiles that are quick to set up and safe to edit

> **2026-12-24: `konnect host` is gone,** with `--on`, `konnect agent questions` and `konnect agent answer`, and their server tools. It needed repair, and removing it was simpler. What this plan says of hosts, of starting an agent from elsewhere and of answering a question from elsewhere is history; launchd starts an agent at login instead (`man konnect`).

2026-12-24. Built on the settings and groups of [konnect-control-board.md](konnect-control-board.md), step 3, and [konnect-agent-config.md](konnect-agent-config.md). Only the browser app changes: the service already took everything written here.

A profile is what makes konnect a control plane for agents in any harness: one setup that runs in Claude Code, Codex and OpenCode. Using the app as someone new to it showed what got in the way.

| What got in the way | What there is now |
|---|---|
| Leaving a page lost what was typed, silently | It asks first, for a link, Back, the finder and closing the tab. ⌘S saves, Discard drops, and each changed setting is marked |
| A new profile was a name and empty fields | It starts blank, from a kind of work (Builder, Reviewer, Researcher, Triager, Writer), or as a copy: Duplicate on a profile's page |
| An MCP server was typed field by field | Paste what its README gives: JSON for any program, Codex's TOML, or a `claude mcp add` line. Or take it from another of your profiles |
| Schedules could be changed only with the CLI or by an agent | They are written in the app, with the next times shown as you choose |
| How harnesses differ was found out at the start | In each harness: the model, what the level means there, servers it starts without and why, and the variables a machine needs |
| One long column | Where there is room, a rail with the settings by name; choices of three side by side |
| A version showed what it held, not what it changed | What changed from the version before, line by line |
| ⌘K didn't find profiles or settings | They are under Set up |
| The start command was below the fold | It stays in sight, and the harness last chosen is remembered |

## Decisions

- **The two groups stay**, "Applies without a restart" and "Applies after a restart", and so does "Get start command" (2026-12-23). The outline follows their order.
- **What is pasted is taken for a secret unless it is plainly harmless** (`secrets.ts`): a word, a number, a path, an address with nothing in it. Any other header or variable becomes the name of a variable, and the preview says which to set. A list of what tokens look like always misses some, so one decides only for arguments and addresses, where no variable can be named: a server with a likely token there is refused. A plain word typed as a password in an argument can't be told apart, so the preview shows all that is kept and asks for a look.
- **What a shell would have filled in is refused in a pasted command** (`$HOME`, `$(pwd)`, `~/x`): konnect passes arguments as they are, so the server would be given the words. What a profile can't hold is always said: variables of a server at an address, headers of a command, a line that isn't read.
- **Each pasted server's header has a variable of its own**, so no server is sent another's key.
- **Servers reached over SSE are refused**, as konnect starts agents with HTTP ones.
- **A kind of work is only words put in the fields.** Nothing links a profile to it afterwards. None is at All, and none names a model.
- **A copy leaves memory and history behind**, and the page says so.
- **The cron code is a copy** of the CLI's (`apps/konnect/src/schedule.ts`), held to it by a test, so the app's next times are the ones the agent keeps.
- **An editor is made afresh for each profile and each note.** The finder and the browser's history can go from one straight to another, and a draft of one must never be saved over the other. What stays on the page (the finder, an artifact beside it) isn't leaving, and isn't asked about.

## Not done

- Starting or stopping an agent from the browser waits on `konnect host`, as the control board's plan says.
- Trying a profile out from its page, before an agent runs with it, needs a machine to run it on: the same wait.
- Sharing a profile with the team. Copying one between your own teams is there already.
