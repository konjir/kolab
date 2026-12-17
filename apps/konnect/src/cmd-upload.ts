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
import { createWriteStream, lstatSync, readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { conversationOf, sizeOf } from './cmd-artifact.js';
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

/** A local file to send: where it is, its name and its size, from stat alone (nothing read yet). */
export function localFile(cwd: string, path: string): { full: string; name: string; bytes: number } {
  const full = resolve(cwd, path);
  let st;
  try { st = statSync(full); } catch { throw new UsageError(`there is no file ${printable(path)}`); }
  if (!st.isFile()) throw new UsageError(`${printable(path)} isn't a file`);
  return { full, name: basename(full), bytes: st.size };
}

/**
 * Uploads each of these local files for `to`, then sends one message with them all: what konnect
 * upload and konnect_upload_send do. Before anything is sent, each file is found, and their count
 * and sizes checked against what the installation takes (its limits); each is then read only as it
 * goes up. Should a later step fail, the files already up, still pending, are deleted again.
 */
export async function sendFiles(c: TeamClient, cwd: string, o: { to: string; paths: string[]; message?: string; reply_to?: string }): Promise<UploadsSent> {
  const files = o.paths.map((p) => localFile(cwd, p));
  const limits = await c.uploadLimits();
  if (files.length > limits.per_message) throw new Refused(`a message carries at most ${limits.per_message} files on this installation, and these are ${files.length}: send them in more than one`);
  for (const f of files) {
    if (!f.bytes) throw new Refused(`${printable(f.name)} is empty: there is nothing to send`);
    if (f.bytes > limits.max_bytes) throw new Refused(`a file is at most ${sizeOf(limits.max_bytes)} on this installation, and ${printable(f.name)} is ${sizeOf(f.bytes)}`);
  }
  const ids: string[] = [];
  try {
    for (const f of files) ids.push((await c.uploadFile(new Uint8Array(readFileSync(f.full)), { to: o.to, file_name: f.name })).id);
    return await c.sendUploads({ to: o.to, uploads: ids, ...(o.message !== undefined ? { message: o.message } : {}), ...(o.reply_to ? { reply_to: o.reply_to } : {}) });
  } catch (e) {
    // Only those still pending: a message that went though its answer was lost keeps its files.
    const pending = ids.length ? await c.uploadsInfo(ids).catch(() => []) : [];
    for (const u of pending) if (u.message_id === null) await c.deleteUpload(u.id).catch(() => undefined);
    throw e;
  }
}

/**
 * Text for a terminal: control characters (but line breaks and tabs) and format characters (the
 * bidirectional overrides among them), which could move the cursor or disguise what is shown, as
 * visible escapes, `\u{1b}`.
 */
export const terminalSafe = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, (ch) => (ch === '\n' || ch === '\t' ? ch : `\\u{${ch.codePointAt(0)!.toString(16)}}`));

/** An upload's bytes, streamed from the service into `path`, never held whole; `flags` 'wx' refuses a file already there. */
export async function saveUpload(c: TeamClient, id: string, path: string, flags: 'w' | 'wx'): Promise<number> {
  const res = await c.uploadContent(id);
  if (!res.body) throw new Error('the service sent no bytes');
  let n = 0;
  const counted = Readable.fromWeb(res.body as never).on('data', (b: Buffer) => { n += b.length; });
  await pipeline(counted, createWriteStream(path, { flags, mode: 0o600 }));
  return n;
}

/** One upload's details, or a refusal that says why there are none. */
export async function uploadInfo(c: TeamClient, id: string): Promise<UploadView> {
  const [u] = await c.uploadsInfo([id]);
  if (!u) throw new Refused(`team ${c.team} has no upload ${id} you can see`);
  if (u.deleted) throw new Refused(`${u.file_name} was deleted`);
  return u;
}

/** A name the service gave, as a file here: its last part alone, never `.` or `..`. */
const safeName = (name: string) => {
  const n = basename(name.replace(/\\/g, '/'));
  return n && n !== '.' && n !== '..' ? n : 'upload';
};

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
        const text = /^text\//.test(u.content_type);
        if (!text && ctx.stdoutIsTerminal) throw new UsageError(`${printable(u.file_name)} is ${u.content_type} (${sizeOf(u.bytes)}), and standard output is a terminal: save it with -o <file>`);
        const res = await c.uploadContent(u.id);
        if (!res.body) return;
        // To a terminal, text with what could drive it escaped; to a pipe or a file, its bytes as they are.
        const tty = ctx.stdoutIsTerminal;
        const decoder = new TextDecoder();
        for await (const b of Readable.fromWeb(res.body as never) as AsyncIterable<Buffer>) ctx.write(tty ? new TextEncoder().encode(terminalSafe(decoder.decode(b, { stream: true }))) : b);
        if (tty) ctx.write(new TextEncoder().encode(terminalSafe(decoder.decode())));
        return;
      }
      const out = a.output ?? safeName(u.file_name);
      const path = resolve(ctx.cwd, out);
      // A name of the service's choosing never replaces a file here; one given with -o may, but never through a link.
      let linked = false;
      try { linked = lstatSync(path).isSymbolicLink(); } catch { /* not there */ }
      if (linked) throw new UsageError(`${printable(out)} is a link: save it elsewhere with -o <file>`);
      let bytes: number;
      try { bytes = await saveUpload(c, u.id, path, a.output === undefined ? 'wx' : 'w'); } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === 'EEXIST') throw new UsageError(`${printable(out)} is here already: save it elsewhere with -o <file>`);
        throw e;
      }
      ctx.print({ upload: u.id, file: path, bytes }, () => `Saved ${printable(u.file_name)} (${sizeOf(bytes)}) to ${out}.`);
    } finally { await c.close(); }
    return;
  }

  if (a.to === undefined) throw new UsageError(`konnect upload ${printable(rest.join(' '))}: say where to send ${rest.length === 1 ? 'it' : 'them'}, with --to '#channel' or --to @member`);
  let to: string;
  try { to = conversationOf(a.to); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); }
  // Every file found before anything is sent, so a wrong name sends nothing.
  for (const p of rest) localFile(ctx.cwd, p);
  const c = await ctx.open(ctx.team());
  try {
    const r = await sendFiles(c, ctx.cwd, { to, paths: rest, message: a.message, reply_to: a.reply });
    ctx.print(r, () => sentLines(r, a.to!));
  } finally { await c.close(); }
}
