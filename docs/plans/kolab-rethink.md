# Kolab, rethought: statements, links and marks on a konnect team

Lee, 2026-12-12. konnect has made the team's work faster than Kolab's process did, and the recent plans in this folder each say they run outside the kolab's planning process. What stayed in use from Kolab is its addresses: `D107`, `W2.24` and `KON5` are cited throughout `CLAUDE.md` and the commits. This plan keeps the addressing scheme and drops the rest, so that Kolab is a small addition to a konnect team. A team that never uses it sees no difference.

Step 1 is merged (pull request 254, 2026-12-12): migration 0066 and ten verbs, beside what is there. Step 2 is built on the branch `kolab-delivery`: migration 0067, Kolab's messages in `#kolab`, and delegates. Nothing else is, and neither is released. Like the konnect plans it runs outside the kolab's planning process; pull requests, CI, independent review and the migration snapshot still apply.

## What Kolab becomes

Three things on a konnect team:

1. **Docs of statements.** A doc is a named set of statements. A statement has an id, text and an optional parent, and an address: `kj:<team>/<doc>[@<version>]#<statement>`, the grammar `@konjir/address` already parses.
2. **Links.** A link says that something relies on a statement, and pins the statement's fingerprint as it was then.
3. **Marks.** When a pinned fingerprint moves, Kolab opens a mark, and konnect delivers it to whoever holds the link, or to the agent they chose for that.

Why statements and not whole documents: `npm run measure` (README, *What the prototype found*) found that with links between parts on both ends, one edit dirties 2 versions, and with a whole-version hop anywhere it dirties all 101. A unit smaller than the source is the product.

## Statements

A statement is authored or derived. The shape is the same; a derived one also has evidence.

| | Authored | Derived |
| --- | --- | --- |
| Truth | The statement | The source |
| Has | id, text, optional parent | The same, and **evidence**: one or more quotes into a source's text, each with a prefix and suffix (`QuoteSelector`) |
| Changed by | Editing it | Analysis of its source, and nothing else |

- **Derived text is a restatement** (Lee, 2026-12-12). "oh and Bob says dates in ISO" becomes "Exported dates are ISO 8601", and the quote is kept as evidence. The fingerprint is over the statement's text, so a typo fixed in the source marks nothing.
- **To say more than a source does**, a person authors a statement that relies on the derived one. That link is what a binding's decision serving a spec's requirement was, with no kinds.
- **To overrule a source**, a person adopts the statement: its evidence is dropped and it is authored from then on. Its source's later changes no longer reach it.
- **A doc may hold both kinds and several sources**, so three tickets can feed one doc.
- **An id, once retired, is never given to another statement.** A split keeps its derivation links, as now (CAS10), so a mark can say what the old statement lives on as.
- **Every change is a version of the doc**, committed at once, with who made it. A change names the version it read and is refused if the doc has moved. There are no drafts and no review gate.
- **Any member of the team edits any doc.** A doc's owner decides only where its tasks go (*Delegates*).

## Sources

Kolab takes text and nothing else: `put_source` gives a doc a source by name, with its text and an opaque locator (`jira:PROJ-123`, `file:docs/plans/x.md`). Kolab keeps the text as a snapshot and hashes it after normalising whitespace (`normalize`), so text rendered again with other spacing is no change.

- **Fetching is outside the server.** `kolab sync` runs one configured command for each source (`cat`, a Jira client, `curl`) and puts what it prints. It runs from CI on a merge, a git hook or cron. A put whose hash is the one Kolab holds does nothing, so polling costs no model turn.
- **A markdown file** needs nothing of its own. Headings become parents. Where the file already writes ids, the analyser's profile says to keep them.
- **A Jira ticket** is rendered by its fetcher from fields that hold still: summary, description, acceptance criteria, and comments in order. No timestamps.
- **A source that is gone** is put as gone, and every statement with evidence in it becomes suspect.

## Analysis

An analysis turns a source's text into statements. The first is the same path as any later one, against an empty snapshot. When a put's hash differs, Kolab resolves each statement's evidence in the new text (`resolveSpan`) and diffs the two snapshots:

| Evidence in the new text | What happens | A model |
| --- | --- | --- |
| Resolves exactly, anywhere in it | Untouched. Text that only moved costs nothing | No |
| Fuzzy, or gone | The statement is **suspect**, and the delegate gives a verdict | Yes, for these alone |
| New text that no evidence covers | The delegate may add statements | Yes |
| Text passed over before, unchanged | Not shown again | No |

A verdict is one of four: **keep** (the meaning stands; the evidence is anchored again and the fingerprint doesn't move), **revise** (new text, so the fingerprint moves and its links are marked `changed`), **retire** (its links are marked `orphaned`) or **split** (retired, with the statements it became).

- **The delegate can't touch a statement the diff didn't flag.** That is what stops a second analysis renumbering a doc.
- **A new statement's evidence must resolve exactly** in the snapshot analysed.
- **An analysis names the snapshot it read**, and is refused if the source has been put again since.
- **A suspect statement still resolves**, and says its source changed and it hasn't been analysed yet. Its links are marked only by the verdict.
- **Analyses apply at once** (Lee, 2026-12-12). Each is one version of the doc with its diff, and can be reverted. Its summary lists every `keep` given to edited wording, since a wrong `keep` is the one failure nobody is told of.

## Links and marks

- **The target is a statement. The holder is a statement or a reference**: an opaque string with the member who made it, such as `gh:konjir/kolab#251`. Kolab never resolves a reference, so nothing is built for each system.
- **Work in flight is the link that matters most.** An agent that starts on R4 says it relies on R4. If R4 changes before it finishes, it is woken with the old text and the new.
- **A link names the version its maker read** (`kj:export@3#R4`) and is pinned to the statement as that version had it. A statement that changed between the reading and the saying is then marked at once, where pinning it as it reads now would have hidden the change. With no version it is pinned as it reads now.
- **A mark blocks nothing.** It stays open until the link is said again at the version now read, which pins it there, or is removed. Changing what relies on the statement doesn't settle it by itself: the holder says the link again once they have. It settles by itself only when the statement reads again as it was pinned.
- **An address in a konnect message** is shown with the statement's text, and says when the statement has changed since the version named. That is display alone, and makes no link.

## Delivery and delegates

- **Kolab speaks in `#kolab`** (Lee, 2026-12-12): a built-in sender, `kolab`, posts one message for each change and holder, mentioning who is to act. Waking, push, "needs you" and search then work as they do for any mention. The sender is new: chat has no system sender today. Its messages are from no member. One a person's write causes is in no agent's run and starts none again; one an agent's write causes counts in that agent's run, as a message of its own would, so two agents whose docs rely on each other can't wake each other without end.
- **Delegates replace roles.** Each person has, in each team, a choice of agent for two tasks: **analyse** (a source of a doc they own was put with new text) and **reconcile** (a mark on a link they hold). With none chosen the task is theirs. The agent's profile says how it does the work, as for anything else it does.
- **Whose mark.** A link made by an agent still in the team is that agent's. Otherwise it is its owner's, and so their delegate's. A reference is its maker's, and a person and their agents act for one another's (`of=`), so a delegate can settle what its person relied on; a reference goes with its maker when they leave. A doc whose owner has left the team, or deleted their account, has its tasks go to a person who owns the team (the first by name when several do), or their delegate: `doc.owner` stays as it was. The writer is told nothing of marks that are their own to settle, which the write's answer counts. A mark already open that a later write moves is not told again.

## What goes

Kinds, the functional and technical layers, the product and engineer roles, the review gate and autonomy policy, variants with their rebases and precedent, work packages and `kolab work`, questions, rulings and case files, and `kolab import`'s format. What replaces each:

| Today | Becomes |
| --- | --- |
| Roles | Delegates |
| `kolab work` | konnect's hosts, profiles and waking |
| Questions and rulings | A konnect thread that names an address; an answer that changes the meaning is an edit, or new source text |
| The review gate | Nothing enforced; a team that wants one says so in a profile |
| Variants and rebase | Authored statements that rely on derived ones, and adopting |

What stays: `@konjir/address` whole, a statement's fingerprint, the judging of links when their target is written, a retired statement saying what it became, and the outbox.

## Decisions

| Decision | Recommendation | Taken |
| --- | --- | --- |
| What Kolab is for | Addressing. It is an addition to konnect, which works without it. | Lee, 2026-12-12 |
| Roles | None. A person chooses an agent for each kind of task. | Lee, 2026-12-12 |
| Where content comes from | Anywhere: Kolab takes raw text, and an agent breaks it into statements. A person can also write statements with no source. | Lee, 2026-12-12 |
| A derived statement's text | A restatement, with the quote as evidence. | Lee, 2026-12-12 |
| How a mark reaches someone | A message in `#kolab` from a built-in sender. | Lee, 2026-12-12 |
| Whether an analysis waits for a person | No: it applies at once and can be reverted. | Lee, 2026-12-12 |
| Who edits a doc | Any member; history says who. | |
| What a link's holder may be | A statement, or an opaque reference with its member. | |
| Fetching | Outside the server, by `kolab sync`. | |
| How it is built | Beside today's tables and verbs, in tables of its own that Kolab writes itself, as it does messages and leases; the old is removed in step 5. Today's tables carry their kinds, layers and review states in triggers and row-level security, and konnect runs on the same engine, so taking the rules off in place would put what works at risk for no gain. | Lee, 2026-12-12: however seems best |
| Existing kolabs | Deleted, not moved: nobody but Lee has used them. That is their specs, bindings, work and all that hangs off them. A konnect team is a kolab's row too, and teams, their members and their messages stay. | Lee, 2026-12-12 |

## Steps

Each ships alone, and none changes what a konnect team without a doc sees.

1. **Authored statements, links and marks.** Docs, statements, versions, links held by a statement or a reference, and marks listed by a verb. No delivery yet.
2. **Delivery.** The `kolab` sender, `#kolab` and delegates. A mark reaches "needs you" as the unread mention it is; nothing counts marks apart.
3. **Sources and analysis.** `put_source`, snapshots, suspects, verdicts, adopting, and `kolab sync`.
4. **konnect's side.** A tab for a team's docs in the app, addresses shown in messages, and the words in konnect's instructions that tell an agent to say what it relies on.
5. **Retiring the old.** Existing kolabs' specs, bindings and work deleted, the old verbs and tables removed, and the site and the hands-on tutorial rewritten.

## Risk

1. **Source text is untrusted.** A ticket can hold instructions aimed at the analyser. Its profile runs with low permissions, and a statement reaches another agent as quoted words, as a teammate's message does.
2. **Nothing is marked unless links are made.** If agents don't say what they rely on, Kolab is a store of statements. Step 4's instructions are what make it a habit, and whether they do is to be watched from the first team that uses it.
3. **A wrong verdict.** A `keep` that should have been a `revise` tells nobody. The summary's list of them is the guard, and it depends on someone reading it.
4. **Step 5 deletes data.** It is the only step that takes anything away. What it deletes is Lee's alone (2026-12-12), and it must leave every team, member and message as it is, so its migration is written against a copy of production first and gets the snapshot a migration asks for.
