/**
 * Talking to Kolab from a browser. The root holds what needs no library: the typed calls, their
 * types, where each app finds the other, and signing in and out of Kolab's session cookie. The
 * rest is by subpath, so an app loads only what it uses:
 *
 * - `@konjir/kolab-client/mcp`: the /mcp client (a few kB over fetch, no MCP SDK), the
 *   session over Kolab's cookie (kolabSession), and the live stream;
 * - `@konjir/kolab-client/query`: TanStack Query's cache, persisted to IndexedDB, and the queries.
 */
export {
  CONVERSATION_PAGE, KolabRefused, call, conversationPage, kolab, toMsg,
  type AnswerChannelItem, type AnswerMessage, type Answers, type ConversationKind, type ConversationPage, type ConversationPageOf, type KolabApi, type Me, type Msg, type Page, type PageAt, type SearchPage, type ToolCaller,
} from './api.ts';
export { kolabHere, kolabOrigin, konnectHere, konnectOrigin, toldOrigin } from './hosts.ts';
export { SignedOut, present, sessionFetch, signInHref, signOut, type Fetch } from './session.ts';
