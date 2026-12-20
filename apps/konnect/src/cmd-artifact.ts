/**
 * konnect artifact: the team's files with versions, each posted in a conversation as a card that
 * opens beside the chat in konnect's app (docs/plans/konnect-artifacts.md).
 *
 *   konnect artifact publish <file> --to '#ch'|@member [--title …] [--kind …] [-m …] [--edit members]
 *   konnect artifact update <id> <file> [-m …]
 *   konnect artifact get <id> [--version n] [-o file]
 *   konnect artifact list [--in '#ch'|@member] [--made-by member] [-n count]
 *   konnect artifact open <id>
 *   konnect artifact link <id> [--version n] | unlink <id>
 *   konnect artifact delete <id>
 *
 * Bytes go over the installation's artifact routes (HTTP), not MCP, so a file up to its limit
 * (25 MB unless an admin says otherwise) is sent as it is, never as base64 in a tool's arguments.
 * Wherever an id is taken, so is the artifact's link (https://…/<team>/artifacts/<id>?v=2): the
 * id, its version and its team are read from it.
 */
import { execFile } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { browserCommand } from '@konjir/login';
import { targetOf } from './chat.js';
import type { ArtifactView, TeamClient } from './client.js';
import type { Ctx } from './context.js';
import { UsageError } from './errors.js';
import { helpFor } from './help.js';
import { printable, storedName } from './names.js';

/** The kinds an artifact may be, as the service names them (KINDS in @konjir/artifacts). */
export const ARTIFACT_KINDS = ['markdown', 'code', 'html', 'svg', 'mermaid', 'table', 'image', 'pdf', 'file'] as const;
/** The kinds kept as text: shown as they are, never refused as bytes. */
const TEXT_KINDS = ['markdown', 'code', 'html', 'svg', 'mermaid', 'table'];

/** A table's rows as konjir_read_table gives them. */
export interface TableRead {
  title: string; version: number; latest_version: number; columns: string[];
  rows: { row: number; values: Record<string, string> }[]; total: number; matched: number; offset: number;
}

/** A table's rows to read: what they are of, then each row's index and its cells, tab-separated under the columns' names. */
export function tableLines(t: TableRead): string {
  const cell = (v: string) => printable(v).replace(/[\t\r\n]+/g, ' ');
  const head = `${printable(t.title)} v${t.version}${t.version < t.latest_version ? ` of ${t.latest_version}` : ''}: ${t.rows.length ? `rows ${t.offset + 1} to ${t.offset + t.rows.length} of ` : 'none of '}${t.matched}${t.matched === t.total ? '' : ` matching (of ${t.total})`}`;
  if (!t.rows.length) return head;
  return [head, ['row', ...t.columns.map(cell)].join('\t'), ...t.rows.map((r) => [String(r.row), ...t.columns.map((c) => cell(r.values[c] ?? ''))].join('\t'))].join('\n');
}
const VERBS = ['publish', 'update', 'get', 'list', 'open', 'link', 'unlink', 'delete'];

/** An artifact as it may be named: its id, and, from its link, a version and the team it is in. */
export interface ArtifactRef { id: string; version?: number; team?: string }

/** A ULID, as artifact ids are: 26 of Crockford's base-32 digits. */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/i;

/**
 * An artifact's id, or its link in konnect's app (`https://host/<team>/artifacts/<id>?v=2`) read for
 * the id, its version and its team. Anything else is a wrong command line, said with what to give.
 */
export function artifactRef(given: string): ArtifactRef {
  const g = given.trim();
  if (ULID.test(g)) return { id: g.toUpperCase() };
  let u: URL | undefined;
  try { u = /^https?:\/\//i.test(g) ? new URL(g) : undefined; } catch { /* not a link */ }
  const parts = u?.pathname.split('/').filter(Boolean) ?? [];
  const at = parts.indexOf('artifacts');
  const id = at >= 0 ? parts[at + 1] : undefined;
  if (!u || !id || !ULID.test(id)) throw new UsageError(`${printable(given)} isn't an artifact: give its id (26 letters and digits, as konnect artifact list shows) or its link`);
  const v = u.searchParams.get('v');
  const version = v !== null && /^[1-9]\d*$/.test(v) ? Number(v) : undefined;
  const team = at === 1 ? decodeURIComponent(parts[0]) : undefined;
  return { id: id.toUpperCase(), ...(version ? { version } : {}), ...(team ? { team } : {}) };
}

/** Where an artifact goes or is listed from: `#channel`, or a member (`@ann`, `@ann/reviewer`) as the service names them. */
export function conversationOf(word: string): string {
  const t = targetOf(word, (w) => `give @${w.replace(/^[@#]/, '')} for a member, or '#${w.replace(/^[@#]/, '')}' for a channel`);
  return t.kind === 'channel' ? `#${t.channel}` : t.to;
}

/** A size as a person reads it. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024) return `${bytes} byte${bytes === 1 ? '' : 's'}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** What an artifact is, in a few words: `markdown, v2, 1.2 KB`. */
const about = (a: ArtifactView) => `${a.kind}${a.language && a.kind === 'code' ? ` (${a.language})` : ''}, v${a.version.n}${a.version.n !== a.latest_version ? ` of ${a.latest_version}` : ''}, ${sizeOf(a.version.bytes)}`;

/** One line for an artifact just published or updated. */
export function postedLine(a: ArtifactView, verb: 'Published' | 'Updated'): string {
  return `${verb} ${printable(a.title)} (${about(a)}) ${verb === 'Published' ? 'to' : 'in'} ${a.conversation}, id ${a.id}:\n  ${a.link}`;
}

/** The artifacts as lines: id, kind, latest version, where, who made it and when, and its title. */
export function artifactLines(list: ArtifactView[]): string {
  const rows = list.map((a) => [a.id, a.kind, `v${a.latest_version}`, a.conversation, `@${a.made_by}`, a.made_at.slice(0, 10), `${printable(a.title).replace(/\n/g, ' ')}${a.public ? ' (public)' : ''}`]);
  const widths = rows.reduce((w, r) => r.map((c, i) => Math.max(w[i] ?? 0, c.length)), [] as number[]);
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]))).join('   ')).join('\n');
}

/** An artifact, at a version, as lines: what it is, where, its versions and its links. */
export function artifactDetail(a: ArtifactView): string {
  return [
    `${printable(a.title)} (${about(a)}), id ${a.id}`,
    `  in ${a.conversation}, made by @${a.made_by} ${a.made_at.slice(0, 16).replace('T', ' ')} UTC; ${a.edit === 'members' ? 'anyone who can send there' : 'its maker'} may add versions`,
    ...(a.versions && a.versions.length > 1 ? [`  versions: ${a.versions.map((v) => `v${v.n} by @${v.made_by} (${sizeOf(v.bytes)})`).join(', ')}`] : []),
    `  ${a.link}`,
    ...(a.public ? [`  public link, showing v${a.public.version}: ${a.public.url}`] : []),
  ].join('\n');
}

/** An artifact as a tool or --json tells of one just posted: without every version's details, or the older name the service adds beside its team. */
export function lean(a: ArtifactView): Record<string, unknown> {
  const { versions: _v, kolab: _k, ...rest } = a as ArtifactView & { kolab?: unknown };
  return rest;
}

/** A local file's bytes, refused plainly when it isn't one. */
export function readLocal(cwd: string, path: string): { bytes: Uint8Array; name: string } {
  const full = resolve(cwd, path);
  let st;
  try { st = statSync(full); } catch { throw new UsageError(`there is no file ${printable(path)}`); }
  if (!st.isFile()) throw new UsageError(`${printable(path)} isn't a file`);
  return { bytes: new Uint8Array(readFileSync(full)), name: basename(full) };
}

const one = (rest: string[], usage: string) => {
  if (rest.length !== 1) throw new UsageError(usage);
  return rest[0];
};

/** Opens `u` in the person's browser, best effort: the link is printed either way. */
function openInBrowser(ctx: Ctx, u: URL) {
  if (ctx.io.open) return ctx.io.open(u);
  const [cmd, args] = browserCommand(u);
  try { execFile(cmd, args, { windowsHide: true }, () => undefined).unref(); } catch { /* printed instead */ }
}

export async function artifact(ctx: Ctx, verb: string | undefined, rest: string[]) {
  if (verb === undefined) throw new UsageError(helpFor(['artifact']));
  if (!VERBS.includes(verb)) throw new UsageError(`konnect artifact has no ${printable(verb)}: it is publish, update, get, list, open, link, unlink or delete`);
  const a = ctx.args;

  if (verb === 'list') {
    if (rest.length) throw new UsageError(`konnect artifact list: unknown ${printable(rest.join(' '))}`);
    const opts = {
      ...(a.in !== undefined ? { in: conversationOrUsage(a.in) } : {}),
      ...(a.madeBy !== undefined ? { made_by: memberOrUsage(a.madeBy) } : {}),
      limit: a.limit ?? 50,
    };
    await withClient(ctx, undefined, async (c) => {
      const r = await c.artifacts(opts);
      ctx.print(r, () => {
        if (!r.artifacts.length) return `No artifacts${a.in !== undefined ? ` in ${printable(a.in)}` : ''}${a.madeBy !== undefined ? ` made by ${printable(a.madeBy)}` : ''} that you can see in team ${c.team}.`;
        return `${artifactLines(r.artifacts)}${r.next ? `\n(more: -n ${Math.min(opts.limit * 2, 200)} lists more at once)` : ''}`;
      });
    });
    return;
  }

  if (verb === 'publish') {
    const file = one(rest, 'konnect artifact publish <file> --to \'#channel\'|@member: name one file');
    if (a.to === undefined) throw new UsageError(`konnect artifact publish ${printable(file)}: say where to post it, with --to '#channel' or --to @member`);
    const to = conversationOrUsage(a.to);
    const { bytes, name } = readLocal(ctx.cwd, file);
    await withClient(ctx, undefined, async (c) => {
      const r = await c.publishArtifact(bytes, { to, file_name: name, title: a.title, kind: a.kind, language: a.language, message: a.message, reply_to: a.reply, edit: a.edit });
      ctx.print(r, () => postedLine(r.artifact, 'Published'));
    });
    return;
  }

  // Every other verb names one artifact first.
  const [given, ...more] = rest;
  if (given === undefined) throw new UsageError(`konnect artifact ${verb} <id>${verb === 'update' ? ' <file>' : ''}: name the artifact, by its id or its link`);
  const ref = artifactRef(given);

  if (verb === 'update') {
    const file = one(more, `konnect artifact update ${printable(given)} <file>: name one file, its new version`);
    const { bytes, name } = readLocal(ctx.cwd, file);
    await withClient(ctx, ref, async (c) => {
      const r = await c.addArtifactVersion(ref.id, bytes, { file_name: name, message: a.message });
      ctx.print(r, () => postedLine(r.artifact, 'Updated'));
    });
    return;
  }
  if (more.length) throw new UsageError(`konnect artifact ${verb}: unknown ${printable(more.join(' '))}`);
  const version = a.artifactVersion ?? ref.version;

  if (verb === 'get') {
    await withClient(ctx, ref, async (c) => {
      if (a.output !== undefined) {
        const v = await c.artifact(ref.id, { version });
        const { bytes } = await c.artifactContent(ref.id, v.version.n);
        if (a.output === '-') {
          if (!TEXT_KINDS.includes(v.kind) && ctx.stdoutIsTerminal) throw new UsageError(`${printable(v.title)} is ${v.kind === 'image' ? 'an image' : `a ${v.kind}`} (${sizeOf(bytes.length)}), and standard output is a terminal: save it with -o <file>`);
          ctx.write(bytes);
          return;
        }
        const path = resolve(ctx.cwd, a.output);
        writeFileSync(path, bytes);
        ctx.print({ artifact: v.id, version: v.version.n, file: path, bytes: bytes.length }, () => `Saved ${printable(v.title)} v${v.version.n} (${sizeOf(bytes.length)}) to ${a.output}.`);
        return;
      }
      const v = await c.artifact(ref.id, { version, text: true });
      if (ctx.json) { ctx.out(JSON.stringify(v, null, 2)); return; }
      if (v.text === undefined) {
        // Bytes that aren't text would garble the terminal, or whatever reads them as lines.
        throw new UsageError(`${printable(v.title)} is ${v.kind === 'image' ? 'an image' : `a ${v.kind}`} (${sizeOf(v.version.bytes)}), not text: save it with -o <file>, or -o - for its bytes on standard output`);
      }
      ctx.out(v.text.replace(/\n$/, ''));
    });
    return;
  }

  if (verb === 'open') {
    await withClient(ctx, ref, async (c) => {
      const v = await c.artifact(ref.id, { version });
      ctx.print({ artifact: v.id, link: v.link }, () => `Opening ${printable(v.title)} in your browser:\n  ${v.link}`);
      await openInBrowser(ctx, new URL(v.link));
    });
    return;
  }

  if (verb === 'link' || verb === 'unlink') {
    if (verb === 'unlink' && a.artifactVersion !== undefined) throw new UsageError('konnect artifact unlink takes no --version: it takes the link down, whichever version it shows');
    await withClient(ctx, ref, async (c) => {
      const v = await c.shareArtifact(ref.id, verb === 'link', verb === 'link' ? version : undefined);
      ctx.print({ artifact: v.id, public: v.public, latest_version: v.latest_version }, () => (v.public
        ? `${printable(v.title)} v${v.public.version} is public: anyone with this link can open it without signing in, and it shows v${v.public.version} until you link it again.\n  ${v.public.url}${v.public.version < v.latest_version ? `\n(it has v${v.latest_version} now: konnect artifact link ${v.id} shows that one)` : ''}`
        : `${printable(v.title)} has no public link now: the one it had no longer opens.`));
    });
    return;
  }

  // delete
  await withClient(ctx, ref, async (c) => {
    const r = await c.deleteArtifact(ref.id);
    ctx.print(r, () => `Deleted ${printable(r.title)}, every version of it, for everyone.`);
  });
}

/**
 * A session in the team the command works in: the one a link names, unless --team or KONNECT_TEAM
 * names another, which is a slip worth saying rather than a 404.
 */
async function withClient(ctx: Ctx, ref: ArtifactRef | undefined, fn: (c: TeamClient) => Promise<void>) {
  const named = ctx.args.team ?? ctx.env.KONNECT_TEAM;
  if (ref?.team && named !== undefined && named !== ref.team) throw new UsageError(`that link is to an artifact in team ${printable(ref.team)}, and this command works in team ${printable(named)}: leave out --team (and KONNECT_TEAM), or give the artifact's id`);
  const c = await ctx.open(ref?.team ?? ctx.team());
  try { await fn(c); } finally { await c.close(); }
}

const conversationOrUsage = (w: string) => { try { return conversationOf(w); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); } };
const memberOrUsage = (w: string) => { try { return storedName(w); } catch (e) { throw new UsageError(String((e as Error)?.message ?? e)); } };
