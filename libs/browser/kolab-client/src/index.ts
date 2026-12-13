/**
 * Talking to Kolab from a browser. The root holds what needs no library: the typed calls, their
 * types, where each app finds the other, and signing in and out of Kolab's session cookie. The
 * rest is by subpath, so an app loads only what it uses:
 *
 * - `@konjir/kolab-client/mcp`: the MCP client (the MCP SDK, with zod, ~140 kB minified), the
 *   session over Kolab's cookie (kolabSession), and the live stream;
 * - `@konjir/kolab-client/query`: TanStack Query's cache, persisted to IndexedDB, and the queries.
 */
export {
  CONVERSATION_PAGE, KolabRefused, call, conversationPage, kolab, toMsg,
  type ConversationKind, type ConversationPage, type ConversationPageOf, type KolabApi, type Me, type Msg, type Page, type PageAt, type ToolCaller,
} from './api.ts';
export { kolabHere, kolabOrigin, konnectHere, konnectOrigin, toldOrigin } from './hosts.ts';
export { SignedOut, present, sessionFetch, signInHref, signOut, type Fetch } from './session.ts';
