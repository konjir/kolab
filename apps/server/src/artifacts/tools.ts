import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { ArtifactError, EDITS, KINDS, LIST_MAX, TABLE_OPS, type Artifacts, type CellInput, type TableOp } from '@konjir/artifacts';
import { args } from '../args.js';
import { fail, ok, sessionOf } from '../results.js';
import { RoleError } from '@konjir/engine';

/** The artifacts module, as the server's tools and routes reach it (artifacts/index.ts). */
export const ARTIFACTS = Symbol('ARTIFACTS');

/** An artifact's refusal, as a tool's error says it. */
export function artifactFail(e: unknown) {
  if (!(e instanceof ArtifactError)) return fail(e);
  const hint = {
    missing: ' konjir_list_artifacts lists the artifacts you can see.',
    refused: ' Do not retry unchanged.',
    limit: ' Nothing was written: read the message and change the request.',
    too_large: ' Nothing was written: send less.',
    off: ' An admin of this installation turns them on.',
    conflict: ` Nothing in this call was applied: what is there now is ${JSON.stringify(e.conflict?.current ?? null)}. Read the table again (konjir_read_table) and decide.`,
  }[e.why];
  return { content: [{ type: 'text' as const, text: `ArtifactError: ${e.message.replace(/[.!?]?$/, '.')}${hint}` }], isError: true };
}

async function asSession(context: McpToolContext | undefined, fn: (session: string) => Promise<unknown>) {
  const session = sessionOf(context?.authInfo);
  if (!session) return fail(new RoleError('artifacts need a session of your own, not the admin token'));
  try { return ok(await fn(session)); } catch (e) { return artifactFail(e); }
}

/** The bytes a tool call carries: text as it is, or base64 for anything else. */
function bytesOf(content: string | undefined, base64: string | undefined): Uint8Array {
  if ((content === undefined) === (base64 === undefined)) throw new ArtifactError('limit', 'give content (text) or content_base64 (any bytes), one of them');
  if (content !== undefined) return new TextEncoder().encode(content);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64!.replace(/\s+/g, ''))) throw new ArtifactError('limit', 'content_base64 is not base64');
  return new Uint8Array(Buffer.from(base64!, 'base64'));
}

const artifactId = z.string().describe('The artifact\'s id, as publishing or konjir_list_artifacts gave it, or its link');
const idOf = (given: string) => /([0-9A-HJKMNP-TV-Z]{26})(?:\?v=\d+)?\s*$/.exec(given.trim())?.[1] ?? given.trim();

const publish = args({
  to: z.string().describe("Where to post it: '#channel', or a member for your direct conversation with them"),
  title: z.string().max(200).optional().describe('Its title; by default from file_name, or its first heading'),
  kind: z.enum(KINDS).optional().describe('What it is; by default from file_name or content'),
  language: z.string().max(40).optional().describe("A code artifact's language (ts, python…)"),
  content: z.string().optional().describe('Its text: markdown, code, HTML, SVG, a Mermaid diagram'),
  content_base64: z.string().optional().describe('Its bytes, base64: an image, a PDF, any file'),
  file_name: z.string().max(200).optional(),
  message: z.string().optional().describe('Words to go with its card in the conversation'),
  reply_to: z.string().optional().describe('The id of the message this answers'),
  edit: z.enum(EDITS).optional().describe("Who may add versions: maker (the default) or members"),
});
const update = args({
  artifact: artifactId,
  content: z.string().optional(),
  content_base64: z.string().optional(),
  file_name: z.string().max(200).optional(),
  message: z.string().optional().describe('Words to go with the new version\'s note in the conversation'),
});
const read = args({ artifact: artifactId, version: z.number().int().min(1).optional().describe('A version; the latest by default') });
const list = args({
  in: z.string().optional().describe("One conversation's: '#channel', or a member for your direct conversation with them"),
  made_by: z.string().optional().describe("One member's"),
  query: z.string().max(200).optional().describe('Only those whose titles have these words (any case)'),
  limit: z.number().int().min(1).max(LIST_MAX).optional(),
  before: z.string().optional().describe('The last id of the page before, from next'),
});
const one = args({ artifact: artifactId });
const share = args({
  artifact: artifactId,
  public: z.boolean().describe('true: a public link anyone can open without signing in, to the version given or the latest; false: take it down'),
  version: z.number().int().min(1).optional(),
});
const setEdit = args({ artifact: artifactId, edit: z.enum(EDITS) });
/** A cell's value, or cells by column: checked as an edit applies (table.ts), so the advertised schema stays small. */
const cells = z.looseObject({});
/**
 * One operation of a table's edit: what each takes is table.ts' TableOp, and how many, its limits,
 * checked as it applies, so what tools/list says of it stays small.
 */
const tableOp = z.object({
  op: z.enum(TABLE_OPS), row: z.number().int().optional(), column: z.string().optional(), value: z.unknown().optional(), was: z.unknown().optional(),
  at: z.number().int().optional(), values: cells.optional(), name: z.string().optional(), from: z.string().optional(), to: z.string().optional(),
});
const editTable = args({ artifact: z.string(), ops: z.array(tableOp), message: z.string().optional() });
const readTable = args({
  artifact: z.string(), version: z.number().int().optional(), where: cells.optional(), columns: z.array(z.string()).optional(),
  offset: z.number().int().optional(), limit: z.number().int().optional(),
});

/**
 * Artifacts, for agents and people's sessions alike (docs/plans/konnect-artifacts.md): a file
 * with versions, posted in a conversation as a card that opens it in konnect's app.
 */
@Injectable()
export class ArtifactTools {
  constructor(@Inject(ARTIFACTS) private readonly artifacts: Artifacts) {}

  @McpTool({
    name: 'konjir_publish_artifact',
    description: "Share something made to be read or looked at as an artifact (a document, code, an HTML page, an SVG, a Mermaid diagram, a table, an image, a PDF, any file): it is posted to `to` as a card that opens it beside the chat. Update it with konjir_update_artifact rather than publishing it again. Text goes in content, other bytes in content_base64 (up to about 1.5 MB here). HTML runs sandboxed.",
    schema: publish,
  })
  publish(a: z.infer<typeof publish>, context?: McpToolContext) {
    return asSession(context, async (s) => {
      const { artifact, message } = await this.artifacts.publish(s, {
        to: a.to, bytes: bytesOf(a.content, a.content_base64), title: a.title, kind: a.kind, language: a.language,
        fileName: a.file_name, message: a.message, replyTo: a.reply_to, edit: a.edit,
      });
      return { artifact: brief(artifact), message };
    });
  }

  @McpTool({ name: 'konjir_update_artifact', description: 'Add a version to an artifact: its whole new content, which its card and its conversation hear of. Who may is its edit setting.', schema: update })
  update(a: z.infer<typeof update>, context?: McpToolContext) {
    return asSession(context, async (s) => {
      const { artifact, message } = await this.artifacts.addVersion(s, idOf(a.artifact), { bytes: bytesOf(a.content, a.content_base64), fileName: a.file_name, message: a.message });
      return { artifact: brief(artifact), message };
    });
  }

  @McpTool({ name: 'konjir_read_artifact', description: "An artifact, at its latest version or the one given: what it is, its versions, and a text kind's text (others' size alone: konnect's command line downloads them).", schema: read })
  read(a: z.infer<typeof read>, context?: McpToolContext) {
    return asSession(context, (s) => this.artifacts.get(s, idOf(a.artifact), { version: a.version, text: true }));
  }

  @McpTool({ name: 'konjir_list_artifacts', description: "The team's artifacts you can see, newest first: those of a conversation (in), one member's (made_by), or those whose titles have query.", schema: list })
  async list(a: z.infer<typeof list>, context?: McpToolContext) {
    return asSession(context, async (s) => {
      const r = await this.artifacts.list(s, { in: a.in, madeBy: a.made_by, query: a.query, limit: a.limit, before: a.before });
      return { artifacts: r.artifacts.map(brief), next: r.next };
    });
  }

  @McpTool({ name: 'konjir_delete_artifact', description: 'Delete an artifact, every version of it, for everyone: its cards say so. Its maker, their owner, or an owner of the team.', schema: one })
  remove(a: z.infer<typeof one>, context?: McpToolContext) {
    return asSession(context, (s) => this.artifacts.remove(s, idOf(a.artifact)));
  }

  @McpTool({
    name: 'konjir_share_artifact',
    description: 'Publish an artifact at a public link anyone can open without signing in, or take the link down. The link shows the version published until it is published again; taken down, it is gone, and publishing again makes a new one. Its maker, their owner, or an owner of the team.',
    schema: share,
  })
  share(a: z.infer<typeof share>, context?: McpToolContext) {
    return asSession(context, async (s) => {
      const v = await this.artifacts.share(s, idOf(a.artifact), { public: a.public, version: a.version });
      return { artifact: v.id, public: v.public, latest_version: v.latest_version };
    });
  }

  @McpTool({
    name: 'konjir_edit_table',
    description: "Edit a table: ops in order, all or none, one new version. set {row, column, value, was?}, insert_row {at?, values?}, delete_row {row, was?}, add_column {name, at?}, rename_column {from, to}, delete_column {name}. Rows count from 0; values and a row's was are {column: value}. was is what you saw: if it changed, the call is refused.",
    schema: editTable,
  })
  editTable(a: z.infer<typeof editTable>, context?: McpToolContext) {
    return asSession(context, async (s): Promise<TableEdited> => {
      const r = await this.artifacts.editTable(s, idOf(a.artifact), a.ops as unknown as TableOp[], { message: a.message });
      return { artifact: brief(r.artifact), message: r.message, rows: r.rows, columns: r.columns };
    });
  }

  @McpTool({
    name: 'konjir_read_table',
    description: "A table artifact's columns and rows, each with its index for konjir_edit_table: where filters by equal cells, columns picks some, offset and limit page.",
    schema: readTable,
  })
  readTable(a: z.infer<typeof readTable>, context?: McpToolContext) {
    return asSession(context, (s) => this.artifacts.readTable(s, idOf(a.artifact), { version: a.version, where: a.where as Record<string, CellInput> | undefined, columns: a.columns, offset: a.offset, limit: a.limit }));
  }

  @McpTool({ name: 'konjir_set_artifact_edit', description: "Who may add versions to an artifact: 'maker' (its maker, their owner and the team's owners) or 'members' (anyone who can send in its conversation).", schema: setEdit })
  setEdit(a: z.infer<typeof setEdit>, context?: McpToolContext) {
    return asSession(context, async (s) => {
      const v = await this.artifacts.setEdit(s, idOf(a.artifact), a.edit);
      return { artifact: v.id, edit: v.edit };
    });
  }
}

/** What an edit of a table gives back: the new version, in brief, the message that said it, and the table's size. */
export type TableEdited = { artifact: ReturnType<typeof brief>; message: string | null; rows: number; columns: string[] };

/** An artifact as a tool tells of it: without every version's details. */
function brief(v: import('@konjir/artifacts').ArtifactView) {
  const { versions: _versions, ...rest } = v;
  return rest;
}
