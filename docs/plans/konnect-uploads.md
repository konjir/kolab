# konnect: uploads

Files attached to a message, as every chat has them: a photo, a screenshot, a log, a PDF. Lee asked
for them on 2026-12-17 ("use the same bucket for persistence; make decisions autonomously"), and
these are the decisions, made by Claude.

## What an upload is, and isn't

- An upload is **one file attached to one message**, kept as it was sent. It has no versions, no
  editor, no public link and no Preview/Code: that is what an artifact is for
  (`konnect-artifacts.md`). An upload is for passing a file along; an artifact for a piece of work
  people look at, share and change.
- A message has **up to 10** uploads, with its text or without any.
- Images (PNG, JPEG, GIF, WebP, AVIF) show **in the message**, as a thumbnail grid that opens a
  lightbox; video and audio play in place; every other file is a chip with its name, size and a
  download. Nothing an upload holds is ever run or rendered as a page: HTML, SVG and PDF are
  downloads (SVG could run script; an artifact is where a live page belongs).
- Whoever can read the conversation can read its uploads, as with artifacts. The uploader (their
  owner, for an agent's), and the team's owners, can delete one: the bytes go, and its place in the
  message says "File deleted".

## How one is sent

Two steps, so a big file's upload doesn't hold up typing, and a message's files go together:

1. `POST /api/teams/<team>/uploads` with the bytes (`application/octet-stream`, the name in a
   URI-encoded `konnect-file-name` header, its type in `konnect-content-type`, and where it's going
   in `konnect-to`, `#channel` or a member, which must be one the session can send to). The answer
   is the upload, **pending**: no one else can see it yet.
2. `POST /api/teams/<team>/uploads/send` with JSON `{ to, message?, uploads: [ids], reply_to? }`:
   one message is sent, its body the text followed by one line per upload,
   `📎 <name> · <size>\n<origin>/<team>/uploads/<id>/<name>`, and its uploads are attached to it.
   Only the session's own pending uploads for that same conversation can be sent.

A pending upload not sent within **24 hours** is swept, bytes and row. Because the body carries
plain links, any client (an agent, an old CLI, a notification) sees something sensible: a file's
name and an address.

## Storage

The artifacts' bucket (`KONJIR_ARTIFACT_BUCKET`, or the folder beside the data directory in
development), under `teams/<team>/uploads/<id>`. The store moves out of `@konjir/artifacts` into a
library of its own, `@konjir/blob-store` (`libs/blob-store`), which knows nothing of either: each
module checks its own keys. The CDK stack's IAM already grants `teams/*`; nothing changes there.

## Data model (migration 0074)

- `upload(id, team, conversation as artifact keeps it, uploaded_by, file_name, content_type, bytes,
  storage_key, message_id null until sent, made_at, sent_at)`, team data as the artifact tables are:
  the team triggers, `ERASED_WITH_TEAM`, foreign keys to actor and team, and a trigger that queues a
  deleted row's `storage_key` into `upload_purge`, which the sweep drains.
- Audit actions `upload.sent` and `upload.deleted`.

## Limits (installation settings, `konnect admin set_setting`)

- `uploads.max_bytes`: 25 MB a file (as an artifact's version).
- `uploads.team_quota_bytes`: 10 GB a team, checked under the team's lock as artifacts' quota is.
- `uploads.per_message`: 10.

## Serving

`GET /api/teams/<team>/uploads/<id>[/<name>]`: the bytes with `nosniff`, a `sandbox` CSP and
`noindex`; raster images, video and audio inline, everything else as an attachment
(`?download=1` makes any an attachment). Immutable, so cached privately for a year. The same cookie
auth as artifacts.

## Agents and the CLI

- `konnect upload <file>… --to '#ch'|@member [-m text]` sends them; `konnect upload get <id or
  link> [-o path]` downloads one.
- In `konnect mcp`, `konnect_upload_send` (paths on the agent's machine, and a message) and
  `konnect_upload_read` (its text, for a text file; else where it was saved).
- On the server's MCP, `konjir_read_upload` gives an upload's details and, for text, its text.

## The app

`@konjir/browser-uploads` (`libs/browser/uploads`), a module given a host as artifacts are. The
paperclip's Choose file attaches files to the message being written (a tray of chips above the box,
each with its progress and a remove); a file dropped or pasted does the same. "Post as an artifact"
stays in the paperclip menu, for a file meant to be an artifact. A message's uploads show under its
text.

## As built

Where the build differs from the plan above, or settles what it left open, and why (2026-12-17):

- **Modules, as artifacts are.**
  - The work is in `libs/uploads` (`@konjir/uploads`), which never imports the engine. It reaches the engine through one port, `UploadHost`, which `apps/server/src/uploads/host.ts` implements. Its browser-safe part, `@konjir/uploads/links` (the message's lines, their parsing, sizes and shapes), is what the app and the CLI share with the server.
  - In the server, everything is in `apps/server/src/uploads/`, which meets the rest in a few one-line places: `makeUploads`, `mountUploads`, `startUploadSweep`, the module's providers, and `UPLOAD_PAGE`, the app's page for an upload, which ends in the file's name (`webApp`'s `pages`).
  - The app's part is `libs/browser/uploads` (`@konjir/browser-uploads`), given a host by the team layout (`provideUploads`). Its HTTP helpers are its own, not shared with artifacts', so either module can go without the other.
  - The store is `libs/blob-store` (`@konjir/blob-store`): the folder and S3 stores that were artifacts', with a general key rule. Each module keeps to keys of its own (`artifactKey`; uploads' `teams/<team>/uploads/<id>`). The server makes one store, from `KONJIR_ARTIFACT_BUCKET` or the folder, and gives it to both. `@konjir/artifacts` re-exports the store, so its behaviour is unchanged.
  - The tables (`upload`, `upload_purge`, migration 0074) are team data like any other: refused while their team is archived, re-keyed when an account is deleted, erased with their team. The engine's write check names them (`MODULE_TABLES`).
- **Sending.**
  - One audit event, `upload.sent`, per message (its subject is the message's id, the uploads in its detail), not one per file.
  - Sending claims the uploads first (`message_id = 'sending:<ulid>'`), so two sends of the same uploads can't both go; a failure puts them back. Sending the same uploads again, once sent with one message, gives that message back, so a retry (the app's Retry, with the same nonce) never sends twice.
  - The routes also take `mentions` and `nonce`, as sending a message does: the app sends them.
  - A message's body is its words, a blank line, then each upload's two lines. A message of files alone is just the lines.
- **What is refused.**
  - An empty file.
  - More than 100 pending uploads per person per team.
  - The bytes of a raster image are checked: a file that says it is a PNG, JPEG, GIF, WebP or AVIF and isn't one is kept as `application/octet-stream`, so it is never drawn. A type given that isn't a type is replaced by the name's, else octet-stream.
- **Deleting.** The uploader, their owner (for an agent's) and the team's owners delete; an installation admin doesn't, as the plan lists. A pending upload deleted goes whole. A sent one keeps its row, marked deleted, and its bytes are queued in `upload_purge`; the sweep (every 10 minutes, beside the artifacts') takes them from the store and deletes pending uploads unsent after 24 hours, except in archived teams.
- **Reading.**
  - `GET /api/teams/<team>/uploads?ids=a,b,…` (up to 100) gives the uploads the person can see, deleted ones marked: the app reads a message's uploads with it. A pending upload is seen by its uploader alone.
  - Serving takes `Range`, so video and sound seek.
  - `konjir_read_upload` and `konnect_upload_read` give a text file's text up to 1 MB, marked when cut. `konnect_upload_read` saves any other file under the machine's temporary folder, `konnect-uploads/<id>/<name>`, and says where.
  - `konnect upload get` saves to the file's own name in the working folder, and refuses to overwrite one. `-o -` writes to standard output, but never a file that isn't text to a terminal.
- **The app.**
  - The paperclip's menu has Choose file (several at once), Take photo on a phone, and Post as an artifact, which opens the artifacts' publish dialog with the file chosen. Choose file and Take photo attach uploads.
  - A file dropped on the conversation, or pasted in the composer, is attached as an upload, not posted as an artifact. A pasted screenshot is named "Pasted image.png".
  - Each file goes up as soon as it is attached, with its progress in the tray. Send waits while one is still going up, and sends with no words once one is ready. Files left in the tray when the conversation is left are deleted from the server.
  - A message's link to an upload opens the upload's own page in the app (`/<team>/uploads/<id>/<name>`). The page shows the file, or offers it to download, with Delete for whoever may.
  - Uploads aren't kept for offline use: their answers are cached privately by the browser for a year, as they never change.
  - A deletion doesn't reach other people's open pages at once. Their message shows "File deleted" when its uploads are next read, as an artifact deleted shows when its card is next read.
- **Settings.** `uploads.team_quota_bytes` may be set to null, for no quota.
