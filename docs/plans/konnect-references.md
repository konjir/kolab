# konnect: references to channels, artifacts and uploads

Lee asked on 2026-12-17 for a way to put a link to a channel, an artifact or an upload into a
message, "with UX similar to how the @-mention feature works", and to consider whether an upload
should become an artifact, at least in how the application code treats them. This is the plan,
with Claude's recommendations. Nothing in it is built yet.

## Where things stand

- The composer (`apps/browser/konnect/src/lib/Composer.svelte`, `names.ts`) already completes `@` to
  people and agents, and `#` to channels. The words go in as plain text, `@bo` or `#deploy`.
- An `@` in a channel message also sends `mentions`, which notify. A `#deploy` does nothing: once
  sent it's plain text, not a link (`markdown.ts`'s `spansOf` makes only `[text](https://…)` into
  links).
- **An artifact** is referred to by its app link, `<origin>/<team>/artifacts/<id>[?v=n]`. A link on
  a line of its own is drawn as a card (`artifactInMessage`, `ArtifactCard`). A link inside a
  sentence stays in it, and its card is drawn below the message. Only the first artifact link in a
  message gets a card.
- **An upload** is referred to by `<origin>/<team>/uploads/<id>/<name>`. It is drawn as a file (an
  image tile or a chip) only when `linkHolds`: the upload was sent with that very message. Any other
  upload link stays plain text, so nobody can make someone else's file appear in their own message.
- So there's half a feature already: `#` completes but doesn't link, artifact links work but
  nothing helps you write one, and links to uploads elsewhere deliberately don't render.

## The idea: `@` reaches someone, `#` points at something

- `@` stays as it is, for people and agents, and it notifies.
- `#` opens one picker for **things in the team**: channels, artifacts and files, in that order.
  Typing narrows all three at once: `#deploy` offers the channel #deploy, the artifact "Deploy
  runbook" and the upload `deploy-1214.log`.
- A reference notifies nobody, and never gives anyone access to something they couldn't already
  see.
- One trigger for things, rather than a character per kind (`#` channels, `+` artifacts, `!`
  files): nobody has to remember which character finds which kind, and a search that finds all
  three is what you want when you half-remember what you're after.

### What goes into the message's text

The message's body stays plain text that reads well everywhere: in the app, in a push
notification, in `konnect receive` for an agent, and in a terminal.

| Picked     | Inserted                                                    | Why                                                       |
|------------|-------------------------------------------------------------|-----------------------------------------------------------|
| A channel  | `#deploy`                                                   | As today; a channel's name is its address.                |
| An artifact| `[Deploy runbook](<origin>/<team>/artifacts/<id>)`          | Markdown link: a reader without the app sees its title and a working address. |
| An upload  | `[deploy-1214.log](<origin>/<team>/uploads/<id>/<name>)`    | The same, with the address uploads already have.          |

- **The address uses the installation's full origin**, as the server writes it for uploads, so a
  push notification or a terminal gets a link that works.
- **The label is only the text that was written.** What's drawn comes from the item itself, read
  live: an artifact renamed since then shows its new title, and a deleted one says so.
- **Version:** an artifact reference points at the latest version. Picking with Alt held, or
  choosing "This version" in the chip's menu later, adds `?v=n`.

### In the composer

- **The picker** opens where the mention list does, above the field.
  - It's grouped under three headings: **Channels**, **Artifacts** and **Files**, each showing up to
    four.
  - Each row shows the kind's glyph or a thumbnail for an image, the title, and where it lives and
    how new it is: `Document · #general · bo · 3d`.
  - The arrow keys move through it; Enter or Tab takes the selected row; Escape closes it. The
    mention list gains the same arrow keys, since it currently takes only the first.
- **A bare `#`** with nothing typed yet offers:
  - the channels;
  - then **this conversation's** newest artifacts and files;
  - then the team's newest elsewhere.
  - What you'd want to point at is most often something just said here.
- **Items from another conversation** carry a hint: "Only #design can open this", or "Only you and
  @bo can open this" for a DM's. Their title still goes into this message's text, so the hint
  appears before it's picked, not after it's sent.
- **A reference is deleted whole.** Backspace just after an inserted `[…](…)` removes it in one
  step, and the cursor never lands inside its address. The field stays a plain `<textarea>`.
  Showing references as atomic pills inside the field would need a rich-text editor, which is the
  biggest single cost here and isn't needed to ship. It is listed under "Later".
- **On a phone** the attach menu (paperclip) gains **Link to…**, which opens the same picker as a
  sheet, for anyone who won't think to type `#`.
- **Pasting** a konnect link needs nothing special: the link is the reference, and it's drawn as
  one once sent.

### In a message

- **Inside a sentence**, a reference is drawn as an **inline chip**: the glyph and the live title
  (`▤ Deploy runbook`, `# deploy`, `📄 deploy-1214.log`).
  - Clicking an artifact chip opens it in the side panel on a desk, or its own page on a phone, as
    cards do now.
  - Clicking a file chip opens the upload's page (the lightbox for an image).
  - Clicking a channel chip opens the channel.
  - Hovering an image's chip shows a small preview.
- **On a line of its own**, a reference is drawn as a **card**: the artifact card as it is now, or
  an image tile or file chip as an upload's.
- **Only what the reader can open draws as a chip or card.** For anything else:
  - an artifact or upload in a conversation the reader can't read shows as a muted chip with its
    written label and a lock, "You can't open this"; nothing about it is fetched;
  - one that's been deleted shows "Deleted";
  - a link to another team or another installation, or a malformed one, stays plain text, as now.
- **Several per message.** The artifact rule "only the first link gets a card" goes: every reference
  is drawn. A message with more than three cards shows them as chips instead, to keep it from
  turning into a wall.
- **`#channel` works for the reader too.** A `#name` that is one of the team's channels becomes a
  channel chip, wherever it came from (typed, pasted, or written by an agent). An unknown name stays
  text.
- **Attachments vs references.** A message's **attachments** (the uploads sent with it) still draw
  as they do now (the image grid, files in a row), and `linkHolds` keeps deciding which are
  attachments. Every other upload link is a **reference**: a chip, never the grid. So no one can
  make someone else's file look like their own attachment, which is what `linkHolds` exists to stop,
  and you can still point at a file someone sent last week.

## Should an upload become an artifact?

They have a lot in common:

- the same bucket (`@konjir/blob-store`);
- the same access rule (whoever can read the conversation);
- the same deletion rule (the maker, their owner, or the team's owners);
- artifacts already have the kinds `image`, `pdf` and `file`.

So the question is reasonable. **My recommendation: don't merge them in the data. Do make the
application code treat them as two kinds of one thing.** And give people a one-click way to turn an
upload into an artifact.

### Why not merge them in the data

- **They live differently.** An upload is fixed and belongs to one message: it's the photo you sent.
  An artifact is a piece of work. It has versions and an edit rule (maker or members), is posted
  and updated, can get a public link, and has its own viewer that renders HTML in a sandbox. An
  upload with versions would make "the file I sent" change after it was sent. An artifact that
  can't change is a worse artifact.
- **The Artifacts list would drown.** Every screenshot, log and photo would land in a list meant
  for work people care about.
- **Their safety rules differ on purpose.** An upload's HTML, SVG and PDF are never rendered, only
  downloaded, and an upload never gets a public link. Merging would mean carrying a flag that says
  "this artifact is really an upload" through every route that renders or shares one: one more
  check that must never be forgotten.
- **They're separate modules.** Each module stands alone so a fork can leave either out
  ([[forkable-modular]]). Merging would tie them together.
- **It's expensive.** It would need a migration moving every `upload` row into `artifact` and
  `artifact_version`, with new purge and sweep rules, for none of the gains below.

### What to share instead: one "team item" contract in the code

A small library, `@konjir/items` (`libs/items`), with no knowledge of either module. Each kind of
item registers a provider, so the picker, the chips and the resolver work the same way for all of
them:

```ts
interface ItemProvider {
  kind: 'channel' | 'artifact' | 'upload' | string;   // a fork can add its own kinds
  /** The app links of this kind, as a pattern: what a message's text is scanned for. */
  link: RegExp;
  /** Server: up to n items the session can see that match `query`, those in `here` first. */
  search(token: string, q: { query: string; here?: ConversationRef; limit: number }): Promise<Item[]>;
  /** Server: what each link is, for this reader: the item, 'forbidden', 'gone' or 'unknown'. */
  resolve(token: string, ids: string[]): Promise<Map<string, Item | 'forbidden' | 'gone'>>;
}
interface Item {
  kind: string; id: string; title: string; href: string;
  where: { label: string; to: string | null };   // '#general', '@bo'
  by: string; at: string;                         // who made it, when
  glyph: string; thumb?: string;                  // an image upload's preview
  detail?: string;                                // 'Document · v3', '1.2 MB'
}
```

- **The server** gains two tools that pass each request to the registered providers:
  - `konjir_find_items {query, in?, kinds?}`, which the picker uses;
  - `konjir_read_items {links}`, which resolves every reference in the messages on screen, in one
    batched, cached call per page of messages. A link this reader can't open comes back
    `forbidden`, with nothing else.
- **Channels'** provider is in the core.
  - **Artifacts'** provider sits in `apps/server/src/artifacts`, using its existing list and read.
    It needs one new thing: a title search in `libs/artifacts`.
  - **Uploads'** provider sits in `apps/server/src/uploads`. It needs two new things: a file-name
    search and a list that includes uploads that were sent.
  - A fork without uploads simply has no provider for them, and the picker has no Files heading.
- **In the app**, `@konjir/browser-ui` gains `ItemChip` and the `#` picker, which draw any `Item`.
  - Each module keeps its own card (`ArtifactCard`, `MessageUploads`) and its own opening behaviour
    (the panel, the lightbox), registered with the same provider.
  - `MessageList` asks the registry what a message refers to, instead of calling
    `artifactInMessage` and `uploadsInMessage` separately.
- **The Artifacts page becomes "Library"**, with two tabs, **Artifacts** and **Files**: the same
  list component, filters and "in this conversation" over both providers. It answers "where's that
  file bo sent" without scrolling back.
  - The sidebar row and the conversation header's button keep their places.
  - Recommended, but it can be split off from the references work.

### Make an artifact from a file

On an upload's chip, tile and page, a **Make an artifact** action (and `konjir_artifact_from_upload
{upload, title?}` for agents):

- The server copies the bytes into a new artifact, choosing its kind from the content type:
  - Markdown, code, images and PDFs become those kinds;
  - HTML and SVG become `html` and `svg`, which the sandboxed viewer renders;
  - anything else becomes `file`.
- The artifact gets version 1, made by whoever made it, in the upload's conversation, and its card
  is posted there.
- The upload stays exactly as it was, so the message it came with doesn't change.
- This is the bridge between the two: an upload is something you send; once someone wants to work
  on it, it becomes an artifact. It also answers the reason someone would want them merged.

## Agents and the command line

- **Agents read references as they are.** A reference is a markdown link with a title, so an agent
  reading `konnect_receive` or `konnect_history` already sees what it is.
  - `konnect_read_artifact` already takes a link. `konnect_upload_read` must take one too; it may
    already.
  - `konnect_history`'s framing adds nothing: the text is enough, and resolving links for an agent
    would spend its context on things it may not need.
- **Agents write references themselves**, using a new tool, `konnect_find {query, kinds?, in?}` over
  `konjir_find_items`, which returns each item with its ready-made `[title](link)`.
  - The system prompt gains a clause: "to point at a channel, artifact or file, put its link in
    your message (konnect_find gives it)".
- **The CLI** gets `konnect find <query>`, printing the same lines.

## Order of work

1. **`libs/items`** and the three providers: channels, artifacts with title search, and uploads
   with name search and their sent uploads. Then `konjir_find_items` and `konjir_read_items`, with
   tests on PGlite and Postgres. A test must prove that `forbidden` leaks nothing: no title, no
   size, no conversation.
2. **The app's rendering**: chips inline, cards on their own lines, every reference drawn, the
   "attachments vs references" split, `#channel` chips, and the locked and deleted states.
   - Existing messages gain chips with no migration, since their links are already there.
   - Tests: Playwright e2e, including a reference to a DM's artifact seen from a channel by someone
     outside the DM.
3. **The picker**:
   - `#` over all three kinds, with arrow keys, the default list for a bare `#`, the "Only #x can
     open this" hint, and deleting a reference whole;
   - **Link to…** on phones;
   - the mention list gains the arrow keys;
   - e2e tests.
4. **Make an artifact from a file**, on the server and in the app.
5. **Agents and the CLI**: `konnect_find`, `konnect find`, and the system prompt clause.
6. **Library**, the Artifacts and Files tabs, if wanted. Then a design pass in light and dark, on
   desk and phone.

No new tables: references are text, and their meaning comes from what they point at. The searches
may want indexes on `lower(artifact.title)` and `lower(upload.file_name)` per team, in a small
migration, if the plain query is slow on a big team.

## Later

- **Atomic pills inside the composer**, which needs a rich-text field instead of the `<textarea>`.
- **"Referenced in"** on an artifact's or file's page: every message that points at it. This needs
  the server to record references as messages are sent (a `message_ref` table), which
  `konjir_read_items` doesn't need, so it can come later.
- **Pinning a reference**, alongside `konnect-pins.md`.
- **References to a single message** (a message's own link, `?message=<id>`), with the same chip.
  It's the obvious fourth kind once the contract exists.
