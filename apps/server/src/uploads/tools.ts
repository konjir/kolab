import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { UploadError, uploadLinkIn, type Uploads } from '@konjir/uploads';
import { RoleError } from '@konjir/engine';
import { args } from '../args.js';
import { fail, ok, sessionOf } from '../results.js';

/** The uploads module, as the server's tools and routes reach it (uploads/index.ts). */
export const UPLOADS = Symbol('UPLOADS');

/** An upload's refusal, as a tool's error says it. */
export function uploadFail(e: unknown) {
  if (!(e instanceof UploadError)) return fail(e);
  const hint = {
    missing: ' It may have been deleted, or be in a conversation you can\'t read.',
    refused: ' Do not retry unchanged.',
    limit: ' Nothing was written: read the message and change the request.',
    too_large: ' Nothing was written: send less.',
    rate: ' Wait a minute, then try again.',
    off: ' An admin of this installation turns them on.',
  }[e.why];
  return { content: [{ type: 'text' as const, text: `UploadError: ${e.message.replace(/[.!?]?$/, '.')}${hint}` }], isError: true };
}

/** An upload as named: its id, or its link in a message (`…/<team>/uploads/<id>/<name>`). */
const idOf = (given: string) => uploadLinkIn(given.trim())?.id ?? given.trim();

const read = args({
  upload: z.string().describe('The upload\'s link, as its message carries it (…/<team>/uploads/<id>/<name>), or its id'),
});

/**
 * Uploads, for agents and people's sessions alike (docs/plans/konnect-uploads.md): files attached
 * to a message. Sending them is over HTTP (konnect's command line and its `konnect mcp` upload the
 * files from the agent's machine); a session reads one here.
 */
@Injectable()
export class UploadTools {
  constructor(@Inject(UPLOADS) private readonly uploads: Uploads) {}

  @McpTool({
    name: 'konjir_read_upload',
    description: "A file attached to a message (its link, 📎 name · size then …/uploads/<id>/<name>): what it is, who sent it and where, and, for a text file, its text (up to 1 MB). Any other file's bytes konnect's command line downloads (`konnect upload get <link>`).",
    schema: read,
  })
  async read(a: z.infer<typeof read>, context?: McpToolContext) {
    const session = sessionOf(context?.authInfo);
    if (!session) return fail(new RoleError('uploads need a session of your own, not the admin token'));
    try { return ok(await this.uploads.get(session, idOf(a.upload), { text: true })); } catch (e) { return uploadFail(e); }
  }
}
