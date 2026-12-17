/**
 * konnect upload: files sent with a message (docs/plans/konnect-uploads.md), which konnect's app
 * shows in the message: images as pictures, video and sound that play, any other file to download.
 *
 *   konnect upload <file>… --to '#ch'|@member [-m text] [--reply <id>]
 *   konnect upload get <id or link> [-o file]
 *
 * Bytes go over the installation's upload routes (HTTP), not MCP: each file is uploaded as it is
 * (25 MB unless an admin says otherwise), then one message is sent with them all, its words first.
 * Wherever an upload is named, its link in a message (https://…/<team>/uploads/<id>/<name>) is
 * taken as well as its id: the id and its team are read from it.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { conversationOf, readLocal, sizeOf } from './cmd-artifact.js';
import type { TeamClient, UploadView, UploadsSent } from './client.js';
import type { Ctx } from './context.js';
import { Refused } from './client.js';
import { UsageError } from './errors.js';
import { helpFor } from './help.js';
import { printable } from './names.js';

/** An upload as it may be named: its id, and, from its link, the team it is in and its name. */
export interface UploadRef { id: string; team?: string; name?: string }

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/i;

/** An upload's id, or its link (`https://host/<team>/uploads/<id>/<name>`) read for the id, its team and its name. */
export function uploadRef(given: string): UploadRef {
  const g = given.trim();
  if (ULID.test(g)) return { id: g.toUpperCase() };
  let u: URL | undefined;
  try { u = /^https?:\/\//i.test(g) ? new URL(g) : undefined; } catch { /* not a link */ }
  const parts = u?.pathname.split('/').filter(Boolean) ?? [];
  const at = parts.indexOf('uploads');
  const id = at >= 0 ? parts[at + 1] : undefined;
  if (!u || !id || !ULID.test(id)) throw new UsageError(`${printable(given)} isn't an upload: give its link, as its message shows it (…/uploads/<id>/<name>), or its id`);
  const team = at === 1 ? decodeURIComponent(parts[0]) : undefined;
  const name = parts[at + 2] ? decodeURIComponent(parts[at + 2]) : undefined;
  return { id: id.toUpperCase(), ...(team ? { team } : {}), ...(name ? { name } : {}) };
}

/** What a sent message's files are, in a line each. */
export function sentLines(r: UploadsSent, to: string): string {
  return [`Sent ${r.uploads.length === 1 ? 'a file' : `${r.uploads.length} files`} to ${to}, message ${r.message}:`,
    ...r.uploads.map((u) => `  ${printable(u.file_name)} (${sizeOf(u.bytes)}): ${u.link}`)].join('\n');
}

/** Uploads each of these local files for `to`, then sends one message with them all: what konnect upload and konnect_upload_send do. */
export async function sendFiles(c: TeamClient, cwd: string, o: { to: string; paths: string[]; message?: string; reply_to?: string }): Promise<UploadsSent> {
  const files = o.paths.map((p) => readLocal(cwd, p));
  const ids: string[] = [];
  for (const f of files) ids.push((await c.uploadFile(f.bytes, { to: o.to, file_name: f.name })).id);
  return c.sendUploads({ to: o.to, uploads: ids, ...(o.message !== undefined ? { message: o.message } : {}), ...(o.reply_to ? { reply_to: o.reply_to } : {}) });
}

/** One upload's details, or a refusal that says why there are none. */
export async function uploadInfo(c: TeamClient, id: string): Promise<UploadView> {
  const [u] = await c.uploadsInfo([id]);
  if (!u) throw new Refused(`team ${c.team} has no upload ${id} you can see`);
  if (u.deleted) throw new Refused(`${u.file_name} was deleted`);
  return u;
}

export async function upload(ctx: Ctx, rest: string[]) {
  if (!rest.length) throw new UsageError(helpFor(['upload']));
  const a = ctx.args;

  if (rest[0] === 'get') {
    const [given, ...more] = rest.slice(1);
    if (given === undefined) throw new UsageError('konnect upload get <link or id>: name the upload, by its link or its id');
    if (more.length) throw new UsageError(`konnect upload get: unknown ${printable(more.join(' '))}`);
    const ref = uploadRef(given);
    const named = a.team ?? ctx.env.KONNECT_TEAM;
    if (ref.team && named !== undefined && named !== ref.team) throw new UsageError(`that link is to an upload in team ${printable(ref.team)}, and this command works in team ${printable(named)}: leave out --team (and KONNECT_TEAM), or give the upload's id`);
    const c = await ctx.open(ref.team ?? ctx.team());
    try {
      const u = await uploadInfo(c, ref.id);
      if (a.output === '-') {
        if (!/^text\//.test(u.content_type) && ctx.stdoutIsTerminal) throw new UsageError(`${printable(u.file_name)} is ${u.content_type} (${sizeOf(u.bytes)}), and standard output is a terminal: save it with -o <file>`);
        ctx.write((await c.uploadContent(u.id)).bytes);
        return;
      }
      const out = a.output ?? u.file_name;
      const path = resolve(ctx.cwd, out);
      if (a.output === undefined && existsSync(path)) throw new UsageError(`${printable(out)} is here already: save it elsewhere with -o <file>`);
      const { bytes } = await c.uploadContent(u.id);
      writeFileSync(path, bytes);
      ctx.print({ upload: u.id, file: path, bytes: bytes.length }, () => `Saved ${printable(u.file_name)} (${sizeOf(bytes.length)}) to ${out}.`);
    } finally { await c.close(); }
    return;
  }

  if (a.to === undefined) throw new UsageError(`konnect upload ${printable(rest.join(' '))}: say where to send ${rest.length === 1 ? 'it' : 'them'}, with --to '#channel' or --to @member`);
  let to: string;
  try { to = conversationOf(a.to); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); }
  // Every file read before anything is sent, so a wrong name sends nothing.
  for (const p of rest) readLocal(ctx.cwd, p);
  const c = await ctx.open(ctx.team());
  try {
    const r = await sendFiles(c, ctx.cwd, { to, paths: rest, message: a.message, reply_to: a.reply });
    ctx.print(r, () => sentLines(r, a.to!));
  } finally { await c.close(); }
}
