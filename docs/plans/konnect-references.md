# konnect: references to channels, artifacts and uploads

Lee asked on 2026-12-17 for a way to put a link to a channel, an artifact or an upload into a
message, "with UX similar to how the @-mention feature works", and to consider whether an upload
should become an artifact, at least in how the application code treats them. This is the plan,
with Claude's recommendations. The server's part, the agents' and the command line's are built
(*As built (server)*, below), and so is the app's (*As built (app)*).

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

## As built (server)

Built on 2026-12-17: steps 1, 4's server half and 5 of *Order of work*. What konnect's app builds
against is here, exactly.

### `@konjir/items` (`libs/items`)

Pure, no dependencies, one entry point (`@konjir/items`): the app imports it as it is.

- `Item`, the JSON every tool below answers with:

  ```ts
  interface Item {
    kind: string;            // 'channel' | 'artifact' | 'upload' | a fork's own
    id: string;              // a channel's name; an artifact's or an upload's ULID
    title: string;           // live: a channel's name (no #), an artifact's title, an upload's file name
    href: string;            // its app link, full origin: <origin>/<team>/c/channel/<name>,
                             //   <origin>/<team>/artifacts/<id>, <origin>/<team>/uploads/<id>/<link name>
    ref: string;             // what a message carries to point at it: '#deploy', or '[title](href)'
                             //   (title on one line, [ ] \ escaped: markdownRef)
    where: { label: string; to: string | null } | null;
                             // its conversation as the reader names it ('#general', '@bo', '@ann-claude and @cy'),
                             //   and where the reader sends to it (null where they can't); null for a channel
    by: string | null;       // maker / sender; null for a channel the team was made with (general)
    at: string;              // ISO: made (artifact, channel), sent (upload; made while pending)
    glyph: string;           // 'channel'; an artifact's kind (markdown, code, html, svg, mermaid, image, pdf, file);
                             //   an upload's shape (image, video, audio, file)
    thumb?: string;          // images only: a same-origin path the session's cookie opens:
                             //   /api/teams/<team>/uploads/<id>, /api/teams/<team>/artifacts/<id>/content
    detail?: string;         // artifact: 'Document · v3' (Document, Code, Page, SVG, Diagram, Image, PDF, File);
                             //   upload: its size, '1.2 MB'; none for a channel
    pending?: true;          // an upload not yet sent: only its sender is ever given it
  }
  ```

- `ItemRead = {link, state: 'ok', item} | {link, state: 'forbidden' | 'gone' | 'unknown'}`.
  `forbidden` and the others carry the link given and nothing else.
- `ItemKind {kind, link: RegExp, tag?: RegExp}`: a kind as links name it. `link` matches one app
  link, group 1 its team, group 2 its id, an optional group 3 a version (artifacts' `?v=n`);
  `tag` a whole bare name (channels' `#deploy`). `CHANNEL_KIND` is the core's; artifacts' is
  `{kind: 'artifact', link: ARTIFACT_LINK}` (`@konjir/artifacts/kinds`), uploads'
  `{kind: 'upload', link: UPLOAD_LINK}` (`@konjir/uploads/links`).
- `new ItemKinds([CHANNEL_KIND, artifactKind, uploadKind])`, in the order headings show:
  - `.parse(ref, {origin, team})`: what one reference names, `{kind, team, id, version, link,
    index}`, or undefined;
  - `.scan(text, {origin, team})`: every reference in a message's text, in order. Only links to
    `origin` (the installation's, as the server writes links) in `team` count: a relative link,
    another host's (`https://konnect.example.com.evil/…` too), another team's, or one inside another
    address (`https://x/?u=<link>`) isn't one, nor is one longer than `LINK_MAX` (2,048
    characters: no link konnect writes comes near it). A markdown link's `)` and trailing
    punctuation are left out of the link. With no origin, nothing counts.
- `channelTagsIn(text)`: each `#name` in a text, once, never inside a word or link (`a#b`, `/x#y`,
  `&#35;`), for the app to turn the team's channels into chips. `channelPath(team, name)`,
  `CHANNEL_LINK`, `CHANNEL_TAG`, `markdownRef`, `labelOf`.
- The server's side: `ItemProvider` (an `ItemKind` with `search` and `resolve`) and `Items`, which
  dispatches to them. `READ_MAX` 200, `FIND_MAX` 50.

### Tools

Both for any session of the team's (a person's from the app, over `/mcp` with the cookie, or an
agent's); the break-glass token is refused.

- **`konjir_find_items {query, in?, kinds?, limit?}`** → `{items: Item[], kinds: string[]}`.
  - `query`: words the title has, any case, matched anywhere (`strpos`), up to 200; a leading `#`
    is dropped; empty gives the newest.
  - `in`: a conversation as sending names it, `'#channel'` or a member (the DM with them). Its
    items come first, then everyone else's, each newest first. One the session hasn't (a channel
    that isn't there, a member who has left: the composer passes a DM's other member) is let go:
    nothing comes first, and the search is as without it.
  - `kinds`: only these; a kind the installation hasn't is ignored.
  - `limit`: of each kind, 1–50, 5 by default.
  - `items`: kind after kind in `kinds`' order (channel, artifact, upload), each up to `limit`.
    Channels: those whose names have the words, those that start with them first, then by name,
    with the `in` channel first. Artifacts: by title. Uploads: by file name, **sent ones only**
    (a pending upload is its sender's tray), never deleted ones. Only what the session can open:
    a DM's only to the two in it and an agent's owner.
  - `kinds` (the answer's): the kinds this installation has, for the picker's headings.
- **`konjir_read_items {links}`** → `{results: ItemRead[]}`, one per link, in the order given, up
  to 200 (more is refused, as are links of more than 819,200 characters in all). A link is an app
  link as above, with or without `?v=n`, or a channel's `#name`. A link too long to be a reference
  is `unknown`, never failing the rest. One query per kind, whatever the count.
  - `ok`: the item, read live (an artifact renamed since shows its new title; the version a link
    names isn't reflected in `item`, which is the artifact's latest).
  - `forbidden`: it is there, but in a conversation the reader can't read, or it is another's
    pending upload. Nothing else: no title, size, conversation, maker or time (the test checks).
    Asked before deletion, so a deleted thing the reader couldn't read is `forbidden`, not `gone`.
  - `gone`: deleted (an artifact or an upload); its conversation was the reader's.
  - `unknown`: malformed, relative, another host's, another team's, or never there.
  - Caching is the app's: the server keeps nothing between calls.
- **`konjir_artifact_from_upload {upload, title?}`** → `{artifact: ArtifactView, message}`, as
  `konjir_publish_artifact` answers. `upload` is the upload's id or its link (the 📎 line before
  it may come too).
  - The bytes are copied into a new artifact, version 1, made by the caller, in the upload's
    conversation; its card is posted there as publishing posts one, in reply to the upload's
    message (without the reply if that message is gone). The upload is unchanged.
  - Kind, by name and content type as publishing reads them (`detect`): markdown; code with its
    language (`.py` python; `.txt` and `.log` text); html; svg; mermaid (`.mmd`); image (PNG, JPEG,
    GIF, WebP); pdf; else file. Text that isn't UTF-8, or an image or PDF whose bytes aren't one,
    becomes a file. Title: as given, else the file's name without its extension.
  - Refused (each as its module's error, and over HTTP its status): an upload the caller can't see
    (`UploadError` missing, 404); one in a conversation they read but can't send in, such as an
    owner reading their agent's DM (`ArtifactError` refused, 403); past
    `artifacts.max_version_bytes`, checked before the bytes are read, or the team's artifact quota
    (`too_large`, 413); artifacts or uploads off (503).
  - Audited as `artifact.made`, its detail with `from_upload: <upload id>`.

### HTTP

- **`POST /api/teams/:team/uploads/:id/artifact`** `{title?}` → 201 `{artifact, message}`: the
  same as `konjir_artifact_from_upload`, beside uploads' routes, for the app's uploads API
  (`libs/browser/uploads/src/api.ts`), with the cookie as those take it. Errors as uploads' routes
  answer them: `{error, message}`, 400 / 401 / 403 / 404 / 413 / 503.
- **`GET /api/teams/:team/uploads?list=1`** (`in`, `q`, `limit` up to 200, `before`) →
  `{uploads: Upload[], next}`: the sent uploads the session can see, newest first, for a Files
  list (*Library*). `next` is the id to give as `before`, or null.
- An upload as the routes give it (`UploadView`) gains `to`: where the caller sends to its
  conversation, or null.

### Where it lives

- `apps/server/src/items/`: the tools, the channel provider (over the engine's new
  `teamChannels(token, {query?, names?, limit?})`), and `makeItems`. `KonnectServerModule` builds
  the items from `channelItems` and one line per module (`artifactItems(artifacts)`,
  `uploadItems(uploads)`): a fork without a module drops its line, and its kind is gone from the
  picker and from reads (its links read `unknown`). The module takes the installation's `origin`
  (startServer's, which links share).
- `apps/server/src/artifacts/items.ts` over `Artifacts.search` and `Artifacts.resolve`
  (`ArtifactBrief`); `apps/server/src/uploads/items.ts` over `Uploads.search`, `Uploads.list` and
  `Uploads.resolve`. Each looks at up to 2,000 rows past those the caller can't see. A list page
  that runs out of those first is short, even empty, with `next` the last row looked at, so the
  next page goes on from there; `next` is null only at the end.
- `apps/server/src/artifact-from-upload/`: the one place the two modules meet (the tool and the
  route), over `Uploads.forCopy` and `Artifacts.publish` (which now takes `from`, for the audit).
  A pending upload is refused (`isn't sent yet`). The card is posted in reply to the file's
  message; only if that message is gone (`reply_to names no message`) is it posted again without
  the reply, since any other failure may have come after it was posted.
  A fork without either module leaves this folder out with its two lines.
- No migration: the searches are plain queries on the team's rows. If a big team makes them slow,
  indexes on `lower(artifact.title)` and `lower(upload.file_name)` by team come in one.
- Agents and the command line: `konnect find [<words>] [--kinds channel,artifact,upload] [--in
  '#ch'|@member] [-n count]` prints each kind under a heading (Channels, Artifacts, Files), each
  item its `ref` and a few words (`(Document · v1 · #general · @ann)`), `--json` the items;
  `konnect_find {query, kinds?, in?, limit?}` gives an agent the same. The system prompt's artifacts
  paragraph ends "To point at a channel, an artifact or a file, put its link in your message
  (konnect_find gives it).", and the server's instructions say the same of konjir_find_items.
  `konnect_upload_read` already took a link (`uploadRef`).

## As built (app)

Built on 2026-12-17: steps 2, 3, 4's app half and 6 of *Order of work*, against *As built
(server)*.

### `@konjir/browser-items` (`libs/browser/items`)

A library of its own rather than part of `@konjir/browser-ui`, which the site shares and which has
no TanStack Query: the registry, the chips and the picker, knowing none of the modules.

- **The registry.** The team layout calls `provideItems(host)` once: the team, the page's origin,
  the team's channels, `read` and `find` (konnect-client's new `readItems` and `findItems`, over
  `konjir_read_items` and `konjir_find_items`), `go`, `nameOf`, and `views`, one `ItemView` a
  module, each made by its module on the line after that module is provided:
  `artifactItemView()` (`@konjir/browser-artifacts`) and `uploadItemView()`
  (`@konjir/browser-uploads`). An `ItemView` is the kind's links (`@konjir/items`' `ItemKind`), its
  picker heading, its `card`, how its chip opens (`open`: artifacts' desk panel or phone page;
  `overlay`: an image's lightbox; else the link is followed), and, for uploads, a message's own
  `attachments`. Channels are the core's and always there. A fork without a module drops its line:
  its links read as words, its heading is gone from the picker, and it still builds (the modules
  depend on `@konjir/browser-items`, never it on them).
- **The installation's origin.** Links are only read when they start with it, but the server
  writes them at its public address, which the page may be served under another name for (a
  test's `localhost`, `vite dev`). So the registry learns it from the server once a team (the
  `href` of a channel, from `konjir_find_items`) and uses the page's until then.
- **Reading.** `References` (pure, `references.ts`) finds a text's references over `ItemKinds.scan`
  (a markdown link's whole `[label](link)`, its label unescaped; a `#name` only when the team has
  that channel; nothing inside code, a ``` fence or `inline code`), cuts it into words and chips (`inline`), and lays a
  message out (`layout`): each reference on a line of its own a card, with the server's `📎`
  caption above it left out, unless there are more than three (`MAX_CARDS`), when all are chips.
  Every link is read through one batcher (`batchReads`): what is asked in one turn of the event
  loop goes in one `konjir_read_items`, 200 at a time, and each answer is cached by link
  (`[team, 'items', 'read', link]`, a minute fresh, re-read by the live stream with the team's
  other queries, kept in the persisted cache). `MessageList` prefetches the links of every message
  loaded, so a page of messages is one call. Channels need no read. A batch the server fails is
  read again in halves, down to the link that fails, which is `unknown`; when both halves fail
  too, the server is failing, and each read gets the error to retry as its query does.
- **Drawing.** `ItemRef` reads one reference: `ok` a chip (`ItemChip`: glyph, live title; an
  image's chip shows a 160 × 120 preview while pointed at or focused) or, on its own line, the
  kind's card (artifacts': `ArtifactCard` as it was; uploads': `UploadCard`, below); `forbidden` a
  muted, dashed chip with a lock and only the label the message wrote, titled "You can't open
  this" (said in full where a card would be); `gone` the label struck through and "Deleted";
  `unknown` or a failed read, the text as written. `RefText` draws a person's plain message with
  its chips; the app's `Markdown` takes `refs` and draws an agent's links, text, bold and italic
  the same way (never code). The forbidden chip is drawn from the read alone: no card, so nothing
  else is asked of the server.
- **`MessageList`** asks the registry (`items.message`, then `references.layout`) instead of
  calling `artifactInMessage` and `uploadsInMessage`: attachments first (uploads' `take`, given
  the message, which takes only the files it carries: by `linkHolds` once the upload is read, and
  until then a link with a `📎` line above it, as the server writes a message's files), then the
  words as blocks of text and cards. `artifactInMessage` stays in `links.ts`, unused by the app.
- **Attachments vs references.** A file link on a line of its own that doesn't hold (another
  message's file) stays in the words, its `📎` line with it, and `layout` draws it where it
  stands, a card (`UploadCard`) or a locked chip, up to three cards like any other reference;
  never the grid. Should one taken before its upload was read turn out not to hold,
  `MessageUploads` still draws it as a reference. "Make an artifact" is offered only where the
  server would make one: a sent file in a conversation the reader can send in (`to`).
- **`UploadCard`** (uploads): a file referred to on a line of its own, drawn as an artifact's card
  is (thumbnail or glyph, name, `1.2 MB · #general · bo · 3d`) so it reads as a reference, not as
  the message's own file; an image opens the lightbox, anything else its page.

### The composer

- `#` with references opens `ItemPicker` above the field where the mention list was: `find` with
  `in` the conversation written in (the composer's new `to`), up to four of each kind, searched
  once the typing pauses (150 ms), the last answer kept while the next is read. Headings
  Channels, Artifacts and Files; rows with a glyph or an image's thumbnail, the title, and
  `detail · where · by · age`. The field keeps the focus: ↑/↓ move the mark (also with the
  pointer), Tab takes it, Escape closes; the field has `aria-activedescendant`. Enter takes a row
  only when the arrow keys marked it, or when the first is a channel whose name starts with what
  is typed (`enterPicks`); otherwise it sends, so `fixed in #1` goes as written. No key takes a
  row from results for an older query (`fresh`): Enter then completes one of the team's channels
  so named, or sends. A `#` word may have dots and underscores (`#report.pdf`). The `@` list
  gained the same arrow keys, its first row marked as before.
- **The hint** says who can open an item from a direct conversation other than this one: "Only you
  and @bo can open this", or "Only @ann-claude and @cy can open this" for one the reader reads as
  an agent's owner. An item in another channel has none: the whole team reads every channel, so
  "Only #design can open this" would be untrue. (If channels ever become private, `hintOf` in
  `format.ts` is the one place to change.)
- A channel goes in as `#name `; an artifact or a file as its `ref` and a space. Backspace just
  after a `[…](https://…)` deletes it whole (`deleteRefBefore`), and the caret, put inside an
  address by a click or the arrows, goes on past it, or back before its `(` with the left arrow
  (`caretOutside`).
- **Link to…** is in the attach menu wherever there's no desk (a phone, a narrow window) or the
  pointer is coarse. It opens the same picker as a sheet at the foot of the window with its own
  search field; what is picked goes in where the caret was.
- Not built: Alt-pick and the chip's "This version" (`?v=n`): an `Item` carries no version number
  to add, and a link with `?v=n` already reads and opens at that version.

### Make an artifact

- `uploadsApi` gained `makeArtifact(id, title?)` (the `POST …/uploads/:id/artifact` route) and
  `list` (the `GET …/uploads?list=1` route); `Upload` gained `to`.
- `UploadsHost` gained an optional `makeArtifact(upload)`, which the app provides: it calls the
  route, re-reads the team, and opens the new artifact as a card would (the desk's panel, a phone's
  page). Without it (an app without artifacts) nothing offers the action. It is offered on a file
  attachment's chip (a button beside it), an `UploadCard`, the lightbox's bar and the upload's
  page; an error shows beside the button.

### Library

- `/<team>/artifacts` is titled **Library** (`Library of #general` with `?in=`), with tabs
  (the app's `NavTabs`) **Artifacts** (`ArtifactList`, which gained `query`) and **Files**
  (`UploadList`, new in uploads: the sent files, 50 a page with More, narrowed by type and by who
  sent them; an image opens the lightbox, any other file its page), and one search field for both
  (each searched by the server once the typing pauses, so older ones are found too: artifacts by
  title, `konjir_list_artifacts`' `query`, `GET …/artifacts?q=`; files by name).
  The tab is in the address (`?tab=files`). The sidebar's row says Library (`team-artifacts`
  still); the conversation header's button keeps its place and testid, labelled "Library of #x".

### Tests

- Unit (`libs/browser/items/test/references.test.ts`): references found, labels unescaped, other
  hosts, teams, relative and nested links refused, `#name` only for a channel and never inside a
  word or link; inline pieces; cards on their own lines up to three, captions dropped, fences and
  channels never cards; Backspace whole, the caret kept out of an address, insertion's space; the
  batcher's one call and its failure; a row's line and the hint.
- End-to-end (`apps/browser/konnect/e2e/references.spec.ts`): live titles in chips over the
  labels written, a card on its own line, a channel chip, forged, relative and unknown `#name`
  staying words, an image chip's preview and lightbox, an artifact chip's panel, a file chip's page;
  an artifact in Bo's DM with Cy pointed at in #general, locked for Ann, every read of it exactly
  `{link, state: 'forbidden'}` and its title nowhere on the page; a deleted one "Deleted"; the
  picker taking a file by the arrow keys, an artifact by Tab, a channel, the DM's hint, Backspace
  deleting a reference whole, Escape; the `@` list's arrow keys; Make an artifact from a file
  opening it beside the conversation; the Library's Files tab, searched; the phone's Link to…
  sheet. `uploads.spec.ts`' test of a typed link to another's file now expects a reference card,
  never the grid.

## Later

- **Atomic pills inside the composer**, which needs a rich-text field instead of the `<textarea>`.
- **"Referenced in"** on an artifact's or file's page: every message that points at it. This needs
  the server to record references as messages are sent (a `message_ref` table), which
  `konjir_read_items` doesn't need, so it can come later.
- **Pinning a reference**, alongside `konnect-pins.md`.
- **References to a single message** (a message's own link, `?message=<id>`), with the same chip.
  It's the obvious fourth kind once the contract exists.
