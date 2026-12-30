/**
 * Talking to konnect from a browser. The root holds what needs no library: the typed calls, their
 * types, where each app finds the other, and signing in and out of konnect's session cookie. The
 * rest is by subpath, so an app loads only what it uses:
 *
 * - `@konjir/konnect-client/mcp`: the /mcp client (a few kB over fetch, no MCP SDK), the
 *   session over konnect's cookie (konnectSession), and the live stream;
 * - `@konjir/konnect-client/query`: TanStack Query's cache, persisted to IndexedDB, and the queries.
 */
export {
  ACTIVITY_CONTEXT, ACTIVITY_PAGE, AccountDeletionBlocked, CONVERSATION_PAGE, KonnectRefused, call, conversationPage, konnectApi, toMsg,
  type AnswerChannelItem, type AnswerMessage, type ConfigTarget, type Invited, type ProfileChanges, type Answers, type ConversationKind, type ConversationPage, type ConversationPageOf, type KonnectApi, type Me, type Msg, type Page, type PageAt, type SearchPage, type ToolCaller,
} from './api.ts';
export { SignedOut, askedTwice, present, sessionFetch, signInHref, signOut, type Fetch } from './session.ts';
