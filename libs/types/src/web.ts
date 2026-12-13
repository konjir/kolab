/**
 * The web sign-in's API: what the server's /api/session controller accepts and returns.
 */
import type { Access, ActorKind } from './index.js';

/** Who is signed in: the session's actor, its team and its access there. */
export interface WebMe {
  actor: string; name: string; kind: ActorKind; owner: string | null;
  team: string; access: Access;
  /** Present, and true, only for a Konjir admin (W2.22, D69), who runs admin verbs from the CLI or MCP, signed in as themselves. */
  konjirAdmin?: true;
}

export interface WebSignIn { token: string }
/** An error the API returns: an HTTP status with this body. */
export interface WebError { error: string; message: string }
