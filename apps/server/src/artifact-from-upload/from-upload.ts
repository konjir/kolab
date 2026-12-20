import { ArtifactError, detect, isText, looksLike, type ArtifactKind, type Artifacts, type ArtifactView } from '@konjir/artifacts';
import { uploadLinkIn, type Uploads } from '@konjir/uploads';
import { sizeOf } from '@konjir/uploads';

/** An upload as named: its id, or its link in a message (`…/<team>/uploads/<id>/<name>`). */
export const uploadIdOf = (given: string) => uploadLinkIn(String(given ?? '').trim())?.id ?? String(given ?? '').trim();

/**
 * The kind an upload becomes (docs/plans/konnect-references.md, "Make an artifact from a file"),
 * by its name and content type as publishing reads them: markdown, code (with its language),
 * images and PDFs as those kinds, HTML and SVG as html and svg, anything else a file. Bytes that
 * aren't what their kind needs (text that isn't UTF-8, an image that isn't one) are a file.
 */
export function kindForUpload(u: { file_name: string; content_type: string }, bytes: Uint8Array): { kind: ArtifactKind; language: string | null } {
  let found: { kind: ArtifactKind; language: string | null };
  try { found = detect({ fileName: u.file_name, contentType: u.content_type === 'application/octet-stream' ? null : u.content_type }); } catch { return { kind: 'file', language: null }; }
  if (isText(found.kind)) {
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return { kind: 'file', language: null }; }
  }
  if (!looksLike(found.kind, bytes)) return { kind: 'file', language: null };
  return found;
}

/**
 * Makes an artifact of an upload: its bytes copied into a new artifact, version 1, made by the
 * caller, in the upload's conversation, its card posted there as publishing posts one (in reply to
 * the upload's message). The upload stays as it was. The caller must be able to read the upload
 * and send in its conversation; artifacts' limits hold (artifacts.max_version_bytes, the team's
 * quota), and its line in the audit log names the upload.
 */
export async function artifactFromUpload(artifacts: Artifacts, uploads: Uploads, token: string, o: { upload: string; title?: string | null }): Promise<{ artifact: ArtifactView; message: string | null }> {
  const src = await uploads.forCopy(token, uploadIdOf(o.upload));
  const u = src.upload;
  if (!src.to) throw new ArtifactError('refused', `you can't send in ${u.conversation}, so you can't make an artifact there`);
  const max = await artifacts.maxVersionBytes();
  if (u.bytes > max) throw new ArtifactError('too_large', `a version of an artifact is at most ${sizeOf(max)} on this installation, and ${u.file_name} is ${sizeOf(u.bytes)}`);
  const bytes = await src.read();
  const { kind, language } = kindForUpload(u, bytes);
  const input = {
    to: src.to, bytes, kind, language, fileName: u.file_name, contentType: u.content_type,
    title: typeof o.title === 'string' && o.title.trim() ? o.title : undefined, from: { upload: u.id },
  };
  try {
    return await artifacts.publish(token, { ...input, ...(u.message_id ? { replyTo: u.message_id } : {}) });
  } catch (e) {
    // The upload's message may be gone (its sender's account deleted): then its card is posted
    // without the reply. Only then: any other failure may have come after the card was posted.
    if (!u.message_id || !replyMissing(e)) throw e;
    return artifacts.publish(token, input);
  }
}

/** Whether sending failed because the message it replies to isn't there (the engine's LimitError for reply_to). */
export const replyMissing = (e: unknown) => e instanceof Error && !(e instanceof ArtifactError) && /\breply_to names no message\b/.test(e.message);
