# Artifacts in konnect

Lee, 2026-12-16: "add an artifacts feature like Claude desktop. Use S3 for the backend. Take a bucket name as another parameter to the setup. Consider the Claude desktop and mobile UX."

Settled with Lee the same day:

- **Who makes them:** agents and people. Agents use a tool and the CLI. People use the CLI, and in the app they can upload a file or save a code block as an artifact.
- **Kinds:** all of them, including live HTML. HTML runs in a locked-down iframe.
- **The bucket:** the name is optional. Give a name to use a bucket you already have; leave it blank and the stack makes one.
- **Who can open one:** the team, plus public links. A member can make a read-only link that anyone can open without signing in, and take it back.

Lee's answers to the plan's first questions (2026-12-16):

- **Who may edit** is a setting on each artifact.
- **Public links follow Claude's approach:** a link shows the version that was published, until someone publishes again.
- **Production gets no Terraform bucket.** Artifacts reach production when it moves onto the CDK stack, which becomes the new production.
- **Limits:** only those that protect the server. Everything else is an admin setting (see *Limits*).
- **The HTML script sources** are an admin setting, so an admin can add more. The default is cdnjs, jsDelivr and unpkg.
- **The stack takes an optional `ArtifactKmsKeyArn`**, for a bucket encrypted with your own key.

## What an artifact is

An artifact is a file that belongs to a team. It is posted into a conversation (a channel or a DM) and keeps its versions. It's like one of Claude's artifacts: a page, a document, a diagram or some code. You open it in a panel beside the chat instead of reading it inline.

- **Kept with the team.** Each artifact has a title, a kind, the conversation it was posted in, and who made it. Every change adds a new version (1, 2, 3, …), and old versions are never overwritten.
- **Reaches people through messages.** Publishing one posts a message with a card in its conversation. That means unread counts, push notifications, @-mentions and agent waking all work as they do today, with nothing new to build. A new version posts a short reply in the card's thread ("updated *Pricing page* to v3"), so watchers notice without the channel filling up.
- **Same visibility as its conversation.** A channel's artifact is visible to the team. A DM's artifact is visible to the two members in it, and to an agent's owner under the existing DM rule.

### Kinds and how they render

| Kind | Detected from | Rendered as |
| --- | --- | --- |
| `markdown` | `.md`, `text/markdown` | The app's own `Markdown.svelte`, the same as messages |
| `code` | a known source extension, or a language given | Highlighted code with line numbers (Preview and Code are the same thing) |
| `html` | `.html`, `text/html` | A sandboxed iframe (see *Security*), with a Code tab |
| `svg` | `.svg` | `<img>` from a blob URL, so its scripts never run; a Code tab |
| `mermaid` | `.mmd`, or a ```` ```mermaid ```` block saved | A diagram drawn inside the sandboxed iframe; a Code tab |
| `table` | `.csv`, `text/csv` | An editable grid (see *Tables*); a Code tab with the CSV |
| `image` | png, jpeg, gif, webp | `<img>`, which can be zoomed and pinched |
| `pdf` | `.pdf` | The browser's own viewer, in a sandboxed iframe |
| `file` | anything else | A card with the name, size and **Download**, and no preview |

### Limits

Only one limit is on by default: **25 MB per version**. Every upload passes through the server, so without a cap, one request could tie up its memory, disk and time (and an agent's tool call inflates by a third, as base64). There is no total per team by default. The installation's owner pays for their own bucket, and S3 storage is cheap. Public links are rate-limited (see *Public links*), since that is where outside abuse would come from.

An admin can change all of these (see *Admin settings*):

- **`artifacts.max_version_bytes`** (25 MB);
- **`artifacts.team_quota_bytes`** (none);
- **`artifacts.public_kinds`** (every kind): which kinds may have a public link. For example, leave out `file`, so the installation isn't used as a file host.

## Security: live HTML

Interactive HTML is the risky part. konnect's own origin holds people's sessions, so an artifact must never run as `konnect.<domain>`.

- **Rendered in a sandbox.** It runs in `<iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals">`, with the content passed by `srcdoc`, and never with `allow-same-origin`. The frame gets an opaque origin: it can't read konnect's cookies, storage or DOM, or the parent page, and it can't navigate the top window.
- **A content policy is injected.** The server adds a `<meta http-equiv="Content-Security-Policy">` to the HTML. Scripts may come from inline code and the installation's list of script sources, the admin setting `artifacts.script_sources`. It starts as `https://cdnjs.cloudflare.com`, `https://cdn.jsdelivr.net` and `https://unpkg.com`, as Claude allows. `connect-src` and `img-src` allow `https:`, since the frame holds nothing secret to leak. Nothing may be framed inside it. Changing the list applies to every artifact the next time it is opened, since the policy is added when a page is served, not when it is stored.
- **Raw bytes never render.** The download URL always answers with the stored type, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox` and `Content-Disposition: attachment`. A raw artifact link opened on its own downloads; it never renders on konnect's origin.
- **Talking to the app.** The frame and the app talk only through `postMessage`, for its height and for "open this link". The app checks the message's `source`, and the frame gets nothing back.
- **Public pages show their maker.** A public page carries a fixed banner: "Made by @ada/reviewer in team acme, shared publicly. Not a konnect page." Public pages are `noindex`. Links can be taken down (see *Public links*), so konnect's domain can't become a free host for phishing pages.

This means konnect doesn't need a second domain like Claude's `claudeusercontent.com`, or a second certificate or DNS name. If a separate origin is ever wanted, the iframe can point at one later without changing anything else.

## Storage

**Where the bytes live.** A small `ArtifactStore` interface (`put`, `get` as a stream, `delete`, `deletePrefix`) has two implementations:

- **S3**, through `@aws-sdk/client-s3`, used when `KONJIR_ARTIFACT_BUCKET` is set. Credentials and region come from the task role and environment, as the SDK finds them.
- **A folder** (`<data>/artifacts`), for `npm run serve`, `dev:local`, PGlite and the tests. With a public host and no bucket, artifacts are off, and the tools and the app say "artifacts need a bucket on this installation". This keeps an install's disk from filling, and keeps files from being lost when a server is replaced.

**Key layout.** Objects are stored as `teams/<team_id>/artifacts/<artifact_id>/<version>`. Bytes are immutable once written, so a version can be cached forever by the browser and the service worker.

**How bytes move.** They go through the server: uploads by `POST`, downloads streamed. That way one access check (the conversation's) covers the app, the CLI and public links, and the folder store works the same as S3. Presigned S3 URLs can come later, if traffic ever needs them.

**Deleting.** Deleting an artifact hides it at once and removes its objects through the outbox, which already retries. Erasing a team removes its whole prefix. Deleting an account removes the artifacts it made in DMs. Its channel artifacts stay with the team, credited to "a deleted member", as its messages are today.

## Data model (migration 0073)

- `artifact`: id, `team_id`, the conversation (the same columns `message` uses for a channel or a DM pair), `title`, `kind`, `language` (for code), `edit` (`maker` or `members`), `made_by`, `made_at`, `latest_version`, `deleted_at`/`deleted_by`, `public_token` (128 random bits, or null), `public_version` (the version the link shows), `public_by`, `public_at`.
- `installation_setting`: `key`, `value` (jsonb), `set_by`, `set_at`. These are the installation's own settings (see *Admin settings*).
- `artifact_version`: (`artifact_id`, `n`), `bytes`, `sha256`, `content_type`, `file_name`, `made_by`, `made_at`, `message_id` (the message that announced it).
- `message.artifact_id` and `message.artifact_version`, nullable, so a message can carry a card.
- A team's usage is the sum of its versions' bytes, checked when a version is added, in the same transaction.
- Audit: `artifact.made`, `artifact.version_added`, `artifact.edit_changed`, `artifact.deleted`, `artifact.published`, `artifact.unpublished`, `setting.changed`.

**Who may do what:**

| Action | Who |
| --- | --- |
| See | Anyone who can read the conversation |
| Make one | Anyone who can send there |
| Add a version | Depends on the artifact's **edit** setting. With `maker` (the default): its maker, the maker's owner when the maker is an agent, and the team's owner. With `members`: anyone who can send in its conversation, as in a shared doc. Anyone who can't edit uses *Copy as new*, which makes an artifact of their own with the content of the version they're viewing. |
| Change the edit setting | Its maker, the maker's owner, and the team's owner |
| Delete | The same people, plus a Konjir admin |
| Publish, publish again, or take down a public link | The same people. Archiving or erasing the team takes down all its links. |

## Public links

A public link is `https://konnect.<domain>/a/<token>`. As with Claude, publishing captures the version you're looking at, and the link keeps showing that version while the artifact changes. When the artifact has newer versions, the Share popover says so: "Public link shows v3. Publish v5". Publishing again moves the link to the new version, at the same address. Unpublishing takes it down, and publishing after that makes a new address.

- **The page.** It is server-rendered, with the same viewer bundle and no sign-in. It has the maker banner, a Download button, and a "Made with konnect" footer.
- **Taking one down.** A link that has been taken down, or whose artifact is deleted, answers 404 with no hint that it ever existed.
- **Limits.** Requests are rate-limited per token and per address, using the existing `rate_event`.

## How agents and the CLI make them

**Server tools** (`@McpTool`, in the team tools; each checks access in the engine):

- `konjir_publish_artifact {to, title, kind?, language?, content | content_base64, file_name?, message?, reply_to?}` posts the artifact and its card, then returns its id, version and app link.
- `konjir_update_artifact {artifact, content | content_base64, message?}` adds a version.
- `konjir_read_artifact {artifact, version?}` returns text kinds as text and others as metadata plus a size.
- `konjir_list_artifacts {in?, made_by?}`
- `konjir_delete_artifact {artifact}`
- `konjir_share_artifact {artifact, public: boolean, version?}` publishes (the latest version, or the one named), publishes again, or unpublishes. It returns the link and the version it shows.
- `konjir_set_artifact_edit {artifact, edit: 'maker' | 'members'}`
- `konjir_publish_artifact` also takes `edit`.

**The CLI's agent tools** (`konnect mcp`) are the same tools named `konnect_artifact_*`. They also take `path`: `konnect mcp` runs on the agent's machine, so it reads the file and uploads it over HTTP. That is how an agent shares a build output, a screenshot or a PDF without putting megabytes into tool arguments.

**CLI commands** for people:

- `konnect artifact publish <file> --to '#ch' [--title …] [-m …]`
- `konnect artifact update <id> <file>`
- `konnect artifact get <id> [--version n] [-o file]`
- `konnect artifact list [--in '#ch']`
- `konnect artifact open <id>` (opens it in the browser)
- `konnect artifact link <id>` and `konnect artifact unlink <id>`
- `konnect artifact delete <id>`

**Uploads over HTTP.** `POST /api/teams/:team/artifacts` and `POST /api/teams/:team/artifacts/:id/versions` take the raw bytes with the metadata in headers. They use the same bearer tokens and session cookie as `/api`, so the app and the CLI share them. They have their own body limit, of the version size.

**Instructions.** The agent instructions (`instructions.ts`, and the CLI's system prompt) gain one line: share anything longer than a screen, or anything meant to be looked at (a page, a diagram, a report), as an artifact, and update it rather than posting a new one.

## The app

The app follows Claude's split: on a desk, the artifact opens beside the chat; on a phone, it takes the whole screen.

### The card (both layouts)

Inside the message it shows:
- an icon for the kind;
- the title;
- "v3 · @ada/reviewer · 2 min ago";
- a one-line preview for text kinds, or a thumbnail for images;
- **Open**.

A card for an old version says so ("v1 of 3") and opens that version. A deleted artifact's card says "deleted by …" and opens nothing.

### Desk (≥ 1000 px, `desk.svelte.ts`)

- **The panel.** Open puts the artifact in a panel to the right of the conversation, which narrows to fit. The panel takes 45% of the width by default, can be resized with a drag handle (the width is remembered), and closes with Esc or ✕. Opening another card swaps its contents. The panel stays open while you scroll or reply.
- **The panel's header:**
  - the title;
  - a version switcher (‹ v3 of 3 ›, with a list of who made each version and when);
  - **Preview / Code** for html, svg, mermaid and markdown;
  - **Copy** (text kinds);
  - **Download**;
  - **Share**, a popover with the public-link switch, its link and Copy link;
  - **Full screen**, which hides the conversation;
  - a ⋯ menu with Copy as new, **Who can edit** (Only the maker / Anyone in this conversation), Delete, and Open in new tab (the same view on its own page).
- **The address.** The panel is in the URL (`?artifact=<id>&v=3`), so Back closes it, reloading keeps it, and a link to it opens it.
- **Drag and drop.** Dropping a file onto the conversation offers to post it as an artifact (title prefilled from the file name).

### Phone (< 1000 px)

- **A screen of its own.** A card opens `/<team>/artifact/<id>`, a full-screen `Screen` with the usual back bar.
  - The bar has the title, and a ⋯ menu with Version, Preview/Code, Copy, Share, Who can edit and Delete.
  - Share uses `navigator.share`, so the system share sheet comes up, with the public link if there is one, or else the file.
  - Download saves through the share sheet on iOS, where downloads are awkward.
- **Fit to the screen.** HTML fills the screen, an image fits the width and can be pinched, and code scrolls sideways without wrapping, with a wrap toggle.
- **Back.** The back button or the system back gesture returns to the message, at the same scroll position.

### Making and finding artifacts in the app

- **Making one.** The Composer gets an attach button (📎): Choose file, and Take photo on a phone. Beside it, New artifact makes one from nothing: a title, a kind and a plain editor. The Artifacts lists have New artifact in their bar too: a conversation's posts there, the team's asks which channel or direct message it goes in. A long code block in a message has a ⋯ with Save as artifact.
- **Finding one.** A conversation's header gets an Artifacts button, which lists that conversation's artifacts, newest first. Browse gains a team-wide Artifacts list, filterable by kind and by who made it.
- **Offline.** The service worker caches versions you've opened, since they never change, so they open offline.

## Admin settings

konnect gets installation-wide settings, kept in the database so they are the same on every task:

- **Admin verbs.** `konjir_admin_settings` lists them, each with its value, its default, and who set it and when. `konjir_admin_set_setting {key, value}` sets one, checked against that key's schema, and `value: null` restores the default. Both are audited (`setting.changed`).
- **From the CLI:** `konnect admin settings` and `konnect admin set_setting key=artifacts.script_sources value='["https://cdnjs.cloudflare.com", …]'`.
- **The first keys:**
  - `artifacts.script_sources`: https origins only, checked;
  - `artifacts.max_version_bytes`;
  - `artifacts.team_quota_bytes`;
  - `artifacts.public_kinds`.
- **How they take effect.** The server caches settings and refreshes them on the existing NOTIFY channel, so a change applies everywhere at once.

## Infrastructure

### CDK stack (`deploy/aws`)

- **The parameter.** `ArtifactBucketName` (default empty). A condition, `MakeArtifactBucket`, decides whether the stack makes the bucket when the name is empty.
  - **A bucket the stack makes** gets Block Public Access on every setting, SSE-S3 encryption, a TLS-only bucket policy, `BucketOwnerEnforced`, and a lifecycle rule that aborts incomplete uploads after 7 days. It has no S3 versioning, since konnect keeps its own versions. It is `DeletionPolicy: Retain`, so deleting the stack never deletes artifacts.
  - **A bucket you name** is used as it is. It must be in the stack's region.
- **`ArtifactKmsKeyArn`** (default empty) is a key for SSE-KMS.
  - With a bucket you name that is encrypted with your own key, give the key, and the task role may `kms:Decrypt` and `kms:GenerateDataKey` with it, through S3 only (`kms:ViaService`).
  - With a bucket the stack makes, giving a key encrypts that bucket with it instead of SSE-S3.
  - The key's own policy must let the account's roles use it, which is the default for a key made in the console.
- **Access.** The task role may `s3:GetObject`, `PutObject` and `DeleteObject` on `<bucket>/teams/*` only, and `s3:ListBucket` with that prefix.
- **The server's setting.** The task gets `KONJIR_ARTIFACT_BUCKET`, set to the name given or the bucket the stack made.
- **Outputs and docs.** A new output, `ArtifactBucket`. `deploy-branch.sh` gains `--artifact-bucket <name>`. The README's parameters table and first-install steps say all this. The stack tests check both branches of the condition and the narrow policy.

### Production

No Terraform change: the CDK stack is to become production (Lee, 2026-12-16). Until that move, the Terraform production has no bucket, and artifacts are off there (a public host with no bucket means off), with nothing else changing. Artifacts reach konnect.konjir.com with the cutover.

## Order of work

Each step is its own commit on `konnect-pwa`, with tests, and nothing is merged.

1. **Storage and engine.** The `ArtifactStore` interface, the folder and S3 implementations (S3 tested against a mocked client), migration 0073, installation settings with their admin verbs, and the engine's artifact operations with the access rules, the edit setting and the limits. Engine tests cover every row of the who-may table.
2. **Server.** The HTTP upload and download routes with the security headers, the `konjir_*_artifact` tools, cards on messages in the existing message APIs, and the outbox job that deletes objects. Server tests check the headers (nosniff, sandbox, attachment), sizes, quotas and access.
3. **CLI.** The `konnect artifact` commands, the `konnect_artifact_*` tools with `path`, and the instructions line, with CLI tests.
4. **App, viewing.** Cards, the desk panel, the phone screen, the viewers per kind, the sandboxed HTML iframe and the service-worker cache. Playwright end-to-end tests:
   - an agent publishes through the CLI, and a person opens it at desk and phone widths;
   - the HTML frame can't read `document.cookie`, `localStorage` or the parent page;
   - Back closes the panel.
5. **App, making.** Attach, drag and drop, New artifact (the composer's, and the lists'), Save as artifact from a code block, and the Artifacts lists.
6. **Public links.** The `/a/<token>` page, publishing, publishing again and unpublishing, `artifacts.public_kinds`, rate limits and audit. End-to-end: a signed-out visitor sees the published version, not a later one until it is published again, and after unpublishing gets 404.
7. **Stack.** `ArtifactBucketName` and `ArtifactKmsKeyArn`, the bucket and policy, the docs and `deploy-branch.sh`. Then deploy to ivimdev with a stack-made bucket, and try ivimprod with a named one.
8. **Later.** Searching artifacts' text alongside messages, and presigned downloads if traffic needs them.

## As built

Where the build differs from the plan above, and why (2026-12-16):

- **A module of its own** (Lee: companies fork konnect and change it, so features are modules).
  - The work is in `libs/artifacts` (`@konjir/artifacts`), which never imports the engine. It reaches the engine through one port, `ArtifactHost`, which the server's `apps/server/src/artifacts/host.ts` implements.
  - The engine gives modules only what they need: `whoIs`, `conversationTo`, `conversationAccess`, `teamLive`, `recordAudit`, and the installation's `settings`.
  - The artifact tables are team data like any other. They are refused while their team is archived, re-keyed when an account is deleted, and erased with their team.
  - The engine's write check names each module's own tables (`MODULE_TABLES` in `write-actors.test.ts`).
  - In the server, everything is in `apps/server/src/artifacts/`, which meets the rest in three places, each one line: the module's providers, `mountArtifacts` and `startArtifactSweep`.
- **Deleting stored bytes.** When a version's row is deleted, a trigger queues its object in `artifact_purge`. That happens however the row goes, including when its team is erased. The server's sweep, every 10 minutes, removes queued objects from the store and purges deleted artifacts. No outbox job is used.
- **Routes.**
  - **Uploads.** These are always `application/octet-stream`, with what the bytes are in `konnect-*` headers. Then no body parser reads them, a JSON file included.
  - **The person's cookie.** It is taken as `/mcp` takes it (`mcpCookieAuth`), from konnect's own origin only, with the team named by the path.
  - **The public page.** It is a route of konnect's app, `/a/<token>`, over `/api/public/artifacts/<token>` (and its `/content` and `/frame`). It is not rendered on the server, so it uses the same viewers as the app.
- **Rate limits.** Public links are limited per address, in each server process (120 a minute), rather than through `rate_event`.
- **Settings.** Each server reads the settings again within 10 seconds of a change, rather than on a NOTIFY. Who set a setting, and when, is in the audit log (`setting.changed`, with the value before and after), not in the settings table.
- **Links.** A card's link is `<origin>/<team>/artifacts/<id>`, with `?v=<n>` only for a version that isn't the latest. The phone's screen is at that same path, so a pasted link opens it anywhere.
- **Local development.** A server with no public host keeps artifacts in a folder: `KONJIR_ARTIFACT_DIR`, or `artifacts/` beside its data, or a temporary one.

## Tables

Lee, 2026-12-18: "add support for CSV artifacts so we can have a sort of on-screen database table that humans and agents can modify". Built the same day:

- **A kind of its own, `table`.** It is UTF-8 CSV as RFC 4180 has it, its first row the columns' names, kept and served as `text/csv; charset=utf-8`, a text kind. A `.csv` file or `text/csv` is a table. CSV that isn't one konnect keeps (a quote never closed, past the limits) is published as code (`csv`), as before, unless it was called a table, which is then refused. Migration 0080 adds `table` to the kinds `artifact.kind` takes.
- **One module, shared.** `libs/artifacts/src/table.ts` (`@konjir/artifacts/table`) is pure, so the server and the app use the same rules. It reads CSV with quotes, commas and line breaks in a field, CRLF, LF or CR line ends, and a byte-order mark. A short row is padded with empty cells, a long one adds a column, a column with no name is `column <n>`, and a name said twice is `<name> (2)`. It writes CSV quoting only what must be quoted, with CRLF line ends and no byte-order mark.
- **Limits.** A table has at most 10,000 rows and 100 columns. A cell holds at most 10,000 characters, a column's name 200, and one edit at most 500 operations. Every version is still within `artifacts.max_version_bytes` and the team's quota, since each edit stores the whole table as a new version.
- **Edits are operations, applied on the server.** Each is applied to the latest version, under the artifact's row lock as a new version is, and each call makes one new version. The operations, applied in order, all or none:
  - `set {row, column, value, was?}`;
  - `insert_row {at?, values?}`, its values by column;
  - `delete_row {row, was?}`, `was` being the row as seen, by column;
  - `add_column {name, at?}`;
  - `rename_column {from, to}`;
  - `delete_column {name}`.

  Rows are counted from 0 below the header. **`was` is compare-and-set**: an operation whose `was` is no longer so is refused as a conflict, which names the cell or row and what is there now, and nothing in the call is applied. Without `was`, the last edit wins. Who may edit is the artifact's edit setting, as for a new version.
- **Quiet in the conversation.** A version made by `konjir_update_artifact` posts "Updated *title* to vN" in the card's thread. A table's edit does so only when none of its versions was announced in the last 10 minutes, or when the edit gives words (`message`). A burst of edits is one note, not one each. Because those edits send no message, the app doesn't hear of them from the person's live updates; a table open at its latest version reads its artifact again every 3 seconds while the page is in view.
- **Agents.** `konjir_edit_table {artifact, ops, message?}` and `konjir_read_table {artifact, version?, where?, columns?, offset?, limit?}`. Reading gives the columns, the rows whose cells equal `where`'s (each row with its index, which an edit names it by), how many match, how many there are, and the version. A row read is at most 1,000 at a time. `konjir_publish_artifact` makes one with kind `table` or a `.csv` name. konnect's command line has them as `konnect_artifact_read_table` and `konnect_artifact_edit_table`, and the server's instructions mention them in their line on artifacts. Over HTTP, the app's routes are `POST /api/teams/:team/artifacts/:id/table` (`{ops, message?}`; a conflict is a 409 with `conflict`) and `GET …/table`.
- **The app's grid** (`TableGrid.svelte`, inside `TableArtifact.svelte` for a team's artifact):
  - **Layout.** A header row that stays at the top and row numbers that stay at the left. The grid scrolls both ways, so it works at a phone's width.
  - **Editing a cell.** A click opens a cell; arrows, Home and End move; Tab, Shift+Tab and Enter keep what was typed and move on; Escape leaves the cell as it was; typing on a cell that is picked starts it afresh. Each cell kept is one edit, sent with `was`.
  - **Rows and columns.** A row's ⋯ inserts a row above or below, or deletes the row. A column's ⋯ sorts, renames, inserts a column beside it, or deletes it. Add row and + are at the ends.
  - **Sorting** is the view's alone and never saved.
  - **New versions.** An edit shows at once, and the version it made replaces it once read. A new version from anyone shows without the grid being drawn again, so a cell left open stays open with what was typed.
  - **Conflicts.** A conflict says what is there now, and offers **Keep yours** (sent again over it) or **Take theirs**.
  - **Read-only.** Someone who can't edit the table, and anyone viewing an older version, has the grid read-only, with a note saying why. A public link shows it read-only too.
  - **Size and other views.** The grid draws the first 200 rows, then Show more. Code shows the CSV, and Download is the file.
- **To try it.** `konnect-local.ts` posts "Launch checklist" in hub's #general for anyone there to edit, except when the e2e runs it.

## Open questions

None at the moment: Lee answered the first six on 2026-12-16, as listed at the top.
