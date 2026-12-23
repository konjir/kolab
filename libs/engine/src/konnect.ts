import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { resolve as resolvePath } from 'node:path';
import { decodeTime, monotonicFactory, ulid } from 'ulid';
import { checkMigrations, migrate, openDb, type DatabasePassword, type Db, type Listening, type OnStatement } from '@konjir/db';
import { Settings } from './settings.js';
import { LIVE_SESSION, Requests, findSession, type FoundSession } from './request.js';
import { log, maskTokens } from '@konjir/log';
import { checkText, keyOf, LimitError, pageBothWays, pageOf, pageSize, scoped, windowOf, type AroundOpts, type PageOpts, type ReadToward } from './page.js';
import {
  ACCESS_LEVELS, ADMIN_DOER, MAX_MESSAGES_PER_HOUR, MAX_ORG_MESSAGES_PER_HOUR, MESSAGES_AT_ONCE, MAX_SEARCH_QUERY, MAX_SEARCHES_PER_MINUTE, SEARCH_EXCERPT_CHARS, SEARCH_SCAN_CAP, SEARCH_SPLIT_ACTORS,
  SEARCH_PAGE_DEFAULT, SEARCH_PAGE_MAX, ACTIVITY_PAGE_DEFAULT, ACTIVITY_PAGE_MAX, ACTIVITY_CONTEXT_MAX, ACTIVITY_MARKED_MAX, CHANNEL_NAME, GENERAL_CHANNEL, MAX_MENTIONS, groupIncludes, groupMentionOf, groupMentionsIn, type GroupMention, DEFAULT_AGENT_REPLY_CAP, MAX_AGENT_REPLY_CAP, MAX_CHANNELS, UNREAD_COUNT_CEILING, LEASE_NAME, MIN_LEASE_SECONDS,
  MAX_LEASE_SECONDS, DEFAULT_LEASE_SECONDS, MAX_LEASE_NOTE, MAX_LEASES_PER_MEMBER, MAX_LEASES, HOST_NAME, HOST_INSTANCE, HOST_PUBLIC_KEY, HOST_AGENT, MAX_HOST_AGENTS, MAX_HOST_FOLDER,
  HOST_FRESH_SECONDS, HOST_REQUEST_SECONDS, HOST_REQUEST_KEPT_SECONDS, MAX_HOSTS_PER_PERSON, MAX_HOST_REQUESTS_WAITING, HOST_REQUESTS_AT_ONCE, MAX_HOST_BODY, MAX_HOST_RESULT, HOST_FORGOTTEN_DAYS,
  HOST_REQUEST_KINDS, HOST_TAKEN_SECONDS, MAX_HOST_ASKS_PER_HOUR, HOST_CLEANUP_OTHERS, PROFILE_NAME, NOTE_NAME, MAX_PROFILES, MAX_PROFILE_INSTRUCTIONS, MAX_TEAM_GUIDANCE, MAX_PROFILE_PURPOSE, MAX_PROFILE_LIST, ACT_FOR,
  type ActFor, PERMISSION_LEVELS, type PermissionLevel, PROFILE_FIELDS, McpProblem, checkMcp, checkMcpServer, checkModels, type ProfileMcp, type ProfileModels, MAX_NOTE_TEXT, MAX_NOTE_SUMMARY,
  MAX_NOTES_PER_SCOPE, MAX_CONFIG_VERSIONS, MAX_CONFIG_WRITES_PER_HOUR, MAX_CONFIG_AGENT_WRITES_PER_HOUR, MAX_OPEN_QUESTIONS, MAX_QUESTIONS_PER_HOUR, MAX_QUESTIONS_PER_AGENT_HOUR,
  MAX_QUESTION_PUSHES_PER_HOUR, MAX_QUESTION_SEALED, QUESTION_KEPT_S, QUESTION_REF, SEALED_TEXT, CONFIG_OWN_VERSIONS_KEPT, MAX_SCHEDULES, MAX_SCHEDULE_WORDS, MIN_SCHEDULE_EVERY_S, SCHEDULE_EVERY,
  MAX_SCHEDULE_CRON, MAX_SCHEDULE_EVERY_S, CONFIG_REMOVED_KEPT_DAYS, CONFIG_CHANGES_AT_ONCE, type AgentProfile, type AgentProfileLine, ProfileSchedule, type AgentNote, type AgentQuestion,
  AgentQuestionAnswer, AgentNoteLine, type AgentConfig, type ConfigVersion, type Host, type HostRequest, type HostRequestKind, type HostRequestState, RATE_WINDOW_MS, MAX_TEAM_TITLE, MAX_NAME,
  MAX_MESSAGE_TEXT, isInboxEvent, isSessionEnded, ORG_ROLES, textLength, VISIBILITIES, type OutboxKind, type OutboxState, type Access, type AccessHolder, type AccessLevel,
  type AccessSource, type TeamAccessView, type InviteLevel, INVITATION_LEVEL, type InvitationView, type PendingInvitation, type OwnSession, type Actor, type ActorKind,
  type Archivable, type ArchiveTarget, type TeamRow, type OrgRole, type Visibility, type KonnectEvent, type AuditAction, type AuditEvent, type Doer, type Member, type Message,
  type Conversation, type AgentActivityItem, type AgentStatus, AGENT_SUMMARY_CHARS, AGENT_NOTIFY_LEVELS, DEFAULT_AGENT_NOTIFY, MAX_AGENT_STATE_NOTE, AGENT_STUCK_PUSH_EVERY_S, type AgentNotifyLevel,
  type Channel, type PushDevice, type NotificationPrefs, type PushNotification, type PushData, type SentMessage, type NotificationLevel, type PushPlatform, PUSH_PLATFORMS, NOTIFICATION_LEVELS,
  DEFAULT_NOTIFICATION_LEVEL, EXPO_PUSH_TOKEN, MAX_PUSH_DEVICES, PUSH_PREVIEW_CHARS, PUSH_BATCH, type ChannelMessage, type Lease, type UnreadChannel,
} from '@konjir/types';
import type { AccountDeleted, AccountDeletionBlocker, ActivityRow, ChannelDeletion, ChannelNameCheck, ClearMark, DeletedChannel, MyTeam, MyTeams, SearchExcerpt, SearchResult, TeamSwitched } from '@konjir/types';
import { CHANNEL_RESTORE_DAYS, type TeamGuidance } from '@konjir/types';
import { KONNECT_ROOT_ADDRESSES, isTeamName } from '@konjir/types';

// ---------------------------------------------------------------------------
// Row types used only inside the engine (shared types are in @konjir/types)
// ---------------------------------------------------------------------------

export class RoleError extends Error { name = 'RoleError'; }
/**
 * About actors and their sessions: an actor that doesn't exist or already does, an invalid id,
 * an agent whose owner isn't a person, or an actor whose session is already open.
 */
export class ActorError extends Error { name = 'ActorError'; }
/**
 * A person who is archived signing in (signInWith): an ActorError, named as one, that
 * the sign-in pages answer with 403 and stop, rather than offer the person anything to try again.
 */
export class ArchivedSignInError extends ActorError {}
/** Someone with no account signed in, with no invitation waiting for them: konnect is by invitation. */
export class SignUpClosedError extends ActorError {}

/**
 * Access refused: a session whose actor can't do this in its team, an agent granted more than
 * its owner holds, or something named in another team than the session's.
 */
export class AccessError extends Error { name = 'AccessError'; }
/** About accounts, teams, teams and grants: one that doesn't exist or already does, or an invalid name. */
export class TenancyError extends Error { name = 'TenancyError'; }

/**
 * An OAuth request refused (D55), with the error code RFC 6749 gives it (`invalid_grant`,
 * `invalid_request`, `access_denied`, `invalid_redirect_uri`, …), which the authorization server
 * answers with.
 */
export class OAuthGrantError extends Error {
  name = 'OAuthGrantError';
  constructor(readonly code: string, message: string) { super(message); }
}

/** A client registered with konnect's authorization server (RFC 7591): public, with no secret. */
export interface OAuthClient { id: string; name: string; redirectUris: string[] }

/** An authorization waiting for its person to sign in, or to consent. */
export interface PendingAuthorization {
  clientId: string; redirectUri: string; clientState: string | null; scope: string | null; provider: string;
  /** The person, once the identity provider has said who signed in. */
  person: string | null;
  /** Which of several sign-ins this is, as the client said (`konjir connect`'s "agent N of M"): display only, never part of the scope. */
  step: { n: number; of: number } | null;
}

/**
 * What a person consents to: who the client acts as, in which team (or a new one of theirs, or the
 * one an invitation waiting for them names, accepted: konnect's own web sign-in only).
 */
export interface ConsentChoice {
  as: { kind: 'self' } | { kind: 'agent'; agent: string } | { kind: 'new-agent'; label: string };
  team: string | { name: string; title: string } | { accept: string };
}

/** What the token endpoint hands a client: the secrets, shown once, and the session they reach. */
export interface OAuthTokens {
  accessToken: string; refreshToken: string; expiresIn: number; scope: string;
  /** The session's id, its key. */
  session: string; actor: string; team: string;
}

/** An identity provider's name, as the identity table holds it. */
const IDP_NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** A provider's id for a person: GitHub's is a number. */
const IDP_SUBJECT = /^[A-Za-z0-9._@|:-]{1,200}$/;
/** A PKCE S256 challenge (RFC 7636 §4.2): the base64url sha256 of the verifier. */
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/** A PKCE verifier (RFC 7636 §4.1). */
const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/**
 * The agent and team a sign-in's scope names together (`agent:<id> team:<name>`, or as published
 * konnect's `konjir connect` writes it, `agent:<id> kolab:<name> role:<role>`, whose role is
 * ignored): such a sign-in is locked to them (D97). Its consent page offers nothing else, and a
 * consent for it grants that agent, in that team, or nothing. A scope that names fewer only
 * preselects (D59); an older scope locks only as it did, with all three words. Never the web
 * interface's own sign-in, which is for people.
 */
export function scopeLock(scope: string | null | undefined, agentOf: (named: string) => string = (a) => a): { agent: string; team: string } | undefined {
  const words = (scope ?? '').split(/\s+/);
  const word = (prefix: string) => words.find((w) => w.startsWith(prefix))?.slice(prefix.length);
  const agent = word('agent:');
  const team = word('team:') ?? (word('role:') ? word('kolab:') : undefined);
  return agent && team ? { agent: agentOf(agent), team } : undefined;
}

/**
 * The agent a sign-in's scope means by `agent:<named>` (API26): the person's agent of that name, or
 * else their agent `<person>-<named>`, so `konjir login --agent <label>` takes a label as team
 * connect does. A name that is neither stays as it is, and so names no agent of theirs.
 */
export function namedAgent(named: string, person: string, agents: readonly string[]): string {
  return agents.includes(named) || !agents.includes(`${person}-${named}`) ? named : `${person}-${named}`;
}

/** A sign-in's "N of M", as GET /oauth/authorize's `step` and `steps` give it: whole numbers 1 to 99, N no more than M; anything else, none. */
export function signInStep(step: unknown, steps: unknown): { n: number; of: number } | null {
  const num = (v: unknown) => (typeof v === 'string' && /^[1-9][0-9]?$/.test(v) ? Number(v) : undefined);
  const n = num(step), of = num(steps);
  return n !== undefined && of !== undefined && n <= of ? { n, of } : null;
}

/** The most agents one setup names (a person has at most `oauth.agentsPerPerson` live agents, with the new ones). */
export const SETUP_MAX_AGENTS = 10;

/** How many of a person's live agents a refusal at the cap names, least recently used first. */
export const LIVE_AGENTS_SHOWN = 20;

/** One agent a setup names: its label, which names it `<person>-<label>`. */
export interface SetupAgent { label: string }

/**
 * A setup's scope, as `konnect` asks for it (Lee's instruction of 2026-11-01):
 * `konjir team:<name> setup:<label> …`, one `setup:` word per agent; published konnect writes
 * `konjir kolab:<name> setup:<label>:<role> …`, whose roles are ignored. It names labels,
 * never agent ids: the CLI doesn't know who will sign in. Such a sign-in is a setup: one page,
 * locked to what it names, that makes the team if it is new and each agent that is, grants each
 * agent in the team, and lets the client have each agent's own sign-in issued (useSetup).
 * Undefined for a scope with no `setup:` word; `error` for one that names its team or agents badly,
 * or mixes a setup with a single sign-in's words.
 */
export function setupScope(scope: string | null | undefined): { team: string; agents: SetupAgent[] } | { error: string } | undefined {
  const words = (scope ?? '').split(/\s+/).filter(Boolean);
  const setups = words.filter((w) => w.startsWith('setup:'));
  if (!setups.length) return undefined;
  if (words.some((w) => /^(agent|as):/.test(w))) return { error: 'it mixes a setup with a single sign-in\'s agent or person' };
  const teams = words.filter((w) => w.startsWith('team:') || w.startsWith('kolab:')).map((w) => w.slice(w.indexOf(':') + 1));
  if (teams.length !== 1 || !isTeamName(teams[0])) return { error: 'it names no valid team, or more than one' };
  if (setups.length > SETUP_MAX_AGENTS) return { error: `it names ${setups.length} agents, and a setup names at most ${SETUP_MAX_AGENTS}` };
  const agents: SetupAgent[] = [];
  for (const w of setups) {
    // A role after the label (`setup:<label>:<role>`, as published konnect writes it) is ignored.
    const [, label, role, extra] = w.split(':');
    if (extra !== undefined || !/^[a-z0-9][a-z0-9-]{0,23}$/.test(label ?? '') || (role !== undefined && !/^[a-z]{1,24}$/.test(role))) return { error: `${w.slice(0, 60)} isn't setup:<label>` };
    if (agents.some((a) => a.label === label)) return { error: `it names the agent ${label} twice` };
    agents.push({ label });
  }
  return { team: teams[0], agents };
}

/**
 * A person's own sign-in whose scope leaves the team to the sign-in page (Lee's instruction of
 * 2026-11-16, konnect), one of two words:
 * - `konjir choose:kolab`: no team named. The page lists the invitations waiting for the account
 *   that signed in, to accept or decline, and the teams the person is a member of; the person
 *   picks one, and the sign-in works there.
 * - `konjir team:<name>`: one team named, made or switched to. Free, the page offers to make it,
 *   private and theirs, with no agent; theirs already, it signs them in there; anyone else's, it
 *   refuses, suggesting a free name, and never joins it. With `intent:join` beside it, it only signs
 *   in: a free name is refused as no such team, and nothing is made; with `intent:create`, it only
 *   makes: a taken name is refused with a free one suggested, even one the person is a member of.
 *   An intent only ever narrows what the sign-in may do (TeamIntent).
 * Either way the sign-in is the person's own, never an agent's, and only for
 * an app on the person's own device (onPersonsDevice: every redirect URI loopback, or every one
 * konnect's own app's). Undefined for a scope with neither word; `error` for one that names its
 * team badly or mixes them with another sign-in's words.
 */
/** The scope word of a sign-in that leaves its team to the page: choose:team, or choose:kolab, its older name, which published konnect sends. */
export const CHOOSE_SCOPES: readonly string[] = ['choose:team', 'choose:kolab'];

export function personScope(scope: string | null | undefined): { choose: true } | { team: string; intent?: TeamIntent } | { error: string } | undefined {
  const words = (scope ?? '').split(/\s+/).filter(Boolean);
  const choose = words.filter((w) => w.startsWith('choose:'));
  const teams = words.filter((w) => w.startsWith('team:'));
  const intents = words.filter((w) => w.startsWith('intent:'));
  if (!choose.length && !teams.length) return undefined;
  // `team:<name>` beside `agent:<id>` is an agent's sign-in, locked to both (scopeLock), not a person's.
  if (!choose.length && words.some((w) => w.startsWith('agent:'))) return undefined;
  if (words.some((w) => /^(agent|as|kolab|setup):/.test(w))) return { error: 'it mixes a sign-in that leaves the team to the page with another sign-in\'s agent, team or setup' };
  if (choose.length + teams.length !== 1) return { error: 'it names more than one choose: or team: word' };
  if (intents.length > 1) return { error: 'it names more than one intent: word' };
  if (choose.length) {
    if (intents.length) return { error: 'an intent: word goes only with team:<name>' };
    return CHOOSE_SCOPES.includes(choose[0]) ? { choose: true } : { error: `${choose[0].slice(0, 60)} isn't choose:team (or choose:kolab, its older name)` };
  }
  const name = teams[0].slice('team:'.length);
  if (!isTeamName(name) || name.length > 40) return { error: `"${name.slice(0, 60)}" isn't a team's name: up to 40 lowercase letters, digits and '-', starting with a letter or digit` };
  if (!intents.length) return { team: name };
  const intent = intents[0].slice('intent:'.length);
  if (!TEAM_INTENTS.includes(intent as TeamIntent)) return { error: `${intents[0].slice(0, 60)} isn't intent:join or intent:create` };
  return { team: name, intent: intent as TeamIntent };
}

/**
 * What a `team:<name>` sign-in asks for beside its name (personScope's `intent:` word): `join`, only
 * sign in to a team the person is a member of, never make one; `create`, only make a new one, never
 * sign in to one that exists. Without one, either, as the name decides. Each only narrows what the
 * sign-in may do, so a client that forges one gains nothing.
 */
export type TeamIntent = 'join' | 'create';
export const TEAM_INTENTS: readonly TeamIntent[] = ['join', 'create'];

/**
 * What a `team:<name>` sign-in (personScope) would do for its person, for its page and for the
 * consent that carries it out: `make` the team (free, and within makeOwnTeam's limits), sign in to
 * it as a `member`, or why it can't be allowed (`refused`), with a free name to try (`suggest`) when
 * the name is someone else's. `refusedForApp` is the refusal as the app is told it.
 */
export type TeamPlan =
  | { team: string; kind: 'make' }
  | { team: string; kind: 'member'; title: string; access: Access }
  | { team: string; kind: 'refused'; refused: string; refusedForApp: string; suggest?: string };

/** A GitHub username, as GitHub allows one: letters, digits and single hyphens, not at either end, at most 39. */
export const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** How an identity provider's account is looked up by username: undefined when there is none. Injected, so konnect itself never calls the provider. */
export type AccountLookup = (login: string) => Promise<{ subject: string; login: string; person: boolean } | undefined>;

/** Whether a redirect URI is on the person's own machine: http on 127.0.0.1 or [::1], any port, as team's own are. */
export function loopbackRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === '[::1]');
  } catch { return false; }
}

/**
 * konnect's own app's redirect URI in production (Lee's decision of 2026-11-21): an https link on
 * Konjir's own site that the app claims as a Universal Link on iOS and an App Link on Android, each
 * verified by the site (`/.well-known/apple-app-site-association`, `/.well-known/assetlinks.json`,
 * site/README.md), so only konnect's signed app receives a code sent there; without the app, the
 * site's page at that path says to open or install it, and never shows or uses the code. Matched as
 * a string, exactly: no other path, query, fragment, host or case.
 */
export const APP_REDIRECT_URI = 'https://www.konjir.com/konnect/app/oauth';

/**
 * konnect's preview build's redirect URI: the same as APP_REDIRECT_URI, on a path of its own, so a
 * phone with both builds installed hands each its own sign-in (Android verifies App Links per
 * package, and either app would otherwise catch the other's link). Matched as a string, exactly.
 */
export const APP_PREVIEW_REDIRECT_URI = 'https://www.konjir.com/konnect/app/preview/oauth';

/**
 * Where konnect's app runs in a browser (docs/plans/konnect-web.md): the same app, served as static
 * files from an origin of its own, which calls this server's /mcp from the page. The one browser
 * origin but konnect's own that /mcp answers (appWebOrigins).
 */
export const APP_WEB_ORIGIN = 'https://konnect.konjir.com';

/**
 * The redirect URI of konnect's app in a browser: a page of APP_WEB_ORIGIN, which only that
 * origin's own script reads. Matched as a string, exactly, as the phone's are.
 */
export const APP_WEB_REDIRECT_URI = `${APP_WEB_ORIGIN}/oauth`;

/** The app's https redirect URIs, production's and preview's on a phone and the browser's, each the app's on every server (appRedirect). */
export const APP_HTTPS_REDIRECT_URIS: readonly string[] = [APP_REDIRECT_URI, APP_PREVIEW_REDIRECT_URI, APP_WEB_REDIRECT_URI];

/**
 * Where a development build of konnect's app runs in a browser, on this machine: Expo's web
 * server's own port. Allowed only where the development schemes are (KONJIR_APP_DEV_SCHEMES=on:
 * local-konnect and tests, never production), since any program on the machine may listen there.
 */
export const APP_WEB_DEV_ORIGIN = 'http://localhost:8081';

/** The redirect URI of that development build. Matched as a string, exactly. */
export const APP_WEB_DEV_REDIRECT_URI = `${APP_WEB_DEV_ORIGIN}/oauth`;

/**
 * The browser origins of konnect's own app, which /mcp answers across origins, without
 * credentials: APP_WEB_ORIGIN, and with `devSchemes` APP_WEB_DEV_ORIGIN. Matched as strings.
 */
export function appWebOrigins(devSchemes: boolean): string[] {
  return devSchemes ? [APP_WEB_ORIGIN, APP_WEB_DEV_ORIGIN] : [APP_WEB_ORIGIN];
}

/**
 * The private-use URI schemes of konnect's development and preview builds (RFC 8252 §7.1), allowed
 * only on a server configured to (KONJIR_APP_DEV_SCHEMES=on: local-konnect and tests, never
 * production), since any app may claim a scheme. Named one by one: no other app's scheme is ever a
 * redirect URI, and no scheme is allowed for its shape. The production build's own scheme,
 * `com.konjir.konnect`, is no redirect URI at all: production signs in through APP_REDIRECT_URI.
 */
export const APP_DEV_SCHEMES = ['com.konjir.konnect.dev', 'com.konjir.konnect.preview'] as const;

/**
 * The one redirect URI each of those schemes may be, `<scheme>:/oauth` (RFC 8252 §7.1's form: a
 * single slash, no authority), as the app passes it to expo-auth-session's makeRedirectUri as
 * `native`. Matched as a string, exactly: no other path, no query, no fragment, no `//host`, and
 * not in another case.
 */
export const APP_DEV_REDIRECT_URIS: readonly string[] = APP_DEV_SCHEMES.map((s) => `${s}:/oauth`);

/**
 * Whether a redirect URI is konnect's own app's, on the person's own phone or computer: exactly
 * one of APP_HTTPS_REDIRECT_URIS (production's and preview's on a phone, and the browser's), or,
 * with `devSchemes` (the server's appRedirects.devSchemes), exactly one of APP_DEV_REDIRECT_URIS or
 * APP_WEB_DEV_REDIRECT_URI.
 */
export function appRedirect(uri: string, devSchemes: boolean): boolean {
  return typeof uri === 'string' && (APP_HTTPS_REDIRECT_URIS.includes(uri) || (devSchemes && (APP_DEV_REDIRECT_URIS.includes(uri) || uri === APP_WEB_DEV_REDIRECT_URI)));
}

/**
 * The push services a web push subscription's endpoint may be at (0067): Chrome's and Chromium's
 * (FCM), Firefox's (Mozilla's autopush), Safari's (Apple's) and Edge's (Windows Notification
 * Service). konnect posts to the endpoint it is given, so it takes none but theirs: never an address
 * on its own network.
 */
export const WEB_PUSH_HOSTS: readonly RegExp[] = [
  /^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

/**
 * A web push endpoint, checked (WEB_PUSH_HOSTS): https, at a known push service, on the default
 * port, at most 2000 characters. With `local` (push.localEndpoints, set for tests and the prototype's
 * mock push service alone), also http on this machine (127.0.0.1, localhost).
 */
export function webPushEndpoint(endpoint: unknown, local: boolean): string {
  const refuse = () => new LimitError(`endpoint is the subscription's endpoint at a browser's push service (${['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'].join(', ')}), as PushSubscription.endpoint gives it`);
  if (typeof endpoint !== 'string' || endpoint.length > 2000) throw refuse();
  let u: URL;
  try { u = new URL(endpoint); } catch { throw refuse(); }
  if (u.username || u.password || u.hash) throw refuse();
  if (u.protocol === 'https:' && !u.port && WEB_PUSH_HOSTS.some((h) => h.test(u.hostname))) return endpoint;
  if (local && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return endpoint;
  throw refuse();
}

/** Whether every one of a client's redirect URIs is konnect's own app's (appRedirect): the app's own client. */
export function appClient(redirectUris: readonly string[] | null | undefined, devSchemes: boolean): boolean {
  return !!redirectUris?.length && redirectUris.every((u) => appRedirect(u, devSchemes));
}

/**
 * Whether a client's redirect URIs are all on the person's own device, so a sign-in that signs the
 * person in on one button (personScope) may answer there: every one loopback, as konnect's CLI's
 * are, or every one konnect's own app's (appClient). A client mixing either with anything else, or
 * the two together, is not.
 */
export function onPersonsDevice(redirectUris: readonly string[], devSchemes: boolean): boolean {
  return redirectUris.length > 0 && (redirectUris.every(loopbackRedirect) || appClient(redirectUris, devSchemes));
}

/**
 * What a setup will do, for its page and for the consent that carries it out: the team (made now,
 * or the person's existing one with what they hold there), and each agent (made now, or the
 * person's existing one, and whether it is signed in elsewhere now, which the setup ends, ENF4).
 * `refused` says plainly why it can't be allowed; then nothing is made, and the page offers only Deny.
 */
export interface SetupPlan {
  person: string;
  team: { id: string; title: string; made: boolean; owner: string; access?: Access };
  agents: { label: string; agent: string; made: boolean; signedIn: boolean }[];
  refused?: string;
  /**
   * The refusal as the app is told it, in the denial's `error_description`, which goes to its
   * redirect URI: without the list of the person's teams, which only their own page shows.
   */
  refusedForApp?: string;
  /** Worth saying before Allow: a new team's name that is the title of a team the person has, as if the two were swapped. */
  notes?: string[];
}

/**
 * What a setup page showed, as the consent posted from it names it: the team, new or existing and
 * whose, and each agent, new or existing. Allow is refused if the setup it would carry out now
 * differs (setupDigest of the plan computed again), so the person allows what they saw.
 */
export function setupDigest(plan: SetupPlan): string {
  const shown = { team: [plan.team.id, plan.team.made, plan.team.owner], agents: plan.agents.map((a) => [a.agent, a.made]) };
  return createHash('sha256').update(JSON.stringify(shown)).digest('base64url');
}

/** What useSetup hands the client: who set up what, and each agent's own sign-in, issued to the client, unless it asked for none. */
export interface SetupResult {
  person: string;
  team: { id: string; made: boolean };
  agents: { label: string; agent: string; made: boolean; tokens?: { accessToken: string; refreshToken: string; expiresIn: number; scope: string } }[];
}

/**
 * The scope a grant carries: Konjir's, with the team its session works in, and, for an agent's,
 * the agent. `kolab:<team>` beside `team:<team>` is the older name, which konnect's installed app
 * reads to learn where a refreshed sign-in works.
 */
export const grantedScope = (team: string, agent?: string) => `konjir team:${team} kolab:${team}${agent ? ` agent:${agent}` : ''}`;

/** The words by which a grant's scope names `team`, as grantedScope writes it now or wrote it before (`kolab:<team> role:<role>`), each padded for position() in ' ' || scope || ' '. */
const scopeNames = (team: string) => [` team:${team} `, ` kolab:${team} `];

/** Words no one signs up as, beside konnect's own actor and anything starting `konjir` (D55). */
const RESERVED_PERSON_NAMES = new Set(['kolab', 'admin', 'administrator', 'root', 'system', 'superuser', 'support', 'security', 'staff', 'owner', 'agent', 'anonymous', 'nobody', 'null', 'undefined']);

/**
 * Names a person may not sign up as (D55): konnect's own actor, the words an admin or konnect itself
 * would be taken for, anything starting `konjir`, as for team names (D15, D54), and anything
 * starting `deleted-`, as a deleted account's id does (migration 0060).
 */
export const isReservedPersonName = (name: string) => RESERVED_PERSON_NAMES.has(name.toLowerCase()) || name.toLowerCase().startsWith('konjir')
  || isDeletedName(name);

/**
 * The names a new person signing up as `login` tries, in order: the login, lowercased, then
 * `<login>_2` to `<login>_20`, then one with a random suffix. A GitHub login never holds '_', so
 * no variant is ever another GitHub user's own login. A reserved name tries `gh_<login>` instead,
 * and so does one `agentLike` says reads as someone's agent, `<person>-<label>` (D30).
 */
export function* signUpNames(login: string, agentLike: (name: string) => boolean = () => false): Generator<string> {
  const base = login.toLowerCase().replace(/[^a-z0-9.@-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 39) || 'person';
  const root = isReservedPersonName(base) || agentLike(base) ? `gh_${base}` : base;
  if (!isReservedPersonName(root)) yield root;
  for (let i = 2; i <= 20; i++) yield `${root}_${i}`;
  yield `${root}_${randomBytes(4).toString('hex')}`;
}

/** Whether `name` starts as a deleted account's id does (migration 0060), which no one else's may. */
export const isDeletedName = (name: string) => name.toLowerCase().startsWith('deleted-');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

/**
 * A host a redirect URI may name: a DNS hostname (labels of letters, digits and hyphens, neither
 * starting nor ending with one, at most 63 each and 253 in all, as the URL parser leaves it:
 * lowercased, an IDN in punycode), an IPv4 address, or an IPv6 literal in brackets. So it can be
 * written as a CSP source on the consent page (formActionSource), but for an IPv6 literal, which
 * CSP can't name. `a_b` or `a;b`, which the URL parser lets through, are refused.
 */
export function validRedirectHost(host: string): boolean {
  if (/^\[[0-9a-f:.]+\]$/.test(host)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host.split('.').every((o) => Number(o) <= 255);
  return host.length <= 253 && host.split('.').every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
}

/**
 * Whether konnect may send codes to `uri` (OAuth 2.1 §2.3.1, RFC 8252): an https URL, or http on a
 * loopback address, on a host validRedirectHost allows, or, with `devSchemes`, exactly one of
 * konnect's development builds' (APP_DEV_REDIRECT_URIS). Never a fragment or credentials (written
 * as `#`, `user@` or `user:pass@`, even empty), and no other scheme: no other app's own scheme, and
 * never javascript:, data:, file: and the like.
 */
export function validRedirectUri(uri: string, devSchemes = false): boolean {
  if (devSchemes && APP_DEV_REDIRECT_URIS.includes(uri)) return true;
  if (typeof uri !== 'string' || uri.length > 2000 || uri.includes('#')) return false;
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.username || u.password || /^[a-z]+:\/\/[^/?]*@/i.test(uri)) return false;
  if (u.protocol === 'https:') return !!u.hostname && validRedirectHost(u.hostname);
  if (u.protocol === 'http:') return LOOPBACK_HOSTS.has(u.hostname);
  return false;
}

/**
 * Whether a redirect URI that validRedirectUri refused would pass but for a trailing dot on its
 * host (`https://example.com./cb`, a fully qualified name), so its refusal can say so.
 */
function trailingDotHost(uri: string): boolean {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (!u.hostname.endsWith('.')) return false;
  u.hostname = u.hostname.replace(/\.+$/, '');
  return validRedirectUri(u.href);
}

/**
 * Whether a redirect URI given at authorization matches one a client registered: a valid one
 * (validRedirectUri: no fragment or credentials), exactly, but for the port of a loopback http
 * URI, which a native client picks when it runs (RFC 8252 §7.3).
 */
export function redirectUriMatches(registered: string[], given: string, devSchemes = false): boolean {
  if (!validRedirectUri(given, devSchemes)) return false;
  if (registered.includes(given)) return true;
  let g: URL;
  try { g = new URL(given); } catch { return false; }
  if (g.protocol !== 'http:' || !LOOPBACK_HOSTS.has(g.hostname)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return u.protocol === 'http:' && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search;
    } catch { return false; }
  });
}
/**
 * A person's account deletion refused while something of theirs must be dealt with first
 * (deleteOwnAccount): `blockers` names each, so an app can list them. Nothing was changed.
 */
export class AccountDeletionBlocked extends TenancyError {
  constructor(readonly blockers: AccountDeletionBlocker[]) {
    super(`your account can't be deleted yet: ${blockers.map((b) => b.why).join('; ')}. Deal with ${blockers.length === 1 ? 'it' : 'each'} first, then delete your account again`);
  }
}

/**
 * What a blocker of an account's deletion (deleteOwnAccount) says, in a sentence, with what to do
 * about it, only ever something that works: archiving a team (konjir_archive_team, which its
 * owner can do with members in it; an archived team never blocks), or removing its members
 * (konjir_remove_member); and, for an organization, which only an admin changes, asking one.
 * `org` names the organization they alone own that a team is of; `count`, how many.
 */
export function blockerWhy(b: { kind: 'team' | 'organization'; name: string; reason: AccountDeletionBlocker['reason']; count?: number; org?: string }): string {
  const n = b.count ?? 0;
  const team = b.org ? `team ${b.name}, of organization ${b.org}, which you alone own,` : `team ${b.name} is yours and`;
  switch (b.reason) {
    case 'members': return `${team} has ${n} other member${n === 1 ? '' : 's'}: archive it (konjir_archive_team), which you can do with them in it, or remove them (konjir_remove_member)`;
    case 'organization': return `you are the only owner of organization ${b.name}, which has ${n} other member${n === 1 ? '' : 's'}: ask a Konjir admin to make one of them an owner, or to remove them`;
    case 'agents': return `organization ${b.name}, which you alone own, owns ${n} live agent${n === 1 ? '' : 's'}: ask a Konjir admin to archive ${n === 1 ? 'it' : 'them'}`;
  }
}
/**
 * A name another team, account or actor holds. The message is the same whether that one is live
 * or archived, so whoever asked learns only that the name is taken; `archived` names the archived
 * holder, for the admin token's verbs to say so (D52).
 */
export class NameTakenError extends TenancyError {
  constructor(message: string, readonly archived?: { kind: Archivable; id: string }, name: 'TenancyError' | 'ActorError' = 'TenancyError') {
    super(message);
    this.name = name;
  }
}

/**
 * A name no one may have (migration 0060): a deleted account's old name, one that starts with it
 * and a `-`, or any `deleted-*`. konnect refuses it before an insert (requireFreeName), and the
 * database at one (kj_name_free, constraint retired_name, retiredNameViolation), with this.
 */
export class RetiredNameError extends NameTakenError {
  constructor(name: string, errorName: 'TenancyError' | 'ActorError' = 'TenancyError') {
    super(`the name ${name} can't be used: choose another`, undefined, errorName);
  }
}
/**
 * Whether `e` is the database refusing a name of a deleted account's at an insert or an update of
 * an account or an actor (kj_name_free, migration 0060), as when a sign-up races the deletion that
 * retires the name: map it to RetiredNameError, never pass it on as it is.
 */
export const retiredNameViolation = (e: unknown) =>
  (e as { code?: unknown })?.code === '23514' && (e as { constraint?: unknown }).constraint === 'retired_name';

/** A team's name within its organization (team_name_check). */
const TEAM_NAME = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The advisory lock that orders changes of access against sessions opening, so a session can't
 * open on access that a concurrent change is taking away without that change ending it.
 */
const ACCESS_LOCK = 0x4b4a0006;
/**
 * Why a deleted account (deleteOwnAccount, migration 0060), or an agent of one, can't come back:
 * not unarchived, nor linked to an identity again.
 */
const DELETED_FOR_GOOD = (person: string) => `${person} deleted their account, which is for good: it can't be unarchived or signed in to again, and its name is never given to anyone`;
/**
 * What erasing a team removes besides its grants, oauth codes and sessions (eraseOwnTeam,
 * migration 0056), each by team_id, in this order: each before what it refers to. A host's
 * requests go with it (on delete cascade). Its members' instructions, profiles and memory there
 * go too (0081), with their history, and the profile each agent runs with there.
 */
export const ERASED_WITH_TEAM = [
  // Its artifacts (0073, libs/artifacts) first, since they name its channels: their versions go with them, each stored object queued for the module's sweep (artifact_purge).
  'artifact',
  // Its uploads (0074, libs/uploads), which name its channels too: each stored object queued for the module's sweep (upload_purge).
  'upload',
  // Its pins (0075, libs/pins), which name its channels and messages.
  'pin',
  'team_host', 'team_lease', 'team_invitation',
  'channel_mention', 'channel_read', 'channel_follow', 'channel_message', 'channel',
  // Its members' marks in their direct conversations (0076).
  'dm_clear',
  'message_run', 'message_receipt', 'message', 'team_chat_agent', 'team_chat',
  'outbox', 'notification_pref', 'agent_question',
  'agent_note_version', 'agent_note', 'agent_profile_version', 'agent_profile', 'agent_runs_with',
] as const;

/**
 * Where an actor's id is written with no foreign key to carry its re-key when its account is
 * deleted (deleteOwnAccount, migration 0060): each column, for a JSON column the key in it that
 * holds the id (`key`), and, where only some rows of it name an actor, which (`where`). A foreign
 * key to actor or account carries the rest (on update cascade). Migration 0060's
 * kj_actor_columns() lists the same: it lets a re-key change them, and holds every write to them
 * off a deleted account's old id (kj_actor_named). The tests hold the two lists, and the schema,
 * to each other.
 */
export const ACTOR_ID_COLUMNS: readonly { table: string; column: string; key?: string; where?: string }[] = [
  { table: 'account', column: 'created_by' }, { table: 'actor', column: 'created_by' },
  { table: 'archive_event', column: 'target_id', where: `target_kind = 'actor'` }, { table: 'archive_event', column: 'done_by' },
  // An audit row's subject is an actor for some actions (kj_audit_subject_is_actor); otherwise a team, a repository, a verb...
  { table: 'audit_event', column: 'subject', where: 'kj_audit_subject_is_actor(action)' },
  { table: 'audit_event', column: 'done_by' }, { table: 'audit_event', column: 'detail', key: 'owner' },
  { table: 'identity', column: 'linked_by' },
  { table: 'team', column: 'created_by' },
  { table: 'konjir_admin', column: 'granted_by' }, { table: 'oauth_grant', column: 'revoked_by' },
  { table: 'session', column: 'opened_by' }, { table: 'session', column: 'ended_by' }, { table: 'org_team', column: 'created_by' },
];

/** A channel purge that failed is tried again after PURGE_RETRY_MIN_MS, then twice as long each time up to PURGE_RETRY_MAX_MS, and logged at most once each PURGE_RETRY_MAX_MS. */
const PURGE_RETRY_MIN_MS = 60_000;
const PURGE_RETRY_MAX_MS = 3_600_000;

/** A deleted account's new id (migration 0060): `deleted-` and 12 random hex digits, which say nothing of whose it was. */
const deletedId = () => `deleted-${randomBytes(6).toString('hex')}`;

/** The identity provider whose login is a member's `login` (Member): GitHub's, as GitHubIdentity names it. */
const GITHUB_PROVIDER = 'github';
/** An actor id: letters, digits, '.', '_', '-' and '@', starting with a letter or digit (actor_id_check). */
const ACTOR_ID = /^[A-Za-z0-9][A-Za-z0-9._@-]*$/;
/** The author of konnect's own work, in the role 'system'. Never an actor. */
export const SYSTEM_ACTOR = 'system';
/** What konnect's own work was recorded as before migration 0070, still reserved: no actor or account takes it. */
const FORMER_SYSTEM_ACTOR = 'kolab';
/**
 * Whether `id`, in any case, is a name konnect records as who made a write without its being an
 * actor's: the admin token's (ADMIN_DOER) or konnect's own (SYSTEM_ACTOR, and the name it had
 * before migration 0070). No actor or account may take one (W2.20; migrations 0024 and 0070's
 * actor_not_doer and account_not_doer).
 */
export const isDoerName = (id: string) => [ADMIN_DOER, SYSTEM_ACTOR, FORMER_SYSTEM_ACTOR].includes(id.toLowerCase());
/**
 * Who made a write, as its caller names it (W2.20, D70). Every write that a caller asks for names
 * who asked: there is no default, so a caller that forgets is refused here, and never recorded as
 * the admin or as konnect. An empty or blank name is no one.
 */
export function doer(by: Doer | undefined): Doer {
  if (typeof by !== 'string' || !by.trim()) throw new Error('a write must name who made it (W2.20): pass `by`');
  return by;
}
/** Who ends a session (endSession): `by`, checked as doer checks it, or null when its own actor signs out. */
const enderOf = (opts: { by: Doer } | { signingOut: true } | undefined): string | null =>
  opts && 'signingOut' in opts && opts.signingOut === true ? null : doer((opts as { by?: Doer } | undefined)?.by);
/**
 * konnect's addresses that belong to no team (KONNECT_ROOT_ADDRESSES): a team's address there
 * starts with its name, `/<team>/…`, so a team of one of these names couldn't be reached by its
 * address. A name of one of a team's own screens (`new`, `note`) is free: the app tells a team of
 * that name from an old address by the person's teams.
 */
const KONNECT_ADDRESSES: ReadonlySet<string> = new Set(KONNECT_ROOT_ADDRESSES);

/**
 * konnect names no new team may take: Konjir's own teams' (D15, D54), `kolab` and anything starting
 * `konjir`; and konnect's addresses' (docs/plans/konnect-links-search-layers.md, part 1).
 */
export const isReservedTeamName = (name: string) => name === 'kolab' || name.startsWith('konjir') || KONNECT_ADDRESSES.has(name);

/** Why a reserved team name is reserved, as a refusal says it. */
const reservedFor = (name: string) => (KONNECT_ADDRESSES.has(name) ? `is reserved: konnect has an address of that name` : `is reserved for Konjir's own teams`);

/**
 * A session's key: the sha256 of its bearer token, base64url. It is the session's id in the
 * database, which stores no token (P1, migration 0011), and how events, logs and whoami name the
 * session. The token itself is shown once, when the session opens, and never leaves the process
 * after that: events cross processes (W2.2) and can reach logs.
 */
export const sessionKey = (id: string) => createHash('sha256').update(id).digest('base64url');

/** A sessionKey's form: 43 base64url characters. A token is `kjs_` and 32, so the two never look alike. */
export const SESSION_KEY = /^[A-Za-z0-9_-]{43}$/;

type Q = Pick<Db, 'query' | 'exec'>;

/**
 * A module's own rows that go with a message (uploads' files, say), written in the transaction
 * that inserts it, as konnect's own login (kj_system), once its id is known: the message and they
 * commit together, or neither does, as when this throws. A send repeated by its nonce, which
 * inserts nothing, doesn't call it.
 */
export type AttachToMessage = (tx: Pick<Db, 'query'>, messageId: string) => Promise<void>;

/**
 * What a module beside the engine (artifacts, uploads) keeps of a channel, for deleting it
 * (Konnect.onChannelPurged, migration 0076): `name` is what its things are called in a deletion's
 * counts (`files`, `artifacts`); `count` how many of them channel `channelId` of `team` holds, for
 * the confirmation; `purge` deletes its rows of the channel inside the purge's transaction, as
 * konnect's own login with kj.erasing_channel naming the channel, before the channel's own rows go,
 * and says how many went. Stored bytes go the module's own way (its purge queue and sweep).
 */
export interface ChannelPurgeHook {
  name: string;
  count(q: Pick<Db, 'query'>, team: string, channelId: string): Promise<number>;
  purge(tx: Pick<Db, 'query'>, team: string, channelId: string): Promise<number>;
}

/** Tells every listener in every process about `e`, once the transaction it's called in commits. */
type Signal = (e: KonnectEvent) => Promise<void>;

/**
 * The Postgres channel that carries engine events between konnect processes (API5). NOTIFY is
 * per database, so only the processes serving one team hear each other.
 */
export const EVENT_CHANNEL = 'konjir_events';

/**
 * What goes over EVENT_CHANNEL: the event, and the server that sent it, which has already told
 * its own listeners. `resync` stands in for an event too long for NOTIFY: re-read everything.
 * `work` says a job in the outbox is free for any process's worker to take (REV3, W1.8).
 */
export type Notice = { from: string; event: KonnectEvent } | { from: string; resync: true } | { from: string; work: true };

/**
 * An inbox event as it goes over EVENT_CHANNEL (D50): its team rides on the notice, beside an
 * `event` in the shape a release before D50 reads, which ignores a field it doesn't know on a
 * notice (W1.8) but would drop an event with one. So during a rolling deploy an older process
 * still hears a newer one's changes, and signals them as it always has. An event's `agents`
 * rides on the notice too: a release before it ignores it, and signals the actor's answers.
 */
type WireNotice = { from: string; team?: string; agents?: true; event: Record<string, unknown> } | { from: string; resync: true } | { from: string; work: true };

/** What one transaction's repeats of an event are folded by: its fields, in one order. */
function eventKey(e: KonnectEvent): string {
  return isInboxEvent(e) ? JSON.stringify(['actor', e.team, e.actor, !!e.agents]) : JSON.stringify(e);
}

/** A Notice as it is written to EVENT_CHANNEL. */
export function wireOf(n: Notice): WireNotice {
  if (!('event' in n) || !isInboxEvent(n.event)) return n;
  const { team, agents, ...event } = n.event;
  return { from: n.from, team, ...(agents ? { agents } : {}), event };
}

/**
 * What a server's listener goes through after `listen` (API5): its connection is lost; it is back
 * and every subscriber has been told to re-read (`restored`); or it is back but telling them
 * failed, and is retried in `retryInMs` (`error` is fit to log).
 */
export type ListenerState =
  | { state: 'lost' }
  | { state: 'restored' }
  | { state: 'resync_failed'; retryInMs: number; error: string };

// An error's message, fit to log or return, with konnect's tokens masked (P11, D68).
export { maskTokens };

/**
 * Whether the session `s`, left joined to its grant as `g`, is open, whatever its access token's
 * expiry (D55): not ended, and a grant's while its grant is neither revoked nor lapsed; a
 * hand-issued one's until it expires (W2.22), when it is refused like an ended one.
 */
/**
 * Whether the push device `d`, left joined to the sign-in it was registered from as `dg`, may be
 * pushed to (0058): only while that sign-in, konnect's app's (registerPushDevice), is neither
 * revoked nor lapsed and has an open session, so signing out on the phone, or a sign-in left with
 * no session, stops its pushes. A device with no sign-in (one registered before only the app's
 * could) is never pushed to.
 */
const LIVE_DEVICE = `(dg.id is not null and dg.revoked_at is null and dg.expires_at > now()
       and exists (select 1 from session ds where ds.grant_id = dg.id and ds.ended_at is null))`;

/**
 * Whether the person `a` has anything live to push to: a device (push_device, 0058) or a browser's
 * web push subscription (web_push_subscription, 0067), each under LIVE_DEVICE.
 */
const HAS_LIVE_WEB = `exists (select 1 from web_push_subscription d left join oauth_grant dg on dg.id = d.grant_id where d.actor_id = a.id and ${LIVE_DEVICE})`;
const HAS_LIVE_DEVICE = `(exists (select 1 from push_device d left join oauth_grant dg on dg.id = d.grant_id where d.actor_id = a.id and ${LIVE_DEVICE})
       or ${HAS_LIVE_WEB})`;

/**
 * A push as the push job sends it (pushJob): `webOnly` when its person has konnect open in the
 * team (a listen stream there on this process), so their installed phones (Expo) are skipped, as
 * ever, and only their browsers' web push subscriptions get it, whose service worker shows it
 * unless a konnect window is open on that very conversation (Lee, 2026-12-12).
 */
type Pushed = PushNotification & { webOnly?: boolean };

const OPEN_SESSION = `s.ended_at is null and (g.id is null and (s.expires_at is null or s.expires_at > now())
       or g.id is not null and g.revoked_at is null and g.expires_at > now())`;

/**
 * The machine a session is on (D103, migration 0040), which a new sign-in is compared against: it
 * ends only its actor's open session on the same machine. Every agent's session is on AGENT_MACHINE,
 * so an agent holds one, whatever it signs in through. A person's is `client:<id>` for a sign-in
 * through an OAuth client (each team install and harness entry registers and keeps its own),
 * `web:<key>` for konnect's web page in one browser (webMachine), and TOKEN_MACHINE for a hand-issued
 * one: an admin opens a person one at a time, as before.
 */
export const AGENT_MACHINE = 'agent';

/** The machine of every session an admin opens for a person (admin_open_session): one open at a time (D103). */
export const TOKEN_MACHINE = 'token';

/** The machine of a person's sign-in to konnect's web page in the browser that keeps `secret` in its cookie (D103). */
export const webMachine = (secret: string) => `web:${sessionKey(secret)}`;

/** A browser's secret, as konnect's web page keeps it in its cookie (webMachine): 32 random bytes, base64url. */
export const BROWSER_SECRET = /^[A-Za-z0-9_-]{43}$/;

const WEB_MACHINE = /^web:[A-Za-z0-9_-]{43}$/;

/**
 * How a session through an app is shown (listOwnSessions' `where`): `app "<its name>"`, the name it
 * registered itself with, on one line and at most 60 characters, so whatever an app calls itself
 * reads as its own claim and never as konnect's web page or another machine; `an unnamed app` if none.
 */
function appClaim(name: string | null): string {
  const n = name === null ? null : placeOf(name);
  if (!n) return 'an unnamed app';
  const short = [...n].length > 60 ? `${[...n].slice(0, 59).join('')}…` : n;
  // Its own quotes and backslashes escaped, so a name can't close the quote and speak as konnect.
  return `app "${short.replace(/[\\"]/g, '\\$&')}"`;
}

/** The most of a person's open sessions listOwnSessions lists, most recently used first. */
export const MAX_OWN_SESSIONS = 100;

/** What a person is shown of where a session is (`session.place`): printable, on one line, at most 100 characters; null if nothing is left. */
function placeOf(text: string): string | null {
  const s = [...text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 100).join('').trim();
  return s || null;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

const hasKeys = (x: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(x).length === keys.length && keys.every((k) => k in x);

/**
 * Whether `x` is exactly a KonnectEvent konnect could have sent: its fields and no others. Each
 * new kind of event adds its check here.
 */
export function isKonnectEvent(x: unknown): x is KonnectEvent {
  if (!isObject(x)) return false;
  // An inbox event names its team (D50): a team's name, never an id or a token.
  if ('inbox' in x && !(typeof x.team === 'string' && isTeamName(x.team))) return false;
  if (x.inbox === 'actor') {
    return (hasKeys(x, 'inbox', 'team', 'actor') || (hasKeys(x, 'inbox', 'team', 'actor', 'agents') && x.agents === true))
      && typeof x.actor === 'string' && ACTOR_ID.test(x.actor);
  }
  // A session's sessionKey: a sha256, base64url, never the token itself.
  if (x.session === 'ended') return hasKeys(x, 'session', 'id') && typeof x.id === 'string' && SESSION_KEY.test(x.id);
  return false;
}

/**
 * What a notification on EVENT_CHANNEL is: a Notice, a notice of a kind a later release sends
 * (`from`, no `event`, and one flag set to true, such as `work` is to a release before W1.8),
 * which this release ignores, or anything else, which it drops. Fields a later release adds to a
 * notice it knows are ignored too; a notice carrying an `event` must carry a valid one.
 *
 * An inbox event's team is the notice's `team` (WireNotice), and so is its `agents`. One without
 * a team comes from a release before D50, during a rolling deploy, and can't say which team
 * changed: it is heard as a resync, which tells every subscriber to re-read, rather than as that
 * change in every team or in none.
 */
export function noticeOf(x: unknown): Notice | 'later' | undefined {
  if (!isObject(x) || typeof x.from !== 'string') return undefined;
  if ('event' in x) {
    const e = x.event;
    if (isObject(e) && 'inbox' in e) {
      // The team, and `agents`, ride on the notice, never in the event.
      if ('team' in e || 'agents' in e) return undefined;
      // A layer's inbox, which a release before migration 0071 still signals during a rolling
      // deploy: nobody subscribes to one now, so it is ignored, not dropped.
      if (e.inbox === 'layer') return 'later';
      // A valid event but for its team, which a release before D50 doesn't send.
      if (!('team' in x)) return isKonnectEvent({ ...e, team: 'k' }) ? { from: x.from, resync: true } : undefined;
      if ('agents' in x && x.agents !== true) return undefined;
      const event = { ...e, team: x.team, ...(x.agents === true ? { agents: true } : {}) };
      return isKonnectEvent(event) ? { from: x.from, event } : undefined;
    }
    return isKonnectEvent(e) ? { from: x.from, event: e } : undefined;
  }
  if (x.resync === true) return { from: x.from, resync: true };
  if (x.work === true) return { from: x.from, work: true };
  return Object.entries(x).some(([k, v]) => k !== 'from' && /^[a-z_]+$/.test(k) && v === true) ? 'later' : undefined;
}

// ---------------------------------------------------------------------------
// konnect
// ---------------------------------------------------------------------------

/** A job in the outbox (REV3, W1.8): work a committed change still owes, until it is done. */
interface OutboxJob {
  id: string; kind: OutboxKind; team_id: string; claim: string;
  payload: Partial<PushPayload> | null; attempts: number;
}

/**
 * A push job's payload (0058): the message it is about, by its id and kind, alone; the job reads the
 * message itself, decides who is told, and computes each person's preview and badge when it runs
 * (pushJob), so no message's words wait in the outbox. And the tokens it has sent to so far, so a
 * job retried after a failure part way sends each one once; and the stuck slots it claimed
 * (`<owner> <agent>`, agentPushes), so a retry still sends those pushes. Or, with `said` and no
 * message, that an agent said it is stuck (saidPush).
 */
interface PushPayload {
  message?: string; kind?: 'dm' | 'channel'; sent?: string[]; stuck?: string[];
  /**
   * In a message's place: an agent said it is stuck (agentSaidStuck), blocked or failed, with the
   * line it gave for its owner, if any. The job decides, as it runs, whether its owner is told.
   */
  said?: { agent: string; state: 'blocked' | 'failed'; note?: string };
  /** In a message's place: an agent asks its owner a question (askQuestion), named by who asks, on which machine, and the asker's word for it. Nothing of what is asked: that is sealed. */
  question?: { agent: string; host: string; ref: string };
}

/** How many times a push job is tried before it is dropped, its own lane's, not the outbox's (pushJob). */
export const PUSH_MAX_ATTEMPTS = 5;
/** The longest a push job waits between tries, in seconds: a push hours late is no use. */
export const PUSH_MAX_BACKOFF_S = 60;
/** The oldest a push job runs, in seconds from when its send queued it: older, it is dropped as stale (pushJob). */
export const PUSH_MAX_AGE_S = 3600;

/**
 * One push as Expo's push service takes it: to one device's token. Or, with `web`, to a browser's
 * web push subscription (0067), `to` being its endpoint: the server's sender encrypts it to the
 * subscription's keys (RFC 8291) and posts it to the endpoint (apps/server, web-push.ts).
 */
export interface PushMessage extends Omit<PushNotification, 'actor'> { to: string; sound: 'default'; web?: WebPushKeys }

/** A web push subscription's keys, as the browser gives them (PushSubscription.toJSON().keys): base64url. */
export interface WebPushKeys { p256dh: string; auth: string }

/** konnect's web push subscription, as konjir_register_web_push takes it and answers it. */
export interface WebPushSubscription { endpoint: string; created_at: string; last_seen_at: string }

/**
 * What became of one push: sent, or refused, `unregistered` when the device's token is no longer
 * good (Expo's DeviceNotRegistered), so konnect forgets it.
 */
export type PushTicket = { ok: true } | { ok: false; unregistered: boolean; error: string };

/**
 * Sends a batch of at most PUSH_BATCH pushes, returning a ticket for each, in order. It throws when
 * it is worth trying again later (the service unreachable, or failing on its side): the job is
 * retried through the outbox, with backoff. The server gives konnect one (apps/server, push.ts).
 */
export type PushSend = (messages: PushMessage[]) => Promise<PushTicket[]>;

/**
 * Whether one person is pushed one message (S4): never while they listen (a stream of theirs is
 * open in the team) with nothing but phones to push to (with a browser subscribed, it alone is
 * pushed: Pushed), or with `none`; a direct message with either other level; a channel message
 * not in a channel they muted, with `all` (they follow it or are mentioned, or they wouldn't be
 * among its recipients), or with `mentions_and_dms` only if it mentions them. Agents never get here.
 */
export function wantsPush(p: { kind: 'dm' | 'channel'; level: NotificationLevel; muted: boolean; mentioned: boolean; listening: boolean }): boolean {
  if (p.listening || p.level === 'none') return false;
  if (p.kind === 'dm') return true;
  if (p.muted) return false;
  return p.level === 'all' || p.mentioned;
}

/**
 * This process's claim on an outbox job while it runs the job's work. `check` throws once the
 * claim is lost (its lease lapsed, or another process took the job), so the work stops at its next
 * step rather than carry on beside another process's run.
 */
interface Claim { token: string; lost: boolean; check(): void }

/** Thrown at a step of a job's work when this process has lost its claim on the job. */
class ClaimLost extends Error { name = 'ClaimLost'; }


/** How long a resync heard over the channel waits for others to fold into it. */
const RESYNC_DEBOUNCE_MS = 250;
/** How long a process's claim on an outbox job lasts unless renewed, by default. */
const OUTBOX_LEASE_MS = 30_000;
/** How often an idle worker looks for due jobs, by default, besides when it is told of one. */
const OUTBOX_POLL_MS = 5_000;
/** The longest a failed job waits before it is tried again. */
const OUTBOX_MAX_BACKOFF_S = 300;
/** A job that has failed this many times is dead: it waits for an admin to retry it. */
export const OUTBOX_MAX_ATTEMPTS = 10;
/** How long close() waits, by default, for the outbox work this process is running. */
const CLOSE_WAIT_MS = 10_000;

/**
 * PGlite data directories open in this process, by how many servers hold each. A PGlite directory is
 * one process's, so when the first konnect opens one, any claim on its outbox is a stopped process's.
 */
const openDataDirs = new Map<string, number>();

/** One row of the outbox, as an admin reads it (konjir_admin_outbox). */
export interface OutboxJobView {
  id: string; kind: OutboxKind; state: OutboxState; subject: string; attempts: number;
  claimed_by: string | null; run_after: string; last_error: string | null; created_at: string;
}

export class Konnect {
  /** Protected, not private, only so that @konjir/engine/testing's TestKonnect may extend it: Konnect.open makes one. */
  protected constructor(readonly db: Db,
    private readonly leaseMs: number, private readonly closeWaitMs: number, private readonly dataDir?: string) {}

  private listeners = new Set<(e: KonnectEvent) => void>();
  private sentListeners = new Set<(m: SentMessage) => void>();
  /**
   * Push notifications to konnect's phone app (0058): `send` reaches Expo's push service, and is
   * null while push is off (the server sets it only when it has an access token); with `preview`
   * false, a push carries no words of its message. `agentRunning` says whether an agent said lately
   * that it runs in a team (the server's AgentStates), for a push that one is stuck; an agent also
   * runs while a listen stream of its session is open on this process.
   */
  readonly push: { send: PushSend | null; preview: boolean; listening: (() => string[]) | null; agentRunning: ((team: string, agent: string) => boolean) | null; localEndpoints: boolean } = { send: null, preview: true, listening: null, agentRunning: null, localEndpoints: false };
  /**
   * Which redirect URIs are konnect's own app's (appRedirect): always APP_HTTPS_REDIRECT_URIS, and, with
   * `devSchemes`, its development builds' private-use schemes and their browser redirect on this
   * machine (APP_WEB_DEV_REDIRECT_URI), for local-konnect and tests (KONJIR_APP_DEV_SCHEMES=on,
   * startServer). Off unless set.
   */
  readonly appRedirects = { devSchemes: false };
  /** Whether a redirect URI is konnect's own app's on this server (appRedirect). */
  appRedirect(uri: string): boolean { return appRedirect(uri, this.appRedirects.devSchemes); }
  /** Names this server in what it notifies, so it can skip its own notifications when it hears them. */
  private readonly origin = randomBytes(9).toString('base64url');
  private listening?: Promise<Listening | undefined>;
  private listenerWatchers = new Set<(s: ListenerState) => void>();
  /** Counts the listener's losses and reconnects, so a resync can tell it has been overtaken. */
  private listenEpoch = 0;
  private closed = false;

  /**
   * Postgres at `databaseUrl`; otherwise PGlite, in memory by default or persisted to `dataDir`
   * across restarts. The database is first brought to the newest migration (DAT2).
   */
  static async open(opts: {
    dataDir?: string; databaseUrl?: string;
    /** The database's password as each connection opens, in place of the URL's (openDb). */
    databasePassword?: DatabasePassword;
    /** How long this process's claim on an outbox job lasts unless renewed (30 s by default). */
    outboxLeaseMs?: number;
    /** How long close() waits for outbox work this process is running (10 s by default). */
    closeWaitMs?: number;
    /**
     * False: apply no migration, only check that the database is at this release's (checkMigrations),
     * and write nothing on opening. For a restore's smoke check (W2.24). True by default.
     */
    migrate?: boolean;
    /** Told of each statement konnect runs on its database, for counting them (testing.ts's `statements`). */
    onStatement?: OnStatement;
  } = {}): Promise<Konnect> {
    const db = openDb(opts);
    const dataDir = !opts.databaseUrl && opts.dataDir ? resolvePath(opts.dataDir) : undefined;
    try {
      if (opts.migrate === false) await checkMigrations(db);
      else await migrate(db);
      // A PGlite directory is one process's: when no konnect in this process holds it, any claim on
      // a job is a stopped process's, and is freed now rather than when its lease lapses.
      if (opts.migrate !== false && dataDir && !openDataDirs.get(dataDir)) {
        await db.query(`update outbox set claim = null, claimed_by = null, claimed_until = null where claim is not null`);
      }
    } catch (e) {
      await db.close().catch(() => undefined);
      throw e;
    }
    if (dataDir) openDataDirs.set(dataDir, (openDataDirs.get(dataDir) ?? 0) + 1);
    return new Konnect(db, opts.outboxLeaseMs ?? OUTBOX_LEASE_MS, opts.closeWaitMs ?? CLOSE_WAIT_MS, dataDir);
  }

  /**
   * Stops this server's worker, waits up to closeWaitMs for the outbox work this process is
   * running, then frees the jobs it still holds, telling other processes' workers, and closes the
   * database. Work that hadn't finished stops part way, and is run again in full by whichever
   * process takes its job: every job's work is idempotent.
   */
  async close() {
    if (!this.closed && !this.stopping) {
      this.stopping = true;
      clearTimeout(this.worker?.timer);
      const running = [...this.running];
      if (running.length && this.closeWaitMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          Promise.allSettled(running),
          new Promise((r) => { timer = setTimeout(r, this.closeWaitMs); timer.unref(); }),
        ]);
        clearTimeout(timer);
      }
      await this.freeClaims().catch(() => undefined);
      if (this.dataDir) {
        const n = (openDataDirs.get(this.dataDir) ?? 1) - 1;
        if (n > 0) openDataDirs.set(this.dataDir, n); else openDataDirs.delete(this.dataDir);
      }
    }
    this.closed = true;
    clearTimeout(this.worker?.timer);
    clearTimeout(this.resyncPending);
    for (const c of this.claims.values()) c.stop();
    this.claims.clear();
    const listening = this.listening;
    this.listening = undefined;
    await (await listening?.catch(() => undefined))?.close();
    await this.db.close();
  }

  /**
   * Be told when an inbox gains or loses work, or a session ends, here or, once `listen` has
   * been called, in any other konnect process on the same Postgres database. Every engine event
   * arrives, whatever its kind, and only once its change has committed. Returns an unsubscribe
   * function.
   */
  onEvent(fn: (e: KonnectEvent) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /**
   * Be told of each direct or channel message sent through this server, once it has committed: who
   * sent it, its words, and every member it signalled. Only this process's own sends, never another
   * process's: an inbox event (onEvent) names no message, and is heard in every process, so it can't
   * say which message to push, nor push it once. Returns an unsubscribe function.
   */
  onMessageSent(fn: (m: SentMessage) => void): () => void {
    this.sentListeners.add(fn);
    return () => { this.sentListeners.delete(fn); };
  }

  private tellSent(m: SentMessage) {
    for (const fn of this.sentListeners) {
      try { fn(m); } catch { /* a listener's failure never fails a send */ }
    }
  }

  /**
   * Hear the events of other konnect processes on this database (API5), over Postgres
   * LISTEN/NOTIFY on one connection of this process's own. Idempotent. On PGlite there are no
   * other processes, and it does nothing.
   *
   * When the connection is lost, the listener re-establishes it. Whatever was committed
   * meanwhile wasn't heard, so once the LISTEN is back this server resyncs: its own listeners
   * are told to re-read everything a subscriber could hold.
   */
  async listen(): Promise<void> {
    this.listening ??= this.db.listen(EVENT_CHANNEL, (p) => this.heard(p), {
      applicationName: this.listenerName,
      onListening: ({ reconnected }) => { if (reconnected) void this.resyncAfterReconnect(); },
      onConnectionLost: () => { this.listenEpoch++; this.tellListener({ state: 'lost' }); },
      onBadPayload: () => this.dropped('isn\'t JSON'),
    });
    try {
      await this.listening;
    } catch (e) {
      this.listening = undefined;
      throw e;
    }
  }

  /**
   * Whether this server hears other processes now: its LISTEN is in place. Undefined when there's
   * no listener to ask: on PGlite, or before `listen` has succeeded.
   */
  async listenerConnected(): Promise<boolean | undefined> {
    const l = await this.listening?.catch(() => undefined);
    return l?.connected();
  }

  /**
   * Be told what this server's listener goes through after `listen`: lost, restored once every
   * subscriber has been told to re-read, or a resync that failed and will be retried. Returns an
   * unsubscribe function.
   */
  onListenerState(fn: (s: ListenerState) => void): () => void {
    this.listenerWatchers.add(fn);
    return () => { this.listenerWatchers.delete(fn); };
  }

  private tellListener(s: ListenerState) {
    for (const fn of this.listenerWatchers) {
      try { fn(s); } catch { /* a watcher's failure is its own */ }
    }
  }

  /**
   * After the listener reconnects: resync until it succeeds, backing off from 1 s to 30 s, unless
   * the listener is lost again first (its next reconnect resyncs) or this server closes. Only a
   * resync that signalled everything reports `restored`.
   */
  private async resyncAfterReconnect() {
    const epoch = ++this.listenEpoch;
    const overtaken = () => epoch !== this.listenEpoch || this.closed;
    for (let attempt = 0; ; attempt++) {
      try {
        await this.resync();
      } catch (e) {
        if (overtaken()) return;
        const retryInMs = Math.min(1000 * 2 ** attempt, 30_000);
        this.tellListener({ state: 'resync_failed', retryInMs, error: maskTokens(e) });
        await new Promise((r) => setTimeout(r, retryInMs).unref());
        if (overtaken()) return;
        continue;
      }
      if (!overtaken()) this.tellListener({ state: 'restored' });
      return;
    }
  }

  private dropCount = 0;
  /** How many notifications on the channel this server has dropped: not JSON, or not a server event. */
  get droppedNotifications() { return this.dropCount; }

  /** The listening connection's application_name, unique to this server. */
  private get listenerName() { return `team-listen-${this.origin}`; }

  /**
   * A notification from the channel. Anyone who can connect to the database can NOTIFY on it,
   * so anything that isn't a Notice carrying a valid event is dropped, and logged without its
   * payload, which may carry a session's id.
   */
  private heard(p: unknown) {
    const n = noticeOf(p);
    if (n === 'later') return;   // a kind of notice from a later release
    if (!n) return this.dropped('isn\'t a server event');
    if (n.from === this.origin) return; // told our own listeners when it committed
    if ('work' in n) return this.wake();
    if ('resync' in n) this.resyncSoon();
    else this.dispatch(n.event);
  }

  /** A resync heard over the channel and not yet run: a burst of them costs one. */
  private resyncPending?: ReturnType<typeof setTimeout>;

  /**
   * Resync once, RESYNC_DEBOUNCE_MS after the first of a burst of resync notices: during a rolling
   * deploy, every inbox event from a release before D50 is heard as one, and each costs every
   * subscriber a re-read.
   */
  private resyncSoon() {
    if (this.resyncPending || this.closed) return;
    this.resyncPending = setTimeout(() => {
      this.resyncPending = undefined;
      if (this.closed) return;
      void this.resync().catch((e) => log.error('could not resync after a resync notice', { error: e }));
    }, RESYNC_DEBOUNCE_MS);
    this.resyncPending.unref();
  }

  private dropped(why: string) {
    this.dropCount++;
    log.warn(`dropped a notification on ${EVENT_CHANNEL} that ${why} (${this.dropCount} so far)`, { event: 'notification_dropped', dropped: this.dropCount });
  }

  /**
   * Tells this server's listeners that everything a subscriber could hold may have changed: for
   * a change too big to name, or after missing changes while the listener reconnected. That is,
   * the answers of each actor with an open session, in its session's team, since only an open
   * session can subscribe to them, and only to its own team's (an ended one's streams are closed before the next signal). The admin token, which may
   * listen to any team's, isn't covered: a team with no open session gets no resync, so an admin
   * stream on it hears what changed meanwhile only at that team's next change. One query, before
   * anything is signalled, so a failure signals nothing and the whole resync can be retried.
   * Each subscriber re-reads; an inbox that didn't change reads the same.
   */
  private async resync() {
    const r = await this.db.query<{ team: string; actor: string }>(
      `select distinct team_id as team, actor_id as actor from session where ended_at is null order by team_id, actor_id`);
    for (const { team, actor } of r.rows) this.dispatch({ inbox: 'actor', team, actor });
  }

  private dispatch(e: KonnectEvent) {
    for (const fn of this.listeners) {
      try { fn(e); } catch { /* a listener's failure never fails a write */ }
    }
  }

  // ---- write contexts ------------------------------------------------------

  /**
   * One transaction, with a `signal` for the events its change causes (API5). They are notified
   * together, in one statement at the transaction's end (notifyAll), so Postgres delivers them to
   * other processes only if it commits, and this process's listeners hear them once the transaction
   * has committed. Never on a rollback.
   *
   * Every transaction takes its locks in this order, and skips those it doesn't need: the access
   * lock (shared, or exclusive for a change of access); then, for messages and
   * channels (migration 0052), a channel's row (for no key update, so its messages are numbered one
   * at a time; reads and follows, whose foreign keys take key share, don't wait on it), an agent's
   * team_chat_agent row (its run), and last the team's team_chat row (a person's send bumps its
   * person_seq; making a channel locks it to count channels), and after all of them a member's own
   * channel_read row (a send moves its sender's position; a read locks the reader's, for update, so
   * one member's reads of a channel run one at a time). None takes an earlier one after a later. On PGlite, one connection, a transaction has the database to itself
   * anyway, and everything inside it must go through `tx`.
   */
  private async inTransaction<T>(fn: (tx: Db, signal: Signal) => Promise<T>, opts: { access?: boolean } = {}): Promise<T> {
    let events = new Map<string, KonnectEvent>();
    const result = await this.db.transaction(async (tx) => {
      // With `access`, a shared hold on the access lock first: a change of access (which holds the
      // access lock alone, exclusively) can't land between a check of access and what it allows.
      if (opts.access) await tx.query(`select pg_advisory_xact_lock_shared($1)`, [ACCESS_LOCK]);
      // Each attempt starts empty, so a transaction ever run again would notify again.
      const sent = events = new Map<string, KonnectEvent>();
      const result = await fn(tx, async (event) => {
        const key = eventKey(event);
        if (sent.has(key)) return; // Postgres folds a repeated notification in one transaction too
        // An actor's answers signalled say their agents' traffic moved too (1.4): the agents' own
        // event goes only when their answers don't.
        if (isInboxEvent(event)) {
          if (event.agents && sent.has(eventKey({ inbox: 'actor', team: event.team, actor: event.actor }))) return;
          if (!event.agents) sent.delete(eventKey({ ...event, agents: true }));
        }
        sent.set(key, event);
        // A session ended inside a request is found ended by that request's next lookup (request.ts).
        if (isSessionEnded(event)) this.requests.forget({ ids: [event.id] });
      });
      // Its notices gathered, in one statement before it commits, in place of one each (a send's
      // for each member it signals): a notice too long for NOTIFY goes as a resync notice.
      const notices = [...sent.values()].map((event) => JSON.stringify(wireOf({ from: this.origin, event } satisfies Notice)));
      await tx.notifyAll(EVENT_CHANNEL, notices, () => JSON.stringify({ from: this.origin, resync: true } satisfies Notice));
      return result;
    });
    for (const e of events.values()) this.dispatch(e);
    return result;
  }

  /** A session's work, as kj_agent in that session: row-level security bounds it as well as konnect. */
  private asAgent<T>(sessionId: string, fn: (tx: Q, signal: Signal) => Promise<T>): Promise<T> {
    return this.inTransaction(async (tx, signal) => {
      await tx.exec('set local role kj_agent');
      // The session's key, never its token, which never reaches the database (P1).
      await tx.query(`select set_config('kj.session', $1, true)`, [sessionKey(sessionId)]);
      return fn(tx, signal);
    });
  }

  /**
   * Runs read-only queries as a session reads: as kj_agent in that session, so row-level security
   * bounds them, in a transaction made read-only before `fn` runs.
   */
  readAs<T>(sessionId: string, fn: (q: Pick<Db, 'query'>) => Promise<T>): Promise<T> {
    return this.asAgent(sessionId, async (tx) => {
      await tx.exec('set local transaction_read_only = on');
      return fn(tx);
    });
  }

  /** konnect's own work, as kj_system. */
  private asSystem<T>(fn: (tx: Db, signal: Signal) => Promise<T>, opts: { access?: boolean } = {}): Promise<T> {
    return this.inTransaction(async (tx, signal) => {
      await tx.exec('set local role kj_system');
      return fn(tx, signal);
    }, opts);
  }

  // ---- the outbox: durable waits (REV3, W1.8) --------------------------------

  /** Whether close() has begun: no new claims are taken, and the worker stops. */
  private stopping = false;
  /** The outbox work this process is running, which close() waits for. */
  private running = new Set<Promise<unknown>>();
  /** This process's claims, by token, each renewed while its work runs. */
  private claims = new Map<string, Claim & { kind: OutboxKind; id: string; stop(): void }>();
  /** Claims this process took as it wrote their jobs, by kind and version, until it runs them. */
  private written = new Map<string, string>();

  /** The lease a claim taken or renewed now gets, in SQL, from the clock (not the transaction's start). */
  private get leaseUntil() { return `clock_timestamp() + ${Math.max(1, Math.floor(this.leaseMs))} * interval '1 millisecond'`; }

  /**
   * Runs a job's work under the claim `token`: renewed while it runs, deleted when the work is
   * done, and on failure
   * freed to retry after a backoff, or dead after OUTBOX_MAX_ATTEMPTS. Every change to the job's
   * row matches the token, so a process whose claim lapsed and was taken by another touches
   * nothing.
   */
  private async runToken<T>(job: { token: string; kind: OutboxKind; id: string }, work: (claim: Claim) => Promise<T>):
    Promise<{ state: 'done'; result: T } | { state: 'lost' } | { state: 'failed'; error: unknown }> {
    const claim = this.hold(job);
    const run = (async () => {
      try {
        const result = await work(claim);
        if (claim.lost) return { state: 'lost' as const };
        await this.finish(job);
        return { state: 'done' as const, result };
      } catch (error) {
        if (claim.lost || error instanceof ClaimLost) {
          log.warn(`lost the claim on ${jobName(job)} while running it; another process runs it again`, { job: job.kind, id: job.id });
          return { state: 'lost' as const };
        }
        await this.fail(job, error).catch(() => undefined);
        return { state: 'failed' as const, error };
      } finally {
        claim.stop();
      }
    })();
    this.running.add(run);
    try { return await run; } finally { this.running.delete(run); }
  }

  /**
   * Holds a claim while its work runs: renews it every third of the lease, on PGlite too, so only
   * a stopped process's claim lapses. A renewal that finds the claim gone, or that fails for a
   * whole lease, marks it lost, and logs it.
   */
  private hold(job: { token: string; kind: OutboxKind; id: string }) {
    let lastRenewed = Date.now();
    const claim = {
      token: job.token, kind: job.kind, id: job.id, lost: false,
      check() { if (claim.lost) throw new ClaimLost(`lost the claim on outbox job ${job.kind} ${job.id}`); },
      stop: () => { clearInterval(timer); this.claims.delete(job.token); },
    };
    const lose = (why: string) => {
      if (claim.lost) return;
      claim.lost = true;
      claim.stop();
      if (!this.closed) log.warn(`outbox job ${job.kind} ${job.id}: ${why}; its work stops at its next step`, { job: job.kind, id: job.id });
    };
    const timer = setInterval(() => {
      this.db.query(`update outbox set claimed_until = ${this.leaseUntil} where claim = $1 returning id`, [job.token]).then(
        (r) => { if (r.rows.length) lastRenewed = Date.now(); else lose('its claim was taken by another process'); },
        (e) => {
          if (this.closed) return;
          log.warn(`could not renew the claim on outbox job ${job.kind} ${job.id}`, { job: job.kind, id: job.id, error: e });
          if (Date.now() - lastRenewed > this.leaseMs) lose('its claim could not be renewed for a whole lease');
        });
    }, Math.max(10, Math.floor(this.leaseMs / 3)));
    timer.unref();
    this.claims.set(job.token, claim);
    return claim;
  }

  /**
   * A job's work is done: the job goes, if this process still holds it.
   */
  private async finish(job: { token: string; kind: OutboxKind; id: string }) {
    const r = await this.db.query(`delete from outbox where claim = $1 returning id`, [job.token]);
    if (!r.rows.length) log.warn(`outbox job ${job.kind} ${job.id} was done, but another process had taken it meanwhile; it does it again, once more`, { job: job.kind, id: job.id });
  }

  /**
   * Frees a job whose work failed, to be tried again after a backoff that doubles with each
   * attempt, from 1 s up to 5 minutes, and tells every process's worker, in the same transaction.
   * After OUTBOX_MAX_ATTEMPTS it is dead instead: no worker takes it again, and it
   * waits for an admin to retry it (retryOutboxJob).
   */
  private async fail(job: { token: string; kind: OutboxKind; id: string }, error: unknown) {
    // A job claimed just before its team was archived fails on the archive (team_writable). That
    // is no attempt: it is released as it was, and waits, unclaimed, until the team is unarchived.
    const paused = await this.db.query(
      `update outbox o set claim = null, claimed_by = null, claimed_until = null, attempts = greatest(o.attempts - 1, 0)
        where o.claim = $1 and ${archivedTeamSql('o.team_id')} returning o.id`, [job.token]);
    if (paused.rows.length) {
      log.info(`${jobName(job)} waits: its team was archived while it ran`, { job: job.kind, id: job.id });
      return;
    }
    if (job.kind === 'push') return this.failPush(job, error);
    const r = await this.inTransaction(async (tx) => {
      const freed = await tx.query<{ id: string; team_id: string; state: OutboxState; attempts: number }>(
        `update outbox set claim = null, claimed_by = null, claimed_until = null, last_error = $2,
                state = case when attempts >= $4 then 'dead' else 'pending' end,
                run_after = clock_timestamp() + least(power(2, greatest(attempts - 1, 0)), $3) * interval '1 second'
          where claim = $1 returning id, team_id, state, attempts`,
        [job.token, maskTokens(error).slice(0, 2000), OUTBOX_MAX_BACKOFF_S, OUTBOX_MAX_ATTEMPTS]);
      if (freed.rows[0]?.state === 'pending') await this.notifyWork(tx);
      return freed.rows[0];
    });
    if (r?.state === 'dead') {
      // One line, at error level, with event outbox_job_dead: the deployed stack's metric filter
      // counts these, and its alarm emails the operator (P11, D68; README: Logs and alarms).
      log.error(`outbox job ${job.kind} ${job.id} is dead after ${r.attempts} failed attempts. `
        + 'No worker runs it until an admin retries it (konjir_admin_outbox retry=<id>).',
      { event: 'outbox_job_dead', id: r.id, job: job.kind, team: r.team_id, attempts: r.attempts, error });
    } else if (r && !this.closed) {
      log.warn(`outbox job ${job.kind} ${job.id} failed (attempt ${r.attempts}); it will be tried again`, { job: job.kind, id: job.id, team: r.team_id, attempts: r.attempts, error });
    }
  }

  /**
   * A push job whose send failed (fail): tried again after a backoff of its own, doubling from 1 s
   * to PUSH_MAX_BACKOFF_S, PUSH_MAX_ATTEMPTS times, then dropped, with one warn line (event
   * push_job_dropped): a push is worth nothing hours late, and the outbox's dead jobs, and their
   * alarm (outbox_job_dead), are for work konnect owes its teams.
   */
  private async failPush(job: { token: string; kind: OutboxKind; id: string }, error: unknown) {
    const r = await this.inTransaction(async (tx) => {
      const gone = (await tx.query<{ id: string; team_id: string; attempts: number }>(
        `delete from outbox where claim = $1 and attempts >= $2 returning id, team_id, attempts`, [job.token, PUSH_MAX_ATTEMPTS])).rows[0];
      if (gone) return { ...gone, dropped: true };
      const freed = (await tx.query<{ id: string; team_id: string; attempts: number }>(
        `update outbox set claim = null, claimed_by = null, claimed_until = null, last_error = $2,
                run_after = clock_timestamp() + least(power(2, greatest(attempts - 1, 0)), $3) * interval '1 second'
          where claim = $1 returning id, team_id, attempts`, [job.token, maskTokens(error).slice(0, 2000), PUSH_MAX_BACKOFF_S])).rows[0];
      if (freed) await this.notifyWork(tx);
      return freed && { ...freed, dropped: false };
    });
    if (!r) return;
    if (r.dropped) {
      log.warn(`push job ${r.id} dropped after ${r.attempts} failed attempts: ${maskTokens(error)}`, { event: 'push_job_dropped', id: r.id, team: r.team_id, attempts: r.attempts, error });
    } else if (!this.closed) {
      log.warn(`push job ${r.id} failed (attempt ${r.attempts}); it will be tried again`, { event: 'push_job_failed', id: r.id, team: r.team_id, attempts: r.attempts, error });
    }
  }

  /** Frees every job this process still holds, telling other processes' workers (on close). */
  private async freeClaims() {
    const tokens = [...this.claims.keys(), ...this.written.values()];
    if (!tokens.length) return;
    await this.inTransaction(async (tx) => {
      const r = await tx.query(`update outbox set claim = null, claimed_by = null, claimed_until = null where claim = any($1) returning id`, [tokens]);
      if (r.rows.length) await this.notifyWork(tx);
    });
  }

  /** Tells every process's worker, once `tx` commits, that a job is free to take (API5). */
  private async notifyWork(tx: Db) {
    const work: Notice = { from: this.origin, work: true };
    await tx.notify(EVENT_CHANNEL, JSON.stringify(work), () => JSON.stringify(work));
  }

  private worker?: { pollMs: number; timer?: ReturnType<typeof setTimeout>; running?: Promise<void>; again: boolean };

  /**
   * Starts this server's outbox worker (REV3, W1.8): it runs every job that is due at once, as a
   * server boots, then whenever another process says a job is free (over EVENT_CHANNEL, once
   * `listen` has been called), when a failed job's backoff or a stopped process's claim runs out,
   * and at least every `pollMs`. Jobs are taken one at a time, oldest first, each by one process
   * (`for update skip locked`).
   * Idempotent; closing the server stops it.
   */
  startWorker(opts: { pollMs?: number } = {}) {
    if (this.worker || this.closed || this.stopping) return;
    this.worker = { pollMs: opts.pollMs ?? OUTBOX_POLL_MS, again: false };
    this.wake();
  }

  /** Has the worker, if started, look for due jobs now, or once more after the pass it is in. */
  private wake() {
    const w = this.worker;
    if (!w || this.closed || this.stopping) return;
    if (w.running) { w.again = true; return; }
    clearTimeout(w.timer);
    w.running = (async () => {
      do {
        w.again = false;
        // Pushes in their own lane, beside the rest, so a slow push never holds up the rest.
        this.wakePushes();
        try {
          await this.drainOutbox({ lane: 'main' });
        } catch (e) {
          if (!this.closed) log.error('the outbox worker could not read the outbox', { error: e });
        }
      } while (w.again && !this.closed && !this.stopping);
    })().finally(() => { w.running = undefined; void this.scheduleWorker(); });
  }

  /** Sets the worker's next pass: when the next job falls due or its claim lapses, or after pollMs. */
  private async scheduleWorker() {
    const w = this.worker;
    if (!w || this.closed || this.stopping) return;
    let ms = w.pollMs;
    let pushMs: number | undefined;
    try {
      // Push jobs apart: while the push lane runs, the lane sees to its own jobs, and its next pass is
      // set when it finishes (wakePushes), so a job due behind a slow push never sets this timer to
      // its floor and spins the main pass.
      const r = (await this.db.query<{ ms: number | string | null; push_ms: number | string | null }>(
        `select extract(epoch from min(greatest(run_after, coalesce(claimed_until, run_after))) filter (where kind <> 'push') - clock_timestamp()) * 1000 as ms,
                extract(epoch from min(greatest(run_after, coalesce(claimed_until, run_after))) filter (where kind = 'push') - clock_timestamp()) * 1000 as push_ms
           from outbox o where state = 'pending' and not ${archivedTeamSql('o.team_id')}`)).rows[0];
      const next = r?.ms;
      if (next !== null && next !== undefined) ms = Math.min(ms, Math.max(20, Math.ceil(Number(next)) + 5));
      pushMs = r?.push_ms === null || r?.push_ms === undefined ? undefined : Math.max(20, Math.ceil(Number(r.push_ms)) + 5);
    } catch { /* the next pass reads it again */ }
    if (this.closed || this.stopping || w.running) return;
    // Judged as the timer is set, not as the query ran: a lane that finished meanwhile has called
    // this again, and the later call sets the timer.
    if (pushMs !== undefined && !this.pushLane?.running) ms = Math.min(ms, pushMs);
    clearTimeout(w.timer);
    w.timer = setTimeout(() => this.wake(), ms);
    w.timer.unref();
  }

  /**
   * The claims this process holds or has just written. Never taken over by this process itself,
   * even if one's lease lapsed while the event loop was busy: its run is still going, here.
   */
  private ownTokens(): string[] { return [...this.claims.keys(), ...this.written.values()]; }

  /** Claims, as this process, the job `which` picks (SQL naming one outbox id), if no live process holds it and it is due. */
  private async claimJob(which: string, params: unknown[]): Promise<OutboxJob | undefined> {
    if (this.closed || this.stopping) return undefined;
    const n = params.length;
    return (await this.db.query<OutboxJob>(
      `update outbox o set claim = $${n + 1}, claimed_by = $${n + 2}, claimed_until = ${this.leaseUntil}, attempts = o.attempts + 1
        where o.id = (${which}) and o.state = 'pending' and o.run_after <= clock_timestamp()
          and not ${archivedTeamSql('o.team_id')}   -- an archived team's jobs wait until it is unarchived (D52)
          and (o.claimed_until is null or o.claimed_until < clock_timestamp())
          and (o.claim is null or not (o.claim = any($${n + 3}::text[])))
       returning o.id, o.kind, o.team_id, o.claim, o.payload, o.attempts`, [...params, ulid(), this.origin, this.ownTokens()])).rows[0];
  }

  /**
   * Runs every outbox job that is due and that no live process holds, oldest first, until none is
   * left: a job written by a process that stopped before finishing it, or one whose work failed
   * and has waited out its backoff. Returns how many finished. The worker calls it; a test can too,
   * with `max` to run at most that many jobs.
   */
  async drainOutbox(opts: { max?: number; lane?: 'all' | 'main' | 'push' } = {}): Promise<number> {
    const lane = opts.lane ?? 'all';
    let done = 0;
    for (let taken = 0; lane !== 'push' && taken < (opts.max ?? Infinity); taken++) {
      const job = await this.claimJob(
        `select j.id from outbox j
          where j.state = 'pending' and j.run_after <= clock_timestamp() and j.kind <> 'push'
            and (j.claimed_until is null or j.claimed_until < clock_timestamp())
            and (j.claim is null or not (j.claim = any($3::text[])))
            and not ${archivedTeamSql('j.team_id')}
          order by j.id limit 1 for update of j skip locked`, []);
      if (!job) break;
      if ((await this.runJob(job)) === 'done') done++;
    }
    // The push lane: its own loop, so a slow push service never holds up the rest.
    for (let taken = 0; lane !== 'main' && taken < (opts.max ?? Infinity) - done; taken++) {
      const job = await this.claimJob(
        `select j.id from outbox j
          where j.kind = 'push' and j.state = 'pending' and j.run_after <= clock_timestamp()
            and (j.claimed_until is null or j.claimed_until < clock_timestamp())
            and (j.claim is null or not (j.claim = any($3::text[])))
            and not ${archivedTeamSql('j.team_id')}
          order by j.id limit 1 for update of j skip locked`, []);
      if (!job) break;
      if ((await this.runJob(job)) === 'done') done++;
    }
    return done;
  }

  /**
   * The worker's push lane, beside its main pass (wake): one pass at a time, again if woken meanwhile.
   * While it runs, the worker's timer leaves push jobs out (scheduleWorker); when it finishes, it sets
   * the timer again, push jobs included, for one that fell due or waits out its backoff.
   */
  private pushLane?: { running?: Promise<void>; again: boolean };
  private wakePushes() {
    if (this.closed || this.stopping) return;
    const lane = this.pushLane ??= { again: false };
    if (lane.running) { lane.again = true; return; }
    lane.running = (async () => {
      do {
        lane.again = false;
        try { await this.drainOutbox({ lane: 'push' }); } catch (e) { if (!this.closed) log.error('the outbox worker could not read the push lane', { error: e }); }
      } while (lane.again && !this.closed && !this.stopping);
    })().finally(() => { lane.running = undefined; void this.scheduleWorker(); });
  }

  /** Runs a job this process has just claimed. */
  private async runJob(job: OutboxJob): Promise<'done' | 'lost' | 'failed'> {
    return (await this.runToken({ token: job.claim, kind: job.kind, id: job.id }, (claim) => this.perform(job, claim))).state;
  }

  /** The work a job owes, from its row alone. Each is idempotent: run again, it does nothing twice. */
  private async perform(job: OutboxJob, claim: Claim): Promise<unknown> {
    if (job.kind === 'push') return this.pushJob(job, claim);
    throw new Error(`no work for an outbox job of kind ${String(job.kind)}`);
  }

  /** The outbox's jobs, oldest first, or only those in `state`: for an admin (konjir_admin_outbox). */
  async outboxJobs(opts: { state?: OutboxState; team?: string } = {}): Promise<OutboxJobView[]> {
    return (await this.outboxPage(opts, { limit: null }, true)).items;
  }

  /** One page of the outbox's jobs, by id (W2.21). */
  async outboxPage(opts: { state?: OutboxState; team?: string }, page: PageOpts = {}, all = false) {
    const size = all ? Number.MAX_SAFE_INTEGER : pageSize(page.limit);
    const list = scoped('outbox', opts);
    const [after] = (keyOf(list, page.cursor, ['text']) ?? [null]) as [string | null];
    if (opts.team !== undefined) await this.requireTeam(opts.team);
    const rows = (await this.db.query<{ id: string; kind: OutboxKind; state: OutboxState; team_id: string;
      attempts: number; claimed_by: string | null; run_after: Date | string; last_error: string | null; created_at: Date | string;
      message: string | null; said: string | null }>(
      `select o.id, o.kind, o.state, o.team_id, o.attempts, o.claimed_by, o.run_after, o.last_error, o.created_at,
              o.payload->>'message' as message, coalesce(o.payload->'said'->>'agent', o.payload->'question'->>'agent') as said
         from outbox o
        where ($1::text is null or o.state = $1) and ($2::text is null or o.team_id = $2) and ($3::text is null or o.id > $3)
        order by o.id limit $4`, [opts.state ?? null, opts.team ?? null, after, all ? null : size + 1])).rows;
    const { rows: shown, next } = pageOf(rows, size, list, (r) => [r.id]);
    return { next, items: shown.map((r): OutboxJobView => ({
      // A push job's subject is its team and the message it is about, never what it says (0058).
      id: r.id, kind: r.kind, state: r.state, subject: r.message === null && r.said !== null ? `${r.team_id} agent ${r.said}` : `${r.team_id} message ${r.message}`,
      attempts: r.attempts, claimed_by: r.claimed_by, run_after: new Date(r.run_after).toISOString(), last_error: r.last_error,
      created_at: new Date(r.created_at).toISOString(),
    })) };
  }

  /**
   * The audit log (W2.20), newest first: the changes that leave no row of their own to say who made
   * them (grants, memberships, outbox retries), with who made each. With `team`, that team's;
   * with `subject`, those done to that grantee, person or job; with `before`, those older than the
   * event of that id, to page back past the newest `limit` (at most 500). For an admin
   * (konjir_admin_audit): konnect's own login reads it, and no session can (migration 0024).
   */
  async auditLog(opts: { team?: string; subject?: string; limit?: number; before?: number } = {}): Promise<AuditEvent[]> {
    const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 100)), 500);
    if (opts.before !== undefined && !(Number.isSafeInteger(opts.before) && opts.before > 0)) throw new Error('before is the id of an audit event, a positive whole number');
    const rows = (await this.db.query<{ id: string | number; action: AuditAction; team_id: string | null; subject: string; detail: Record<string, unknown> | null; done_by: string; done_at: Date | string }>(
      `select id, action, team_id, subject, detail, done_by, done_at from audit_event
        where ($1::text is null or team_id = $1) and ($2::text is null or subject = $2) and ($4::bigint is null or id < $4)
        order by id desc limit $3`,
      [opts.team ?? null, opts.subject ?? null, limit, opts.before ?? null])).rows;
    return rows.map((r) => ({ id: Number(r.id), action: r.action, team: r.team_id, subject: r.subject, detail: r.detail, by: r.done_by, at: new Date(r.done_at).toISOString() }));
  }

  /**
   * Retries a dead job, or one waiting out its backoff: due now, with its attempts counted afresh,
   * and every process's worker told. The audit log records who retried it (`by`; W2.20). Returns
   * whether there was such a job.
   */
  async retryOutboxJob(id: string, opts: { by: Doer }): Promise<boolean> {
    const by = doer(opts?.by);
    const r = await this.inTransaction(async (tx) => {
      const freed = await tx.query<{ kind: string; team_id: string }>(
        `update outbox set state = 'pending', attempts = 0, run_after = clock_timestamp()
          where id = $1 and (claimed_until is null or claimed_until < clock_timestamp()) returning kind, team_id`, [id]);
      if (freed.rows.length) {
        await audit(tx, by, 'outbox.retried', { team: freed.rows[0].team_id, subject: id, detail: { kind: freed.rows[0].kind } });
        await this.notifyWork(tx);
      }
      return freed.rows[0];
    });
    if (!r) return false;
    log.info(`outbox job ${r.kind} ${id} retried by ${by}`, { event: 'outbox_job_retried', id, job: r.kind, team: r.team_id, by });
    this.wake();
    return true;
  }

  // ---- Konjir's admins (W2.22, D69) -------------------------------------------

  /**
   * Konjir's admins: people, each with who made them one and when, and whether they are archived
   * (an archived admin can't sign in, so doesn't count as one left).
   */
  async admins(): Promise<{ actor: string; granted_by: Doer; granted_at: string; archived: boolean; signs_in: boolean }[]> {
    const rows = (await this.db.query<{ actor: string; granted_by: string; granted_at: Date | string; archived: boolean; signs_in: boolean }>(
      `select k.actor_id as actor, k.granted_by, k.granted_at, kj_actor_archived(k.actor_id) as archived,
              exists (select 1 from identity i where i.actor_id = k.actor_id) as signs_in
         from konjir_admin k order by k.actor_id`)).rows;
    return rows.map((r) => ({ ...r, granted_at: new Date(r.granted_at).toISOString() }));
  }

  /** Whether `actor` is a Konjir admin. */
  async isAdmin(actor: string): Promise<boolean> {
    return (await this.db.query(`select 1 from konjir_admin where actor_id = $1`, [actor])).rows.length > 0;
  }

  /**
   * Makes a person a Konjir admin (D69), recorded in the audit log as by `by`: an admin, or the
   * break-glass token. Never an agent (D30, D56), nor an archived person. Returns false if they
   * already were one, which changes and records nothing.
   */
  async makeAdmin(actor: string, opts: { by: Doer }): Promise<boolean> {
    const by = doer(opts?.by);
    return this.inTransaction(async (tx) => {
      // Under the access lock, as archiving and removing an admin are, so the last-admin rule holds against both at once.
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const a = (await tx.query<{ kind: ActorKind; archived: boolean }>(`select kind, kj_actor_archived(id) as archived from actor where id = $1`, [actor])).rows[0];
      if (!a) throw new ActorError(`no actor ${actor}`);
      if (a.kind !== 'person') throw new ActorError(`${actor} is an agent, and an agent is never a Konjir admin: only a person who signs in as themselves (D69, D30)`);
      if (a.archived) throw new ActorError(`${actor} is archived; unarchive them first`);
      const r = await tx.query(`insert into konjir_admin(actor_id, granted_by) values ($1, $2) on conflict (actor_id) do nothing returning actor_id`, [actor, by]);
      if (!r.rows.length) return false;
      await audit(tx, by, 'admin.granted', { subject: actor });
      log.warn(`${actor} made a Konjir admin by ${by}`, { event: 'admin_granted', actor, by });
      return true;
    });
  }

  /**
   * Removes a person's Konjir admin, recorded in the audit log as by `by`. The last live admin
   * can't be removed while the break-glass token is disabled (`breakGlass: false`), so Konjir is
   * never left with no way to administer it. Returns false if they weren't one.
   */
  async removeAdmin(actor: string, opts: { by: Doer; breakGlass: boolean }): Promise<boolean> {
    const by = doer(opts?.by);
    return this.inTransaction(async (tx) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const r = await tx.query(`delete from konjir_admin where actor_id = $1 returning actor_id`, [actor]);
      if (!r.rows.length) return false;
      await audit(tx, by, 'admin.revoked', { subject: actor });
      if (opts.breakGlass === false) await requireAnAdmin(tx, `${actor} is the last Konjir admin`);
      log.warn(`${actor} is no longer a Konjir admin, by ${by}`, { event: 'admin_revoked', actor, by });
      return true;
    });
  }

  /**
   * Records a use of the break-glass admin token (W2.22): the admin verb it ran, in the audit log,
   * as by ADMIN_DOER, and a warning line naming the verb (KonjirAuth's line for each request with the token is what the deployed stack's break-glass alarm counts).
   */
  async recordBreakGlass(verb: string): Promise<void> {
    await this.inTransaction((tx) => audit(tx, ADMIN_DOER, 'break_glass.used', { subject: verb }));
    log.warn(`the break-glass admin token ran ${verb}`, { event: 'break_glass_verb', verb });
  }

  // ---- actors and sessions (dynamic separation of duty) --------------------

  /**
   * Registers a person, who is also a user account by the same id, or with `owner` an agent
   * owned by that account: a user or an organization (D30). An agent is an actor of its own: it
   * holds its own sessions and authors its own versions. `by` is who added it (W2.20).
   */
  async addActor(id: string, opts: { name?: string; owner?: string; by: Doer }) {
    const { name = id, owner } = opts ?? {};
    const by = doer(opts?.by);
    if (!ACTOR_ID.test(id)) throw new ActorError(`"${id}" isn't a valid actor id: use letters, digits, '.', '_', '-' and '@', starting with a letter or digit`);
    checkText('an actor\'s id', id, MAX_NAME);
    checkText('an actor\'s name', name, MAX_NAME);
    if (id.toLowerCase() === SYSTEM_ACTOR || id.toLowerCase() === FORMER_SYSTEM_ACTOR) throw new ActorError(`"${id.toLowerCase()}" is reserved for konnect's own work`);
    if (id.toLowerCase() === ADMIN_DOER) throw new ActorError(`"${ADMIN_DOER}" is reserved: it names the admin token in what konnect records`);
    await this.requireFreeName(id, 'ActorError');
    const ownerAccount = owner === undefined ? undefined : await this.findAccount(owner);
    if (owner !== undefined && !ownerAccount) {
      if ((await this.findActor(owner))?.kind === 'agent') throw new ActorError(`${owner} is an agent; an agent's owner must be a person or an organization`);
      throw new ActorError(`no account ${owner} to own ${id}`);
    }
    if (ownerAccount?.archived) throw new ActorError(`${owner} is archived, so it can't own a new agent; unarchive it first`);
    try {
      await this.db.transaction(async (tx) => {
        if (owner === undefined) await tx.query(`insert into account(id, kind, name, created_by) values ($1, 'user', $2, $3)`, [id, name, by]);
        await tx.query(`insert into actor(id, name, kind, owner_id, created_by) values ($1, $2, $3, $4, $5)`,
          [id, name, owner === undefined ? 'person' : 'agent', owner ?? null, by]);
      });
    } catch (e) {
      // Another admin call added it between the check and the insert.
      if (/actor_pkey|actor_id_lower/.test(String(e))) throw new NameTakenError(`actor ${id} already exists`, undefined, 'ActorError');
      if (/account_pkey|account_id_lower/.test(String(e))) throw new NameTakenError(`account ${id} already exists`, undefined, 'ActorError');
      if (retiredNameViolation(e)) throw new RetiredNameError(id, 'ActorError');
      throw e;
    }
  }

  private async findActor(id: string): Promise<Actor | undefined> {
    return (await this.db.query<Actor>(
      `select id, name, kind, owner_id as owner from actor where id = $1`, [id])).rows[0];
  }

  /** Whether an actor's account is deleted (deleteOwnAccount, migration 0060): a deleted person, or an agent of one. */
  private async deletedActor(id: string): Promise<boolean> {
    return (await this.db.query<{ deleted: boolean }>(`select kj_actor_deleted($1) as deleted`, [id])).rows[0].deleted;
  }

  /** Whether an actor is archived: by itself, or, for an agent, through its owner (D52); as kj_actor_archived computes it. */
  private async archivedActor(id: string): Promise<boolean> {
    return (await this.db.query<{ archived: boolean }>(`select kj_actor_archived($1) as archived`, [id])).rows[0].archived;
  }

  /** An actor, with the account that owns it when it's an agent. */
  async actor(id: string): Promise<Actor> {
    const a = await this.findActor(id);
    if (!a) throw new ActorError(`no actor ${id}`);
    return a;
  }

  /**
   * Every actor, or with `owner` that account's agents. Archived actors (D52), and agents of an
   * archived account, are left out; with `archived`, they are listed too, and every actor says
   * whether it is archived.
   */
  async listActors(opts: { owner?: string; archived?: boolean } = {}): Promise<Actor[]> {
    return this.actorRows(opts);
  }

  /** One page of listActors, by id (W2.21). */
  async actorsPage(opts: { owner?: string; archived?: boolean }, page: PageOpts = {}) {
    const size = pageSize(page.limit);
    const list = scoped('actors', opts);
    const [after] = (keyOf(list, page.cursor, ['text']) ?? [null]) as [string | null];
    const { rows, next } = pageOf(await this.actorRows(opts, after, size + 1), size, list, (r) => [r.id]);
    return { items: rows, next };
  }

  private async actorRows(opts: { owner?: string; archived?: boolean }, after: string | null = null, limit: number | null = null): Promise<Actor[]> {
    const rows = (await this.db.query<Actor & { archived: boolean }>(
      `select id, name, kind, owner_id as owner, kj_actor_archived(id) as archived from actor
        where ($1::text is null or owner_id = $1) and ($2 or not kj_actor_archived(id)) and ($3::text is null or id > $3)
        order by id limit $4`, [opts.owner ?? null, !!opts.archived, after, limit])).rows;
    return opts.archived ? rows : rows.map(({ archived: _, ...a }) => a);
  }

  /**
   * Opens a session for an actor in one team, and returns its bearer
   * token: random, not a sortable ULID. This is the only time the token is shown. The database
   * stores only its sessionKey, as the session's id (P1), and every other method takes the token
   * and hashes it. An agent holds at most one open session (ENF4), so a person's agents each hold
   * their own, and one that holds a session open is refused another. A person's hand-issued
   * sessions are one machine of theirs (TOKEN_MACHINE, D103): one open at a time, refused while one
   * is, as before; it ends none of their sign-ins elsewhere, and none of those ends it.
   *
   * The actor must be able to reach the team. Without `team`, it is the one team the actor
   * can reach. An agent's access is checked against its owner's as the session opens, and on
   * every write after: it is its own grant, never more than its owner's (D30). `by` is who opened
   * it (W2.20).
   */
  async openSession(actorId: string, opts: { team?: string; by: Doer; until?: Date | string }): Promise<string> {
    const by = doer(opts?.by);
    const actor = await this.findActor(actorId);
    if (!actor) throw new ActorError(`no actor ${actorId}; add it first`);
    if (await this.archivedActor(actorId)) {
      throw new ActorError(actor.kind === 'agent' && !(await this.db.query(`select 1 from actor where id = $1 and archived_at is not null`, [actorId])).rows.length
        ? `${actorId}'s owner ${actor.owner} is archived, so ${actorId} opens no session; unarchive ${actor.owner} first`
        : `${actorId} is archived, so it opens no session; unarchive it first`);
    }
    let team = opts.team;
    if (team === undefined) {
      const reach = await this.reachable(actorId);
      if (reach.length !== 1) {
        throw new AccessError(reach.length
          ? `${actorId} can reach the teams ${reach.join(', ')}; name the one to open the session in`
          : `${actorId} has no access to any team; grant it access to one first`);
      }
      team = reach[0];
    }
    await this.requireLiveTeam(team, 'opens no session');
    const id = newSessionToken();
    try {
      await this.inTransaction(async (tx, signal) => {
        await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
        // A hand-issued session of theirs that expired is over (W2.22): it is ended now, so it holds no place (ENF4).
        await tx.query(`update session set ended_at = now(), ended_by = $2
          where actor_id = $1 and ended_at is null and grant_id is null and expires_at <= now()`, [actorId, by]);
        // A job's session (JOB3) ends with its job, at the latest when the job's four hours are up.
        await insertSession(tx, id, {
          actor: actorId, team: team!, machine: actor.kind === 'agent' ? AGENT_MACHINE : TOKEN_MACHINE,
          ...(opts.until === undefined ? { ttlS: this.sessions.handIssuedTtlS } : { until: opts.until }), by,
        });
        // Checked as it opens, and again on every use (session), so a grant revoked meanwhile still binds it.
        const access = await accessIn(tx, actorId, team);
        if (!access.level) {
          throw new AccessError(`${actorId} has no access to team ${team}`
            + (actor.kind === 'agent' ? `: an agent's access is its own grant there, never more than its owner ${actor.owner}'s` : ''));
        }
      });
    } catch (e) {
      if (String(e).includes('one_open_session_per_machine')) {
        throw new ActorError(`${actorId} already has an open session; end it before opening another`);
      }
      // Archived since the checks above: the database refuses it too (session_openable).
      if (/is archived/.test(String(e))) throw new TenancyError(String((e as Error).message ?? e));
      throw e;
    }
    return id;
  }

  /**
   * End a session, revoking its token, and tell listeners so its open streams close (D41).
   * The session is named by its token, by its sessionKey (`{ key }`, as whoami and events give
   * it), or by its actor (`{ actor }`: every open session it holds, one for an agent, one on each
   * machine for a person, D103), since the token is shown only once. Returns the ended session's
   * sessionKey (by actor, the first of them by id; endSessions gives them all), or null if there was
   * no such open session. Each event names its session by sessionKey, never by its token. Who ended
   * it is recorded (W2.20): `by`, such as an admin, or with `signingOut` the session's own actor.
   */
  async endSession(which: string | { key: string } | { actor: string }, opts: { by: Doer } | { signingOut: true }): Promise<string | null> {
    return (await this.endSessionsBy(which, enderOf(opts)))[0] ?? null;
  }

  /** As endSession, returning every session it ended, by sessionKey, in id order: by actor, all of its open sessions. */
  async endSessions(which: string | { key: string } | { actor: string }, opts: { by: Doer } | { signingOut: true }): Promise<string[]> {
    return this.endSessionsBy(which, enderOf(opts));
  }

  /** endSession's and endSessions' work: `by` is who ended them, or null for each session's own actor, signing out. */
  private async endSessionsBy(which: string | { key: string } | { actor: string }, by: string | null): Promise<string[]> {
    return this.inTransaction(async (tx, signal) => {
      const r = typeof which === 'object' && 'actor' in which
        ? await tx.query<{ id: string; actor_id: string }>(`update session set ended_at = now(), ended_by = coalesce($2, actor_id) where actor_id = $1 and ended_at is null returning id, actor_id`, [which.actor, by])
        : typeof which === 'string'
          // By its token: a grant's session by its current access token, expired or not, so signing out still works.
          ? await tx.query<{ id: string; actor_id: string }>(`update session s set ended_at = now(), ended_by = coalesce($2, s.actor_id)
              where s.ended_at is null and (s.token_key = $1 or (s.token_key is null and s.id = $1)) returning s.id, s.actor_id`, [sessionKey(which), by])
          : await tx.query<{ id: string; actor_id: string }>(`update session set ended_at = now(), ended_by = coalesce($2, actor_id) where id = $1 and ended_at is null returning id, actor_id`, [which.key, by]);
      const ended = r.rows.map((x) => x.id).sort();
      if (!ended.length) return [];
      for (const id of ended) await signal({ session: 'ended', id });
      return ended;
    });
  }

  /** Which of the session `tokens` still reach their open session, in one query (an expired access token doesn't). */
  async openSessions(tokens: string[]): Promise<Set<string>> {
    if (!tokens.length) return new Set();
    const keys = new Map(tokens.map((t) => [sessionKey(t), t]));
    const r = await this.db.query<{ key: string }>(
      `select coalesce(s.token_key, s.id) as key from session s
        where s.ended_at is null and (s.token_key = any($1) or (s.token_key is null and s.id = any($1)))
          and (s.expires_at is null or s.expires_at > now())`, [[...keys.keys()]]);
    return new Set(r.rows.map((x) => keys.get(x.key)!));
  }

  /**
   * The agents of `team` with an open session there among the sessions with these ids, in one
   * query: for konjir_list_members, the agents listening for messages on this server (their
   * sessions' ids being those of its listen streams). Only an agent's own session counts, never its
   * owner's, and only a session of `team`, so no other team's shows.
   */
  async agentsListeningIn(team: string, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const r = await this.db.query<{ actor_id: string }>(
      `select distinct s.actor_id from session s join actor a on a.id = s.actor_id left join oauth_grant g on g.id = s.grant_id
        where s.id = any($1) and s.team_id = $2 and a.kind = 'agent' and ${OPEN_SESSION}`, [ids, team]);
    return new Set(r.rows.map((x) => x.actor_id));
  }

  /**
   * Which of the sessions with these ids are still open, in one query, whatever their access
   * tokens' expiry: a grant's session lives until it ends or its grant lapses (D55). A listen
   * stream lives as long as its session (D41).
   */
  async liveSessions(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const r = await this.db.query<{ id: string }>(
      `select s.id from session s left join oauth_grant g on g.id = s.grant_id where s.id = any($1) and ${OPEN_SESSION}`, [ids]);
    return new Set(r.rows.map((x) => x.id));
  }

  /**
   * The session a bearer token reaches now: its id (the key whoami and events name it by), when
   * its token expires (a hand-issued one when the session does, W2.22), and its actor and the
   * actor's kind, or undefined. `admin` says whether the session runs the admin verbs (W2.22, D69, D111): only a
   * Konjir admin's own session, signed in with the identity provider, and only while they are
   * one, which this reads on every request. An agent's session, and a hand-issued one, never does. `job`: the session is a live job's
   * agent's, opened by konnect for it (JOB3), whose lease still runs and whose runner's session is still
   * open: a server that turns hand-issued tokens off still takes it, and only then.
   */
  async liveSession(token: string): Promise<{ id: string; expiresAt: Date | null; granted: boolean; job: boolean; actor: string; kind: ActorKind; admin: boolean } | undefined> {
    const s = await this.foundSession(token);
    return s && {
      id: s.id, expiresAt: s.expires_at, granted: s.grant_id !== null, job: false, actor: s.actor_id, kind: s.kind,
      admin: s.kind === 'person' && s.grant_id !== null && s.konjir_admin,
    };
  }

  /**
   * Runs `fn` as one request (request.ts): inside it, a token's session is read once, however many
   * times it is looked up (session, liveSession, webSession and what reads through them), and a
   * session ended inside it is found ended by the next lookup. Nothing is kept once it is over:
   * `end`, or, when `fn` returns a promise, its settling, ends it. The server runs each request to
   * /mcp and /api in one.
   */
  request<T>(fn: (end: () => void) => T): T {
    return this.requests.run(fn);
  }

  private readonly requests = new Requests();

  /**
   * The session `token` reaches now, in one statement (findSession), read once in a request
   * (request): and, when its grant has a refresh's successor sealed, the seal cleared (accessUsed),
   * once.
   */
  private foundSession(token: string): Promise<FoundSession | undefined> {
    return this.requests.find(sessionKey(token), async (key) => {
      const s = await findSession(this.db, key);
      if (s?.sealed && s.grant_id) await this.accessUsed(s.grant_id, key);
      return s;
    });
  }

  /**
   * A grant's access token was presented, in an authenticated request (foundSession): its
   * refresh's successor is in use, so the seals that would answer a retry of the refresh before it
   * (refreshGrant, sameRefresh) are cleared, and a retry after this is a replay. Run only when the
   * session's query found a seal (0059's partial index), and clears only while the token's key,
   * `key`, is still the grant's open session's access token's, judged in the same statement: a
   * request with the access token before a refresh, checked before that refresh committed, clears
   * nothing that refresh sealed.
   */
  private async accessUsed(grantId: string, key: string) {
    await this.db.query(
      `update oauth_refresh_token t set successor = null
        where t.grant_id = $1 and t.successor is not null
          and exists (select 1 from session s where s.grant_id = $1 and s.token_key = $2 and s.ended_at is null)`,
      [grantId, key]);
  }

  /**
   * The team and actor of the open session whose token is `token`, or undefined if it isn't
   * open: what a listen stream may subscribe to (D50). One query, with no access check: a
   * session's team and actor never change, and one that has lost its access is ended, which
   * closes its streams (D41). It reads, as sessionOpen does, and isn't a use of the token (accessUsed).
   */
  async sessionScope(token: string): Promise<{ team: string; actor: string } | undefined> {
    const r = await this.db.query<{ team: string; actor: string }>(
      `select s.team_id as team, s.actor_id as actor from session s where ${LIVE_SESSION}`, [sessionKey(token)]);
    return r.rows[0];
  }

  /** Whether `token` reaches an open session: it is still good, and, for an access token, hasn't expired. */
  async sessionOpen(token: string): Promise<boolean> {
    const r = await this.db.query(`select 1 from session s where ${LIVE_SESSION}`, [sessionKey(token)]);
    return r.rows.length > 0;
  }

  private async session(token: string): Promise<Session> {
    const f = await this.foundSession(token);
    if (!f) throw new RoleError('no open session for that token');
    const s: Session = { id: f.id, actor_id: f.actor_id, team: f.team, kind: f.kind, owner: f.owner, access: toAccess({ rank: f.rank }) };
    // Access is computed on each request, so a session narrows the moment its access (or, for an
    // agent, its owner's) does. One that can no longer reach its team at all is ended here, if
    // no change of access ended it already, and its streams are told (D41).
    if (!s.access.level) {
      this.requests.forget({ actors: [s.actor_id] });
      await this.endUnreachable([s.actor_id]);
      throw new AccessError(`${s.actor_id} can no longer reach team ${s.team}; its session has ended`);
    }
    return s;
  }

  /**
   * Who signs in with `token`, for the web's check of a person's session (WebPeople): the actor's
   * name and whether they are a Konjir admin, read with the session (foundSession). Refused as
   * session refuses.
   */
  async sessionPerson(token: string): Promise<{ name: string; konjirAdmin: boolean }> {
    await this.session(token);
    const f = (await this.foundSession(token))!;
    return { name: f.name, konjirAdmin: f.konjir_admin };
  }

  /** The team a session works in, which its actor can still reach (TEN12). */
  async sessionTeam(sessionId: string): Promise<string> {
    return (await this.session(sessionId)).team;
  }

  // ---- For modules beside the engine (artifacts, libs/artifacts): who a session is, and what it may
  // read and send to, without their knowing the engine's tables. Each takes a session token, as
  // every verb does, and checks it as they do.

  /** The installation's own settings (migration 0073): its modules define their keys here. */
  get settings(): Settings { return this.settingsMade ??= new Settings(this.db); }
  private settingsMade?: Settings;

  /** Who a session is, in its team: its actor, kind and owner, whether it owns the team and whether it is a Konjir admin. */
  async whoIs(token: string): Promise<SessionWho> {
    const s = await this.session(token);
    return {
      team: s.team, actor: s.actor_id, kind: s.kind, owner: s.owner,
      owns_team: s.kind === 'person' && await ownsTeam(this.db, s.actor_id, s.team),
      admin: (await this.foundSession(token))?.konjir_admin ?? false,
    };
  }

  /**
   * The conversation `to` names from the session's side: '#name' a channel of its team, else a
   * member (`@name` or `name`), the direct conversation between them. Refused as sending is: a
   * channel the team doesn't have, or someone who isn't a member.
   */
  async conversationTo(token: string, to: string): Promise<ConversationRef> {
    const s = await this.session(token);
    const given = typeof to === 'string' ? to.trim() : '';
    if (given.startsWith('#')) {
      await this.requireMember(this.db, s);
      const c = await this.channelIn(this.db, s.team, given.slice(1));
      return { channel_id: c.id, channel: c.name };
    }
    const id = memberName(given);
    const members = await this.membersIn(this.db, s.team);
    if (!members.some((h) => h.id === id) || id === s.actor_id) {
      throw new AccessError(id === s.actor_id ? `${id} is you: a direct conversation is with another member of team ${s.team}` : `${given} is not a member of team ${s.team}: konjir_list_members lists who is`);
    }
    const [a, b] = [s.actor_id, id].sort();
    return { dm: [a, b] };
  }

  /**
   * Whether the session may read a conversation of its team: any channel of it, for a member, a direct
   * conversation it is in, or one its own agent is in (its owner reads its direct messages). With
   * `send`, whether it may send there: a channel of its team, or a direct conversation it is in.
   * The conversation as the session names it (`#general`, or the other member) comes with it. A
   * channel deleted (migration 0076) is read by no one, and `gone`: what was in it is as good as
   * deleted, for everyone, while it waits to be purged or restored.
   */
  async conversationAccess(token: string, c: ConversationRef, team?: string): Promise<{ read: boolean; send: boolean; label: string; to: string | null; gone?: true }> {
    const s = await this.session(token);
    if (team !== undefined && team !== s.team) return { read: false, send: false, label: '', to: null };
    if ('channel_id' in c) {
      const r = (await this.db.query<{ name: string; deleted: boolean }>(`select name, deleted_at is not null as deleted from channel where id = $1 and team_id = $2`, [c.channel_id, s.team])).rows[0];
      if (!r) return { read: false, send: false, label: '', to: null };
      if (r.deleted) return { read: false, send: false, label: '', to: null, gone: true };
      // A team's channels are its members': someone who only reads a public team holds nothing in
      // it, and neither reads nor sends there (channelMembers).
      if (!(await this.isMember(this.db, s.team, s.actor_id))) return { read: false, send: false, label: '', to: null };
      return { read: true, send: true, label: `#${r.name}`, to: `#${r.name}` };
    }
    const [a, b] = c.dm;
    if (s.actor_id === a || s.actor_id === b) {
      const other = s.actor_id === a ? b : a;
      return { read: true, send: true, label: `@${other}`, to: other };
    }
    if (s.kind !== 'person') return { read: false, send: false, label: '', to: null };
    const readers = readersOf(await this.membersIn(this.db, s.team));
    const read = readers.get(a) === s.actor_id || readers.get(b) === s.actor_id;
    return { read, send: false, label: read ? `@${a} and @${b}` : '', to: null };
  }

  /**
   * Messages of the session's team by id, for a module that points at them (pins, libs/pins): each
   * with its conversation; an id the team has no message of is left out. It says nothing of who may
   * read them: the module asks conversationAccess of each conversation.
   */
  async messagesById(token: string, ids: string[]): Promise<Map<string, { conversation: ConversationRef; message: ChannelMessage | Message }>> {
    const s = await this.session(token);
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((i) => typeof i === 'string' && i.length <= 100))].slice(0, 500);
    const out = new Map<string, { conversation: ConversationRef; message: ChannelMessage | Message }>();
    if (!wanted.length) return out;
    const inChannels = (await this.db.query<ChannelMessageRow & { channel_id: string }>(
      `select ${CHANNEL_MESSAGE_COLUMNS}, m.channel_id from channel_message m join channel c on c.id = m.channel_id where m.id = any($1::text[]) and m.team_id = $2`, [wanted, s.team])).rows;
    for (const r of inChannels) out.set(r.id, { conversation: { channel_id: r.channel_id, channel: r.channel }, message: channelMessageOf(r) });
    const direct = (await this.db.query<MessageRow>(
      `select ${MESSAGE_COLUMNS} from message m left join message_receipt r on r.message_id = m.id where m.id = any($1::text[]) and m.team_id = $2`, [wanted, s.team])).rows;
    for (const r of direct) {
      const { read_at: _unread, ...message } = messageOf(r);
      out.set(r.id, { conversation: { dm: [r.sent_by, r.sent_to].sort() as [string, string] }, message: { ...message, read_at: null } });
    }
    return out;
  }

  /**
   * Tells the people who read a conversation of the session's team that something of it changed
   * which no message carries (its pins, libs/pins): every person who is a member, for a channel; for
   * a direct conversation, the two in it who are people and the owner of an agent in it. Their
   * app's live stream re-reads what it shows. Agents aren't told: nothing waits for them.
   */
  async signalConversation(token: string, c: ConversationRef): Promise<void> {
    const s = await this.session(token);
    // Nothing is written: the transaction carries the signals, as konnect's own login reads who is a member (as conversationAccess does).
    await this.inTransaction(async (tx, signal) => {
      const members = await this.membersIn(tx, s.team);
      const people = new Set(members.filter((h) => h.kind === 'person').map((h) => h.id));
      let told: string[];
      if ('channel_id' in c) told = [...people];
      else {
        const readers = readersOf(members);
        told = [...c.dm, ...c.dm.map((x) => readers.get(x))].filter((x): x is string => !!x && people.has(x));
      }
      for (const actor of [...new Set(told)].sort()) await signal({ inbox: 'actor', team: s.team, actor });
    });
  }

  /** Writes a line of the audit log, for a module beside the engine (its actions are AUDIT_ACTIONS). */
  async recordAudit(by: string, action: ModuleAuditAction, e: { team?: string | null; subject: string; detail?: Record<string, unknown> }): Promise<void> {
    // Each action a module may record, written out, so the write-actors scan sees each.
    const q = this.db; const doer = by as Doer;
    switch (action) {
      case 'artifact.made': return audit(q, doer, 'artifact.made', e);
      case 'artifact.version_added': return audit(q, doer, 'artifact.version_added', e);
      case 'artifact.edit_changed': return audit(q, doer, 'artifact.edit_changed', e);
      case 'artifact.deleted': return audit(q, doer, 'artifact.deleted', e);
      case 'artifact.published': return audit(q, doer, 'artifact.published', e);
      case 'artifact.unpublished': return audit(q, doer, 'artifact.unpublished', e);
      case 'setting.changed': return audit(q, doer, 'setting.changed', e);
      case 'upload.sent': return audit(q, doer, 'upload.sent', e);
      case 'upload.deleted': return audit(q, doer, 'upload.deleted', e);
      case 'pin.added': return audit(q, doer, 'pin.added', e);
      case 'pin.changed': return audit(q, doer, 'pin.changed', e);
      case 'pin.removed': return audit(q, doer, 'pin.removed', e);
      default: throw new Error(`a module records only its own actions in the audit log, not ${String(action)}`);
    }
  }

  /**
   * The channels of the session's team, every member's to read, for a reference to one
   * (docs/plans/konnect-references.md): with `names`, those so named; else those whose names have
   * `query` (all, without), those that start with it first, then by name, up to `limit` (50; 500 at most).
   */
  async teamChannels(token: string, opts: { query?: string | null; names?: string[] | null; limit?: number | null } = {}): Promise<{ team: string; channels: { name: string; made_by: string | null; made_at: string }[] }> {
    const s = await this.session(token);
    const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 50)) || 50, 1), 500);
    const rows = Array.isArray(opts.names)
      ? (await this.db.query<{ name: string; made_by: string | null; made_at: Date | string }>(
        `select name, made_by, made_at from channel where team_id = $1 and deleted_at is null and name = any($2::text[]) order by name limit $3`, [s.team, opts.names.filter((n) => typeof n === 'string').slice(0, 500), limit])).rows
      : (await this.db.query<{ name: string; made_by: string | null; made_at: Date | string }>(
        `select name, made_by, made_at from channel where team_id = $1 and deleted_at is null and ($2 = '' or strpos(name, $2) > 0) order by strpos(name, $2) = 1 desc, name limit $3`,
        [s.team, typeof opts.query === 'string' ? opts.query.trim().toLowerCase().replace(/^#/, '').slice(0, 100) : '', limit])).rows;
    return { team: s.team, channels: rows.map((r) => ({ name: r.name, made_by: r.made_by, made_at: iso(r.made_at)! })) };
  }

  /** Whether a team is there and not archived: a public link of its shows nothing otherwise. */
  async teamLive(team: string): Promise<boolean> {
    return !!(await this.teamRow(team));
  }

  /**
   * The authorization server's lifetimes and limits (D55). An access token lives `accessTtlS`
   * (15 minutes); a grant lives `refreshTtlS` (30 days) past its last refresh; an authorization
   * code `codeTtlS`; a sign-in has `requestTtlS` to be consented to. A refresh token presented
   * again within `refreshRetryS` (2 minutes) of its use, before its successor is used (its refresh
   * token or its access token presented), is a retry whose answer was lost, and gets that answer
   * again; after its successor is used, or later, a replay, which revokes its grant (refreshGrant). A person owns at most `agentsPerPerson` agents
   * they made themselves.
   */
  readonly oauth = { accessTtlS: 900, refreshTtlS: 30 * 86_400, codeTtlS: 60, requestTtlS: 1200, refreshRetryS: 120, agentsPerPerson: 1000 };
  /**
   * How long a hand-issued session lasts (openSession, W2.22): 30 days by default
   * (KONJIR_HAND_ISSUED_TOKEN_DAYS for `konnect-server`). Once it expires, its token is refused like
   * an ended session's.
   */
  readonly sessions = { handIssuedTtlS: 30 * 86_400 };

  /**
   * The person an identity provider says signed in (D55). An identity is the provider's own stable
   * id for someone (`subject`: GitHub's numeric user id), never their login, which can change
   * hands. konnect is by invitation: an identity with no person signs up only if an invitation to a
   * team waits for it (konjir_invite, by that identity), or it is the initial admin while konnect has
   * no admin; anyone else is refused (SignUpClosedError) and nothing is made. An admin adds someone
   * else by making the person and linking the identity (linkIdentity). The first time an identity
   * signs in, it signs up: a new person, and their user account,
   * named after their login (lowercased), or, if a live or archived account or actor holds that
   * name in any case (D52), or it is reserved, a variant of it (signUpNames). An existing person is
   * never matched by name: an admin links one to an identity (linkIdentity). A person who is
   * archived, or whose identity is linked to an archived person, doesn't sign in.
   */
  async signInWith(who: { provider: string; subject: string; login: string; name?: string }): Promise<{ actor: string; created: boolean }> {
    const person = await this.signInWithIdentity(who);
    await this.grantInitialAdmin(person.actor, who);
    return person;
  }

  /**
   * The first admin (KONJIR_INITIAL_ADMIN, docs/plans/konnect-pwa-self-hosting.md, part 5): a GitHub
   * login (`stub` beside it, for a local server's tests) that is made a Konjir admin when it signs in
   * while konnect has no admin at all, archived ones included, so a new konnect needs neither the admin
   * token nor a CLI call to start. Once konnect has an admin it does nothing, so a login that later
   * changes hands on GitHub gains nothing. Unset by default; startServer sets it.
   */
  readonly initialAdmin: { login?: string } = {};

  /**
   * Self-registration: whether anyone may sign up uninvited, and any person make a team. Off, and
   * no setting turns it on (Lee, 2026-12-15): konnect is by invitation (signInWith), and only a
   * Konjir admin makes teams (teamMakerRefusal). Tests, and konnect-local's seed, turn it on to make
   * people and teams the way they were made before.
   */
  readonly selfRegistration = { open: false };

  /** Whether `who`, with no person yet, may sign up: an invitation waits for that identity, or it is the initial admin while konnect has none. */
  private async maySignUp(who: { provider: string; subject: string; login: string }): Promise<boolean> {
    if (this.selfRegistration.open) return true;
    if ((await this.db.query(`select 1 from team_invitation i where i.provider = $1 and i.subject = $2 and ${liveInvitation('i.')} limit 1`, [who.provider, who.subject])).rows.length) return true;
    const want = this.initialAdmin.login?.trim().toLowerCase();
    if (!want || ![GITHUB_PROVIDER, 'stub'].includes(who.provider) || who.login.trim().toLowerCase() !== want) return false;
    return !(await this.db.query(`select 1 from konjir_admin limit 1`)).rows.length;
  }

  /** Why `person` can't make a team: only a Konjir admin makes one (Lee, 2026-12-15). Undefined for an admin. */
  async teamMakerRefusal(person: string): Promise<string | undefined> {
    if (this.selfRegistration.open || await this.isAdmin(person)) return undefined;
    return 'only a Konjir admin makes teams here: ask one to make the team, or ask a team\'s owner to invite you';
  }

  private async grantInitialAdmin(actor: string, who: { provider: string; login: string }): Promise<void> {
    const want = this.initialAdmin.login?.trim().toLowerCase();
    if (!want || ![GITHUB_PROVIDER, 'stub'].includes(who.provider) || who.login.trim().toLowerCase() !== want) return;
    const made = await this.inTransaction(async (tx) => {
      // Under the access lock, as makeAdmin is, so two first sign-ins at once make one admin.
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      if ((await tx.query(`select 1 from konjir_admin limit 1`)).rows.length) return false;
      // Recorded as konnect's own work (SYSTEM_ACTOR): no one ran a verb, the setting did.
      await tx.query(`insert into konjir_admin(actor_id, granted_by) values ($1, $2)`, [actor, SYSTEM_ACTOR]);
      await audit(tx, SYSTEM_ACTOR, 'admin.granted', { subject: actor, detail: { initial_admin: true } });
      return true;
    });
    if (made) log.warn(`${actor} made the first Konjir admin on signing in as ${who.provider} ${who.login} (KONJIR_INITIAL_ADMIN)`, { event: 'admin_granted', actor, by: SYSTEM_ACTOR, initial: true });
  }

  private async signInWithIdentity(who: { provider: string; subject: string; login: string; name?: string }): Promise<{ actor: string; created: boolean }> {
    if (!IDP_NAME.test(who.provider) || !IDP_SUBJECT.test(who.subject)) throw new ActorError('that identity provider gave no usable identity');
    const login = who.login.trim();
    if (!login || login.length > 200) throw new ActorError('that identity provider gave no usable login');
    const name = (who.name?.trim() || login).slice(0, 200);
    const linked = async () => {
      const id = (await this.db.query<{ actor_id: string }>(
        `update identity set login = $3, last_seen_at = now() where provider = $1 and subject = $2 returning actor_id`,
        [who.provider, who.subject, login])).rows[0]?.actor_id;
      if (id && await this.archivedActor(id)) throw new ArchivedSignInError(`${id} is archived, so it can't sign in; an admin can unarchive it`);
      return id;
    };
    const known = await linked();
    if (known) return { actor: known, created: false };
    if (!(await this.maySignUp({ ...who, login }))) {
      throw new SignUpClosedError(`konnect here is by invitation, and no invitation waits for @${login}: ask a team's owner to invite @${login}, then sign in again`);
    }
    // A login that reads as an existing person's agent, `<person>-<label>`, signs up as gh_<login>,
    // so no one passes for someone's agent, or takes a name that person's agent would have (D30).
    const base = login.toLowerCase();
    const prefixes = [...base.matchAll(/-/g)].map((m) => base.slice(0, m.index));
    // An agent's owner is a person or an organization (D30).
    // A deleted account's old name counts as a person's (migration 0060): `<old>-x` is never anyone's.
    const people = prefixes.length ? new Set((await this.db.query<{ id: string }>(
      `select lower(id) as id from actor where kind = 'person' and lower(id) = any($1)
       union select lower(id) from account where kind = 'organization' and lower(id) = any($1)
       union select p from unnest($1::text[]) p where exists (select 1 from retired_name r where r.digest = kj_name_digest(p))`, [prefixes])).rows.map((r) => r.id)) : new Set<string>();
    const agentLike = (name: string) => [...name.matchAll(/-/g)].some((m) => people.has(name.slice(0, m.index)));
    for (const candidate of signUpNames(login, agentLike)) {
      try {
        await this.requireFreeName(candidate, 'ActorError');
        await this.db.transaction(async (tx) => {
          // A sign-up is the person's own: they made their account, and linked their identity (W2.20).
          await tx.query(`insert into account(id, kind, name, created_by) values ($1, 'user', $2, $1)`, [candidate, name]);
          await tx.query(`insert into actor(id, name, kind, created_by) values ($1, $2, 'person', $1)`, [candidate, name]);
          await tx.query(`insert into identity(provider, subject, actor_id, login, linked_by) values ($1, $2, $3, $4, $3)`, [who.provider, who.subject, candidate, login]);
        });
        return { actor: candidate, created: true };
      } catch (e) {
        // The same identity signed up at the same moment: it is that person.
        if (String(e).includes('identity_pkey')) {
          const again = await linked();
          if (again) return { actor: again, created: false };
        }
        // A name taken meanwhile, or retired by a deletion that committed meanwhile (the database's
        // refusal, retiredNameViolation): the next one.
        if (e instanceof NameTakenError || retiredNameViolation(e) || /actor_pkey|actor_id_lower|account_pkey|account_id_lower/.test(String(e))) continue;
        throw e;
      }
    }
    throw new ActorError(`no free name for ${login} to sign up with; ask an admin`);
  }


  /**
   * Links an existing person to an identity (admin), so their first sign-in with it reaches them.
   * `by` is who linked it (W2.20).
   */
  async linkIdentity(actorId: string, who: { provider: string; subject: string; login?: string }, opts: { by: Doer }) {
    const by = doer(opts?.by);
    if (!IDP_NAME.test(who.provider) || !IDP_SUBJECT.test(who.subject)) throw new ActorError('name the provider (github) and its id for the person (GitHub\'s numeric user id)');
    const a = await this.actor(actorId);
    if (a.kind !== 'person') throw new ActorError(`${actorId} is an agent: only a person signs in`);
    if (await this.deletedActor(actorId)) throw new ActorError(DELETED_FOR_GOOD(actorId));
    try {
      await this.db.query(`insert into identity(provider, subject, actor_id, login, linked_by) values ($1, $2, $3, $4, $5)`,
        [who.provider, who.subject, actorId, who.login ?? who.subject, by]);
    } catch (e) {
      if (String(e).includes('identity_pkey')) {
        const holder = (await this.db.query<{ actor_id: string }>(`select actor_id from identity where provider = $1 and subject = $2`, [who.provider, who.subject])).rows[0]?.actor_id;
        throw new ActorError(`that ${who.provider} identity is already linked to ${holder}`);
      }
      if (String(e).includes('identity_one_per_provider')) throw new ActorError(`${actorId} is already linked to a ${who.provider} identity`);
      throw e;
    }
  }

  /** A person's identities, provider and login. */
  async identities(actorId: string): Promise<{ provider: string; subject: string; login: string }[]> {
    return (await this.db.query<{ provider: string; subject: string; login: string }>(
      `select provider, subject, login from identity where actor_id = $1 order by provider`, [actorId])).rows;
  }

  /**
   * Registers a public client (RFC 7591): one with no secret, as every MCP client is, that receives
   * codes only at `redirectUris` (validRedirectUri). Returns its client id.
   */
  async registerClient(c: { name?: string; redirectUris: string[] }): Promise<OAuthClient> {
    const uris = [...new Set(c.redirectUris)];
    if (!uris.length || uris.length > 10) throw new OAuthGrantError('invalid_redirect_uri', 'register 1 to 10 redirect URIs');
    for (const u of uris) {
      if (validRedirectUri(u, this.appRedirects.devSchemes)) continue;
      const shown = u.slice(0, 200);
      if (trailingDotHost(u)) throw new OAuthGrantError('invalid_redirect_uri', `${shown} isn't a redirect URI konnect sends codes to: its host ends in a dot, which konnect doesn't allow (the consent page couldn't name it), so write the host without the trailing dot`);
      throw new OAuthGrantError('invalid_redirect_uri', `${shown} isn't a redirect URI konnect sends codes to: use https, or http on a loopback address, with no fragment or credentials${this.appRedirects.devSchemes ? `; the only app schemes are konnect's own development builds', ${APP_DEV_REDIRECT_URIS.join(', ')}` : ''}`);
    }
    const name = (c.name ?? '').trim().slice(0, 200) || 'An MCP client';
    const id = `kjcl_${randomBytes(18).toString('base64url')}`;
    await this.pruneClients();
    await this.db.query(`insert into oauth_client(id, name, redirect_uris) values ($1, $2, $3)`, [id, name, uris]);
    return { id, name, redirectUris: uris };
  }

  /**
   * Deletes registered clients no one uses: one never used a day after it registered, and one
   * unused for 30 days with no grant still live. Returns how many.
   */
  async pruneClients(): Promise<number> {
    return (await this.db.query(
      `delete from oauth_client c
        where (c.last_used_at is null and c.created_at < now() - interval '1 day'
               or c.last_used_at < now() - interval '30 days')
          and not exists (select 1 from oauth_grant g where g.client_id = c.id and g.revoked_at is null and g.expires_at > now())
          and not exists (select 1 from oauth_code k where k.client_id = c.id and k.expires_at > now())
       returning c.id`)).rows.length;
  }

  /** A registered client, or undefined. With `use`, it counts as used now (pruneClients). */
  async oauthClient(id: string, opts: { use?: boolean } = {}): Promise<OAuthClient | undefined> {
    const r = (await this.db.query<{ id: string; name: string; redirect_uris: string[] }>(opts.use
      ? `update oauth_client set last_used_at = now() where id = $1 returning id, name, redirect_uris`
      : `select id, name, redirect_uris from oauth_client where id = $1`, [id])).rows[0];
    return r && { id: r.id, name: r.name, redirectUris: r.redirect_uris };
  }

  /**
   * Starts an authorization (GET /oauth/authorize), already checked against its client. Returns two
   * secrets, each stored only as its key: `binding`, for the browser's cookie, and `state`, for the
   * identity provider, so the provider's answer counts only in the browser that asked, with the
   * state it was given (CSRF). Old requests and codes are cleared as it goes.
   */
  async beginAuthorization(r: { provider: string; clientId: string; redirectUri: string; clientState?: string; codeChallenge: string; scope?: string; resource?: string; step?: { n: number; of: number } | null }): Promise<{ binding: string; state: string }> {
    if (!PKCE_CHALLENGE.test(r.codeChallenge)) throw new OAuthGrantError('invalid_request', 'code_challenge must be an S256 challenge: 43 base64url characters');
    // Display only: kept when it is one, checked again here, never otherwise.
    const step = r.step ? signInStep(String(r.step.n), String(r.step.of)) : null;
    const binding = randomBytes(32).toString('base64url');
    const state = randomBytes(32).toString('base64url');
    // An expired request is kept 2 hours, unusable, so a late consent form can be told it expired:
    // as a tombstone, its keys and times only, what signInStatus reads. The update's condition is
    // migration 0021's index predicate, so it reaches only those not yet made tombstones.
    await this.db.query(`delete from oauth_request where expires_at < now() - interval '2 hours'`);
    await this.db.query(`update oauth_request set client_state = null, scope = null, resource = null, invite_key = null, redirect_uri = ''
      where expires_at < now() and (redirect_uri <> '' or client_state is not null or scope is not null or resource is not null or invite_key is not null)`);
    await this.db.query(`delete from oauth_code where expires_at < now() - interval '1 day'`);
    await this.db.query(`delete from oauth_setup where created_at < now() - interval '1 day'`);
    await this.db.query(
      `insert into oauth_request(id, state_key, provider, client_id, redirect_uri, client_state, code_challenge, scope, resource, expires_at, invite_key, step, steps)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + $10 * interval '1 second', $11, $12, $13)`,
      [sessionKey(binding), sessionKey(state), r.provider, r.clientId, r.redirectUri, r.clientState ?? null, r.codeChallenge,
        r.scope ?? null, r.resource ?? null, this.oauth.requestTtlS, null, step?.n ?? null, step?.of ?? null]);
    return { binding, state };
  }

  /**
   * The identity provider's answer reached the browser that asked: the authorization is now the
   * person's to consent to. Returns the consent form's token (stored as its key). Refused if the
   * binding and state don't belong to one unexpired authorization not yet identified.
   */
  async identifyAuthorization(binding: string, state: string, person: string): Promise<{ csrf: string }> {
    const csrf = randomBytes(32).toString('base64url');
    const r = await this.db.query(
      `update oauth_request set actor_id = $3, csrf_key = $4
        where id = $1 and state_key = $2 and actor_id is null and expires_at > now() returning id`,
      [sessionKey(binding), sessionKey(state), person, sessionKey(csrf)]);
    if (!r.rows.length) throw new OAuthGrantError('access_denied', 'this sign-in expired, was already used, or was started in another browser; start again');
    return { csrf };
  }

  /**
   * The person on an identified authorization's page asks to sign in with another account at the
   * identity provider (konnect's app's *Use a different GitHub account*), from that page's form, with
   * its token (`csrf`) and the browser's binding: the authorization forgets who signed in and takes
   * a new state for the provider, so the provider's next answer, and only that, names the person
   * (identifyAuthorization, which also gives the form a new token); the client, its redirect URI,
   * state, PKCE challenge, scope and expiry stay. The form's token stays until then, though it
   * names no one, so the same form sent again (pressed twice) restarts it again, with another state,
   * rather than failing; Continue or any other answer on it is refused while no one is signed in.
   * Refused once it is claimed, used, expired, or isn't this browser's. Returns the new state.
   */
  async restartIdentification(binding: string, csrf: string): Promise<{ state: string }> {
    const state = randomBytes(32).toString('base64url');
    const r = await this.db.query(
      `update oauth_request set actor_id = null, state_key = $3
        where id = $1 and csrf_key = $2 and claimed_at is null and expires_at > now() returning id`,
      [sessionKey(binding), sessionKey(csrf), sessionKey(state)]);
    if (!r.rows.length) throw new OAuthGrantError('access_denied', 'this sign-in expired, was already used, or was started in another browser; start again');
    return { state };
  }

  /**
   * The authorization a browser's binding names, while it lasts, for the consent page. With
   * `state`, only if that is the state sent to the identity provider for it, so a forged callback
   * is refused before its code reaches the provider (RFC 6749 §10.12). With `csrf`, only if that is
   * its consent form's token: a form from an earlier sign-in that this one replaced has another.
   */
  async pendingAuthorization(binding: string, opts: { state?: string; csrf?: string } = {}): Promise<PendingAuthorization | undefined> {
    const r = (await this.db.query<{ client_id: string; redirect_uri: string; client_state: string | null; scope: string | null; actor_id: string | null; provider: string; step: number | null; steps: number | null }>(
      `select client_id, redirect_uri, client_state, scope, actor_id, provider, step, steps from oauth_request
        where id = $1 and expires_at > now() and claimed_at is null and ($2::text is null or state_key = $2) and ($3::text is null or csrf_key = $3)`,
      [sessionKey(binding), opts.state === undefined ? null : sessionKey(opts.state), opts.csrf === undefined ? null : sessionKey(opts.csrf)])).rows[0];
    return r && { clientId: r.client_id, redirectUri: r.redirect_uri, clientState: r.client_state, scope: r.scope, person: r.actor_id, provider: r.provider,
      step: r.step !== null && r.steps !== null ? { n: Number(r.step), of: Number(r.steps) } : null };
  }

  /**
   * What the consent page offers a person: the teams they can reach, with their access there, and
   * their own agents (D30), each live. The invitations waiting for them are invitationsFor's. `signedIn` names the agents that hold an open session now, which
   * choosing them ends (ENF4: one each). `lastAgent` is the agent `clientId` was last granted for
   * this person, if it is still one of theirs, and only while that grant stands and the agent holds
   * no open session through another client: none for a client signing in for the first time, none
   * after the person revoked it (they disconnected it on purpose), and none where choosing it would
   * end a session elsewhere.
   */
  async consentOptions(person: string, opts: { clientId?: string } = {}): Promise<{
    teams: { id: string; title: string; access: Access }[]; agents: string[]; signedIn: string[]; lastAgent?: string;
  }> {
    const teams = [];
    for (const id of await this.reachable(person)) {
      const k = await this.requireTeam(id);
      if (!k.archived) teams.push({ id, title: k.title, access: await accessIn(this.db, person, id) });
    }
    const agents = (await this.listActors({ owner: person })).map((a) => a.id);
    // Open as liveSessions counts it: not ended, and its grant, if any, neither revoked nor lapsed.
    const open = agents.length ? (await this.db.query<{ actor_id: string; client_id: string | null }>(
      `select s.actor_id, g.client_id from session s left join oauth_grant g on g.id = s.grant_id
        where s.actor_id = any($1) and ${OPEN_SESSION}`,
      [agents])).rows : [];
    const last = opts.clientId ? (await this.db.query<{ actor_id: string; revoked: boolean }>(
      `select actor_id, revoked_at is not null as revoked from oauth_grant where client_id = $1 and person_id = $2 order by created_at desc, id desc limit 1`,
      [opts.clientId, person])).rows[0] : undefined;
    const elsewhere = (a: string) => open.some((o) => o.actor_id === a && o.client_id !== opts.clientId);
    return {
      teams, agents, signedIn: agents.filter((a) => open.some((o) => o.actor_id === a)),
      ...(last && !last.revoked && agents.includes(last.actor_id) && !elsewhere(last.actor_id) ? { lastAgent: last.actor_id } : {}),
    };
  }

  /**
   * The person consents (POST /oauth/consent, with the form's `csrf` token): the client may act as
   * them, or as an agent of theirs, in one team. A new team of their own (D54, with
   * makeOwnTeam's limits) or a new agent of theirs (addOwnAgent) may be made on the way. An agent
   * reaches the team by its own grant, never more than its owner holds there (D30): if it has
   * none, it is granted what its owner holds, at most Write. With `selfOnly` (the web interface,
   * which is for people), only the person themselves. Returns the authorization code, one use, and
   * where to send it; the authorization is used up.
   */
  async consent(binding: string, csrf: string, choice: ConsentChoice, opts: { selfOnly?: boolean } = {}): Promise<{ code: string; redirectUri: string; clientState: string | null; team: string }> {
    // Claimed first, before anything is made: a second submission of the form at once is refused.
    const req = (await this.db.query<{ client_id: string; redirect_uri: string; client_state: string | null; code_challenge: string; scope: string | null; resource: string | null; actor_id: string | null }>(
      `update oauth_request set claimed_at = now()
        where id = $1 and csrf_key = $2 and expires_at > now() and actor_id is not null and claimed_at is null
       returning client_id, redirect_uri, client_state, code_challenge, scope, resource, actor_id`, [sessionKey(binding), sessionKey(csrf)])).rows[0];
    if (!req?.actor_id) throw new OAuthGrantError('access_denied', 'this sign-in expired or was already used; start again');
    try {
      return await this.consentClaimed(binding, csrf, { ...req, actor_id: req.actor_id }, choice, opts);
    } catch (e) {
      // Released, so the person can correct the page and try again.
      await this.db.query(`update oauth_request set claimed_at = null where id = $1 and csrf_key = $2`, [sessionKey(binding), sessionKey(csrf)]).catch(() => undefined);
      throw e;
    }
  }

  private async consentClaimed(binding: string, csrf: string,
    req: { client_id: string; redirect_uri: string; client_state: string | null; code_challenge: string; scope: string | null; resource: string | null; actor_id: string },
    choice: ConsentChoice, opts: { selfOnly?: boolean }): Promise<{ code: string; redirectUri: string; clientState: string | null; team: string }> {
    const person = req.actor_id;
    if (await this.archivedActor(person)) throw new ActorError(`${person} is archived, so it can't sign in`);
    if (opts.selfOnly && choice.as.kind !== 'self') throw new AccessError('the web interface is for people: sign in as yourself');
    // A sign-in that leaves its team to its own page (personScope) is allowed there alone (consentPerson), never here.
    if (!opts.selfOnly && personScope(req.scope)) throw new AccessError('this sign-in is allowed on its own page only: choose there, or deny it');
    // A sign-in whose scope names its agent and team is locked to them (D97):
    // nothing posted for it grants anyone else, anywhere else, whatever the form says.
    const named = opts.selfOnly ? undefined : scopeLock(req.scope);
    const lock = named && { ...named, agent: namedAgent(named.agent, person, (await this.listActors({ owner: person })).map((a) => a.id)) };
    if (lock && (choice.as.kind !== 'agent' || choice.as.agent !== lock.agent || choice.team !== lock.team)) {
      throw new AccessError(`this sign-in is for ${lock.agent} only, in team ${lock.team}: allow that, or deny it`);
    }
    const code = `kjc_${randomBytes(24).toString('base64url')}`;
    // One use: whichever submission deletes the request issues the code, in the transaction `tx`.
    const issue = async (tx: Q, actor: string, team: string) => {
      const used = await tx.query(`delete from oauth_request where id = $1 and csrf_key = $2 returning id`, [sessionKey(binding), sessionKey(csrf)]);
      if (!used.rows.length) throw new OAuthGrantError('access_denied', 'this sign-in was already used; start again');
      await tx.query(
        `insert into oauth_code(key, client_id, redirect_uri, code_challenge, person_id, actor_id, team, scope, resource, expires_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + $10 * interval '1 second')`,
        [sessionKey(code), req.client_id, req.redirect_uri, req.code_challenge, person, actor, team, grantedScope(team, actor === person ? undefined : actor), req.resource, this.oauth.codeTtlS]);
    };
    const issued = { code, redirectUri: req.redirect_uri, clientState: req.client_state };
    let team: string;
    if (typeof choice.team === 'string') team = choice.team;
    else if ('accept' in choice.team) {
      // An invitation waiting for the person, accepted on konnect's own web sign-in, which is for
      // people (selfOnly): joined, and the code issued, in one transaction (acceptInvitation), so
      // the session opens in the team it names.
      if (!opts.selfOnly || choice.as.kind !== 'self') throw new AccessError('an invitation is accepted by the person it names, on konnect\'s own sign-in: choose a team');
      return { ...issued, team: await this.acceptInvitation(choice.team.accept, person, (tx, joined) => issue(tx, person, joined)) };
    } else {
      await this.makeOwnTeam(person, choice.team.name, choice.team.title);
      team = choice.team.name;
    }
    if (!(await accessIn(this.db, person, team)).level) throw new AccessError(`no team ${team} you can reach`);
    let actor = person;
    if (choice.as.kind === 'agent') {
      const a = await this.findActor(choice.as.agent);
      if (!a || a.kind !== 'agent' || a.owner !== person || await this.archivedActor(a.id)) throw new AccessError(`no agent ${choice.as.agent} of yours`);
      actor = a.id;
    } else if (choice.as.kind === 'new-agent') {
      actor = await this.addOwnAgent(person, choice.as.label);
    }
    if (actor !== person) await this.grantOwnAgent(person, actor, team);
    if (!(await accessIn(this.db, actor, team)).level) throw new AccessError(`${actor} has no access to team ${team}`);
    await this.db.transaction((tx) => issue(tx, actor, team));
    return { ...issued, team };
  }

  /**
   * How many setups that made agents a person may run in `windowMs` (counted in the database, from
   * oauth_setup). Agents made in one setup count once against this, not each against addOwnAgent's
   * 3 in 10 minutes; the cap on live agents (`oauth.agentsPerPerson`) holds as always.
   */
  readonly setups = { burst: 3, windowMs: 10 * 60_000, tokenTtlS: 300 };

  /**
   * What to tell `person` who asked for the team `asked` by name (a setup's or a sign-in's
   * `--team`) when it isn't one they reach: the teams they do reach, their own list (nothing of
   * anyone else's), as ` Yours: …`, and, as ` Did you mean …?`, any of them whose title is the name
   * asked for, the mistake of a name and title swapped when the team was made. Each starts with a
   * space, or is empty.
   */
  async teamHint(person: string, asked: string): Promise<{ asTitle: { id: string; title: string }[]; yours: string; meant: string }> {
    const theirs: { id: string; title: string }[] = [];
    for (const id of await this.reachable(person)) {
      const r = (await this.db.query<{ title: string; archived: boolean }>(`select title, kj_team_archived(id) as archived from team where id = $1`, [id])).rows[0];
      if (r && !r.archived) theirs.push({ id, title: r.title });
    }
    const asTitle = theirs.filter((t) => t.id !== asked && t.title.trim().toLowerCase() === asked);
    const shown = (t: { id: string; title: string }) => (t.title && t.title !== t.id ? `${t.id} (titled "${t.title}")` : t.id);
    const yours = theirs.length
      ? ` Yours: ${theirs.slice(0, 12).map(shown).join(', ')}${theirs.length > 12 ? `, and ${theirs.length - 12} more` : ''}.`
      : ' You reach no team yet.';
    const meant = asTitle.length ? ` Did you mean ${asTitle.map((t) => t.id).join(' or ')}? Its title is ${asked}; its name is what --team takes.` : '';
    return { asTitle, yours, meant };
  }

  /**
   * What a setup (setupScope) would do for `person`, checked as the consent that carries it out
   * checks it, so its page shows exactly that, or why it can't be allowed (`refused`): a team of
   * that name that the person can't reach (names are unique across Konjir, TEN4, so it is taken),
   * one they read only because it is public (which lends their agents nothing, D56), a new team's
   * name that isn't allowed or past makeOwnTeam's limits, an agent name that isn't free to them or
   * is an archived agent of theirs, more live agents than `oauth.agentsPerPerson`, or more setups
   * that make agents than `setups.burst` in its window. It makes nothing.
   */
  async setupPlan(person: string, setup: { team: string; agents: SetupAgent[] }): Promise<SetupPlan> {
    // Its refusals and notes name `konjir connect`, which published konnect reads in them. So do the
    // setup's other errors here, consentSetup's and useSetup's.
    const plan: SetupPlan ={ person, team: { id: setup.team, title: setup.team, made: false, owner: person }, agents: [] };
    const refuse = (why: string, forApp?: string): SetupPlan => ({ ...plan, refused: why, ...(forApp ? { refusedForApp: forApp } : {}) });
    const p = await this.findActor(person);
    if (!p || p.kind !== 'person') return refuse(`${person} isn't a person here: only a person sets up agents`);
    if (await this.archivedActor(person)) return refuse(`${person} is archived, so it sets nothing up`);
    const { asTitle, yours, meant } = await this.teamHint(person, setup.team);
    const k = (await this.db.query<{ title: string; owner_id: string }>(`select title, owner_id from team where id = $1`, [setup.team])).rows[0];
    if (k) {
      // Access first, so an archived team reads as any other the person can't reach (D52).
      const access = await accessIn(this.db, person, setup.team);
      const unreachable = `a team named ${setup.team} already exists, and you can't reach it: team names are unique across Konjir. Choose another name, or ask its owners to invite you.`;
      if (!access.level) {
        return refuse(`${unreachable}${meant}${yours}`,
          `${unreachable} konnect's page in your browser lists the teams you do reach${meant ? ', and one whose title is that name' : ''}: run konjir connect again with one of their names`);
      }
      if (!(await ownerAccess(this.db, person, setup.team)).level) {
        return refuse(`you read team ${setup.team} only because it is public, which gives your agents nothing there (D56): ask its owners for a grant, or choose another team`);
      }
      plan.team = { id: setup.team, title: k.title, made: false, owner: k.owner_id, access };
    } else {
      const notAdmin = await this.teamMakerRefusal(person);
      if (notAdmin) return refuse(`no team named ${setup.team} exists, and ${notAdmin}`);
      if (setup.team.length > 40) return refuse(`"${setup.team}" can't be a new team's name: up to 40 lowercase letters, digits and '-', starting with a letter or digit`);
      if (isReservedTeamName(setup.team)) return refuse(`the team name ${setup.team} ${reservedFor(setup.team)}: choose another`);
      const c = (await this.db.query<{ owned: number; recent: number }>(
        `select count(*)::int as owned, count(*) filter (where created_at > now() - $2 * interval '1 millisecond')::int as recent
           from team where owner_id = $1`, [person, this.ownTeams.windowMs])).rows[0];
      if (c.owned >= this.ownTeams.max) return refuse(`you own ${c.owned} teams, the most a person may own here (${this.ownTeams.max}), so a new team ${setup.team} can't be made: choose one you have`);
      if (c.recent >= this.ownTeams.burst) return refuse(`you made ${c.recent} teams in the last ${Math.round(this.ownTeams.windowMs / 60_000)} minutes; wait a while before making another`);
      plan.team = { id: setup.team, title: setup.team, made: true, owner: person };
      if (asTitle.length) plan.notes = [`You have no team named ${setup.team}, so allowing this makes a new one.${meant} If you did, choose Deny and run konjir connect again with --team ${asTitle[0].id}.`];
    }
    const ids = setup.agents.map((a) => `${person}-${a.label}`);
    const open = new Set((await this.db.query<{ actor_id: string }>(
      `select distinct s.actor_id from session s left join oauth_grant g on g.id = s.grant_id where s.actor_id = any($1) and ${OPEN_SESSION}`, [ids])).rows.map((r) => r.actor_id));
    for (const a of setup.agents) {
      const id = `${person}-${a.label}`;
      const found = await this.findActor(id);
      if (found) {
        // One message for any name not free to this person, whoever holds it (createOwnAgent's).
        if (found.kind !== 'agent' || found.owner !== person) return refuse(`the name ${id} isn't available: choose another label for that agent`);
        if (await this.archivedActor(id)) return refuse(`your agent ${id} is archived, and its name stays its own (D52): choose another label for it`);
        plan.agents.push({ ...a, agent: id, made: false, signedIn: open.has(id) });
        continue;
      }
      // Free as addOwnAgent requires: no actor or account of that name in any case, and not in
      // another account's namespace, `<their name>-*` (D30).
      const held = (await this.db.query(
        `select 1 from actor where lower(id) = lower($1)
         union all select 1 from account where lower(id) = lower($1)
         union all select 1 from account where length(id) > length($2) and left(lower($1), length(id) + 1) = lower(id) || '-'
         limit 1`, [id, person])).rows.length > 0;
      if (held) return refuse(`the name ${id} isn't available: choose another label for that agent`);
      plan.agents.push({ ...a, agent: id, made: true, signedIn: false });
    }
    const making = plan.agents.filter((a) => a.made).length;
    if (making) {
      const live = (await this.db.query<{ n: number }>(`select count(*)::int as n from actor where owner_id = $1 and not kj_actor_archived(id)`, [person])).rows[0].n;
      if (live + making > this.oauth.agentsPerPerson) {
        return refuse(`you have ${live} live agents, and this would make ${making} more: a person has at most ${this.oauth.agentsPerPerson} here. ${await this.liveAgentsShown(person, 'Archive agents you no longer use')}, or name fewer`);
      }
      const recent = (await this.db.query<{ n: number }>(
        `select count(*)::int as n from oauth_setup where person_id = $1 and made_agents > 0 and created_at > now() - $2 * interval '1 millisecond'`,
        [person, this.setups.windowMs])).rows[0].n;
      if (recent >= this.setups.burst) return refuse(`you ran ${recent} setups that made agents in the last ${Math.round(this.setups.windowMs / 60_000)} minutes; wait a while before making more`);
    }
    return plan;
  }

  /**
   * The person allows a setup (POST /oauth/consent, with the form's `csrf` token): its sign-in's
   * scope names the team and agents (setupScope), and nothing posted changes them. Only for a
   * registered client on the person's own machine (every redirect URI loopback, as team's are),
   * so no hosted app can have agents made and signed in for it. Checked again as setupPlan checks
   * it, then: the team is made if it is new (makeOwnTeam, with its limits, D54), each agent made
   * if it is new (addOwnAgent, counted once for the setup, not against its 3 in 10 minutes, the cap
   * holding) or reused, and each granted in the team what the person holds there, at most Write
   * (grantOwnAgent, D30). The team, the agents and the grants are each made in a transaction of
   * their own, as those methods make them, not one transaction: every step is checked first, and a
   * setup run again reuses whatever an interrupted one made. Then, in one transaction, the
   * authorization is used up and the setup's code issued (oauth_setup), one use, as any code is.
   */
  async consentSetup(binding: string, csrf: string, shown?: string): Promise<{ code: string; redirectUri: string; clientState: string | null; plan: SetupPlan }> {
    const req = (await this.db.query<{ client_id: string; redirect_uri: string; client_state: string | null; code_challenge: string; scope: string | null; resource: string | null; actor_id: string | null }>(
      `update oauth_request set claimed_at = now()
        where id = $1 and csrf_key = $2 and expires_at > now() and actor_id is not null and claimed_at is null
       returning client_id, redirect_uri, client_state, code_challenge, scope, resource, actor_id`, [sessionKey(binding), sessionKey(csrf)])).rows[0];
    if (!req?.actor_id) throw new OAuthGrantError('access_denied', 'this sign-in expired or was already used; start again');
    try {
      return await this.setupClaimed(binding, csrf, { ...req, actor_id: req.actor_id }, shown);
    } catch (e) {
      // Released, so the page can say why and offer Deny; while claimed, nothing declines it.
      await this.db.query(`update oauth_request set claimed_at = null where id = $1 and csrf_key = $2`, [sessionKey(binding), sessionKey(csrf)]).catch(() => undefined);
      throw e;
    }
  }

  private async setupClaimed(binding: string, csrf: string,
    req: { client_id: string; redirect_uri: string; client_state: string | null; code_challenge: string; scope: string | null; resource: string | null; actor_id: string },
    shown: string | undefined) {
    const setup = setupScope(req.scope);
    if (!setup) throw new AccessError('this sign-in isn\'t a setup');
    if ('error' in setup) throw new AccessError(`this setup can't be allowed: ${setup.error}`);
    const client = await this.oauthClient(req.client_id);
    if (!client || !client.redirectUris.every(loopbackRedirect)) {
      throw new AccessError('a setup is only for an app on your own computer, such as konjir connect, and this one receives its answer elsewhere');
    }
    const person = req.actor_id;
    const plan = await this.setupPlan(person, setup);
    if (plan.refused) throw new AccessError(plan.refused);
    // Allow carries out what the page showed, or nothing.
    if (shown !== undefined && shown !== setupDigest(plan)) throw new AccessError('the setup changed since this page was shown: deny it, and run konjir connect again');
    const making = plan.agents.filter((a) => a.made).length;
    const code = `kjc_${randomBytes(24).toString('base64url')}`;
    const key = sessionKey(code);
    // The setup's row, first, under the access lock with the count of the person's setups that make
    // agents: two setups at once can't both pass the rate, and one that is made counts, whatever
    // becomes of it. Its code is unusable (expired) until the setup is carried out.
    await this.db.transaction(async (tx) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      if (making) {
        const recent = (await tx.query<{ n: number }>(
          `select count(*)::int as n from oauth_setup where person_id = $1 and made_agents > 0 and created_at > now() - $2 * interval '1 millisecond'`,
          [person, this.setups.windowMs])).rows[0].n;
        if (recent >= this.setups.burst) throw new AccessError(`you ran ${recent} setups that made agents in the last ${Math.round(this.setups.windowMs / 60_000)} minutes; wait a while before making more`);
      }
      await tx.query(
        `insert into oauth_setup(id, client_id, redirect_uri, code_challenge, resource, person_id, team, team_made, agents, made_agents, code_expires_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, now())`,
        [key, req.client_id, req.redirect_uri, req.code_challenge, req.resource, person, setup.team, plan.team.made,
          JSON.stringify(plan.agents.map((a) => ({ label: a.label, agent: a.agent, made: a.made }))), making]);
    });
    let made = false;
    try {
      if (plan.team.made) { await this.makeOwnTeam(person, setup.team, setup.team); made = true; }
      for (const a of plan.agents) {
        if (a.made) {
          try {
            await this.addOwnAgent(person, a.label, { setup: true });
            made = true;
          } catch (e) {
            // Made by a setup at the same moment: it is that agent, found again, if it is theirs.
            const again = e instanceof NameTakenError ? await this.findActor(a.agent) : undefined;
            if (!again || again.kind !== 'agent' || again.owner !== person) throw e;
          }
        }
        await this.grantOwnAgent(person, a.agent, setup.team);
        if (!(await accessIn(this.db, a.agent, setup.team)).level) throw new AccessError(`${a.agent} has no access to team ${setup.team}`);
      }
      await this.db.transaction(async (tx) => {
        const used = await tx.query(`delete from oauth_request where id = $1 and csrf_key = $2 returning id`, [sessionKey(binding), sessionKey(csrf)]);
        if (!used.rows.length) throw new OAuthGrantError('access_denied', 'this sign-in was already used; start again');
        await tx.query(`update oauth_setup set code_expires_at = now() + $2 * interval '1 second' where id = $1`, [key, this.oauth.codeTtlS]);
      });
    } catch (e) {
      // A setup that made nothing doesn't count; one that made anything does, and its row stays, its code unusable.
      if (!made) await this.db.query(`delete from oauth_setup where id = $1`, [key]).catch(() => undefined);
      throw e;
    }
    return { code, redirectUri: req.redirect_uri, clientState: req.client_state, plan };
  }

  /**
   * Exchanges a setup's code (POST /oauth/token) for its setup token: once, by the client it was
   * issued to, at the same redirect URI, with the PKCE verifier of its challenge, as exchangeCode
   * does any code. Undefined when `code` isn't a setup's (exchangeCode's then). The token is no
   * session: /mcp refuses it. It lasts `setups.tokenTtlS` and does one thing, useSetup. A code
   * used a second time revokes the setup, and every grant it issued.
   */
  async exchangeSetupCode(p: { code: string; clientId: string; redirectUri: string; codeVerifier: string; resource?: string }): Promise<{ accessToken: string; expiresIn: number; scope: string } | undefined> {
    const key = sessionKey(p.code);
    if (!(await this.db.query(`select 1 from oauth_setup where id = $1`, [key])).rows.length) return undefined;
    const token = newSessionToken();
    let replayed = false;
    const out = await this.db.transaction(async (tx) => {
      const s = (await tx.query<{ client_id: string; redirect_uri: string; code_challenge: string; resource: string | null; expired: boolean; code_used_at: Date | null; team: string; agents: { label: string }[] }>(
        `select client_id, redirect_uri, code_challenge, resource, code_expires_at <= now() as expired, code_used_at, team, agents from oauth_setup where id = $1 for update`, [key])).rows[0];
      if (!s || s.client_id !== p.clientId) return undefined;
      if (s.code_used_at) { replayed = true; return undefined; }
      if (s.expired || s.redirect_uri !== p.redirectUri || !PKCE_VERIFIER.test(p.codeVerifier)
          || createHash('sha256').update(p.codeVerifier).digest('base64url') !== s.code_challenge) return undefined;
      if (p.resource !== undefined && s.resource !== null && p.resource !== s.resource) return undefined;
      await tx.query(`update oauth_setup set code_used_at = now(), exchanged_by = person_id, token_key = $2, token_expires_at = now() + $3 * interval '1 second' where id = $1`,
        [key, sessionKey(token), this.setups.tokenTtlS]);
      return { accessToken: token, expiresIn: this.setups.tokenTtlS, scope: `konjir team:${s.team} ${s.agents.map((a) => `setup:${a.label}`).join(' ')}` };
    });
    if (replayed) await this.revokeSetup(key, true);
    if (!out) throw new OAuthGrantError('invalid_grant', 'that authorization code is unknown, expired, already used, or was issued to another client, redirect URI or PKCE verifier');
    return out;
  }

  /**
   * The setup token's one use (POST /oauth/setup): by the client it was issued to, once, while it
   * lasts. With `mint`, each agent the person allowed on the setup's page, and only those, is
   * issued its own grant and refresh token, to that same client, in the setup's team, exactly as exchangeCode issues an agent's sign-in (its session replaces any it
   * holds, ENF4): each agent is checked again to be a live agent of the setup's person, reaching the
   * team. All of them or none, in one transaction under the access lock. Without `mint`, it only
   * says what was set up (OpenCode's entries, which sign in by themselves). Either way the setup
   * token is used up. Nothing here takes an ordinary session, nor names an agent the page didn't.
   */
  async useSetup(token: string, clientId: string, opts: { mint: boolean }): Promise<SetupResult> {
    const key = sessionKey(token);
    const refused = () => new OAuthGrantError('invalid_grant', 'that setup token is unknown, expired, revoked or already used, or was issued to another client; run konjir connect again');
    const out = await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const s = (await tx.query<{ id: string; client_id: string; person_id: string; team: string; team_made: boolean; resource: string | null; agents: { label: string; agent: string; made: boolean }[]; live: boolean }>(
        `select id, client_id, person_id, team, team_made, resource, agents,
                (token_expires_at > now() and used_at is null and revoked_at is null) as live
           from oauth_setup where token_key = $1 for update`, [key])).rows[0];
      if (!s || s.client_id !== clientId || !s.live) return undefined;
      await tx.query(`update oauth_setup set used_at = now() where id = $1`, [s.id]);
      const result: SetupResult = { person: s.person_id, team: { id: s.team, made: s.team_made }, agents: [] };
      // Through `tx` alone: on PGlite the transaction holds the one connection.
      if ((await tx.query<{ archived: boolean }>(`select kj_actor_archived($1) as archived`, [s.person_id])).rows[0].archived) throw new AccessError(`${s.person_id} is archived, so no agent of theirs signs in`);
      const grants: string[] = [];
      for (const a of s.agents) {
        if (!opts.mint) { result.agents.push({ label: a.label, agent: a.agent, made: a.made }); continue; }
        const actor = (await tx.query<{ kind: string; owner_id: string | null; archived: boolean }>(`select kind, owner_id, kj_actor_archived(id) as archived from actor where id = $1`, [a.agent])).rows[0];
        if (!actor || actor.kind !== 'agent' || actor.owner_id !== s.person_id || actor.archived) throw new AccessError(`${a.agent} is no longer a live agent of ${s.person_id}'s`);
        const grantId = randomBytes(24).toString('base64url');
        const t = await this.openGrant(tx, signal, { grantId, clientId: s.client_id, actor: a.agent, person: s.person_id, team: s.team, scope: grantedScope(s.team, a.agent), resource: s.resource });
        grants.push(grantId);
        result.agents.push({ label: a.label, agent: a.agent, made: a.made, tokens: { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresIn: this.oauth.accessTtlS, scope: t.scope } });
      }
      if (grants.length) await tx.query(`update oauth_setup set grants = $2 where id = $1`, [s.id, grants]);
      return result;
    });
    if (!out) throw refused();
    return out;
  }

  /**
   * Opens a grant's session for `actor`, in `tx` under the access lock, ending the session it
   * replaces (D103), whose streams close (D41): an agent's one open session (ENF4: its newest
   * sign-in wins, whatever client it came through), or a person's open session on the same machine
   * (`machine`, by default the client's, `client:<id>`), and no other of theirs. The grant, its
   * session and its first refresh token are made; its access is checked as any session's is.
   */
  private async openGrant(tx: Db, signal: Signal, g: { grantId: string; clientId: string; actor: string; person: string; team: string; scope: string; resource: string | null; machine?: string; place?: string | null; replacing?: string[] }) {
    const access = newSessionToken();
    const refresh = `kjr_${randomBytes(32).toString('base64url')}`;
    const agent = g.actor !== g.person;
    const machine = agent ? AGENT_MACHINE : g.machine ?? `client:${g.clientId}`;
    // A person's sign-in also ends the session the browser presented, by its access or refresh token
    // (`replacing`), when it is theirs: one from before the browser had a machine of its own, say.
    const replacing = agent ? [] : (g.replacing ?? []).filter((t) => typeof t === 'string' && t.length > 0).map(sessionKey);
    for (const { id } of (await tx.query<{ id: string }>(
      `update session s set ended_at = now(), ended_by = $2 where s.actor_id = $1 and s.ended_at is null
          and (($3::text is null or s.machine_key = $3)
               or s.token_key = any($4::text[]) or (s.token_key is null and s.id = any($4::text[]))
               or s.grant_id in (select t.grant_id from oauth_refresh_token t where t.key = any($4::text[])))
        returning s.id`,
      [g.actor, g.person, agent ? null : machine, replacing])).rows) {
      await signal({ session: 'ended', id });
    }
    await tx.query(`insert into oauth_grant(id, client_id, actor_id, person_id, scope, resource, expires_at)
                    values ($1, $2, $3, $4, $5, $6, now() + $7 * interval '1 second')`,
      [g.grantId, g.clientId, g.actor, g.person, g.scope, g.resource, this.oauth.refreshTtlS]);
    const session = await insertSession(tx, access, { actor: g.actor, team: g.team, machine, place: agent ? null : g.place ?? null, grant: g.grantId, ttlS: this.oauth.accessTtlS, by: g.person });
    if (!(await accessIn(tx, g.actor, g.team)).level) throw new OAuthGrantError('access_denied', `${g.actor} can no longer reach team ${g.team}`);
    await tx.query(`insert into oauth_refresh_token(key, grant_id, expires_at) values ($1, $2, now() + $3 * interval '1 second')`,
      [sessionKey(refresh), g.grantId, this.oauth.refreshTtlS]);
    return { accessToken: access, refreshToken: refresh, scope: g.scope, session };
  }

  /** Ends a setup: its token works no more; `andGrants` (a replayed code) revokes every grant it issued too. */
  private async revokeSetup(key: string, andGrants: boolean, by: { token?: boolean } = {}) {
    const r = (await this.db.query<{ grants: string[]; person_id: string }>(
      `update oauth_setup set revoked_at = coalesce(revoked_at, now()) where ${by.token ? 'token_key' : 'id'} = $1 returning grants, person_id`, [key])).rows[0];
    if (r && andGrants) for (const g of r.grants) await this.revokeGrant(g, SYSTEM_ACTOR);
    return !!r;
  }

  /**
   * The identity provider answered with an error (the person cancelled there): the authorization
   * whose binding and state these are is dropped. Returns where to tell the client.
   */
  async abandonAuthorization(binding: string, state: string): Promise<{ redirectUri: string; clientState: string | null } | undefined> {
    const r = (await this.db.query<{ redirect_uri: string; client_state: string | null }>(
      `delete from oauth_request where id = $1 and state_key = $2 and actor_id is null and expires_at > now()
       returning redirect_uri, client_state`,
      [sessionKey(binding), sessionKey(state)])).rows[0];
    return r && { redirectUri: r.redirect_uri, clientState: r.client_state };
  }

  /** The person declined: the authorization is dropped. Returns where to tell the client, if it was theirs to decline. */
  async declineAuthorization(binding: string, csrf: string): Promise<{ redirectUri: string; clientState: string | null } | undefined> {
    const r = (await this.db.query<{ redirect_uri: string; client_state: string | null }>(
      `delete from oauth_request where id = $1 and csrf_key = $2 and expires_at > now() and claimed_at is null
       returning redirect_uri, client_state`, [sessionKey(binding), sessionKey(csrf)])).rows[0];
    return r && { redirectUri: r.redirect_uri, clientState: r.client_state };
  }

  /**
   * The bindings a browser holds, oldest sign-in first: those konnect has no record of, then the
   * rest by when they started. For making room for a new sign-in in a browser at its cap.
   */
  async signInsByAge(bindings: string[]): Promise<string[]> {
    if (!bindings.length) return [];
    const keys = new Map(bindings.map((b) => [sessionKey(b), b]));
    const found = (await this.db.query<{ id: string }>(
      `select id from oauth_request where id = any($1::text[]) order by created_at, id`, [[...keys.keys()]])).rows.map((r) => keys.get(r.id)!);
    // Those konnect has no record of (expired and gone, or never its own) are the oldest of all.
    return [...bindings.filter((b) => !found.includes(b)), ...found];
  }

  /**
   * What became of a sign-in that can't go on, for the page that says so, by any one of its secrets:
   * the browser's binding, the identity provider's state, or the consent form's token. `open` while
   * it lasts, `expired` once its `requestTtlS` is up (an expired one is kept 2 hours), and undefined
   * once it was used, declined or cancelled, or for a secret that names none.
   */
  async signInStatus(by: { binding: string } | { state: string } | { csrf: string }): Promise<'open' | 'claimed' | 'expired' | undefined> {
    const [column, secret] = 'binding' in by ? ['id', by.binding] : 'state' in by ? ['state_key', by.state] : ['csrf_key', by.csrf];
    const r = (await this.db.query<{ open: boolean; claimed: boolean }>(`select expires_at > now() as open, claimed_at is not null as claimed from oauth_request where ${column} = $1`, [sessionKey(secret)])).rows[0];
    return r === undefined ? undefined : !r.open ? 'expired' : r.claimed ? 'claimed' : 'open';
  }

  /**
   * Exchanges an authorization code (POST /oauth/token, RFC 6749 §4.1.3) for an access token and a
   * refresh token: once, by the client it was issued to, at the same redirect URI, with the PKCE
   * verifier of its challenge (S256). A code used a second time revokes the grant it opened. The
   * grant's session opens in the consented team, under the access lock, with access
   * checked as any session's is. It replaces the session it signs in again (D103), whose streams
   * are told (D41): an agent's one open session (ENF4: the newest sign-in wins), or the person's
   * open session on the same machine, and no other of theirs. The machine is the client's, unless
   * `machine` names it: konnect's web page names the browser (webMachine), and `place` what the
   * person is shown of it. `replacing`: the tokens the browser presented (its session cookie's
   * access token and its refresh token); a person's sign-in also ends the open session either
   * reaches, if it is that person's own, and never anyone else's.
   */
  async exchangeCode(p: { code: string; clientId: string; redirectUri: string; codeVerifier: string; resource?: string; machine?: string; place?: string; replacing?: string[] }): Promise<OAuthTokens> {
    const key = sessionKey(p.code);
    if (p.machine !== undefined && !WEB_MACHINE.test(p.machine)) throw new Error('a sign-in names its machine only as webMachine gives it');
    const grantId = randomBytes(24).toString('base64url');
    let replayed: string | null = null;
    const out = await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const c = (await tx.query<{ client_id: string; redirect_uri: string; code_challenge: string; person_id: string; actor_id: string; team: string; scope: string; resource: string | null; expired: boolean; used_at: Date | null; grant_id: string | null }>(
        `select client_id, redirect_uri, code_challenge, person_id, actor_id, team, scope, resource, expires_at <= now() as expired, used_at, grant_id
           from oauth_code where key = $1 for update`, [key])).rows[0];
      if (!c || c.client_id !== p.clientId) return undefined;
      if (c.used_at) { replayed = c.grant_id; return undefined; }
      if (c.expired || c.redirect_uri !== p.redirectUri || !PKCE_VERIFIER.test(p.codeVerifier)
          || createHash('sha256').update(p.codeVerifier).digest('base64url') !== c.code_challenge) return undefined;
      if (p.resource !== undefined && c.resource !== null && p.resource !== c.resource) return undefined;
      // The session this sign-in replaces ends (D103: an agent's one, or the person's on this machine), and its streams close (D41).
      // The person signing in ends it, and opens the new one (W2.20). The grant goes in first, then the code names it.
      const t = await this.openGrant(tx, signal, {
        grantId, clientId: c.client_id, actor: c.actor_id, person: c.person_id, team: c.team, scope: c.scope, resource: c.resource,
        ...(p.machine !== undefined ? { machine: p.machine } : {}), place: p.place === undefined ? null : placeOf(p.place), replacing: p.replacing,
      });
      await tx.query(`update oauth_code set used_at = now(), grant_id = $2 where key = $1`, [key, grantId]);
      return { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresIn: this.oauth.accessTtlS, scope: c.scope, session: t.session, actor: c.actor_id, team: c.team };
    }).catch((e) => {
      if (/is archived/.test(String(e))) throw new OAuthGrantError('access_denied', String((e as Error).message ?? e));
      throw e;
    });
    if (replayed) await this.revokeGrant(replayed, SYSTEM_ACTOR);
    if (!out) throw new OAuthGrantError('invalid_grant', 'that authorization code is unknown, expired, already used, or was issued to another client, redirect URI or PKCE verifier');
    return out;
  }

  /**
   * Refreshes a grant (RFC 6749 §6): a new access token for its session, and a new refresh token
   * in place of the one used (rotation). The session keeps its id and team; its access is
   * checked again, and one that can no longer reach its team ends: konnect's app's sign-in then
   * moves to another of the person's teams and is renewed there (moveAppGrantsIn), or is revoked
   * when none is left. It takes the access lock first, as revokeGrant and switchTeam do.
   *
   * A refresh token used once before and presented again (its answer lost on the way, a phone
   * offline, or a concurrent request) gets the same successor tokens while the successor is unused
   * (neither its refresh token nor its access token presented: accessUsed) and still the grant's
   * live answer, for up to refreshRetryS from its use (sameRefresh). A successor no longer the
   * grant's live answer for another reason (its session's access token replaced, the grant revoked
   * or lapsed), or a sealed answer that doesn't open, is refused without revoking anything. Once
   * the successor has been used, or past refreshRetryS, it is a replay: the grant is revoked and its
   * session ends (D41). The trade-off: for those two minutes, until the successor is used, anyone
   * who holds a just-used refresh token gets the same live tokens its client got.
   */
  async refreshGrant(p: { refreshToken: string; clientId: string }): Promise<OAuthTokens> {
    const key = sessionKey(p.refreshToken);
    const access = newSessionToken();
    const refresh = `kjr_${randomBytes(32).toString('base64url')}`;
    let replayed: string | null = null;
    const out = await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const t = (await tx.query<{ grant_id: string; client_id: string; person_id: string; used: boolean; used_long_ago: boolean; dead: boolean; scope: string; successor: string | null }>(
        `select t.grant_id, g.client_id, g.person_id, t.used_at is not null as used, coalesce(t.used_at < now() - $2 * interval '1 second', false) as used_long_ago,
                (t.used_at is not null or t.expires_at <= now() or g.revoked_at is not null or g.expires_at <= now()) as dead, g.scope, t.successor
           from oauth_refresh_token t join oauth_grant g on g.id = t.grant_id where t.key = $1 for update of t`, [key, this.oauth.refreshRetryS])).rows[0];
      if (!t || t.client_id !== p.clientId) return undefined;
      if (t.used) {
        // Past refreshRetryS, or its successor used since (which clears this row's), a replay.
        if (t.used_long_ago || !t.successor) { replayed = t.grant_id; return undefined; }
        // Within it, its answer lost on the way (a phone's network): the same successor tokens,
        // while they are unused and still the grant's live answer.
        const same = await this.sameRefresh(tx, p.refreshToken, key, t.grant_id, t.successor);
        if (same === 'replayed') { replayed = t.grant_id; return undefined; }
        return same;
      }
      if (t.dead) return undefined;
      const open = () => tx.query<{ id: string; actor_id: string; team_id: string }>(
        `select id, actor_id, team_id from session where grant_id = $1 and ended_at is null and team_of is null for update`, [t.grant_id]);
      let s = (await open()).rows[0];
      if (!s) return undefined;
      if (!(await accessIn(tx, s.actor_id, s.team_id)).level) {
        await tx.query(`update session set ended_at = now(), ended_by = $2 where id = $1`, [s.id, SYSTEM_ACTOR]);
        await signal({ session: 'ended', id: s.id });
        // konnect's app's sign-in moves to another of the person's teams (moveAppGrantsIn), and this refresh renews it there.
        await this.moveAppGrantsIn(tx, [s.id], SYSTEM_ACTOR);
        s = (await open()).rows[0];
        if (!s) return 'unreachable' as const;
      }
      // Its successor, sealed with a key only this refresh token derives, for a retry of it (sameRefresh);
      // the one before it is cleared, now that its successor, this token, is used.
      await tx.query(`update oauth_refresh_token set successor = null where grant_id = $1 and successor is not null`, [t.grant_id]);
      await tx.query(`update oauth_refresh_token set used_at = now(), successor = $2 where key = $1`, [key, sealSuccessor(p.refreshToken, key, t.grant_id, { access, refresh })]);
      await tx.query(`insert into oauth_refresh_token(key, grant_id, expires_at) values ($1, $2, now() + $3 * interval '1 second')`,
        [sessionKey(refresh), t.grant_id, this.oauth.refreshTtlS]);
      await tx.query(`update oauth_grant set expires_at = now() + $2 * interval '1 second' where id = $1`, [t.grant_id, this.oauth.refreshTtlS]);
      // A refresh is when the session was last used (D103): every 15 minutes while it works, and never on each call.
      await tx.query(`update session set token_key = $2, expires_at = now() + $3 * interval '1 second', last_used_at = now() where id = $1`,
        [s.id, sessionKey(access), this.oauth.accessTtlS]);
      return { accessToken: access, refreshToken: refresh, expiresIn: this.oauth.accessTtlS, scope: grantedScope(s.team_id, s.actor_id === t.person_id ? undefined : s.actor_id), session: s.id, actor: s.actor_id, team: s.team_id };
    });
    if (replayed) await this.revokeGrant(replayed, SYSTEM_ACTOR);
    if (out === 'unreachable') throw new OAuthGrantError('invalid_grant', 'this grant\'s actor can no longer reach its team; sign in again');
    if (!out) throw new OAuthGrantError('invalid_grant', 'that refresh token is unknown, expired, revoked, already used, or was issued to another client; sign in again');
    return out;
  }

  /**
   * In `tx`, under the access lock, the answer a refresh already gave, for the same refresh token
   * presented again within refreshRetryS (refreshGrant): its sealed successor opened with that token,
   * bound to its row's key and grant, returned only while it is still the grant's live answer: the
   * successor refresh token unused and unexpired, the grant live, and its open session's access
   * token the successor's, unexpired. A successor used already is 'replayed', for refreshGrant to
   * revoke the grant. Any other way, undefined, refused without revoking anything: a sealed answer
   * that doesn't open, or a successor a switch or another change left no longer the grant's.
   */
  private async sameRefresh(tx: Q, refreshToken: string, key: string, grantId: string, sealed: string) {
    const was = openSuccessor(refreshToken, key, grantId, sealed);
    if (!was) return undefined;
    const n = (await tx.query<{ used: boolean }>(
      `select n.used_at is not null as used from oauth_refresh_token n where n.key = $1 and n.grant_id = $2`, [sessionKey(was.refresh), grantId])).rows[0];
    if (n?.used) return 'replayed' as const;
    const r = (await tx.query<{ id: string; actor_id: string; team_id: string; person_id: string; left_s: number }>(
      `select s.id, s.actor_id, s.team_id, g.person_id, greatest(1, floor(extract(epoch from s.expires_at - now())))::int as left_s
         from oauth_refresh_token n join oauth_grant g on g.id = n.grant_id join session s on s.grant_id = g.id and s.ended_at is null
        where n.key = $1 and n.grant_id = $2 and n.used_at is null and n.expires_at > now()
          and g.revoked_at is null and g.expires_at > now() and s.token_key = $3 and s.expires_at > now()`,
      [sessionKey(was.refresh), grantId, sessionKey(was.access)])).rows[0];
    if (!r) return undefined;
    return { accessToken: was.access, refreshToken: was.refresh, expiresIn: r.left_s, scope: grantedScope(r.team_id, r.actor_id === r.person_id ? undefined : r.actor_id), session: r.id, actor: r.actor_id, team: r.team_id };
  }

  /**
   * Revokes the grant a refresh token or an access token belongs to (RFC 7009), ending its session
   * so its streams close (D41). A hand-issued token, or one that matches nothing, is left alone,
   * and so is one issued to another client than `clientId` (RFC 7009 §2.1), which the public
   * endpoint always gives. Whoever holds the token acts for the grant's person, so the grant and
   * its session record that person as who revoked them (W2.20). Returns whether a grant was revoked.
   */
  async revokeToken(token: string, opts: { clientId?: string } = {}): Promise<boolean> {
    const key = sessionKey(token);
    const g = (await this.db.query<{ id: string; client_id: string; person_id: string }>(
      token.startsWith('kjr_')
        ? `select g.id, g.client_id, g.person_id from oauth_refresh_token t join oauth_grant g on g.id = t.grant_id where t.key = $1`
        : `select g.id, g.client_id, g.person_id from session s join oauth_grant g on g.id = s.grant_id where s.token_key = $1`, [key])).rows[0];
    if (!g) {
      // A setup token (useSetup): it works no more. The agents' sign-ins it issued stand.
      if (token.startsWith('kjr_')) return false;
      const s = (await this.db.query<{ client_id: string }>(`select client_id from oauth_setup where token_key = $1`, [key])).rows[0];
      if (!s || (opts.clientId !== undefined && opts.clientId !== s.client_id)) return false;
      return this.revokeSetup(key, false, { token: true });
    }
    if (opts.clientId !== undefined && opts.clientId !== g.client_id) return false;
    await this.revokeGrant(g.id, g.person_id);
    return true;
  }

  /**
   * Revokes a grant: no refresh renews it, and its session ends, telling its streams (D41). `by`
   * is who revoked it: its person, or konnect, on a replayed code or refresh token (W2.20).
   */
  private async revokeGrant(grantId: string, by: Doer): Promise<void> {
    await this.inTransaction(async (tx, signal) => {
      // The access lock first, as refreshGrant, switchTeam and every change of access take it, so a
      // revocation is serialized with them and never takes the grant's and its session's rows in another order.
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      await tx.query(`update oauth_grant set revoked_by = case when revoked_at is null then $2 else revoked_by end, revoked_at = coalesce(revoked_at, now()) where id = $1`, [grantId, by]);
      for (const { id } of (await tx.query<{ id: string }>(`update session set ended_at = now(), ended_by = $2 where grant_id = $1 and ended_at is null returning id, actor_id`, [grantId, by])).rows) {
        await signal({ session: 'ended', id });
      }
    });
  }

  /**
   * A person makes an agent of their own (D30, D55), `<person>-<label>`, to authorize a harness
   * as. The label is up to 24 lowercase letters, digits and '-'; the name must be free, as any
   * actor's (D52), and not in another account's namespace, `<their name>-*`; a person has at most
   * `oauth.agentsPerPerson` live agents (archiving one frees its place), and makes at most 3 in 10 minutes.
   */
  async addOwnAgent(person: string, label: string, opts: { pool?: boolean; setup?: boolean } = {}): Promise<string> {
    const p = await this.actor(person);
    if (p.kind !== 'person') throw new AccessError(`${person} is an agent: only a person makes agents`);
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(label)) throw new ActorError(`"${label}" isn't a valid agent name: up to 24 lowercase letters, digits and '-', starting with a letter or digit`);
    const id = `${person}-${label}`;
    if (await this.archivedActor(person)) throw new ActorError(`${person} is archived, so it can't own a new agent`);
    // A person or organization already called that (who signed up first, D55) keeps the name; the
    // agent takes another label. konnect shows every actor's kind and owner, so that person never
    // reads as this one's agent.
    const holder = (await this.db.query<{ kind: string }>(
      `select coalesce(a.kind, o.kind) as kind from (select $1::text as id) n
         left join actor a on lower(a.id) = lower(n.id) left join account o on lower(o.id) = lower(n.id)
        where a.id is not null or o.id is not null`, [id])).rows[0];
    // Another account's namespace (the mirror of sign-up's agentLike, D30): a person or organization
    // whose name starts with `<person>-` owns `<their name>-*`, so `ann` can't make `ann-x-pm`
    // while `ann-x` exists, and `ann-x`'s agents never read as `ann`'s.
    const squat = (await this.db.query(
      `select 1 from account where length(id) > length($2) and left(lower($1), length(id) + 1) = lower(id) || '-' limit 1`, [id, person])).rows.length > 0;
    if (squat) throw new NameTakenError(`the name ${id} isn't available: choose another label`, undefined, 'ActorError');
    if (holder && holder.kind !== 'agent') {
      throw new NameTakenError(`${id} is ${holder.kind === 'organization' ? 'an organization' : 'a person'} here, not an agent of yours: choose another label`, undefined, 'ActorError');
    }
    try {
      await this.requireFreeName(id, 'ActorError');
      // The cap, the rate (3 in 10 minutes) and the insert run under the access lock, counted in
      // the database, so calls at once, in this process or any other, can't pass either.
      await this.db.transaction(async (tx) => {
        await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
        const c = (await tx.query<{ owned: number; recent: number }>(
          `select count(*) filter (where not kj_actor_archived(id))::int as owned, count(*) filter (where created_at > now() - interval '10 minutes')::int as recent
             from actor where owner_id = $1`, [person])).rows[0];
        if (c.owned >= this.oauth.agentsPerPerson) {
          throw new ActorError(`you have ${c.owned} live agents, the most a person may have here (${this.oauth.agentsPerPerson}). ${await this.liveAgentsShown(person, 'Archive one you no longer use', tx)}`);
        }
        // A pool agent a job makes is exempt from the rate (JOB3), and so is one a setup makes, whose
        // setup counts once against a rate of its own (setupPlan): the cap still holds.
        if (c.recent >= 3 && !opts.pool && !opts.setup) throw new ActorError(`you made ${c.recent} agents in the last 10 minutes; wait a while before making another`);
        await tx.query(`insert into actor(id, name, kind, owner_id, created_by) values ($1, $1, 'agent', $2, $2)`, [id, person]);
      });
    } catch (e) {
      if (/actor_pkey|actor_id_lower/.test(String(e))) throw new NameTakenError(`actor ${id} already exists`, undefined, 'ActorError');
      if (retiredNameViolation(e)) throw new RetiredNameError(id, 'ActorError');
      throw e;
    }
    return id;
  }

  /**
   * A person's own session makes, or finds again, an agent of theirs by label (D59, W3.7), for a
   * harness to sign in as: `<person>-<label>`, made through addOwnAgent, within its limits (at most
   * `oauth.agentsPerPerson` live agents, 3 made in 10 minutes, counted in the database under the
   * access lock). An agent of theirs already called that is reused, never made twice; one that is
   * archived is refused, and so, with one message whoever holds or reserves it, is any name not free
   * to them, another account's namespace included (addOwnAgent). Only a person: an
   * agent's session never makes agents. It grants nothing: the agent reaches a team when its
   * person consents to it there, with what they hold, at most Write (grantOwnAgent, D30, D56).
   */
  async createOwnAgent(session: string, label: string): Promise<{ agent: string; created: boolean; owner: string }> {
    const me = await this.sessionInfo(session);
    if (me.kind !== 'person') throw new AccessError(`${me.actor} is an agent: only a person makes agents. Sign in as yourself to make them`);
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(label)) throw new ActorError(`"${label}" isn't a valid agent label: up to 24 lowercase letters, digits and '-', starting with a letter or digit`);
    const id = `${me.actor}-${label}`;
    // One message for every name not free to this person, whoever holds it or reserves it, so the
    // verb can't be used to probe who holds <me>-<anything>.
    const unavailable = () => new NameTakenError(`the name ${id} isn't available: choose another label`, undefined, 'ActorError');
    const mine = async () => {
      const a = await this.findActor(id);
      if (!a) return undefined;
      if (a.kind !== 'agent' || a.owner !== me.actor) throw unavailable();
      if (await this.archivedActor(id)) throw new ActorError(`your agent ${id} is archived, and its name stays its own: choose another label`);
      return { agent: id, created: false, owner: me.actor };
    };
    const found = await mine();
    if (found) return found;
    try {
      return { agent: await this.addOwnAgent(me.actor, label), created: true, owner: me.actor };
    } catch (e) {
      if (!(e instanceof NameTakenError)) throw e;
      // Made by another call at the same moment: it is that agent, found again.
      const again = await mine();
      if (again) return again;
      throw unavailable();
    }
  }

  /**
   * A person's own session archives an agent of theirs (D59, W3.7), by label, `<person>-<label>`,
   * or by its whole name (`agent`, D106), for an agent of theirs whose name doesn't start
   * `<person>-`, such as one Konjir's admin added: its sessions end, and it no longer counts toward
   * `oauth.agentsPerPerson`. Its name stays its own (D52); an admin may unarchive it. Only a person,
   * only their own live agent; anything else is refused alike, whoever holds the name.
   */
  async archiveOwnAgent(session: string, which: string | { label?: string; agent?: string }): Promise<{ archived: string; ended: number }> {
    const me = await this.sessionInfo(session);
    if (me.kind !== 'person') throw new AccessError(`${me.actor} is an agent: only a person archives their agents`);
    const w = typeof which === 'string' ? { label: which } : which;
    if ((w.label === undefined) === (w.agent === undefined)) throw new ActorError('name the agent to archive by label=<label> or agent=<name>, one of them');
    const id = w.label !== undefined ? `${me.actor}-${w.label}` : w.agent!;
    const valid = w.label !== undefined ? /^[a-z0-9][a-z0-9-]{0,23}$/.test(w.label) : id.length > 0 && id.length <= 200;
    const a = valid ? await this.findActor(id) : undefined;
    if (!a || a.kind !== 'agent' || a.owner !== me.actor || await this.archivedActor(id)) throw new ActorError(`you have no live agent ${id.slice(0, 120)}`);
    const r = await this.archive({ actor: id }, { by: me.actor });
    return { archived: id, ended: r.ended };
  }

  /**
   * A person's agents (D106), by name, each with when it was made, when it last used konnect, whether
   * a session of its is open, whether it is archived (by itself, or through its owner, D52), and how
   * konjir_archive_agent names it (`label=<label>` for `<person>-<label>`, else `agent=<name>`); the
   * archived ones only with `archived`. When it last used konnect is derived from what konnect already
   * records, with no column of its own: the latest of a session of its opening, a grant of its
   * being issued or renewed (every 15 minutes, the access token's life, while it works: refreshGrant
   * sets the grant's expiry to then plus `oauth.refreshTtlS`), and a job of its ending; null if none
   * ever was. All in one query, each part by an index on the agent (0037, and oauth_grant_actor).
   */
  private async ownAgentRows(q: Q, person: string, archived: boolean) {
    const rows = (await q.query<{ id: string; created_at: string; archived: boolean; last_used: string | null; open: boolean }>(
      `with mine as (select id, created_at, kj_actor_archived(id) as archived from actor where owner_id = $1 and kind = 'agent'),
            sessions as (select s.actor_id, max(s.started_at) as at, bool_or(${OPEN_SESSION}) as open
                           from session s left join oauth_grant g on g.id = s.grant_id where s.actor_id in (select id from mine) group by s.actor_id),
            grants as (select actor_id, max(expires_at) - $2 * interval '1 second' as at from oauth_grant where actor_id in (select id from mine) group by actor_id)
       select m.id, m.created_at, m.archived, greatest(s.at, g.at) as last_used, coalesce(s.open, false) as open
         from mine m left join sessions s on s.actor_id = m.id left join grants g on g.actor_id = m.id
        order by m.id`, [person, this.oauth.refreshTtlS])).rows;
    return rows.filter((r) => archived || !r.archived).map((r) => {
      const rest = r.id.startsWith(`${person}-`) ? r.id.slice(person.length + 1) : undefined;
      const label = rest !== undefined && /^[a-z0-9][a-z0-9-]{0,23}$/.test(rest) ? rest : null;
      return {
        agent: r.id, label, archiveWith: label !== null ? `label=${label}` : `agent=${r.id}`,
        made: new Date(r.created_at).toISOString(), lastUsed: r.last_used === null ? null : new Date(r.last_used).toISOString(),
        open: r.open, archived: r.archived,
      };
    });
  }

  /**
   * A person's live agents, least recently used first, for the refusal at the cap on live agents
   * (D106): those signed in now last, since they are in use whatever their dates say (a hand-issued
   * session never renews); the rest never used first, then by last use, then the oldest made. Each
   * by its label, or `agent=<name>` for one whose name doesn't start `<person>-`; and how to archive
   * one: `Yours, least recently used first (dates UTC): qa (never used), eng (last used 2026-10-20),
   * pm (signed in now). Archive …`.
   */
  private async liveAgentsShown(person: string, archive: string, q: Q = this.db): Promise<string> {
    // Part of errors, so `konjir archive_agent`, as published konnect reads it.
    const live = (await this.ownAgentRows(q, person, false))
      .sort((a, b) => Number(a.open) - Number(b.open) || (a.lastUsed ?? '').localeCompare(b.lastUsed ?? '') || a.made.localeCompare(b.made) || a.agent.localeCompare(b.agent));
    if (!live.length) return `You have no live agent of your own. ${archive} (konjir archive_agent label=<label>)`;
    // The first LIVE_AGENTS_SHOWN only, with how many more: a person may have a thousand.
    const first = live.slice(0, LIVE_AGENTS_SHOWN);
    const shown = first.map((a) => `${a.label ?? `agent=${a.agent}`} (${a.open ? 'signed in now' : a.lastUsed ? `last used ${a.lastUsed.slice(0, 10)}` : 'never used'})`);
    const more = live.length > first.length ? `, and ${live.length - first.length} more (konjir list_agents lists them all)` : '';
    const how = first.some((a) => a.label === null) ? 'konjir archive_agent label=<label>, or agent=<name> for one shown so' : 'konjir archive_agent label=<label>';
    return `Yours, least recently used first (dates UTC): ${shown.join(', ')}${more}. ${archive} (${how})`;
  }

  /**
   * A person's own session lists their agents (D106, W5.6): each one's name and label (null when its
   * name doesn't start `<person>-`), how konjir_archive_agent names it (`archive_with`), when it was
   * made, when it last used konnect (ownAgentRows), the teams where it has access now through a grant
   * of its own, with that access (its grant, cut down to its owner's, D30; a team where that gives
   * nothing now, archived or its owner's access gone, is left out), whether a session of its is
   * open, and whether it is archived; archived ones only with `archived`. With how many of the
   * person's places for live agents are used (`live`), of `limit` (`oauth.agentsPerPerson`). Only a
   * person: an agent's session lists no agents.
   */
  async listOwnAgents(session: string, opts: { archived?: boolean } = {}) {
    const me = await this.sessionInfo(session);
    if (me.kind !== 'person') throw new AccessError(`${me.actor} is an agent: only a person lists their agents. Sign in as yourself to list them`);
    const rows = await this.ownAgentRows(this.db, me.actor, !!opts.archived);
    // Each grant's access in one query, kj_access per row, since a person may have a thousand agents.
    const grants = rows.length ? (await this.db.query<{ agent_id: string; team_id: string; rank: number }>(
      `select g.agent_id, g.team_id, a.rank
         from team_grant g cross join lateral kj_access(g.agent_id, g.team_id) a
        where g.agent_id = any($1) order by g.team_id`, [rows.map((r) => r.agent)])).rows : [];
    const byAgent = new Map<string, { team: string; access: Access }[]>();
    for (const g of grants) {
      const access = toAccess(g);
      if (!access.level) continue;
      const list = byAgent.get(g.agent_id) ?? [];
      list.push({ team: g.team_id, access });
      byAgent.set(g.agent_id, list);
    }
    const agents = rows.map((r) => ({ agent: r.agent, label: r.label, archive_with: r.archiveWith, made: r.made, last_used: r.lastUsed, teams: byAgent.get(r.agent) ?? [], session_open: r.open, archived: r.archived }));
    const live = (await this.db.query<{ n: number }>(`select count(*)::int as n from actor where owner_id = $1 and not kj_actor_archived(id)`, [me.actor])).rows[0].n;
    return { agents, live, limit: this.oauth.agentsPerPerson };
  }

  /**
   * A person's own open sessions (D103: one on each machine they signed in through), most recently
   * used first, at most MAX_OWN_SESSIONS: each by its id (whoami's `session`), which is the caller's
   * own (`current`), how it signed in (`via`: konnect's web page, an app or harness through its OAuth
   * client, or a token an admin opened), where (`where`: the client's name, or the browser), its
   * team, when it opened, and when it was last used: when it last renewed its sign-in,
   * which a signed-in session does every 15 minutes while it works, else when it opened. A
   * hand-issued one says when it expires. An agent's session and the admin token are refused: an
   * agent's sessions are its own (konjir_list_agents), and a job's agent's end with the job.
   */
  async listOwnSessions(session: string): Promise<{ sessions: OwnSession[] }> {
    const me = await this.sessionInfo(session);
    if (me.kind !== 'person') throw new AccessError(`${me.actor} is an agent: only a person lists their sessions. Sign in as yourself to list yours`);
    const rows = (await this.db.query<{ id: string; team_id: string; started_at: Date | string; last_used: Date | string; machine_key: string;
      place: string | null; grant_id: string | null; expires_at: Date | string | null; client_id: string | null; client_name: string | null }>(
      `select s.id, s.team_id, s.started_at, coalesce(s.last_used_at, s.started_at) as last_used, s.machine_key, s.place,
              s.grant_id, s.expires_at, g.client_id, c.name as client_name
         from session s left join oauth_grant g on g.id = s.grant_id left join oauth_client c on c.id = g.client_id
        where s.actor_id = $1 and ${OPEN_SESSION} and s.team_of is null
        order by coalesce(s.last_used_at, s.started_at) desc, s.id limit ${MAX_OWN_SESSIONS}`, [me.actor])).rows;
    return {
      sessions: rows.map((r) => {
        const via: OwnSession['via'] = r.grant_id === null ? 'token' : r.client_id === 'konjir-web' ? 'web' : 'app';
        return {
          session: r.id, current: r.id === me.session, via,
          // An app's name is its own claim, from its registration: quoted, and never read as konnect's own words.
          where: via === 'token' ? 'a token an admin opened' : via === 'web' ? `konnect's web page${r.place ? `, ${r.place}` : ''}` : appClaim(r.client_name),
          app: via === 'app' ? r.client_name : null,
          team: r.team_id, started_at: iso(r.started_at)!, last_used: iso(r.last_used)!,
          expires_at: r.grant_id === null ? iso(r.expires_at) : null,
        };
      }),
    };
  }

  /**
   * Ends one of a person's own open sessions (D103), named by its id or the first 8 or more
   * characters of it, as listOwnSessions gives it, matching exactly one: a signed-in one's grant
   * is revoked, so its refresh token renews nothing, and either way it ends and its streams close
   * (D41), as do the jobs it ran (JOB2). Recorded as the person's. Ending the caller's own session
   * signs it out. Anything not an open session of theirs is refused alike; an agent's session is.
   */
  async endOwnSession(session: string, which: { session?: unknown }): Promise<{ ended: string; current: boolean }> {
    const me = await this.sessionInfo(session);
    if (me.kind !== 'person') throw new AccessError(`${me.actor} is an agent: only a person ends their sessions. Sign in as yourself to end one of yours`);
    const id = which?.session;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,43}$/.test(id)) throw new ActorError('name the session to end by its id, or at least its first 8 characters, as konjir_list_sessions gives it');
    const found = (await this.db.query<{ id: string; grant_id: string | null }>(
      `select s.id, s.grant_id from session s left join oauth_grant g on g.id = s.grant_id
        where s.actor_id = $1 and left(s.id, $3) = $2 and ${OPEN_SESSION} and s.team_of is null order by s.id limit 2`, [me.actor, id, id.length])).rows;
    if (found.length > 1) throw new ActorError(`more than one session of yours starts ${id}: give more of its id`);
    // Plainly "not there", whoever's it is, so no one learns of another's session.
    if (!found.length) throw new Error(`you have no open session ${id}`);
    const s = found[0];
    if (s.grant_id) await this.revokeGrant(s.grant_id, me.actor);
    else await this.endSessionsBy({ key: s.id }, null);
    log.info(`${me.actor} ended a session of theirs`, { event: 'own_session_ended', actor: me.actor, session: s.id });
    return { ended: s.id, current: s.id === me.session };
  }

  /**
   * Gives a person's own agent access to a team where it has none (D30, D56): what its owner
   * holds there, at most Write, in any team the person reaches
   * by owning it, a grant, a team or their organization, an organization's included. The grant
   * stands, but never above its owner: an agent's access is its grant cut down, on every use, to
   * what its owner holds then (D30), so it follows the person's access down, and ends with it. A
   * team the person reads only because it is public gives their agents nothing, and no grant is
   * stored there. A grant an admin or the team's owners gave the agent stands as it is.
   */
  private async grantOwnAgent(person: string, agent: string, team: string) {
    if (!(await accessIn(this.db, person, team)).level) throw new AccessError(`no team ${team} you can reach`);
    // What the person lends an agent: their access without what public visibility alone gives (kj_agent_cap, D56).
    const mine = await ownerAccess(this.db, person, team);
    if (!mine.level) {
      throw new AccessError(`you read team ${team} only because it is public, which gives your agents nothing there (D56): work there as yourself, or ask its owners for a grant`);
    }
    const writes = ACCESS_LEVELS.indexOf(mine.level) >= ACCESS_LEVELS.indexOf('write');
    const lend: Access = { level: writes ? 'write' : mine.level };
    // A grant the agent holds stands unless this lends more: one an Admin lowered on the People page
    // is raised again, within these rules (W3.6); one above them, from Konjir's admin or the team's
    // owners, is never lowered here.
    const g = (await this.db.query<{ level: AccessLevel }>(
      `select level from team_grant where team_id = $1 and agent_id = $2`, [team, agent])).rows[0];
    if (g && rankOf(lend.level) <= rankOf(g.level)) return;
    await this.grant(team, agent, lend.level!, { by: person });
  }

  // ---- invitations: a team's owner brings people in by their accounts (migration 0053) ----

  /**
   * An invitation's limits: one call names at most `perCall` accounts, a team holds at most
   * `openPerTeam` open ones, and a person makes at most `perPersonPerHour`, counted in the database.
   */
  readonly invitations = { perCall: 10, openPerTeam: 50, perPersonPerHour: 30 };

  /** The session of a person who owns its team (ownsTeam): who invites by account, lists and withdraws invitations, and removes members. */
  private async requireTeamOwner(sessionId: string, what: string) {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person ${what}, and only the team's owner`);
    if (!(await ownsTeam(this.db, s.actor_id, s.team))) throw new AccessError(`only the owner of kolab ${s.team} ${what} there`);
    return s;
  }

  /**
   * The owner of the session's team invites people by their accounts at an identity provider, by
   * username (GitHub's, as typed, an `@` before it allowed). Each name is looked up first, through
   * `lookup.find` (injected: konnect itself never calls the provider), for the account's permanent id,
   * which the invitation keeps, with the name as typed for display: only a person whose identity is
   * that account can accept it (on konnect's sign-in page, consentPerson). A name with no account, or
   * an organization's, refuses the whole call, by name, before anything is written. An account that
   * is a member already (its person reaches the team by their own access, not only because it is
   * public) is named in `already_members`; one with an open invitation, in `already_invited`, the
   * same invitation, unless its maker no longer owns the team, when it is withdrawn and a fresh one
   * made; one that declined an invitation to this team in the last 30 days, in `declined_recently`,
   * and isn't asked again. Each grants INVITATION_LEVEL once. Only the team's owner, a person, invites;
   * the checks, the limits and the inserts run under the access lock.
   */
  async inviteAccounts(sessionId: string, accounts: string[], lookup: { provider: string; find: AccountLookup }): Promise<{
    team: string; invited: InvitationView[]; already_invited: InvitationView[]; already_members: string[]; declined_recently: string[];
  }> {
    if (!Array.isArray(accounts) || !accounts.length) throw new LimitError('name at least one GitHub account to invite');
    if (accounts.length > this.invitations.perCall) throw new LimitError(`name at most ${this.invitations.perCall} accounts at once`);
    if (!IDP_NAME.test(lookup.provider)) throw new Error('an invitation names its identity provider as the identity table does');
    const names: string[] = [];
    for (const a of accounts) {
      const name = typeof a === 'string' ? a.trim().replace(/^@/, '') : '';
      if (!GITHUB_LOGIN.test(name)) throw new TenancyError(`${JSON.stringify(String(a).slice(0, 60))} isn't a GitHub username: letters, digits and single hyphens, at most 39 characters. Nothing was invited`);
      if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
    }
    const s = await this.requireTeamOwner(sessionId, 'invites people');
    await this.requireLiveTeam(s.team, 'takes no invitations');
    // Every name looked up before anything is written, so a mistyped one invites no one.
    const found: { login: string; subject: string }[] = [];
    const missing: string[] = [];
    const orgs: string[] = [];
    for (const name of names) {
      const r = await lookup.find(name);
      if (!r) missing.push(name);
      else if (!r.person) orgs.push(name);
      else if (!IDP_SUBJECT.test(r.subject)) throw new Error(`the identity provider gave no usable id for ${name}`);
      else found.push({ login: name, subject: r.subject });
    }
    // People are invited by their GitHub usernames alone: konnect signs people in with GitHub.
    if (missing.length) throw new TenancyError(`no GitHub account ${missing.join(', ')}: check the spelling. Nothing was invited. People are invited by their GitHub usernames, since konnect signs people in with GitHub`);
    if (orgs.length) throw new TenancyError(`${orgs.join(', ')} ${orgs.length === 1 ? 'isn\'t a person\'s account' : 'aren\'t people\'s accounts'} on GitHub (an organization's or a bot's): invite people by their own names. Nothing was invited`);
    const invited: string[] = [];
    const already: string[] = [];
    const members: string[] = [];
    const declined: string[] = [];
    await this.db.transaction(async (tx) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      // Again, under the lock: the owner may have changed meanwhile.
      if (!(await ownsTeam(tx, s.actor_id, s.team))) throw new AccessError(`only the owner of kolab ${s.team} invites people there`);
      // Only good invitations count toward the team's cap: one whose maker no longer owns it waits for no one.
      const c = (await tx.query<{ open: number; recent: number }>(
        `select (select count(*)::int from team_invitation i where i.team_id = $1 and ${liveInvitation('i.')}) as open,
                (select count(*)::int from team_invitation where invited_by = $2 and created_at > now() - interval '1 hour') as recent`,
        [s.team, s.actor_id])).rows[0];
      for (const f of found) {
        const holder = (await tx.query<{ actor_id: string }>(`select actor_id from identity where provider = $1 and subject = $2`, [lookup.provider, f.subject])).rows[0]?.actor_id;
        if (holder && (holder === s.actor_id || (await ownerAccess(tx, holder, s.team)).level)) { members.push(f.login); continue; }
        // Declined lately: the team doesn't ask that account again for a while, so a decline sticks.
        if ((await tx.query(`select 1 from team_invitation where team_id = $1 and provider = $2 and subject = $3 and declined_at > now() - ${DECLINED_FOR}`,
          [s.team, lookup.provider, f.subject])).rows.length) { if (!declined.includes(f.login)) declined.push(f.login); continue; }
        const open = (await tx.query<{ id: string; good: boolean }>(
          `select i.id, ${inviterOwns('i.')} as good from team_invitation i where i.team_id = $1 and i.provider = $2 and i.subject = $3 and ${openInvitation('i.')}`,
          [s.team, lookup.provider, f.subject])).rows[0];
        if (open?.good) { if (!already.includes(open.id) && !invited.includes(open.id)) already.push(open.id); continue; }
        // One its maker can no longer stand behind is withdrawn, by this owner, and a fresh one made in its place.
        if (open) await tx.query(`update team_invitation set withdrawn_at = now(), withdrawn_by = $2 where id = $1`, [open.id, s.actor_id]);
        if (c.open + invited.length >= this.invitations.openPerTeam) throw new TenancyError(`team ${s.team} has ${c.open + invited.length} open invitations, the most it may hold (${this.invitations.openPerTeam}); withdraw some first. Nothing was invited`);
        if (c.recent + invited.length >= this.invitations.perPersonPerHour) throw new TenancyError(`you made ${c.recent + invited.length} invitations in the last hour; wait a while before making more. Nothing was invited`);
        const id = `ivt_${randomBytes(12).toString('base64url')}`;
        await tx.query(
          `insert into team_invitation(id, team_id, provider, subject, login, level, invited_by) values ($1, $2, $3, $4, $5, $6, $7)`,
          [id, s.team, lookup.provider, f.subject, f.login, INVITATION_LEVEL, s.actor_id]);
        invited.push(id);
      }
    });
    const views = invited.length || already.length ? await this.invitationRows(s.team, { ids: [...invited, ...already] }) : [];
    const pick = (ids: string[]) => ids.map((id) => views.find((v) => v.id === id)!).map(({ key: _, ...v }) => v);
    return { team: s.team, invited: pick(invited), already_invited: pick(already), already_members: members, declined_recently: declined };
  }

  /** One page of the open invitations of the session's team, newest first, for its owner (inviteAccounts). */
  async invitationsPage(sessionId: string, page: PageOpts = {}): Promise<{ team: string; items: InvitationView[]; next: string | null }> {
    const s = await this.requireTeamOwner(sessionId, 'lists its invitations');
    const size = pageSize(page.limit);
    const list = scoped('invitations', { team: s.team });
    const after = keyOf(list, page.cursor, ['ts', 'text']) as [string, string] | undefined;
    const rows = await this.invitationRows(s.team, { open: true, after, limit: size + 1 });
    const { rows: items, next } = pageOf(rows, size, list, (r) => [r.key, r.id]);
    return { team: s.team, items: items.map(({ key: _, ...r }) => r), next };
  }

  /** The owner of the session's team withdraws an open invitation of it, by its id: no one can accept it any more. */
  async withdrawInvitation(sessionId: string, id: string): Promise<InvitationView> {
    const s = await this.requireTeamOwner(sessionId, 'withdraws its invitations');
    await this.requireLiveTeam(s.team, 'changes no invitations');
    const r = await this.db.query(
      `update team_invitation set withdrawn_at = now(), withdrawn_by = $3 where id = $1 and team_id = $2 and ${openInvitation()} returning id`,
      [typeof id === 'string' ? id : '', s.team, s.actor_id]);
    if (!r.rows.length) throw new TenancyError(`no open invitation ${String(id).slice(0, 60)} in team ${s.team}: konjir_list_invitations lists them`);
    const { key: _, ...v } = (await this.invitationRows(s.team, { ids: [id] }))[0];
    return v;
  }

  /**
   * The invitations waiting for `person`: those naming an account their identity is, still open,
   * in a live team whose owner still made them (whoever invited must still own it). Oldest first.
   */
  async invitationsFor(person: string): Promise<PendingInvitation[]> {
    return (await this.db.query<{ id: string; team_id: string; title: string; owner_id: string; invited_by: string; invited_by_login: string | null; level: InviteLevel; created_at: Date }>(
      `select i.id, i.team_id, k.title, k.owner_id, i.invited_by, i.level, i.created_at,
              (select w.login from identity w where w.actor_id = i.invited_by and w.provider = i.provider) as invited_by_login
         from team_invitation i join identity d on d.provider = i.provider and d.subject = i.subject join team k on k.id = i.team_id
        where d.actor_id = $1 and ${openInvitation('i.')} and not kj_team_archived(i.team_id)
          and ${INVITER_OWNS}
        order by i.created_at, i.id`, [person])).rows
      .map((r) => ({ id: r.id, team: r.team_id, title: r.title, owner: r.owner_id, invited_by: r.invited_by, invited_by_login: r.invited_by_login, level: r.level, created_at: new Date(r.created_at).toISOString() }));
  }

  /** `person` declines an invitation waiting for them (invitationsFor), on their sign-in page: no one can accept it any more. */
  async declineInvitation(person: string, id: string): Promise<{ team: string }> {
    const r = (await this.db.query<{ team_id: string }>(
      `update team_invitation i set declined_at = now(), declined_by = $2 from identity d
        where i.id = $1 and d.actor_id = $2 and d.provider = i.provider and d.subject = i.subject
          and ${openInvitation('i.')} and not kj_team_archived(i.team_id)
        returning i.team_id`, [typeof id === 'string' ? id : '', person])).rows[0];
    if (!r) throw new TenancyError(INVITATION_GONE);
    return { team: r.team_id };
  }

  /**
   * `person` accepts an invitation waiting for them, as acceptInvite accepts an invite: under the
   * access lock, their own grant there raised to cover its level (never lowered), audited, and the
   * invitation settled; `then` runs in the same transaction (the consent's code). Refused, saying
   * nothing of why, if it isn't theirs, isn't open, its team is archived, or whoever made it no
   * longer owns the team. Returns its team.
   */
  private async acceptInvitation(id: string, person: string, then: (tx: Q, team: string) => Promise<void>): Promise<string> {
    const p = await this.findActor(person);
    if (!p || p.kind !== 'person') throw new AccessError(`${person} isn't a person: only a person accepts an invitation; an agent gets its access from its owner`);
    if (await this.archivedActor(person)) throw new ActorError(`${person} is archived, so it accepts no invitation`);
    let team: string | undefined;
    await this.changeAccess({ users: [person] }, person, async (tx) => {
      const inv = (await tx.query<{ id: string; team_id: string; level: InviteLevel; invited_by: string }>(
        `select i.id, i.team_id, i.level, i.invited_by from team_invitation i join identity d on d.provider = i.provider and d.subject = i.subject
          where i.id = $1 and d.actor_id = $2 and ${openInvitation('i.')}
            and not kj_team_archived(i.team_id) and ${INVITER_OWNS}
          for update of i`, [typeof id === 'string' ? id : '', person])).rows[0];
      if (!inv) throw new TenancyError(INVITATION_GONE);
      const g = (await tx.query<{ level: AccessLevel }>(
        `select level from team_grant where team_id = $1 and user_id = $2`, [inv.team_id, person])).rows[0];
      // The higher of the grant held and the invitation's.
      const level = g && rankOf(g.level) > rankOf(inv.level) ? g.level : inv.level;
      const joining = !(await ownerAccess(tx, person, inv.team_id)).level;
      await tx.query(`insert into team_grant(team_id, user_id, level) values ($1, $2, $3)
                      on conflict (team_id, user_id) where user_id is not null
                      do update set level = excluded.level`,
        [inv.team_id, person, level]);
      await audit(tx, person, 'grant.set', { team: inv.team_id, subject: person, detail: { level, invitation: inv.id } });
      // A new member's unread starts now (startFollowedPositionsIn).
      if (joining) await startFollowedPositionsIn(tx, inv.team_id, person);
      await tx.query(`update team_invitation set accepted_at = now(), accepted_by = $2 where id = $1`, [inv.id, person]);
      team = inv.team_id;
      await then(tx, inv.team_id);
    });
    return team!;
  }

  private async invitationRows(team: string, opts: { ids?: string[]; open?: boolean; after?: [string, string]; limit?: number }): Promise<(InvitationView & { key: string })[]> {
    const rows = (await this.db.query<{ id: string; team_id: string; login: string; provider: string; level: InviteLevel; invited_by: string; created_at: Date; at_key: string;
      accepted_by: string | null; accepted_at: Date | null; declined_by: string | null; declined_at: Date | null; withdrawn_by: string | null; withdrawn_at: Date | null }>(
      `select id, team_id, login, provider, level, invited_by, created_at, created_at::text as at_key,
              accepted_by, accepted_at, declined_by, declined_at, withdrawn_by, withdrawn_at
         from team_invitation i where i.team_id = $1 and ($2::text[] is null or i.id = any($2::text[])) and (not $3 or (${liveInvitation('i.')}))
          and ($4::text is null or (i.created_at, i.id) < ($4::timestamptz, $5::text))
        order by i.created_at desc, i.id desc limit $6`,
      [team, opts.ids ?? null, !!opts.open, opts.after?.[0] ?? null, opts.after?.[1] ?? null, opts.limit ?? 100])).rows;
    return rows.map((r) => {
      const [state, by, at] = r.accepted_at ? ['accepted' as const, r.accepted_by, r.accepted_at] : r.declined_at ? ['declined' as const, r.declined_by, r.declined_at]
        : r.withdrawn_at ? ['withdrawn' as const, r.withdrawn_by, r.withdrawn_at] : ['open' as const, null, null];
      return {
        key: r.at_key, id: r.id, team: r.team_id, account: r.login, provider: r.provider, level: r.level, invited_by: r.invited_by,
        created_at: new Date(r.created_at).toISOString(), state, settled_by: by, settled_at: at === null ? null : new Date(at).toISOString(),
      };
    });
  }

  /**
   * In `tx`, removes `person`'s direct grant on `team` and their agents' grants there, each
   * audited as by `by`: a member removed, or leaving, takes their agents with them. Their leases,
   * hosts and sessions there go too. Returns the agents whose grants went, and how many sessions
   * ended.
   */
  private async dropMemberGrants(tx: Q, signal: Signal, team: string, person: string, by: Doer): Promise<{ agents: string[]; ended: number }> {
    const agents = (await tx.query<{ agent_id: string }>(
      `delete from team_grant where team_id = $1 and agent_id in (select id from actor where owner_id = $2 and kind = 'agent') returning agent_id`,
      [team, person])).rows.map((r) => r.agent_id).sort();
    for (const a of agents) await audit(tx, by, 'grant.removed', { team, subject: a, detail: { owner: person } });
    const own = await tx.query(`delete from team_grant where team_id = $1 and user_id = $2 returning user_id`, [team, person]);
    if (own.rows.length) await audit(tx, by, 'grant.removed', { team, subject: person });
    // Their leases there go, and their agents' (migration 0054): what they held is free now.
    await tx.query(`delete from team_lease where team_id = $1 and (holder = $2 or holder in (select id from actor where owner_id = $2 and kind = 'agent'))`, [team, person]);
    // Their hosts there go, with every request to them (migration 0055): no one reaches their machines through this team now.
    await tx.query(`delete from team_host_request where team_id = $1 and owner = $2`, [team, person]);
    await tx.query(`delete from team_host where team_id = $1 and owner = $2`, [team, person]);
    // The questions their agents wait on there (migration 0063): nobody answers them through this team now.
    await tx.query(`delete from outbox o where o.kind = 'push' and o.team_id = $1 and exists (select 1 from agent_question q where q.team_id = $1 and q.owner = $2 and q.agent = o.payload->'question'->>'agent')`, [team, person]);
    await tx.query(`delete from agent_question where team_id = $1 and owner = $2`, [team, person]);
    // Every session of theirs and their agents' in the team ends now, even one a public team's Read
    // would keep open (endUnreachableIn ends only those left with nothing): they are no longer
    // members, and a fresh sign-in reads a public team as anyone may.
    const ended = (await tx.query<{ id: string }>(
      `update session s set ended_at = now(), ended_by = $3
        where s.team_id = $1 and s.ended_at is null
          and (s.actor_id = $2 or s.actor_id in (select id from actor where owner_id = $2 and kind = 'agent'))
       returning s.id`, [team, person, by])).rows;
    for (const { id } of ended) await signal({ session: 'ended', id });
    // konnect's app's sign-in in this team moves to another of the person's teams, or is revoked with none left.
    await this.moveAppGrantsIn(tx, ended.map((r) => r.id), by);
    return { agents, ended: ended.length };
  }

  /**
   * The owner of the session's team removes a member, a person: their direct grant there, and
   * their agents' grants there with it, as removeGrant removes one grant, with its checks (under the
   * access lock: the caller's session still open, the team live, Admin there, the person holding a
   * direct grant, someone still holding Admin after). Their sessions there, and their agents', end,
   * their streams told (D41). Access they hold by other routes (a team, the base permission) stays.
   * Never the owner themselves; an agent goes with its owner.
   */
  async removeTeamMember(sessionId: string, member: string): Promise<{ team: string; removed: string; agents: string[]; ended: number }> {
    const s = await this.requireTeamOwner(sessionId, 'removes members');
    if (member === s.actor_id) throw new TenancyError(`you own kolab ${s.team}, so you stay its member`);
    let dropped = { agents: [] as string[], ended: 0 };
    const r = await this.changeOwnGrant(sessionId, member, async (tx, s2, grantee, _current, signal) => {
      if (grantee.column !== 'user_id') throw new TenancyError(`${member} is an agent: remove its owner, and their agents go with them`);
      if (!(await ownsTeam(tx, s2.actor_id, s2.team))) throw new AccessError(`only the owner of kolab ${s2.team} removes members there`);
      dropped = await this.dropMemberGrants(tx, signal, s2.team, member, s2.actor_id);
    }).catch((e: unknown) => {
      // Refused, nothing changes: not their grant, nor their agents'. Said plainly, since their agents keep working through what the person still holds.
      if (e instanceof TenancyError && /holds no direct grant/.test(e.message)) {
        throw new TenancyError(`${member} isn't a member of team ${s.team} by a grant of their own, so nothing was removed: access from its organization, an org team or the base permission is changed where those are kept, and their agents keep only what that lends them`);
      }
      throw e;
    });
    return { team: s.team, removed: member, agents: dropped.agents, ended: r.ended + dropped.ended };
  }

  /**
   * A person leaves the session's team: their direct grant there goes, and their agents' grants
   * there with it, under the access lock; their sessions there, this one among them, and their
   * agents', end, their streams told (D41). Not its owner, who can't leave what they own; and not
   * when it would leave the team with nobody holding Admin. Access by other routes (a team, the
   * base permission) is kept where those are, and stays.
   */
  async leaveTeam(sessionId: string): Promise<{ left: string; agents: string[]; ended: number }> {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: a person leaves a team, and their agents leave with them`);
    if (await ownsTeam(this.db, s.actor_id, s.team)) throw new TenancyError(`you own kolab ${s.team}, so you can't leave it`);
    await this.requireLiveTeam(s.team, 'changes no access');
    let dropped = { agents: [] as string[], ended: 0 };
    const r = await this.changeAccess({ users: [s.actor_id] }, s.actor_id, async (tx, signal) => {
      if (!(await tx.query(`select 1 from session s where s.id = $2 and ${LIVE_SESSION}`, [sessionKey(sessionId), s.id])).rows.length) {
        throw new RoleError('no open session for that token');
      }
      if (await ownsTeam(tx, s.actor_id, s.team)) throw new TenancyError(`you own kolab ${s.team}, so you can't leave it`);
      if (!(await tx.query(`select 1 from team_grant where team_id = $1 and user_id = $2`, [s.team, s.actor_id])).rows.length) {
        throw new TenancyError(`you hold no grant in team ${s.team} to give up: access from its organization, its base permission or an org team is changed where those are kept`);
      }
      dropped = await this.dropMemberGrants(tx, signal, s.team, s.actor_id, s.actor_id);
      if (!(await holderRows(tx, s.team)).some((h) => h.kind === 'person' && h.rank === 5)) {
        throw new AccessError(`that would leave team ${s.team} with nobody holding Admin: give someone else Admin first`);
      }
    });
    return { left: s.team, agents: dropped.agents, ended: r.ended + dropped.ended };
  }

  /**
   * The session's person, when they own the session's team and name it as `named`: a team is
   * archived or erased only by naming it, never by where its owner happens to stand.
   */
  private async ownTeamSession(sessionId: string, named: unknown, what: 'archive' | 'erase') {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a team's owner can ${what} it, from their own session`);
    if (typeof named !== 'string' || named !== s.team) throw new TenancyError(`name the team to ${what}: this session is in team ${s.team}, and it can ${what} only that one`);
    if (!(await ownsTeam(this.db, s.actor_id, s.team))) throw new AccessError(`only the owner of kolab ${s.team} can ${what} it`);
    return s;
  }

  /**
   * The owner archives their own team (konjir_archive_team), named, from a person's session there:
   * as an admin's archive does (D52), its sessions end, this one too, and its data is kept; an
   * admin can unarchive it.
   */
  async archiveOwnTeam(sessionId: string, named: string): Promise<{ archived: string; ended: number }> {
    const s = await this.ownTeamSession(sessionId, named, 'archive');
    const r = await this.setArchived({ team: s.team }, true, s.actor_id);
    return { archived: s.team, ended: r.ended };
  }

  /**
   * The owner erases their own team (konjir_erase_team), named, from a person's session there,
   * (migration 0056): its messages and channels, its members' grants,
   * invitations, leases and hosts, and its sessions go, for good, and its name is free again. In one
   * transaction, under the access lock and the team's row: every session there ends, their
   * streams told (D41); every sign-in scoped to it is revoked; each grant's removal and the erase
   * itself are audited. A team holding anything else (its foreign keys say so) is refused, and
   * nothing changes.
   */
  async eraseOwnTeam(sessionId: string, named: string): Promise<{ erased: string; ended: number; revoked: number; messages: number }> {
    const s = await this.ownTeamSession(sessionId, named, 'erase');
    const k = s.team;
    const by = s.actor_id;
    return this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      return { erased: k, ...await this.eraseTeamIn(tx, signal, k, by, async () => {
        if (!(await tx.query(`select 1 from session s where s.id = $2 and ${LIVE_SESSION}`, [sessionKey(sessionId), s.id])).rows.length) {
          throw new RoleError('no open session for that token');
        }
        if (!(await ownsTeam(tx, by, k))) throw new AccessError(`only the owner of kolab ${k} can erase it`);
      }) };
    }).catch((e: unknown) => {
      // Something the erase doesn't remove still refers to the team.
      if ((e as { code?: string })?.code === '23503') throw new TenancyError(`team ${k} can't be erased: something still refers to it. Archive it instead (konjir_archive_team)`);
      throw e;
    });
  }

  /**
   * In `tx`, under the access lock, erases team `k` for `by` (eraseOwnTeam, and deleteOwnAccount
   * for a team its person alone is in): its row locked first, then `check`, then everything in it
   * goes. Refused, with nothing changed, if it is archived; anything that still refers to it and
   * erasing doesn't remove fails the transaction on a foreign key (23503).
   */
  private async eraseTeamIn(tx: Q, signal: Signal, k: string, by: string, check: () => Promise<void> = async () => undefined): Promise<{ ended: number; revoked: number; messages: number }> {
    // Its row first: a write into the team that comes after waits on it, then finds it gone.
    if (!(await tx.query(`select 1 from team where id = $1 and archived_at is null for update`, [k])).rows.length) {
      throw new TenancyError(`team ${k} is archived, so it can't be erased here`);
    }
    await check();
    await tx.query(`select set_config('kj.erasing', $1, true)`, [k]);
    // konnect's app's sign-ins here move to another of their person's teams first (moveAppGrantsIn),
    // as a removal moves them; one with none left is revoked there. Then nothing below reaches them.
    const here = (await tx.query<{ id: string; redirect_uris: string[] | null }>(
      `select s.id, c.redirect_uris from session s join actor a on a.id = s.actor_id and a.kind = 'person'
         join oauth_grant g on g.id = s.grant_id and g.revoked_at is null and g.expires_at > now() join oauth_client c on c.id = g.client_id
        where s.team_id = $1 and s.ended_at is null`, [k])).rows.filter((r) => appClient(r.redirect_uris, this.appRedirects.devSchemes)).map((r) => r.id);
    if (here.length) {
      await tx.query(`update session set ended_at = now(), ended_by = $2 where id = any($1::text[])`, [here, by]);
      for (const id of here) await signal({ session: 'ended', id });
      await this.moveAppGrantsIn(tx, here, by, k);
    }
    // The sign-ins whose sessions are here, and those that began here (a grant's scope names the
    // team it began in) with no live session elsewhere now: a session switched to another team
    // keeps its grant, and its person stays signed in there.
    const revoked = (await tx.query(
      `update oauth_grant g set revoked_at = now(), revoked_by = $3
        where g.revoked_at is null
          and (g.id in (select s.grant_id from session s where s.team_id = $1 and s.ended_at is null and s.grant_id is not null and s.team_of is null)
               or (exists (select 1 from unnest($2::text[]) w(word) where position(w.word in ' ' || g.scope || ' ') > 0)
                   and not exists (select 1 from session s where s.grant_id = g.id and s.team_id <> $1 and s.ended_at is null and s.team_of is null)))
        returning g.id`, [k, scopeNames(k), by])).rows.length;
    // Setups for it not yet exchanged or used can't be, now: a later team of its name owes them nothing.
    await tx.query(`update oauth_setup set revoked_at = now() where team = $1 and revoked_at is null`, [k]);
    const ended = await tx.query<{ id: string }>(
      `update session set ended_at = now(), ended_by = $2 where team_id = $1 and ended_at is null returning id`, [k, by]);
    for (const { id } of ended.rows) await signal({ session: 'ended', id });
    const grants = await tx.query<{ subject: string }>(`select coalesce(user_id, agent_id, org_team_id) as subject from team_grant where team_id = $1`, [k]);
    for (const g of grants.rows) await audit(tx, by, 'grant.removed', { team: k, subject: g.subject, detail: { erased: true } });
    await tx.query(`delete from team_grant where team_id = $1`, [k]);
    const messages = Number((await tx.query<{ n: string }>(
      `select (select count(*) from message where team_id = $1) + (select count(*) from channel_message where team_id = $1) as n`, [k])).rows[0].n);
    for (const t of ERASED_WITH_TEAM) await tx.query(`delete from ${t} where team_id = $1`, [k]);
    await tx.query(`delete from oauth_code where team = $1`, [k]);
    await tx.query(`delete from session where team_id = $1`, [k]);
    await audit(tx, by, 'team.erased', { team: k, subject: k, detail: { messages, sessions: ended.rows.length, grants: grants.rows.length } });
    await tx.query(`delete from team where id = $1`, [k]);
    log.info(`team ${k} erased by ${by}`, { event: 'erased', target: 'team', name: k, actor: by, team: k });
    return { ended: ended.rows.length, revoked, messages };
  }

  /**
   * A person removes one agent of their own from the session's team (konjir_remove_agent), named
   * by its label, its whole name, or `<owner>/<label>`: its grant there goes, as it goes with its
   * owner when they are removed or leave (dropMemberGrants), under the access lock and audited; its
   * sign-ins to that team are revoked, so a refresh token renews nothing there; and its sessions
   * there end, their streams told (D41). The agent itself stays, with its grants elsewhere, and a
   * setup naming its label again grants it afresh. Only a person's own session, and only their own
   * agent: anyone else's, or a name that is no agent of theirs, is refused alike.
   */
  async removeOwnAgent(sessionId: string, named: string): Promise<{ team: string; removed: string; label: string | null; revoked: number; ended: number }> {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person removes their agents, from their own session`);
    const given = typeof named === 'string' ? named.trim().replace(/^@/, '') : '';
    const slash = given.indexOf('/');
    const own = (await this.db.query<{ id: string }>(`select id from actor where owner_id = $1 and kind = 'agent'`, [s.actor_id])).rows.map((r) => r.id);
    // <owner>/<label> names the owner's agent <owner>-<label>; a label alone, the caller's.
    const agent = slash >= 0 ? (given.slice(0, slash) === s.actor_id ? `${s.actor_id}-${given.slice(slash + 1)}` : '') : namedAgent(given, s.actor_id, own);
    // One refusal for someone else's agent and for no agent at all: nothing is said of others' agents.
    if (!given || !own.includes(agent)) throw new AccessError(`you have no agent ${given || '(none named)'}: name one of yours by its label, as konjir_list_agents lists them`);
    await this.requireLiveTeam(s.team, 'changes no access');
    let revoked = 0;
    let ended = 0;
    const r = await this.changeAccess({ users: [agent] }, s.actor_id, async (tx, signal) => {
      if (!(await tx.query(`select 1 from session s where s.id = $2 and ${LIVE_SESSION}`, [sessionKey(sessionId), s.id])).rows.length) {
        throw new RoleError('no open session for that token');
      }
      const gone = await tx.query(`delete from team_grant where team_id = $1 and agent_id = $2 returning agent_id`, [s.team, agent]);
      if (!gone.rows.length) throw new TenancyError(`${agent} holds no grant in team ${s.team}, so nothing was removed`);
      await audit(tx, s.actor_id, 'grant.removed', { team: s.team, subject: agent, detail: { owner: s.actor_id } });
      // Its leases there go (migration 0054): what it held is free now.
      await tx.query(`delete from team_lease where team_id = $1 and holder = $2`, [s.team, agent]);
      await tx.query(`delete from agent_question where team_id = $1 and agent = $2`, [s.team, agent]);
      await tx.query(`delete from outbox where kind = 'push' and team_id = $1 and payload->'question'->>'agent' = $2`, [s.team, agent]);
      // Its sign-ins to this team (a grant's scope names its team, grantedScope), revoked.
      revoked = (await tx.query(
        `update oauth_grant set revoked_at = now(), revoked_by = $3
          where actor_id = $1 and revoked_at is null
            and exists (select 1 from unnest($2::text[]) w(word) where position(w.word in ' ' || scope || ' ') > 0) returning id`,
        [agent, scopeNames(s.team), s.actor_id])).rows.length;
      // Every session of its there ends now, even one a public team's Read would keep open.
      const out = (await tx.query<{ id: string }>(
        `update session set ended_at = now(), ended_by = $3 where team_id = $1 and actor_id = $2 and ended_at is null returning id`,
        [s.team, agent, s.actor_id])).rows;
      for (const { id } of out) await signal({ session: 'ended', id });
      ended = out.length;
    });
    const label = agent.startsWith(`${s.actor_id}-`) ? agent.slice(s.actor_id.length + 1) : null;
    return { team: s.team, removed: agent, label, revoked, ended: r.ended + ended };
  }

  /**
   * A person deletes their own account (konjir_delete_my_account; Lee's decision of 2026-11-23,
   * "remove me, keep my words"), from their sign-in through konnect's own app (appSession), naming
   * themselves, as the app has them type it. Refused to a Konjir admin, whom another admin must
   * revoke first, and, with each named (AccountDeletionBlocked, blockerWhy), while anything would be
   * left behind that someone else is in, or that nobody could administer: a live team of theirs
   * that anyone else is a member of (archive it, or remove them); and a live organization
   * they alone own that has other members, or owns live agents, or one of whose live teams is so.
   * Archived teams never block. Otherwise, in one transaction under the access lock:
   *
   * - every sign-in of theirs and their agents' is revoked, with its refresh tokens, codes, pending
   *   sign-ins and setups, and every session of theirs and their agents' ends, their streams told
   *   (D41); an app registration (OAuth client) only they used goes;
   * - each team only they (and their agents) are in, theirs or an organization's they alone own,
   *   is erased, as eraseOwnTeam erases it;
   * - they and their agents leave every other team, live or archived, organization and org team
   *   (dropMemberGrants, each grant's removal audited), and their leases and hosts go; each
   *   organization they alone owned is archived, for good;
   * - their instructions, agent profiles and memory go, with every version kept of them (0062);
   * - their push devices, notification prefs, rate counts and invitations to them go, in archived
   *   teams too, and what their sessions said of where they were;
   * - their identity (the GitHub account) is deleted, and their profile with it;
   * - their id, and each agent's, is re-keyed (migration 0060): it becomes `deleted-<random>` (an
   *   agent's `deleted-<random>-<n>`) on every row that names it, and the old one is retired, so
   *   it, or `<old>-x`, is never anyone's again: a later sign-up with the same GitHub account is a
   *   new person;
   * - their account, under the new id, is the tombstone: archived and marked deleted, its name and
   *   each actor's its id. It, and their agents, hold nothing anywhere again.
   *
   * What they and their agents wrote stays, under the new id, shown as from DELETED_ACCOUNT
   * (from_deleted); text other people wrote that names them stays as written. The audit log records
   * the event (account.deleted), with counts, never the person's data. A failure in the database is
   * never passed on as it is: the person is told nothing changed.
   */
  async deleteOwnAccount(sessionId: string, named: string): Promise<AccountDeleted> {
    const say = { does: 'deletes their account', doing: 'deleting an account', instead: 'delete it in konnect\'s app: You, then Delete account' };
    const first = await this.appSession(this.db, sessionId, say);
    const me = first.actor_id;
    if (typeof named !== 'string' || named.trim().replace(/^@/, '') !== me) {
      throw new TenancyError(`name the account to delete: type ${me}, the account this sign-in is, so nobody deletes one by mistake`);
    }
    const gone = deletedId();
    const r = await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      // Their agents' questions (0063) wait behind this, before any row of theirs is locked: one asked
      // first is deleted below, and one asked after finds no machine of theirs, never a renamed owner.
      await this.questionLock(tx, me);
      const s = await this.appSession(tx, sessionId, say, true);
      if (s.actor_id !== me) throw new RoleError('no open session for that token');
      const account = (await tx.query<{ archived: boolean }>(`select archived_at is not null as archived from account where id = $1 and kind = 'user' for update`, [me])).rows[0];
      if (!account || account.archived) throw new AccessError(`${me} is archived, so its account can't be deleted here`);
      if ((await tx.query(`select 1 from konjir_admin where actor_id = $1`, [me])).rows.length) {
        throw new TenancyError('you are a Konjir admin: another admin must revoke that first, so Konjir is never left without the admins it needs');
      }
      // Their actors' rows, and their agents', locked first (for update, as the re-key's change of
      // their ids would): a write under way that names one, by a foreign key or where none checks
      // it (kj_actor_named, migration 0060), holds its row, so the deletion waits for it to commit
      // and re-keys it with the rest; one after waits for the deletion, and is then refused.
      const agents = (await tx.query<{ id: string }>(
        `select id from actor where id = $1 or (owner_id = $1 and kind = 'agent') order by id for update`, [me])).rows.map((x) => x.id).filter((a) => a !== me);
      const mine = [me, ...agents];

      // What must be dealt with first (blockerWhy), and the teams only they are in, to erase.
      const blockers: AccountDeletionBlocker[] = [];
      const erase: string[] = [];
      // Who else holds team `k`, or is granted in it: anyone but them and their agents, or a team.
      const othersIn = async (k: string) => (await holderRows(tx, k)).filter((h) => !mine.includes(h.id)).length
        + Number((await tx.query<{ n: string }>(`select count(*) as n from team_grant where team_id = $1 and org_team_id is not null`, [k])).rows[0].n);
      const weigh = async (k: string, org?: string) => {
        const others = await othersIn(k);
        if (others) blockers.push({ name: k, kind: 'team', reason: 'members', why: blockerWhy({ kind: 'team', name: k, reason: 'members', count: others, org }) });
        else erase.push(k);
      };
      for (const { id: k } of (await tx.query<{ id: string }>(`select id from team where owner_id = $1 and archived_at is null order by id`, [me])).rows) await weigh(k);
      // Each live organization they alone own: nobody else could administer it, nor anything of it.
      const orgs = (await tx.query<{ org_id: string; members: number; agents: number }>(
        `select m.org_id,
                (select count(*) from org_member x where x.org_id = m.org_id and x.user_id <> $1)::int as members,
                (select count(*) from actor a where a.owner_id = m.org_id and not kj_actor_archived(a.id))::int as agents
           from org_member m join account o on o.id = m.org_id and o.archived_at is null
          where m.user_id = $1 and m.role = 'owner'
            and not exists (select 1 from org_member x where x.org_id = m.org_id and x.role = 'owner' and x.user_id <> $1)
          order by m.org_id`, [me])).rows;
      for (const { org_id: o, members, agents: owned } of orgs) {
        if (members) blockers.push({ name: o, kind: 'organization', reason: 'organization', why: blockerWhy({ kind: 'organization', name: o, reason: 'organization', count: members }) });
        if (owned) blockers.push({ name: o, kind: 'organization', reason: 'agents', why: blockerWhy({ kind: 'organization', name: o, reason: 'agents', count: owned }) });
        // Its teams, unless its members already block it: what to do with them is for them too.
        if (!members) for (const { id: k } of (await tx.query<{ id: string }>(`select id from team where owner_id = $1 and archived_at is null order by id`, [o])).rows) await weigh(k, o);
      }
      if (blockers.length) throw new AccountDeletionBlocked(blockers);
      // The questions their agents wait on (0063) go now, while each one's team still takes a change:
      // an organization archived below archives its teams, and nothing is deleted from those.
      await tx.query(`delete from agent_question where owner = $1 and not kj_team_archived(team_id)`, [me]);

      // Every sign-in revoked first, so no app's sign-in moves to another team as teams go below.
      const grants = (await tx.query<{ id: string }>(
        `update oauth_grant set revoked_at = now(), revoked_by = $2
          where revoked_at is null and (person_id = $1 or actor_id = any($3::text[])) returning id`, [me, me, mine])).rows.map((x) => x.id);
      await tx.query(`delete from oauth_refresh_token where grant_id in (select id from oauth_grant where person_id = $1 or actor_id = any($2::text[]))`, [me, mine]);
      await tx.query(`delete from oauth_code where person_id = $1 or actor_id = any($2::text[])`, [me, mine]);
      await tx.query(`delete from oauth_request where actor_id = $1`, [me]);
      const ended = (await tx.query<{ id: string }>(
        `update session set ended_at = now(), ended_by = $2 where actor_id = any($1::text[]) and ended_at is null returning id`, [mine, me])).rows.map((x) => x.id).sort();
      for (const id of ended) await signal({ session: 'ended', id });

      // The teams only they are in go, as their owner erases one.
      for (const k of erase) await this.eraseTeamIn(tx, signal, k, me);
      // Every other team: they leave it, and their agents with them; an archived one's grants go
      // too (0014 lets them), while its leases and hosts are kept with the rest of it.
      const left = (await tx.query<{ team_id: string; archived: boolean }>(
        `select distinct g.team_id, kj_team_archived(g.team_id) as archived from team_grant g
          where g.user_id = $1 or g.agent_id = any($2::text[]) order by g.team_id`, [me, agents])).rows;
      for (const { team_id: k, archived } of left) {
        if (!archived) {
          await this.dropMemberGrants(tx, signal, k, me, me);
          continue;
        }
        for (const g of (await tx.query<{ subject: string }>(
          `delete from team_grant where team_id = $1 and (user_id = $2 or agent_id = any($3::text[])) returning coalesce(user_id, agent_id) as subject`, [k, me, agents])).rows) {
          await audit(tx, me, 'grant.removed', { team: k, subject: g.subject, detail: { deleted: true } });
        }
      }
      // Leases and hosts of theirs in any live team where no grant was theirs.
      await tx.query(`delete from team_lease where holder = any($1::text[]) and not kj_team_archived(team_id)`, [mine]);
      await tx.query(`delete from team_host_request where owner = $1 and not kj_team_archived(team_id)`, [me]);
      await tx.query(`delete from team_host where owner = $1 and not kj_team_archived(team_id)`, [me]);
      // Organizations and their teams.
      for (const { org_id: o } of (await tx.query<{ org_id: string }>(`select org_id from org_member where user_id = $1 order by org_id`, [me])).rows) {
        const teams = (await tx.query<{ org_team_id: string }>(
          `delete from org_team_member where user_id = $2 and org_team_id in (select id from org_team where org_id = $1) returning org_team_id`, [o, me])).rows.map((x) => x.org_team_id).sort();
        await tx.query(`delete from org_member where org_id = $1 and user_id = $2`, [o, me]);
        await audit(tx, me, 'member.removed', { subject: me, detail: { org: o, ...(teams.length ? { teams } : {}), deleted: true } });
      }
      for (const { org_team_id: t } of (await tx.query<{ org_team_id: string }>(`delete from org_team_member where user_id = $1 returning org_team_id`, [me])).rows) {
        await audit(tx, me, 'team_member.removed', { subject: me, detail: { team: t } });
      }
      // An organization they alone owned has nobody to administer it now: archived, for good (setArchived).
      for (const { org_id: o } of orgs) {
        await tx.query(`update account set archived_at = now() where id = $1 and archived_at is null`, [o]);
        await tx.query(`insert into archive_event(target_kind, target_id, archived, done_by) values ('organization', $1, true, $2)`, [o, me]);
      }

      // Push, setups, rate counts, and an app's registration (an OAuth client) only they ever used.
      const devices = (await tx.query(`delete from push_device where actor_id = $1 returning token`, [me])).rows.length
        + (await tx.query(`delete from web_push_subscription where actor_id = $1 returning endpoint`, [me])).rows.length;
      // Their instructions, profiles and memory (0062), each with its history.
      await tx.query(`delete from agent_note where owner = $1`, [me]);
      await tx.query(`delete from agent_profile where owner = $1`, [me]);
      // And the profile each of their agents runs with (0081).
      await tx.query(`delete from agent_runs_with where set_by = $1 or agent_id = any($2::text[])`, [me, agents]);
      // A push still waiting that an agent of theirs said it is stuck, with the line it gave (agentSaidStuck).
      await tx.query(`delete from outbox where kind = 'push' and payload->'said'->>'agent' = any($1::text[])`, [agents]);
      // Each push of a question of their agents' still waiting (0063; the questions went above).
      await tx.query(`delete from outbox where kind = 'push' and payload->'question'->>'agent' = any($1::text[])`, [agents]);
      await tx.query(`delete from oauth_setup where person_id = $1`, [me]);
      await tx.query(`delete from rate_event where owner_id = any($1::text[])`, [mine]);
      await tx.query(
        `delete from oauth_client c
          where c.id in (select client_id from oauth_grant where person_id = $1)
            and not exists (select 1 from oauth_grant g where g.client_id = c.id and g.person_id <> $1)
            and not exists (select 1 from oauth_setup x where x.client_id = c.id and x.person_id <> $1)
            and not exists (select 1 from oauth_request q where q.client_id = c.id and q.actor_id is distinct from $1)`, [me]);

      // As any change of access ends: links and forks marked, other sessions that lost their team
      // ended, and work they held released (changeAccess).
      const more = await endUnreachableIn(tx, signal, me);
      await this.moveAppGrantsIn(tx, more, me);

      // The re-key (migration 0060). Each deferred check of a change of access reads the old ids,
      // so they run now; then the old ids are retired, and kj.rekey lets the rows that are never
      // edited, and archived teams' rows, change by the re-key alone.
      const rekey: Record<string, string> = Object.fromEntries([[me, gone], ...agents.map((a, i) => [a, `${gone}-${i + 1}`])]);
      await tx.query(`set constraints all immediate`);
      await tx.query(`insert into retired_name(digest) select kj_name_digest(n) from unnest($1::text[]) n on conflict do nothing`, [mine]);
      await tx.query(`select set_config('kj.rekey', $1, true)`, [JSON.stringify(rekey)]);
      // What archived teams keep of them, and what names their identity, goes first.
      await tx.query(`delete from notification_pref where actor_id = $1`, [me]);
      await tx.query(`delete from team_invitation i using identity d where d.actor_id = $1 and i.provider = d.provider and i.subject = d.subject`, [me]);
      await tx.query(`delete from identity where actor_id = $1`, [me]);
      await tx.query(`update session set place = null, machine_key = case when machine_key = 'agent' then machine_key end where actor_id = any($1::text[])`, [mine]);
      // The person's account, whose foreign keys carry the new id to their agents' owner and their
      // teams' owner, and their actor, whose carry it to every row that names them (the actor's
      // own key to the account is checked once both are done); then each agent's; then the columns
      // that name an actor with no foreign key.
      await tx.query(`set constraints actor_person_is_user deferred`);
      await tx.query(`update account set id = $2 where id = $1`, [me, gone]);
      await tx.query(`update actor set id = $2 where id = $1`, [me, gone]);
      await tx.query(`set constraints actor_person_is_user immediate`);
      for (const a of agents) await tx.query(`update actor set id = $2 where id = $1`, [a, rekey[a]]);
      for (const c of ACTOR_ID_COLUMNS) {
        const where = c.where ? ` and ${c.where}` : '';
        await tx.query(c.key
          ? `update ${c.table} set ${c.column} = jsonb_set(${c.column}, array[$3::text], $2::jsonb -> (${c.column} ->> $3::text)) where ${c.column} ->> $3::text = any($1::text[])${where}`
          : `update ${c.table} set ${c.column} = $2::jsonb ->> ${c.column} where ${c.column} = any($1::text[])${where}`,
        c.key ? [mine, JSON.stringify(rekey), c.key] : [mine, JSON.stringify(rekey)]);
      }

      // The tombstone: their names become their new ids, and the account is archived and deleted for good.
      const now = Object.values(rekey);
      await tx.query(`update actor set name = id where id = any($1::text[])`, [now]);
      await tx.query(`update account set name = id, archived_at = now(), deleted_at = now() where id = $1`, [gone]);
      await tx.query(`insert into archive_event(target_kind, target_id, archived, done_by) values ('actor', $1, true, $1)`, [gone]);
      const out: AccountDeleted = {
        deleted: me, left: left.map((x) => x.team_id).filter((k) => !erase.includes(k)), erased: erase, agents: agents.length,
        revoked: grants.length, ended: ended.length + more.length, devices,
      };
      await audit(tx, gone, 'account.deleted', {
        subject: gone, detail: { left: out.left.length, erased: erase.length, agents: out.agents, revoked: out.revoked, ended: out.ended, devices },
      });
      await tx.query(`select set_config('kj.rekey', '', true)`);
      return { out };
    }).catch((e: unknown) => {
      // A failure in the database (a foreign key, a check) is never passed on as it is, nor logged
      // as it is: its message and detail can hold the values of the row (`Key (sent_by)=(bo)`), so
      // the log has its code and the name of the constraint alone.
      const code = (e as { code?: unknown })?.code;
      if (typeof code !== 'string' || !/^[0-9A-Z]{5}$/.test(code)) throw e;
      const constraint = (e as { constraint?: unknown }).constraint;
      log.error('an account deletion failed in the database, and nothing changed', {
        event: 'delete_failed', target: 'account', sqlstate: code, ...(typeof constraint === 'string' ? { constraint } : {}),
      });
      throw new TenancyError('your account couldn\'t be deleted: something of yours is still in use. Nothing was changed; try again, or ask a Konjir admin');
    });
    log.info('account deleted by its person', { event: 'deleted', target: 'account', actor: gone });
    return r.out;
  }

  // ---- a person's own sign-in that leaves the team to the page (personScope) ----

  /** What a `choose:kolab` sign-in's page offers `person`: the invitations waiting for them, and the teams they are a member of. */
  async chooseOptions(person: string): Promise<{ invitations: PendingInvitation[]; teams: { id: string; title: string; access: Access }[] }> {
    const rows = (await this.db.query<{ id: string; title: string; rank: number }>(
      `select k.id, k.title, a.rank from unnest($2::text[]) with ordinality w(id, n) join team k on k.id = w.id
        cross join lateral kj_agent_cap($1, k.id) o cross join lateral kj_access($1, k.id) a
        where not kj_team_archived(k.id) and o.rank >= 1 order by w.n`, [person, await this.reachable(person)])).rows;
    const teams = rows.map((k) => ({ id: k.id, title: k.title, access: toAccess(k) }));
    return { invitations: await this.invitationsFor(person), teams };
  }

  /**
   * What a `team:<name>` sign-in would do for `person` (TeamPlan), checked as consentPerson checks
   * it: sign in to a team of that name they are a member of (by their own access, not only because
   * it is public); make it, when no team has the name and makeOwnTeam's name rules and limits
   * allow; or refuse, when it is someone else's, suggesting a free name and saying so of an
   * invitation to it that waits for them. It makes nothing.
   */
  async teamPlan(person: string, name: string, intent?: TeamIntent): Promise<TeamPlan> {
    const refuse = (why: string, suggest?: string): TeamPlan => ({ team: name, kind: 'refused', refused: why, refusedForApp: why, ...(suggest ? { suggest } : {}) });
    const p = await this.findActor(person);
    if (!p || p.kind !== 'person') return refuse(`${person} isn't a person here: only a person signs in this way`);
    if (await this.archivedActor(person)) return refuse(`${person} is archived, so it signs in nowhere`);
    if (!isTeamName(name) || name.length > 40) return refuse(`"${name.slice(0, 60)}" can't be a team's name: up to 40 lowercase letters, digits and '-', starting with a letter or digit`);
    const k = (await this.db.query<{ title: string }>(`select title from team where id = $1`, [name])).rows[0];
    if (k) {
      // Access first, so an archived team reads as any other the person can't reach (D52).
      const access = await accessIn(this.db, person, name);
      const member = !!access.level && !!(await ownerAccess(this.db, person, name)).level;
      if (intent === 'create') {
        // Only a new team: an existing one, theirs or not, is refused, with a free name to make instead.
        const suggest = await this.freeTeamName(name, person);
        return refuse(`the team name ${name} is taken${member ? ', by a team you are a member of: join it instead of creating it' : ''}. This sign-in only creates a new team, and names are unique across Konjir.`
          + (suggest ? ` The name ${suggest} is free.` : ' Choose another name.'), suggest);
      }
      if (member) return { team: name, kind: 'member', title: k.title, access };
      const waiting = (await this.invitationsFor(person)).some((i) => i.team === name);
      if (intent === 'join') {
        // Joining names no free team to make instead: it never creates.
        return refuse(`you aren't a member of team ${name}, so this sign-in can't join it: only its owner can invite you.`
          + (waiting ? ` An invitation to ${name} waits for you: sign in without naming a team to accept it.` : ' Ask its owner to invite your account, then sign in again.'));
      }
      const suggest = await this.freeTeamName(name, person);
      return refuse(`the team name ${name} is taken, by a team you aren't a member of: names are unique across Konjir, and this sign-in never joins anyone else's team.`
        + (waiting ? ` An invitation to ${name} waits for you: sign in without naming a team to accept it.` : '')
        + (suggest ? ` The name ${suggest} is free.` : ' Choose another name.'), suggest);
    }
    // Joining never makes one: a free name is no team to join.
    if (intent === 'join') return refuse(`no team named ${name} exists, so there is nothing to join and nothing was made. Check the name with whoever asked you to join.`);
    const notAdmin = await this.teamMakerRefusal(person);
    if (notAdmin) return refuse(`no team named ${name} exists, and ${notAdmin}`);
    if (isReservedTeamName(name)) return refuse(`the team name ${name} ${reservedFor(name)}: choose another`);
    const c = (await this.db.query<{ owned: number; recent: number }>(
      `select count(*)::int as owned, count(*) filter (where created_at > now() - $2 * interval '1 millisecond')::int as recent
         from team where owner_id = $1`, [person, this.ownTeams.windowMs])).rows[0];
    if (c.owned >= this.ownTeams.max) return refuse(`you own ${c.owned} teams, the most a person may own here (${this.ownTeams.max}), so a new team ${name} can't be made: choose one you have`);
    if (c.recent >= this.ownTeams.burst) return refuse(`you made ${c.recent} teams in the last ${Math.round(this.ownTeams.windowMs / 60_000)} minutes; wait a while before making another`);
    return { team: name, kind: 'make' };
  }

  /** A team name like `name` that is free now, for a refusal to suggest: `<name>-<person>`, then `<name>-2` to `<name>-9`; or none. */
  private async freeTeamName(name: string, person: string): Promise<string | undefined> {
    const mine = person.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    const candidates = [...(mine ? [`${name}-${mine}`] : []), ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${name}-${n}`)]
      .filter((c) => isTeamName(c) && c.length <= 40 && !isReservedTeamName(c));
    if (!candidates.length) return undefined;
    const taken = new Set((await this.db.query<{ id: string }>(`select id from team where id = any($1::text[])`, [candidates])).rows.map((r) => r.id));
    return candidates.find((c) => !taken.has(c));
  }

  /**
   * The person allows a sign-in that leaves its team to the page (personScope; POST /oauth/consent,
   * with the form's `csrf` token), for themselves, never an agent. Only for a
   * registered client on the person's own device (onPersonsDevice: every redirect URI loopback, or
   * every one konnect's own app's). The scope decides what the form may choose, and nothing posted
   * widens it:
   * - `choose:kolab`: `{ team }`, one they are a member of (by their own access, not only because
   *   it is public), or `{ accept }`, an invitation waiting for them, accepted (acceptInvitation) in
   *   the transaction that issues the code.
   * - `team:<name>`: `{ team, shown }`, that team and what its page showed (TeamPlan's kind):
   *   made, private and theirs, with no agent (makeOwnTeam), or signed in to as a member. One that
   *   changed since the page was shown, or that is someone else's, is refused.
   * Returns the authorization code, one use, where to send it, and the team it signs in to; the
   * authorization is used up.
   */
  async consentPerson(binding: string, csrf: string, choice: { team: string } | { accept: string } | { team: string; shown: string }): Promise<{ code: string; redirectUri: string; clientState: string | null; team: string; made: boolean }> {
    const req = (await this.db.query<{ client_id: string; redirect_uri: string; client_state: string | null; code_challenge: string; scope: string | null; resource: string | null; actor_id: string | null }>(
      `update oauth_request set claimed_at = now()
        where id = $1 and csrf_key = $2 and expires_at > now() and actor_id is not null and claimed_at is null
       returning client_id, redirect_uri, client_state, code_challenge, scope, resource, actor_id`, [sessionKey(binding), sessionKey(csrf)])).rows[0];
    if (!req?.actor_id) throw new OAuthGrantError('access_denied', 'this sign-in expired or was already used; start again');
    try {
      return await this.personClaimed(binding, csrf, { ...req, actor_id: req.actor_id }, choice);
    } catch (e) {
      // Released, so the person can choose again, or deny it.
      await this.db.query(`update oauth_request set claimed_at = null where id = $1 and csrf_key = $2`, [sessionKey(binding), sessionKey(csrf)]).catch(() => undefined);
      throw e;
    }
  }

  private async personClaimed(binding: string, csrf: string,
    req: { client_id: string; redirect_uri: string; client_state: string | null; code_challenge: string; scope: string | null; resource: string | null; actor_id: string },
    choice: { team: string } | { accept: string } | { team: string; shown: string }) {
    const scope = personScope(req.scope);
    if (!scope) throw new AccessError('this sign-in doesn\'t leave its team to the page');
    if ('error' in scope) throw new AccessError(`this sign-in can't be allowed: ${scope.error}`);
    const client = await this.oauthClient(req.client_id);
    if (!client || !onPersonsDevice(client.redirectUris, this.appRedirects.devSchemes)) {
      throw new AccessError('a sign-in that leaves its team to the page is only for an app on your own computer or phone, and this one receives its answer elsewhere');
    }
    const person = req.actor_id;
    const p = await this.findActor(person);
    if (!p || p.kind !== 'person') throw new AccessError(`${person} isn't a person: only a person signs in this way`);
    if (await this.archivedActor(person)) throw new ActorError(`${person} is archived, so it can't sign in`);
    const code = `kjc_${randomBytes(24).toString('base64url')}`;
    // One use: whichever submission deletes the request issues the code, in the transaction `tx`.
    const issue = async (tx: Q, team: string) => {
      const used = await tx.query(`delete from oauth_request where id = $1 and csrf_key = $2 returning id`, [sessionKey(binding), sessionKey(csrf)]);
      if (!used.rows.length) throw new OAuthGrantError('access_denied', 'this sign-in was already used; start again');
      await tx.query(
        `insert into oauth_code(key, client_id, redirect_uri, code_challenge, person_id, actor_id, team, scope, resource, expires_at)
         values ($1, $2, $3, $4, $5, $5, $6, $7, $8, now() + $9 * interval '1 second')`,
        [sessionKey(code), req.client_id, req.redirect_uri, req.code_challenge, person, team, grantedScope(team), req.resource, this.oauth.codeTtlS]);
    };
    const issued = (team: string, made: boolean) => ({ code, redirectUri: req.redirect_uri, clientState: req.client_state, team, made });
    if ('choose' in scope) {
      if ('accept' in choice) return issued(await this.acceptInvitation(choice.accept, person, issue), false);
      if (!('team' in choice) || 'shown' in choice || typeof choice.team !== 'string') throw new AccessError('choose one of your teams, or an invitation, on the page');
      const team = choice.team;
      if (!(await accessIn(this.db, person, team)).level || !(await ownerAccess(this.db, person, team)).level) throw new AccessError(`you aren't a member of a team ${team}: choose one of yours, or an invitation`);
      await this.db.transaction((tx) => issue(tx, team));
      return issued(team, false);
    }
    if (!('shown' in choice) || choice.team !== scope.team) throw new AccessError(`this sign-in is for team ${scope.team} only: allow that, or deny it`);
    const plan = await this.teamPlan(person, scope.team, scope.intent);
    if (plan.kind === 'refused') throw new AccessError(plan.refused);
    // Allow carries out what the page showed, or nothing.
    if (choice.shown !== plan.kind) throw new AccessError(`team ${scope.team} changed since this page was shown: deny it, and start again`);
    if (plan.kind === 'make') await this.makeOwnTeam(person, scope.team, scope.team);
    if (!(await accessIn(this.db, person, scope.team)).level) throw new AccessError(`no team ${scope.team} you can reach`);
    await this.db.transaction((tx) => issue(tx, scope.team));
    return issued(scope.team, plan.kind === 'make');
  }

  // ---- a person's teams from one sign-in (konnect's app; Lee's instruction of 2026-11-21) ----

  /**
   * Where a `choose:kolab` sign-in from konnect's own app (appRedirect) opens its session when the
   * person presses Continue on its page, which is about who signed in and names no team: the team of
   * theirs they used last (their newest session there, on any machine), or else the first by name.
   * The app shows and changes the team itself (konjir_list_my_teams, konjir_switch_team), and takes
   * invitations and new teams there too. Undefined when they are a member of no team, since a
   * session must be in one: then the page offers to make a team or accept an invitation, as the
   * chooser does. The teams are chooseOptions', the chooser's own.
   */
  async appSignInTeam(person: string): Promise<string | undefined> {
    const ids = (await this.chooseOptions(person)).teams.map((k) => k.id).sort();
    if (!ids.length) return undefined;
    const last = (await this.db.query<{ team_id: string }>(
      `select team_id from session where actor_id = $1 and team_id = any($2::text[])
        order by coalesce(last_used_at, started_at) desc, id limit 1`, [person, ids])).rows[0]?.team_id;
    return last ?? ids[0];
  }

  /**
   * konjir_list_my_teams, for a person's own session: every team they are a member of, by their
   * own access (chooseOptions', the sign-in page's list), by name, each with whether they own it (ownsTeam, as konjir_invite asks
   * it), whether the session works there now, and their own inbox there (inboxCounts); and the
   * invitations waiting for them, oldest first. Every count is of the person's own unread, by their
   * own id, in a team they are a member of, so it tells nothing of any other team, nor of anyone
   * else's inbox. Refused to an agent, and to any sign-in but konnect's app's and konnect's own web
   * sign-in's (appSession), which konnect in a browser shares.
   */
  async myTeams(sessionId: string): Promise<MyTeams> {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person lists their teams, from their own session`);
    // Every team's unread is the app's alone to see, as the switch is, and konnect's in a browser, whose one web sign-in covers every team (migration 0068).
    await this.appSession(this.db, sessionId, { does: 'lists their teams', doing: 'listing your teams', instead: 'sign in with konnect\'s app' }, false, { web: true });
    const { invitations, teams: options } = await this.chooseOptions(s.actor_id);
    // Asked once for all their teams, never once for each: the app's first screen reads this.
    const ids = options.map((k) => k.id);
    const owned = new Set((await this.db.query<{ id: string }>(
      `select k.id from team k left join org_member m on m.org_id = k.owner_id and m.user_id = $2
        where k.id = any($1::text[]) and (k.owner_id = $2 or m.role = 'owner')`, [ids, s.actor_id])).rows.map((r) => r.id));
    // Grouped, not a count for each team: Postgres would plan that for an average team, and read every message once a team.
    const dms = new Map((await this.db.query<{ team_id: string; n: number }>(
      `select m.team_id, count(*)::int as n from message m where m.team_id = any($1::text[]) and m.sent_to = $2
          and not exists (select 1 from message_receipt r where r.message_id = m.id) and not ${CLEARED('$2')} group by m.team_id`,
      [ids, s.actor_id])).rows.map((r) => [r.team_id, r.n]));
    const counts = await this.memberCounts(ids.map((team) => ({ team, actor: s.actor_id })), false);
    const teams = ids.map((team): MyTeam => ({
      team, owner: owned.has(team), current: team === s.team, ...inboxCounts(dms.get(team) ?? 0, counts.filter((c) => c.team_id === team)),
    }));
    return { teams, invitations: invitations.map((i) => ({ team: i.team, invited_by: i.invited_by, invited_at: i.created_at })) };
  }

  /**
   * konjir_switch_team: moves the session's sign-in, a person's grant through konnect's own app, to
   * another team they are a member of (by their own access, as the sign-in page lists them), as the
   * web's switch does (switchSession). In one transaction
   * under the access lock, so all of it happens or none does: the session ends, and its streams are
   * told once that commits (D41); the grant's scope names the new team (grantedScope), so what
   * konnect does to a team's sign-ins (removing a member, erasing it) reaches it there and not where
   * it began; and a new session opens on the grant, on the same machine, its access checked as any
   * session's is, with an access token no one is given. A token never travels in a tool's result:
   * the app takes its next one from /oauth/token with the refresh token it holds, which renews the
   * grant's open session, now this one (refreshGrant), rotating as ever. The old access token is
   * dead from the moment this commits. Refused to an agent, to a session that is no grant's
   * (hand-issued) or whose grant is revoked or lapsed, to any client's grant but konnect's app's
   * (every redirect URI konnect's app's, appClient, as S1 lets sign in on choose:kolab), and for a
   * team the person isn't a member of, which reads the same whether it exists or not. To the team
   * it works in already, it changes nothing.
   */
  async switchTeam(sessionId: string, team: string): Promise<TeamSwitched> {
    const nowhere = () => new AccessError(`you aren't a member of a team ${typeof team === 'string' ? team.slice(0, 60) : ''}: konjir_list_my_teams lists yours`);
    if (typeof team !== 'string' || !isTeamName(team)) throw nowhere();
    return this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const old = await this.appSession(tx, sessionId, { does: 'switches teams', doing: 'switching teams', instead: 'sign this app in to the other team instead' }, true);
      // Access first, by the person's own, so an archived team and someone else's read as one that doesn't exist (D52).
      if (!(await accessIn(tx, old.actor_id, team)).level || !(await ownerAccess(tx, old.actor_id, team)).level) throw nowhere();
      if (team === old.team_id) return { team };
      await tx.query(`update session set ended_at = now(), ended_by = $2 where id = $1`, [old.id, old.actor_id]);
      await tx.query(`update oauth_grant set scope = $2 where id = $1`, [old.grant_id, grantedScope(team)]);
      // Its access token is never shown: refreshGrant gives the app the one it uses.
      await insertSession(tx, newSessionToken(), {
        actor: old.actor_id, team, machine: old.machine_key, place: old.place, grant: old.grant_id, ttlS: this.oauth.accessTtlS, by: old.actor_id,
      });
      await signal({ session: 'ended', id: old.id });
      return { team };
    });
  }

  /**
   * The token to work in team `team` with, for a person's web session (`token`, the access token
   * of a sign-in to konnect in a browser, konnect's own client konjir-web,
   * which konnect keeps in its cookie): one sign-in covers every team the person is a member of, the
   * team named on each request (migration 0068; Lee, 2026-12-12). In the team the web session
   * works in, its own token. In another, a team session's: a session of its own in that team, on the
   * same grant and machine, made the first time (under the access lock, the person's own
   * access there checked as konjir_switch_team checks it) and renewed in place each time the web
   * session's access token has rotated, expiring with it. Its token is derived from the web
   * session's and its own id (teamToken), so nothing keeps it and nobody is given it; whoever holds the web
   * session's token reaches no more by it than by naming the team. On every call its access is
   * checked as any session's is, and it ends when its web session ends, or when the person can no
   * longer reach that team, as any session there does. Refused, alike whether the team exists or
   * not, for one the person isn't a member of; and for any session but a person's live web session
   * (an agent's, a hand-issued token, another client's sign-in, a team session itself).
   */
  async teamSession(token: string, team: string): Promise<string> {
    const nowhere = () => new AccessError(`you aren't a member of a team ${typeof team === 'string' ? team.slice(0, 60) : ''}`);
    if (typeof team !== 'string' || !isTeamName(team)) throw nowhere();
    const web = await this.webSession(this.db, token);
    if (web.team_id === team) return token;
    const open = (q: Q, webId: string, lock = false) => q.query<{ id: string; token_key: string; live: boolean }>(
      `select id, token_key, expires_at > now() as live from session where team_of = $1 and team_id = $2 and ended_at is null${lock ? ' for update' : ''}`, [webId, team]);
    // Made already, and renewed since the web session's token last rotated: as it is.
    const had = (await open(this.db, web.id)).rows[0];
    if (had?.live && had.token_key === sessionKey(teamToken(token, team, had.id))) return teamToken(token, team, had.id);
    return this.inTransaction(async (tx) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const w = await this.webSession(tx, token, true);
      // Access by the person's own, as a switch checks it, so an archived team and someone else's read as one that doesn't exist (D52).
      if (!(await accessIn(tx, w.actor_id, team)).level || !(await ownerAccess(tx, w.actor_id, team)).level) throw nowhere();
      const t = (await open(tx, w.id, true)).rows[0];
      if (t) {
        await tx.query(`update session set token_key = $2, expires_at = $3 where id = $1`, [t.id, sessionKey(teamToken(token, team, t.id)), w.expires_at]);
        return teamToken(token, team, t.id);
      }
      const id = randomBytes(32).toString('base64url');
      await tx.query(
        `insert into session(id, actor_id, team_id, grant_id, token_key, expires_at, opened_by, machine_key, place, team_of)
         values ($1, $2, $3, $4, $5, $6, $2, $7, $8, $9)`,
        [id, w.actor_id, team, w.grant_id, sessionKey(teamToken(token, team, id)), w.expires_at, w.machine_key, w.place, w.id]);
      return teamToken(token, team, id);
    });
  }

  /** In `q`, the person's live web session `token` reaches (teamSession), its row locked with `lock`; refused otherwise. */
  private async webSession(q: Q, token: string, lock = false) {
    // Outside a transaction, as the request found it (foundSession); inside one, read there.
    const fromRequest = q === this.db && !lock;
    const found = fromRequest ? await this.foundSession(token) : undefined;
    const s = fromRequest ? found && { ...found, team_id: found.team, expires_at: found.expires_at! } : (await q.query<{ id: string; actor_id: string; kind: ActorKind; team_id: string; grant_id: string | null; machine_key: string; place: string | null; expires_at: Date; client_id: string | null; grant_live: boolean | null; team_of: string | null }>(
      `select s.id, s.actor_id, a.kind, s.team_id, s.grant_id, s.machine_key, s.place, s.expires_at, g.client_id, s.team_of,
              (g.revoked_at is null and g.expires_at > now()) as grant_live
         from session s join actor a on a.id = s.actor_id left join oauth_grant g on g.id = s.grant_id
        where ${LIVE_SESSION}${lock ? ' for update of s' : ''}`, [sessionKey(token)])).rows[0];
    if (!s) throw new RoleError('no open session for that token');
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: an agent works in the team its session is in`);
    if (s.team_of !== null || s.client_id !== 'konjir-web' || !s.grant_live) {
      throw new AccessError('naming a team on a request is for a person\'s sign-in to konnect in a browser: this session works in its own team');
    }
    return s as typeof s & { grant_id: string };
  }

  /**
   * In `q`, the open session `sessionId` reaches, when it is a person's sign-in through konnect's own
   * app: a grant's, still live, whose client's every redirect URI is konnect's app's (appClient; as
   * S1 lets sign in on choose:kolab). With `lock`, the session's row is locked. Refused otherwise,
   * with what the caller `does` and is `doing`, and what to do `instead`: an agent's session, a
   * hand-issued one, one whose grant was revoked or lapsed, and any other client's sign-in.
   */
  private async appSession(q: Q, sessionId: string, say: { does: string; doing: string; instead: string }, lock = false, opts: { web?: boolean } = {}) {
    const s = (await q.query<{ id: string; actor_id: string; kind: ActorKind; team_id: string; grant_id: string | null; machine_key: string; place: string | null; client_id: string | null; redirect_uris: string[] | null; grant_live: boolean | null }>(
      `select s.id, s.actor_id, a.kind, s.team_id, s.grant_id, s.machine_key, s.place, g.client_id, c.redirect_uris,
              (g.revoked_at is null and g.expires_at > now()) as grant_live
         from session s join actor a on a.id = s.actor_id
         left join oauth_grant g on g.id = s.grant_id left join oauth_client c on c.id = g.client_id
        where ${LIVE_SESSION}${lock ? ' for update of s' : ''}`, [sessionKey(sessionId)])).rows[0];
    if (!s) throw new RoleError('no open session for that token');
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person ${say.does}, from their own sign-in`);
    if (!s.grant_id || !s.grant_live) throw new AccessError(`this session is no sign-in through an app: ${say.doing} is for konnect's own app; ${say.instead}`);
    // With `web`, konnect's own web sign-in too (its client konjir-web): the session cookie konnect in a browser shares with konnect's pages (prototype item 8).
    if (!(opts.web && s.client_id === 'konjir-web') && !appClient(s.redirect_uris, this.appRedirects.devSchemes)) throw new AccessError(`${say.doing} is for konnect's own app only: ${say.instead}`);
    return s as typeof s & { grant_id: string };
  }

  /** The invitation waiting for `person` to team `team` (invitationsFor), or refused, saying nothing of a team they aren't invited to. */
  private async invitationTo(person: string, team: unknown): Promise<PendingInvitation> {
    const inv = typeof team === 'string' ? (await this.invitationsFor(person)).find((i) => i.team === team) : undefined;
    if (!inv) throw new TenancyError(`no invitation to a team ${typeof team === 'string' ? team.slice(0, 60) : ''} waits for you: konjir_list_my_teams lists those that do`);
    return inv;
  }

  /**
   * konjir_accept_invitation, from konnect's app's sign-in (appSession): the invitation waiting for
   * the person to `team` is accepted exactly as Accept on the sign-in page accepts it
   * (acceptInvitation: under the access lock, their own grant raised to cover it, audited `grant.set`
   * with the invitation's id, their unread started there, the invitation settled), but no sign-in
   * moves: the session stays where it is, and konjir_switch_team moves it. Returns the team.
   */
  async acceptTeamInvitation(sessionId: string, team: string): Promise<TeamSwitched> {
    const s = await this.appSession(this.db, sessionId, { does: 'accepts an invitation', doing: 'accepting an invitation here', instead: 'accept it on konnect\'s sign-in page instead'  }, false, { web: true });
    const inv = await this.invitationTo(s.actor_id, team);
    const joined = await this.acceptInvitation(inv.id, s.actor_id, async () => undefined);
    return { team: joined };
  }

  /** konjir_decline_invitation, from konnect's app's sign-in (appSession): declined as Decline on the sign-in page declines it (declineInvitation). */
  async declineTeamInvitation(sessionId: string, team: string): Promise<{ declined: true }> {
    const s = await this.appSession(this.db, sessionId, { does: 'declines an invitation', doing: 'declining an invitation here', instead: 'decline it on konnect\'s sign-in page instead'  }, false, { web: true });
    const inv = await this.invitationTo(s.actor_id, team);
    await this.declineInvitation(s.actor_id, inv.id);
    return { declined: true };
  }

  /**
   * konjir_make_team, from konnect's app's sign-in (appSession): a new team named `name`, private
   * and the person's, with no agent, exactly as a `team:<name> intent:create` sign-in makes one: the
   * same plan (teamPlan: a name a team may have, not reserved, not taken, even by a team of theirs,
   * within the cap and the rate, with a free name suggested when it is taken) and the same making
   * (makeOwnTeam, which checks the cap and the rate again under the access lock). The session stays
   * where it is. Returns the team.
   */
  async makeTeam(sessionId: string, name: string): Promise<TeamSwitched> {
    const s = await this.appSession(this.db, sessionId, { does: 'makes a team', doing: 'making a team here', instead: 'make it with a team:<name> sign-in instead' });
    if (typeof name !== 'string') throw new TenancyError('name the team to make');
    const plan = await this.teamPlan(s.actor_id, name, 'create');
    if (plan.kind === 'refused') throw new TenancyError(plan.refused);
    await this.makeOwnTeam(s.actor_id, name, name);
    return { team: name };
  }

  /**
   * In `tx`, under the access lock, konnect's app's sign-ins whose sessions just ended because their
   * person can no longer work in that team (removed, left, unreachable, erased, archived): each that
   * is still live and has no other open session moves to another of the person's teams, as a switch
   * moves it (switchTeam): the grant's scope names that team, and a new session opens on it there,
   * on the same machine, with an access token no one is given, so the app's next
   * refresh lands there and its devices keep being pushed (LIVE_DEVICE). The ended session's end was
   * signalled already, which closes the app's stream, so it refreshes. The team is the one they used
   * last, or else the first by name (appTeamIn), never `leaving`. With none left, the grant is
   * revoked, as signing out revokes it, so nothing goes on pushing to a sign-in with no session.
   * Other clients' grants, and agents', are left as they were.
   */
  private async moveAppGrantsIn(tx: Q, ended: string[], by: Doer, leaving?: string): Promise<void> {
    if (!ended.length) return;
    const rows = (await tx.query<{ actor_id: string; team_id: string; grant_id: string; machine_key: string; place: string | null; redirect_uris: string[] | null }>(
      `select distinct on (s.grant_id) s.actor_id, s.team_id, s.grant_id, s.machine_key, s.place, c.redirect_uris
         from session s join actor a on a.id = s.actor_id and a.kind = 'person'
         join oauth_grant g on g.id = s.grant_id and g.revoked_at is null and g.expires_at > now()
         join oauth_client c on c.id = g.client_id
        where s.id = any($1::text[]) and not exists (select 1 from session o where o.grant_id = s.grant_id and o.ended_at is null)
        order by s.grant_id, s.ended_at desc`, [ended])).rows;
    for (const r of rows) {
      if (!appClient(r.redirect_uris, this.appRedirects.devSchemes)) continue;
      const to = await appTeamIn(tx, r.actor_id, [r.team_id, ...(leaving ? [leaving] : [])]);
      if (!to) {
        await tx.query(`update oauth_grant set revoked_at = now(), revoked_by = $2 where id = $1 and revoked_at is null`, [r.grant_id, by]);
        continue;
      }
      await tx.query(`update oauth_grant set scope = $2 where id = $1`, [r.grant_id, grantedScope(to)]);
      await insertSession(tx, newSessionToken(), {
        actor: r.actor_id, team: to, machine: r.machine_key, place: r.place, grant: r.grant_id, ttlS: this.oauth.accessTtlS, by,
      });
    }
  }

  // ---- who holds access: a team's admins see it and change direct grants (W3.6, API8) ----

  /**
   * Who holds access to the session's team, for a person with Admin there (W3.6): each person and
   * agent, with what they hold now (kj_access) and every source of it (owning the team, owning
   * its organization, the base permission, an internal team's members' Read, a direct grant, a
   * team's grant), and each agent's cap, what its owner lends it (D30, D56). Someone whose direct
   * grant gives nothing now (an agent whose owner lost access) is listed too, so it can be removed;
   * such an agent's owner, who holds nothing here, isn't named. A public team's readers are
   * everyone, and are not listed. Teams' grants are listed apart. One read-only snapshot.
   */
  async listAccess(sessionId: string, page?: PageOpts): Promise<TeamAccessView> {
    const s = await this.requireAccessAdmin(sessionId);
    // A page of the holders (W2.21): highest access first, then people, then by id.
    const size = page ? pageSize(page.limit) : undefined;
    const list = scoped('access', { team: s.team });
    const after = page ? keyOf(list, page.cursor, ['int', 'int', 'text']) as [number, number, string] | undefined : undefined;
    if (after && (after[0] > 5 || after[1] > 1)) throw new LimitError('invalid cursor: that isn\'t one this list gave. Pass the next it returned, unchanged, with the same filters, or leave cursor out to start again');
    let next: string | null = null;
    return this.db.transaction(async (tx) => {
      await tx.exec('set transaction isolation level repeatable read, read only');
      const k = (await tx.query<{ owner_id: string; owner_kind: 'user' | 'organization'; visibility: Visibility; base_permission: AccessLevel | null }>(
        `select k.owner_id, o.kind as owner_kind, k.visibility, k.base_permission from team k join account o on o.id = k.owner_id where k.id = $1`, [s.team])).rows[0];
      let holders = await holderRows(tx, s.team, size === undefined ? undefined : { after: after && [after[0], after[1] === 1, after[2]], limit: size });
      if (size !== undefined) {
        const p = pageOf(holders, size, list, (h) => [h.rank, h.kind === 'person' ? 0 : 1, h.id]);
        holders = p.rows;
        next = p.next;
      }
      const org = k.owner_kind === 'organization' ? k.owner_id : null;
      const members = new Map((await tx.query<{ user_id: string; role: OrgRole }>(
        `select user_id, role from org_member where org_id = $1`, [org])).rows.map((m) => [m.user_id, m.role]));
      const grants = (await tx.query<{ user_id: string | null; agent_id: string | null; org_team_id: string | null; level: AccessLevel }>(
        `select user_id, agent_id, org_team_id, level from team_grant where team_id = $1`, [s.team])).rows;
      // Each org team granted access here, of the organization that owns the team (kj_person_access
      // counts no other), with everyone it reaches: its members and those of every team under it.
      const teamGrants = grants.filter((g) => g.org_team_id);
      const reach = new Map<string, Set<string>>();
      for (const g of teamGrants) {
        reach.set(g.org_team_id!, new Set((await tx.query<{ user_id: string }>(
          `with recursive sub(id) as (
             select id from org_team where id = $1 and org_id = $2
             union select t.id from org_team t join sub on t.parent_id = sub.id
           ) select distinct user_id from org_team_member where org_team_id in (select id from sub)`, [g.org_team_id, k.owner_id])).rows.map((r) => r.user_id)));
      }
      // What each agent's owner lends it here, in one query (kj_agent_cap).
      const owners = [...new Set(holders.filter((h) => h.kind === 'agent').map((h) => h.owner_id!))];
      const caps = new Map((await tx.query<{ owner: string; rank: number }>(
        `select o.owner, c.rank from unnest($1::text[]) o(owner) cross join lateral kj_agent_cap(o.owner, $2) c`,
        [owners, s.team])).rows.map((r) => [r.owner, toAccess(r)]));
      const own = new Map(grants.filter((g) => !g.org_team_id).map((g) => [(g.user_id ?? g.agent_id)!, g]));
      const out: AccessHolder[] = [];
      for (const h of holders) {
        const sources: AccessSource[] = [];
        const role = h.kind === 'person' ? members.get(h.id) : undefined;
        if (h.kind === 'person') {
          if (k.owner_id === h.id) sources.push({ kind: 'owner', level: 'admin' });
          if (org && role === 'owner') sources.push({ kind: 'org_owner', level: 'admin', org });
          if (org && role && k.base_permission) sources.push({ kind: 'base', level: k.base_permission, org });
          if (org && role && k.visibility === 'internal') sources.push({ kind: 'internal', level: 'read', org });
          for (const g of teamGrants) {
            if (reach.get(g.org_team_id!)!.has(h.id)) sources.push({ kind: 'team', level: g.level, team: g.org_team_id! });
          }
        }
        const g = own.get(h.id);
        const grant: Access | null = g ? { level: g.level } : null;
        if (g) sources.push({ kind: 'grant', level: g.level });
        const access = toAccess(h);
        const holder: AccessHolder = { actor: h.id, kind: h.kind, owner: h.owner_id, access, sources, grant, outside: !!(org && h.kind === 'person' && !role && g) };
        if (h.kind === 'agent') {
          holder.cap = caps.get(h.owner_id!) ?? { level: null };
          holder.capped = !!grant && rankOf(access.level) < rankOf(grant.level);
          // An owner who holds nothing here is no one this team's admins should learn of.
          if (!holder.cap.level) holder.owner = null;
        }
        out.push(holder);
      }
      // Highest access first, then people before agents, then by name (a page is in that order already).
      if (size === undefined) out.sort((a, b) => rankOf(b.access.level) - rankOf(a.access.level) || (a.kind === b.kind ? 0 : a.kind === 'person' ? -1 : 1) || a.actor.localeCompare(b.actor));
      return {
        team: { id: s.team, owner: k.owner_id, owner_kind: k.owner_kind, visibility: k.visibility, base_permission: k.base_permission },
        holders: out,
        ...(size !== undefined ? { next } : {}),
        teams: teamGrants.map((t) => ({ team: t.org_team_id!, level: t.level, members: reach.get(t.org_team_id!)!.size }))
          .sort((a, b) => a.team.localeCompare(b.team)),
      };
    });
  }

  /**
   * Changes a person's or agent's direct grant on the session's team (W3.6), for a person with
   * Admin there: to `level`. Only an existing
   * direct grant: access from owning the team, its organization, the base permission or an org team
   * is changed where those are kept, and new people come in by invite (ENF7). Admin is given, and a
   * granted Admin lowered, only by the team's owners: its owner, or an owner of the organization
   * that owns it; anyone may lower their own. An agent's grant is only ever lowered here: raising
   * one is its owner's, through their own agents' rules (grantOwnAgent: at most Write, never above
   * the owner, D30, D56). An archived actor's grant isn't changed (D52), only removed.
   *
   * It runs as every change of access does (changeAccess): under the access lock, exclusively, with
   * the caller's session and Admin, the team being live, and the last-Admin rule checked in that
   * transaction; then, in it, links and forks across teams held by the grantee or their agents are
   * marked access_lost where Read went (D53), and sessions, agents' included, that can no longer
   * reach the team end, their streams told (D41). Returns how many sessions ended.
   */
  async changeGrant(sessionId: string, actor: string, level: AccessLevel): Promise<{ ended: number }> {
    if (!ACCESS_LEVELS.includes(level)) throw new TenancyError(`a level is one of ${ACCESS_LEVELS.join(', ')}`);
    return this.changeOwnGrant(sessionId, actor, async (tx, s, grantee, current) => {
      if ((await tx.query<{ archived: boolean }>(`select kj_actor_archived($1) as archived`, [actor])).rows[0].archived) {
        throw new TenancyError(`${actor} is archived, so its grant isn't changed; remove it, or unarchive ${actor} first`);
      }
      if (grantee.column === 'agent_id' && rankOf(level) > rankOf(current.level)) {
        throw new AccessError(`an agent's grant is only lowered or removed here: raising ${actor}'s is for its owner, who lends their own agents up to their access, at most Write (D56)`);
      }
      if (level === 'admin' && rankOf(current.level) < rankOf('admin') && !(await ownsTeam(tx, s.actor_id, s.team))) {
        throw new AccessError(`Admin in team ${s.team} is given by its owners; you hold Admin there, but don't own it: grant up to Maintain`);
      }
      await tx.query(`update team_grant set level = $3 where team_id = $1 and ${grantee.column} = $2`, [s.team, grantee.id, level]);
      await audit(tx, s.actor_id, 'grant.set', { team: s.team, subject: grantee.id, detail: { level } });
    });
  }

  /**
   * Removes a person's or agent's direct grant on the session's team (W3.6), for a person with
   * Admin there, as changeGrant runs; a granted Admin's only by the team's owners, or by
   * themselves. Removing a person's grant caps their agents with it: an agent's access is cut, on
   * every use, to what its owner holds (D30, D56), so an agent that borrowed it loses it, and its
   * sessions end if nothing is left. Access the person holds by other routes (a team, the base
   * permission) stays. Returns how many sessions ended.
   */
  async removeGrant(sessionId: string, actor: string): Promise<{ ended: number }> {
    return this.changeOwnGrant(sessionId, actor, async (tx, s, grantee) => {
      await tx.query(`delete from team_grant where team_id = $1 and ${grantee.column} = $2`, [s.team, grantee.id]);
      await audit(tx, s.actor_id, 'grant.removed', { team: s.team, subject: grantee.id });
    });
  }

  /** A person with Admin in the session's team: who may see and change who holds access there (W3.6). */
  private async requireAccessAdmin(sessionId: string) {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person manages who holds access to a team`);
    if (s.access.level !== 'admin') throw new AccessError(`who holds access to team ${s.team} is for those with Admin there; you hold ${describeAccess(s.access)}`);
    return s;
  }

  /**
   * Changes `actor`'s direct grant on the session's team with `write`, under the access lock, with
   * every check in the same transaction: the caller's session is still open, the team is live
   * (D52), the caller still holds Admin there, `actor` is a person or agent with a direct grant
   * there (one refusal whether or not `actor` exists anywhere, so no Admin learns who has signed
   * up), a granted Admin is lowered or removed only by the team's owners or themselves, and
   * afterwards some person still holds Admin there. The last-Admin rule is this path's: other
   * changes of access (an organization's owners, archiving, org teams) don't check it.
   */
  private async changeOwnGrant(sessionId: string, actor: string,
    write: (tx: Db, s: Session, grantee: { column: 'user_id' | 'agent_id'; id: string; owner?: string }, current: Access, signal: Signal) => Promise<unknown>): Promise<{ ended: number }> {
    const s = await this.requireAccessAdmin(sessionId);
    if (typeof actor !== 'string' || actor.includes('/')) {
      throw new TenancyError(`an org team's access is its grant to the team, kept with the organization's org teams, not changed here`);
    }
    const none = () => new TenancyError(`${actor} holds no direct grant in team ${s.team}; access from owning it, its organization, the base permission or an org team is changed where those are kept`);
    await this.requireLiveTeam(s.team, 'changes no access');
    return this.changeAccess({ users: [actor] }, s.actor_id, async (tx, signal) => {
      // Again, now, under the lock: a sign-out, an archive or another admin's change may have come first.
      if (!(await tx.query(`select 1 from session s where s.id = $2 and ${LIVE_SESSION}`, [sessionKey(sessionId), s.id])).rows.length) {
        throw new RoleError('no open session for that token');
      }
      if ((await tx.query<{ archived: boolean }>(`select kj_team_archived($1) as archived`, [s.team])).rows[0].archived) {
        throw new TenancyError(`team ${s.team} is archived, so it changes no access`);
      }
      const mine = await accessIn(tx, s.actor_id, s.team);
      if (mine.level !== 'admin') throw new AccessError(`changing who holds access to team ${s.team} needs Admin there; you hold ${describeAccess(mine)}`);
      // Who `actor` is, looked up here, under the lock, for an unknown actor as for a known one.
      const a = (await tx.query<{ kind: ActorKind; owner_id: string | null }>(`select kind, owner_id from actor where id = $1`, [actor])).rows[0];
      if (!a) throw none();
      const grantee = a.kind === 'person' ? { column: 'user_id' as const, id: actor } : { column: 'agent_id' as const, id: actor, owner: a.owner_id! };
      const g = (await tx.query<{ level: AccessLevel }>(
        `select level from team_grant where team_id = $1 and ${grantee.column} = $2`, [s.team, actor])).rows[0];
      if (!g) throw none();
      const current: Access = { level: g.level };
      if (g.level === 'admin' && actor !== s.actor_id && !(await ownsTeam(tx, s.actor_id, s.team))) {
        throw new AccessError(a.kind === 'agent'
          ? `${actor}, an agent, holds Admin in team ${s.team} by a grant from Konjir's admin or the team's owners: only the team's owners lower or remove it here`
          : `${actor} holds Admin in team ${s.team} by a grant its owners gave: only they lower or remove it`);
      }
      await write(tx, s, grantee, current, signal);
      if (!(await holderRows(tx, s.team)).some((h) => h.kind === 'person' && h.rank === 5)) {
        throw new AccessError(`that would leave team ${s.team} with nobody holding Admin: give someone else Admin first`);
      }
    });
  }

  // ---- accounts, teams, teams and grants (TEN1–TEN11) -----------------------

  private async findAccount(id: string) {
    return (await this.db.query<{ id: string; kind: 'user' | 'organization'; archived: boolean }>(
      `select id, kind, archived_at is not null as archived from account where id = $1`, [id])).rows[0];
  }

  /**
   * Refuses a new person, agent or organization a name that any account or actor holds, live or
   * archived, in any case: people, agents and organizations share one namespace, and an archived
   * name stays reserved (D52). The refusal reads the same either way (NameTakenError).
   */
  private async requireFreeName(id: string, errorName: 'TenancyError' | 'ActorError' = 'TenancyError') {
    // A deleted account's name, old (retired_name: it, or it followed by `-`) or new (`deleted-*`),
    // is never given to anyone (migration 0060).
    if (isDeletedName(id) || (await this.db.query<{ r: boolean }>(`select kj_name_retired($1) as r`, [id])).rows[0].r) {
      throw new RetiredNameError(id, errorName);
    }
    const h =(await this.db.query<{ id: string; what: 'actor' | 'account'; kind: string; archived: boolean }>(
      `select a.id, 'actor' as what, a.kind, kj_actor_archived(a.id) as archived from actor a where lower(a.id) = lower($1)
       union all
       select o.id, 'account', o.kind, o.archived_at is not null from account o
        where lower(o.id) = lower($1) and not exists (select 1 from actor a where a.id = o.id)`, [id])).rows[0];
    if (!h) return;
    const archived = h.archived ? { kind: (h.kind === 'organization' ? 'organization' : 'actor') as Archivable, id: h.id } : undefined;
    if (h.id !== id) throw new NameTakenError(`the name ${id} is taken: ${h.id} holds it, and names must differ in more than case`, archived, errorName);
    // An organization is refused by the account a person holds; a person or agent by the actor.
    const account = h.what === 'account' || (errorName === 'TenancyError' && h.kind === 'person');
    throw new NameTakenError(account ? `account ${id} already exists` : `actor ${id} already exists`, archived, errorName);
  }

  /** Registers an organization: an account that owns teams and agents, with members and org teams. `by` is who (W2.20). */
  async addOrganization(id: string, opts: { name?: string; by: Doer }) {
    const by = doer(opts?.by);
    if (!ACTOR_ID.test(id)) throw new TenancyError(`"${id}" isn't a valid account id: use letters, digits, '.', '_', '-' and '@', starting with a letter or digit`);
    checkText('an account\'s id', id, MAX_NAME);
    checkText('an account\'s name', opts.name, MAX_NAME);
    if (isDoerName(id)) throw new TenancyError(`"${id.toLowerCase()}" is reserved: it names ${id.toLowerCase() === ADMIN_DOER ? 'the admin token' : 'konnect\'s own work'} in what konnect records`);
    await this.requireFreeName(id);
    try {
      await this.db.query(`insert into account(id, kind, name, created_by) values ($1, 'organization', $2, $3)`, [id, opts.name ?? id, by]);
    } catch (e) {
      if (/account_pkey|account_id_lower/.test(String(e))) throw new NameTakenError(`account ${id} already exists`);
      if (retiredNameViolation(e)) throw new RetiredNameError(id);
      throw e;
    }
  }

  private async requireAccount(id: string, kind?: 'user' | 'organization') {
    const a = await this.findAccount(id);
    if (!a) throw new TenancyError(`no account ${id}`);
    if (kind && a.kind !== kind) throw new TenancyError(`${id} is ${a.kind === 'user' ? 'a user' : 'an organization'}, not ${kind === 'user' ? 'a user' : 'an organization'}`);
    return a;
  }

  /** An account that isn't archived, for something that would use it: `what` says what an archived one can't do. */
  private async requireLiveAccount(id: string, kind: 'user' | 'organization' | undefined, what: string) {
    const a = await this.requireAccount(id, kind);
    if (a.archived) throw new TenancyError(`${a.kind === 'organization' ? 'organization ' : ''}${id} is archived, so it ${what}; unarchive it first`);
    return a;
  }

  private async requireTeam(name: string): Promise<TeamRow & { archived: boolean }> {
    const k = (await this.db.query<TeamRow & { archived: boolean }>(
      `select id, owner_id as owner, title, visibility, base_permission, kj_team_archived(id) as archived from team where id = $1`, [name])).rows[0];
    if (!k) throw new TenancyError(`no team ${name}`);
    return k;
  }

  /**
   * A team that isn't archived, for something that would use or change it: `what` says what an
   * archived one doesn't do (D52). Says whether the team or its owner is the one archived.
   */
  private async requireLiveTeam(name: string, what: string): Promise<TeamRow & { archived: boolean }> {
    const k = await this.requireTeam(name);
    if (k.archived) {
      const own = (await this.db.query(`select 1 from team where id = $1 and archived_at is not null`, [name])).rows.length > 0;
      throw new TenancyError(own
        ? `team ${name} is archived, so it ${what}; its data is kept, and an admin can unarchive it`
        : `team ${name} is archived with its owner ${k.owner}, so it ${what}; unarchive ${k.owner} to restore it`);
    }
    return k;
  }

  // ---- archiving (D52) -------------------------------------------------------

  /**
   * Archives a team, an organization or an actor (D52). An archived one is left out of listings
   * and can't be used, its data is kept for audit, and its name stays reserved: nothing is
   * deleted. Archiving an organization archives its teams and its agents with it, and every
   * grant and membership stops counting in those teams. Archiving a person archives their agents;
   * the teams they own stay live for the others who work there (D52). Each archive and unarchive
   * is logged, with `by` and its time, in archive_event, which is only ever added to. In the same
   * transaction, every open session that can no longer reach its team ends, and its streams are
   * told (D41): the team's sessions, the actor's, and a person's or organization's agents'. The
   * database refuses every write to an archived team's data, and every session for it or for an
   * archived actor, whatever role writes (0014).
   */
  async archive(target: ArchiveTarget, opts: { by: Doer; breakGlass?: boolean }): Promise<{ archived: ArchiveTarget; teams: string[]; agents: string[]; ended: number }> {
    // With the break-glass token disabled, the last live Konjir admin isn't archived either (W2.22).
    return this.setArchived(target, true, doer(opts?.by), opts?.breakGlass === false);
  }

  /**
   * Unarchives what `archive` archived, restoring it as it was: its grants and memberships count
   * again, and what it owns that wasn't archived on its own comes back with it. Sessions that
   * ended stay ended; open new ones. A team or an agent archived with its owner comes back with
   * the owner, so unarchiving it alone is refused, naming the owner.
   */
  async unarchive(target: ArchiveTarget, opts: { by: Doer }): Promise<{ unarchived: ArchiveTarget; teams: string[]; agents: string[] }> {
    const r = await this.setArchived(target, false, doer(opts?.by));
    // Outbox jobs of the teams it restores waited, unclaimed (claimJob): they are due again.
    this.wake();
    return { unarchived: r.archived, teams: r.teams, agents: r.agents };
  }

  private async setArchived(target: ArchiveTarget, archive: boolean, by: string, keepAnAdmin = false): Promise<{ archived: ArchiveTarget; teams: string[]; agents: string[]; ended: number }> {
    const [kind, name] = Object.entries(target)[0] as [Archivable, string];
    const already = (what: string) => new TenancyError(archive ? `${what} is already archived` : `${what} isn't archived`);
    const stamp = archive ? 'now()' : 'null';
    const which = archive ? 'archived_at is null' : 'archived_at is not null';
    // Checked, changed and logged in one transaction under the access lock, so two admins at once
    // can't both pass a check, and the second never overwrites the first's archived_at.
    const r = await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const orgArchived = async (id: string) => (await tx.query(
        `select 1 from account where id = $1 and kind = 'organization' and archived_at is not null`, [id])).rows.length > 0;
      // The questions agents wait on (0063) go first, while their team still takes a change
      // (team_writable): a team's own, those in the teams an account owns, a person's agents' and
      // an agent's, so none is ever left in an archived team, where nothing could delete it.
      if (archive) {
        await tx.query(
          `delete from agent_question q
            where not kj_team_archived(q.team_id) and case $1::text
              when 'team' then q.team_id = $2
              when 'organization' then q.team_id in (select id from team where owner_id = $2)
              else q.agent = $2 or q.owner = $2 or q.team_id in (select id from team where owner_id = $2) end`, [kind, name]);
      }
      let changed: { rows: unknown[] };
      let owner: string | undefined;   // an account whose agents (and, for an organization, teams) go or come back with it
      let org = false;
      if (kind === 'team') {
        const k = (await tx.query<{ owner: string }>(`select owner_id as owner from team where id = $1`, [name])).rows[0];
        if (!k) throw new TenancyError(`no team ${name}`);
        // A deleted account's team (migration 0060) has no one to own it again: it stays archived.
        if (!archive && (await tx.query(`select 1 from account where id = $1 and deleted_at is not null`, [k.owner])).rows.length) {
          throw new TenancyError(`team ${name} belonged to ${k.owner}, who deleted their account: it stays archived, as no one can own it again`);
        }
        changed = await tx.query(`update team set archived_at = ${stamp} where id = $1 and ${which} returning id`, [name]);
        if (!changed.rows.length) throw already(`team ${name}`);
        // An archived team runs no push job: one that an agent said it is stuck would wait there with the agent's line (agentSaidStuck).
        if (archive) await tx.query(`delete from outbox where kind = 'push' and team_id = $1 and payload ? 'said'`, [name]);
        // Nor does anyone answer a question there (0063; the questions themselves went above, before it was archived).
        if (archive) await tx.query(`delete from outbox where kind = 'push' and team_id = $1 and payload ? 'question'`, [name]);
        // Rolled back with the transaction: it comes back with its owner.
        if (!archive && await orgArchived(k.owner)) throw new TenancyError(`the owner of team ${name}, ${k.owner}, is archived too; unarchive ${k.owner}, then team ${name}`);
      } else if (kind === 'organization') {
        const a = (await tx.query<{ kind: string }>(`select kind from account where id = $1`, [name])).rows[0];
        if (!a) throw new TenancyError(`no account ${name}`);
        if (a.kind !== 'organization') throw new TenancyError(`${name} is a user, not an organization: name it as actor=${name}`);
        // An organization archived as its only owner deleted their account (migration 0060) has no one to administer it.
        if (!archive && (await tx.query<{ d: boolean }>(
          `select kj_actor_deleted(done_by) as d from archive_event where target_kind = 'organization' and target_id = $1 order by id desc limit 1`, [name])).rows[0]?.d) {
          throw new TenancyError(`organization ${name} was archived when its only owner deleted their account: it stays archived, as no one can administer it`);
        }
        changed = await tx.query(`update account set archived_at = ${stamp} where id = $1 and ${which} returning id`, [name]);
        if (!changed.rows.length) throw already(`organization ${name}`);
        owner = name; org = true;
      } else {
        const a = (await tx.query<{ kind: ActorKind; owner: string | null }>(`select kind, owner_id as owner from actor where id = $1`, [name])).rows[0];
        if (!a) {
          if ((await tx.query(`select 1 from account where id = $1 and kind = 'organization'`, [name])).rows.length) {
            throw new TenancyError(`${name} is an organization: name it as organization=${name}`);
          }
          throw new ActorError(`no actor ${name}`);
        }
        // A deleted account (migration 0060) is never unarchived, nor anything of it.
        if (!archive && (await tx.query<{ d: boolean }>(`select kj_actor_deleted($1) as d`, [name])).rows[0].d) throw new TenancyError(DELETED_FOR_GOOD(a.owner ?? name));
        if (a.kind === 'person') {
          changed = await tx.query(`update account set archived_at = ${stamp} where id = $1 and ${which} returning id`, [name]);
          owner = name;
        } else {
          changed = await tx.query(`update actor set archived_at = ${stamp} where id = $1 and ${which} returning id`, [name]);
          if (!changed.rows.length) throw already(name);
          if (archive) await tx.query(`delete from outbox where kind = 'push' and payload->'said'->>'agent' = $1`, [name]);
          if (archive) await tx.query(`delete from outbox where kind = 'push' and payload->'question'->>'agent' = $1`, [name]);
          if (!archive && (await tx.query(`select 1 from account where id = $1 and archived_at is not null`, [a.owner])).rows.length) {
            throw new TenancyError(`${name}'s owner ${a.owner} is archived too; unarchive ${a.owner}, then ${name}`);
          }
        }
        if (!changed.rows.length) throw already(name);
        if (archive && keepAnAdmin && a.kind === 'person') await requireAnAdmin(tx, `${name} is the last live Konjir admin`);
      }
      // What goes, or comes back, with an account: its agents, and an organization's teams, not archived on their own.
      const teams = !org ? [] : (await tx.query<{ id: string }>(
        `select id from team where owner_id = $1 and archived_at is null order by id`, [owner])).rows.map((x) => x.id);
      const agents = owner === undefined ? [] : (await tx.query<{ id: string }>(
        `select id from actor where owner_id = $1 and archived_at is null order by id`, [owner])).rows.map((x) => x.id);
      if (archive && agents.length) await tx.query(`delete from outbox where kind = 'push' and payload->'said'->>'agent' = any($1::text[])`, [agents]);
      if (archive && agents.length) await tx.query(`delete from outbox where kind = 'push' and payload->'question'->>'agent' = any($1::text[])`, [agents]);
      await tx.query(`insert into archive_event(target_kind, target_id, archived, done_by) values ($1, $2, $3, $4)`, [kind, name, archive, by]);
      if (!archive) await this.notifyWork(tx);   // every process's worker: the jobs it restores are due again
      const endedIds = await endUnreachableIn(tx, signal, by);
      await this.moveAppGrantsIn(tx, endedIds, by);
      const ended = endedIds.length;
      return { teams, agents, ended };
    });
    log.info(`${kind} ${name} ${archive ? 'archived' : 'unarchived'} by ${by}`
      + (r.teams.length ? `, with teams ${r.teams.join(', ')}` : '') + (r.agents.length ? `, with agents ${r.agents.join(', ')}` : '')
      + (r.ended ? `; ${r.ended} session${r.ended === 1 ? '' : 's'} ended` : ''),
    { event: archive ? 'archived' : 'unarchived', target: kind, name, actor: by, ...(kind === 'team' ? { team: name } : {}) });
    return { archived: target, ...r };
  }

  /**
   * How many teams a person may own (`max`), and how many they may make in a window (`burst` per
   * `windowMs`, counted in the database) when they make one themselves (createOwnTeam, D54).
   * The admin's createTeam has no such limits.
   */
  readonly ownTeams = { max: 10, burst: 3, windowMs: 10 * 60_000 };

  /**
   * How many messages a person and their agents may send, together, in a window of `windowMs`,
   * across every team (W2.21, D71): counted in the database, as ownTeams' rate is, so every
   * process sees the same count (MAX_MESSAGES_PER_HOUR). An agent's count against its owner's
   * budget, so making more agents doesn't raise it. An organization's agents share the
   * organization's budget, whose limit is `orgMessages` (MAX_ORG_MESSAGES_PER_HOUR).
   */
  readonly rates = { messages: MAX_MESSAGES_PER_HOUR, orgMessages: MAX_ORG_MESSAGES_PER_HOUR, windowMs: RATE_WINDOW_MS };

  /**
   * Takes one message from the budget of `actor`'s owner (itself,
   * for a person; the organization, for an organization's agent), before the call writes it:
   * kj_rate_take, in a short transaction of its own, locks the owner's budget, counts the budget's
   * events in the window (each from its take, whatever became of what it wrote),
   * and holds one more. Past the limit, refused, saying when the oldest leaves
   * the window, and nothing is held. The lock is never held through the write, so one person's
   * burst can't keep everyone else waiting for a connection (W2.21). Returns the hold, which the
   * write marks used in its own transaction (useRate), so it counts from then to the end of the window;
   * if the write fails, the hold is released after (rated). Null when nothing is limited.
   */
  private async takeRate(actor: string, what: RateKind): Promise<string | null> {
    const max = this.rates.messages;
    const orgMax = this.rates.orgMessages;
    if (max === Infinity && orgMax === Infinity) return null;
    // Postgres's int: a limit lifted to Infinity on one budget only is as good as none.
    const asInt = (n: number) => Math.min(n, 2_147_483_647);
    type Taken = { r_owner: string; r_org: boolean; r_max: number; r_count: number; r_wait_s: number | null; r_hold: string | null };
    let c: Taken;
    try {
      c = await this.asSystem(async (tx) => (await tx.query<Taken>(
        `select * from kj_rate_take($1, $2, $3, $4, $5)`, [actor, what, this.rates.windowMs, asInt(max), asInt(orgMax)])).rows[0]);
    } catch (e) {
      // Waited past lock_timeout behind others in the same budget: refused, nothing held.
      if ((e as { code?: string }).code === '55P03') {
        throw new LimitError(`${actor}'s messages are arriving faster than konnect can count them, so this one wasn't written. Try again in a few seconds, one at a time`);
      }
      throw e;
    }
    if (c.r_hold) return c.r_hold;
    const window = this.rates.windowMs === 3_600_000 ? 'an hour' : `${Math.round(this.rates.windowMs / 60_000)} minutes`;
    const last = window === 'an hour' ? 'hour' : window;
    const minutes = Math.max(1, Math.ceil((c.r_wait_s ?? 60) / 60));
    const who = c.r_org ? `${actor}, with the rest of organization ${c.r_owner}'s agents,`
      : c.r_owner === actor ? `${actor} and ${actor}'s agents` : `${actor}, with the rest of ${c.r_owner}'s agents and ${c.r_owner},`;
    const shared = c.r_org ? 'shared by an organization\'s agents' : 'shared by a person and their agents';
    throw new LimitError(`${who} sent ${c.r_count} messages in the last ${last}; the limit is ${c.r_max} in ${window}, ${shared}. Wait ${minutes} minute${minutes === 1 ? '' : 's'} before sending again, or put several points in one message`);
  }

  /** Marks a rate hold used in `tx`, the transaction that writes what it was held for: it counts to the end of the window. */
  private async useRate(tx: Q, hold: string | null) {
    if (hold) await tx.query(`select kj_rate_use($1)`, [hold]);
  }

  /**
   * Runs `write` with one from `actor`'s budget held for it (takeRate), which `write` marks used as
   * it commits; if `write` fails, the hold is given back after, so a refused or failed call costs
   * nothing.
   */
  private async rated<T>(actor: string, what: RateKind, write: (hold: string | null) => Promise<T>): Promise<T> {
    const hold = await this.takeRate(actor, what);
    try {
      return await write(hold);
    } catch (e) {
      if (hold) {
        await this.asSystem(async (tx) => { await tx.query(`select kj_rate_release($1)`, [hold]); })
          .catch((err: unknown) => log.error('rate: a hold was not released; it stops counting after ten minutes', { error: err }));
      }
      throw e;
    }
  }

  /**
   * A person makes a private team of their own (D54; TEN2, TEN3), from a session that holds at
   * least Write in its team, so a reader invited to look can't. Its name follows the team
   * grammar, at most 40 characters, is unique across Konjir (TEN4) and is none of the reserved
   * names (`team`, and anything starting `konjir`, such as D15's konjir-site and konjir-brand).
   * Its title is at most 100 characters. A person owns at most `ownTeams.max` teams and makes at
   * most `ownTeams.burst` in a window. The count and the insert run under the access lock, so two
   * calls at once can't both pass the cap.
   */
  async createOwnTeam(sessionId: string, name: string, opts: { title: string }): Promise<void> {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person makes a team of their own`);
    if (!s.access.level || ACCESS_LEVELS.indexOf(s.access.level) < ACCESS_LEVELS.indexOf('write')) {
      throw new AccessError(`making a team needs Write where you work; you hold ${describeAccess(s.access)} in ${s.team}`);
    }
    await this.makeOwnTeam(s.actor_id, name, opts.title);
  }

  /**
   * A private team owned by `person`, with createOwnTeam's limits but the session's: the name
   * grammar and reserved names, the title, the cap per person and the rate. A person signing in
   * makes one this way (D54, D55): someone new has no team to hold Write in yet.
   */
  async makeOwnTeam(person: string, name: string, titleGiven: string): Promise<void> {
    const p = await this.actor(person);
    if (p.kind !== 'person') throw new AccessError(`${person} is an agent: only a person makes a team of their own`);
    if (await this.archivedActor(person)) throw new AccessError(`${person} is archived, so it owns no new team`);
    const notAdmin = await this.teamMakerRefusal(person);
    if (notAdmin) throw new AccessError(notAdmin);
    const s = { actor_id: person };
    if (!isTeamName(name) || name.length > 40) throw new TenancyError(`"${name}" isn't a valid team name: up to 40 lowercase letters, digits and '-', starting with a letter or digit`);
    if (isReservedTeamName(name)) throw new TenancyError(`the team name ${name} ${reservedFor(name)}; choose another`);
    const title = titleGiven.trim();
    if (!title || textLength(title) > MAX_TEAM_TITLE) throw new TenancyError(`a team's title is 1 to ${MAX_TEAM_TITLE} characters`);
    try {
      // The cap, the rate and the insert run under the access lock, counted in the database, so
      // calls at once, in this process or any other, can't pass either.
      await this.db.transaction(async (tx) => {
        await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
        const c = (await tx.query<{ owned: number; recent: number }>(
          `select count(*)::int as owned, count(*) filter (where created_at > now() - $2 * interval '1 millisecond')::int as recent
             from team where owner_id = $1`, [s.actor_id, this.ownTeams.windowMs])).rows[0];
        if (c.recent >= this.ownTeams.burst) {
          throw new TenancyError(`you made ${c.recent} teams in the last ${Math.round(this.ownTeams.windowMs / 60_000)} minutes; wait a while before making another`);
        }
        const owned = c.owned;
        if (owned >= this.ownTeams.max) throw new TenancyError(`you own ${owned} teams, the most a person may own here (${this.ownTeams.max})`);
        if ((await tx.query(`select 1 from team where id = $1`, [name])).rows.length) throw new TenancyError(`the team name ${name} is taken: team names are unique across all of Konjir`);
        await tx.query(`insert into team(id, owner_id, title, visibility, created_by) values ($1, $2, $3, 'private', $2)`, [name, s.actor_id, title]);
      });
    } catch (e) {
      if (String(e).includes('team_pkey')) throw new TenancyError(`the team name ${name} is taken: team names are unique across all of Konjir`);
      throw e;
    }
  }

  /**
   * Moves a session's actor to another team (the web interface's team picker): in one transaction under the access lock, the session ends, a new one opens and its
   * access is checked, so either both happen or neither does, and the old session's end is
   * signalled only once that commits (D41). Returns the new session's token.
   */
  async switchSession(sessionId: string, to: { team: string }): Promise<string> {
    await this.requireTeam(to.team);
    const token = newSessionToken();
    await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      const old = (await tx.query<{ id: string; actor_id: string; grant_id: string | null; expires_at: Date | string | null; machine_key: string; place: string | null }>(
        `update session s set ended_at = now(), ended_by = s.actor_id where ${LIVE_SESSION}
         returning s.id, s.actor_id, s.grant_id, s.expires_at, s.machine_key, s.place`, [sessionKey(sessionId)])).rows[0];
      if (!old) throw new RoleError('this session has ended');
      // Access first, so an archived team is refused as any other it can't reach, saying nothing of the archive (D52).
      if (!(await accessIn(tx, old.actor_id, to.team)).level) throw new AccessError(`no team ${to.team} you can reach`);
      // A grant's session moves with its grant (D55): the new one carries it, with a fresh access token, so the refresh token keeps working.
      // A hand-issued one keeps its expiry (W2.22): switching never lengthens it. Either stays on its machine (D103).
      await insertSession(tx, token, {
        actor: old.actor_id, team: to.team, machine: old.machine_key, place: old.place, grant: old.grant_id, by: old.actor_id,
        ...(old.grant_id ? { ttlS: this.oauth.accessTtlS } : old.expires_at !== null ? { until: old.expires_at } : { ttlS: this.sessions.handIssuedTtlS }),
      });
      await signal({ session: 'ended', id: old.id });
    });
    return token;
  }

  /**
   * Creates a team owned by an account. Its name is unique across all of Konjir (TEN4), so
   * one taken by any other account, or by an archived team, is refused (NameTakenError). `by` is
   * who made it (W2.20).
   */
  async createTeam(name: string, opts: { owner: string; title?: string; visibility?: Visibility; base?: AccessLevel; by: Doer }) {
    const by = doer(opts?.by);
    if (!isTeamName(name) || name.length > 40) throw new TenancyError(`"${name}" isn't a valid team name: up to 40 lowercase letters, digits and '-', starting with a letter or digit`);
    if (opts.title !== undefined && textLength(opts.title) > MAX_TEAM_TITLE) throw new TenancyError(`a team's title is at most ${MAX_TEAM_TITLE} characters`);
    if (opts.visibility !== undefined && !VISIBILITIES.includes(opts.visibility)) throw new TenancyError(`visibility is one of ${VISIBILITIES.join(', ')}`);
    if (opts.base !== undefined && !ACCESS_LEVELS.includes(opts.base)) throw new TenancyError(`a base permission is one of ${ACCESS_LEVELS.join(', ')}`);
    const owner = await this.requireLiveAccount(opts.owner, undefined, 'owns no new team');
    if (opts.base !== undefined && owner.kind !== 'organization') throw new TenancyError('only an organization\'s team has a base permission');
    const taken = (archived?: boolean) => new NameTakenError(`the team name ${name} is taken: team names are unique across all of Konjir`,
      archived ? { kind: 'team', id: name } : undefined);
    const existing = (await this.db.query<{ archived: boolean }>(`select kj_team_archived(id) as archived from team where id = $1`, [name])).rows[0];
    if (existing) throw taken(existing.archived);
    try {
      await this.db.query(`insert into team(id, owner_id, title, visibility, base_permission, created_by) values ($1, $2, $3, $4, $5, $6)`,
        [name, opts.owner, opts.title ?? name, opts.visibility ?? 'private', opts.base ?? null, by]);
    } catch (e) {
      if (String(e).includes('team_pkey')) throw taken();   // made by another call since the check
      throw e;
    }
  }

  /** One team, by its name, unless it is archived (D52). konnect's own read: the caller checks who may see it. */
  async teamRow(id: string): Promise<TeamRow | undefined> {
    return (await this.db.query<TeamRow>(
      `select id, owner_id as owner, title, visibility, base_permission from team where id = $1 and not kj_team_archived(id)`, [id])).rows[0];
  }

  /**
   * Every team, or with `owner` that account's. Archived teams, and those of an archived account,
   * are left out (D52); with `archived`, they are listed too, and every team says whether it is
   * archived.
   */
  async listTeams(opts: { owner?: string; archived?: boolean; ids?: string[] } = {}): Promise<TeamRow[]> {
    return this.teamRows(opts);
  }

  /** One page of listTeams, by name (W2.21). */
  async teamsPage(opts: { owner?: string; archived?: boolean }, page: PageOpts = {}) {
    const size = pageSize(page.limit);
    const list = scoped('teams', opts);
    const [after] = (keyOf(list, page.cursor, ['text']) ?? [null]) as [string | null];
    const { rows, next } = pageOf(await this.teamRows(opts, after, size + 1), size, list, (r) => [r.id]);
    return { items: rows, next };
  }

  private async teamRows(opts: { owner?: string; archived?: boolean; ids?: string[] }, after: string | null = null, limit: number | null = null): Promise<TeamRow[]> {
    const rows = (await this.db.query<TeamRow & { archived: boolean }>(
      `select id, owner_id as owner, title, visibility, base_permission, kj_team_archived(id) as archived from team
        where ($1::text is null or owner_id = $1) and ($2 or not kj_team_archived(id)) and ($3::text is null or id > $3)
          and ($5::text[] is null or id = any($5::text[]))
        order by id limit $4`, [opts.owner ?? null, !!opts.archived, after, limit, opts.ids ?? null])).rows;
    return opts.archived ? rows : rows.map(({ archived: _, ...k }) => k);
  }

  /**
   * Adds a user to an organization, or changes their role in it. Owners administer every team it
   * owns. The audit log records `by` (W2.20).
   */
  async addMember(org: string, user: string, role: OrgRole = 'member', opts: { by: Doer }) {
    const by = doer(opts?.by);
    if (!ORG_ROLES.includes(role)) throw new TenancyError(`a member's role is one of ${ORG_ROLES.join(', ')}`);
    await this.requireLiveAccount(org, 'organization', 'takes no members');
    await this.requireLiveAccount(user, 'user', 'joins no organization');
    return this.changeAccess({ users: [user] }, by, async (tx) => {
      await tx.query(
        `insert into org_member(org_id, user_id, role) values ($1, $2, $3)
         on conflict (org_id, user_id) do update set role = excluded.role`, [org, user, role]);
      await audit(tx, by, 'member.set', { subject: user, detail: { org, role } });
    });
  }

  /** Removes a user from an organization and its org teams. Their sessions narrow, or end if nothing is left. The audit log records `by` (W2.20). */
  async removeMember(org: string, user: string, opts: { by: Doer }) {
    const by = doer(opts?.by);
    await this.requireAccount(org, 'organization');
    return this.changeAccess({ users: [user] }, by, async (tx) => {
      const teams = (await tx.query<{ org_team_id: string }>(
        `delete from org_team_member where user_id = $2 and org_team_id in (select id from org_team where org_id = $1) returning org_team_id`, [org, user])).rows.map((r) => r.org_team_id).sort();
      const r = await tx.query(`delete from org_member where org_id = $1 and user_id = $2 returning user_id`, [org, user]);
      if (r.rows.length || teams.length) await audit(tx, by, 'member.removed', { subject: user, detail: { org, ...(teams.length ? { teams } : {}) } });
    });
  }

  /** Creates an org team in an organization, under `parent` (an org team of the same organization) if given. Returns its id, `<org>/<name>`. `by` is who (W2.20). */
  async addOrgTeam(org: string, name: string, opts: { parent?: string; by: Doer }): Promise<string> {
    const by = doer(opts?.by);
    if (!TEAM_NAME.test(name)) throw new TenancyError(`"${name}" isn't a valid team name: use lowercase letters, digits and '-', starting with a letter or digit`);
    checkText('a team\'s name', name, MAX_NAME);
    await this.requireLiveAccount(org, 'organization', 'gets no new org team');
    const id = `${org}/${name}`;
    const parent = opts.parent === undefined ? null : opts.parent.includes('/') ? opts.parent : `${org}/${opts.parent}`;
    if (parent && !(await this.db.query(`select 1 from org_team where id = $1 and org_id = $2`, [parent, org])).rows.length) {
      throw new TenancyError(`no team ${parent} in ${org} to nest ${id} under`);
    }
    if ((await this.db.query(`select 1 from org_team where id = $1`, [id])).rows.length) throw new TenancyError(`team ${id} already exists`);
    await this.db.query(`insert into org_team(id, org_id, name, parent_id, created_by) values ($1, $2, $3, $4, $5)`, [id, org, name, parent, by]);
    return id;
  }

  /** Adds a member of the org team's organization to the org team. The audit log records `by` (W2.20). */
  async addOrgTeamMember(team: string, user: string, opts: { by: Doer }) {
    const by = doer(opts?.by);
    const t = (await this.db.query<{ org_id: string }>(`select org_id from org_team where id = $1`, [team])).rows[0];
    if (!t) throw new TenancyError(`no org team ${team}`);
    await this.requireLiveAccount(t.org_id, 'organization', 'adds no org team members');
    await this.requireLiveAccount(user, 'user', 'joins no team');
    if (!(await this.db.query(`select 1 from org_member where org_id = $1 and user_id = $2`, [t.org_id, user])).rows.length) {
      throw new TenancyError(`${user} isn't a member of ${t.org_id}; add them to it first`);
    }
    return this.changeAccess({ users: [user] }, by, async (tx) => {
      const r = await tx.query(`insert into org_team_member(org_team_id, user_id) values ($1, $2) on conflict do nothing returning org_team_id`, [team, user]);
      if (r.rows.length) await audit(tx, by, 'team_member.added', { subject: user, detail: { team } });
    });
  }

  /** Removes a user from a team. Their sessions narrow, or end if nothing is left. The audit log records `by` (W2.20). */
  async removeOrgTeamMember(team: string, user: string, opts: { by: Doer }) {
    const by = doer(opts?.by);
    if (!(await this.db.query(`select 1 from org_team where id = $1`, [team])).rows.length) throw new TenancyError(`no org team ${team}`);
    return this.changeAccess({ users: [user] }, by, async (tx) => {
      const r = await tx.query(`delete from org_team_member where org_team_id = $1 and user_id = $2 returning org_team_id`, [team, user]);
      if (r.rows.length) await audit(tx, by, 'team_member.removed', { subject: user, detail: { team } });
    });
  }

  /**
   * Grants access to a team, replacing any grant the grantee had there: to a person, a team
   * (`<org>/<team>`, of the organization that owns the team) or an agent (TEN9). An agent may
   * never be granted more than its owner holds there (D30): a higher level is refused. A grant
   * that lowers access narrows the grantee's sessions (and its agents'), and ends any that can
   * no longer reach the team. The audit log records `by` (W2.20).
   */
  async grant(team: string, to: string, level: AccessLevel, opts: { by: Doer }) {
    const by = doer(opts?.by);
    if (!ACCESS_LEVELS.includes(level)) throw new TenancyError(`a level is one of ${ACCESS_LEVELS.join(', ')}`);
    const k = await this.requireLiveTeam(team, 'grants no access');
    const grantee = await this.grantee(to, k);
    if (grantee.column !== 'org_team_id' && await this.archivedActor(to)) throw new TenancyError(`${to} is archived, so it is granted nothing; unarchive it first`);
    return this.changeAccess(granted(grantee), by, async (tx) => {
      // Against what its owner holds now, in this transaction.
      if (grantee.column === 'agent_id') await requireWithinCap(tx, grantee, team, level);
      const joining = grantee.column === 'user_id' && !(await ownerAccess(tx, grantee.id, team)).level;
      // Made or replaced in place, so the audit row it needs is grant.set (kj_access_audited).
      await tx.query(`insert into team_grant(team_id, ${grantee.column}, level) values ($1, $2, $3)
                      on conflict (team_id, ${grantee.column}) where ${grantee.column} is not null
                      do update set level = excluded.level`,
        [team, grantee.id, level]);
      await audit(tx, by, 'grant.set', { team, subject: grantee.id, detail: { level } });
      // A person new to the team: their unread starts now (startFollowedPositionsIn).
      if (joining) await startFollowedPositionsIn(tx, team, grantee.id);
    });
  }

  /** Removes a grantee's grant on a team. Sessions narrow, and any that can no longer reach it end. The audit log records `by` (W2.20). */
  async revoke(team: string, to: string, opts: { by: Doer }) {
    const by = doer(opts?.by);
    const grantee = await this.grantee(to, await this.requireTeam(team));
    return this.changeAccess(granted(grantee), by, async (tx) => {
      const r = await tx.query(`delete from team_grant where team_id = $1 and ${grantee.column} = $2 returning team_id`, [team, grantee.id]);
      if (r.rows.length) await audit(tx, by, 'grant.removed', { team, subject: grantee.id });
    });
  }

  /** Who a grant names: a team if it has a '/', else an actor: a person (by their user account) or an agent. */
  private async grantee(to: string, k: TeamRow): Promise<{ column: 'user_id' | 'org_team_id' | 'agent_id'; id: string; owner?: string }> {
    if (to.includes('/')) {
      const t = (await this.db.query<{ org_id: string }>(`select org_id from org_team where id = $1`, [to])).rows[0];
      if (!t) throw new TenancyError(`no team ${to}`);
      if (t.org_id !== k.owner) throw new TenancyError(`team ${to} belongs to ${t.org_id}; only the owning organization's teams are granted access to team ${k.id}`);
      return { column: 'org_team_id', id: to };
    }
    const a = await this.findActor(to);
    if (!a) {
      if (await this.findAccount(to)) throw new TenancyError(`${to} is an organization: grant access to its members or teams`);
      throw new TenancyError(`no person, team or agent ${to}`);
    }
    return a.kind === 'person' ? { column: 'user_id', id: to } : { column: 'agent_id', id: to, owner: a.owner! };
  }

  /** An actor's access to a team: for an agent, its own grant cut down to its owner's (D30). */
  async access(actorId: string, team: string): Promise<Access> {
    return accessIn(this.db, actorId, team);
  }

  /**
   * The teams an actor holds access to through ownership, membership or a grant: not those it
   * could only read because they are public or internal. Only these are candidates, so it costs
   * one kj_access per team the actor is tied to, not per team in Konjir.
   */
  async reachable(actorId: string): Promise<string[]> {
    return reachableIn(this.db, actorId);
  }

  /**
   * Changes who holds what, then ends every open session that can no longer reach its team,
   * in the same transaction, and tells listeners so their streams close (D41). Sessions that
   * can still reach it narrow by themselves: access is computed on each use. Returns how many
   * sessions ended. `by` made the change: `fn` records it in the audit log, and the sessions it
   * ends record it too (W2.20).
   */
  private async changeAccess(who: Affected, by: Doer, fn: (tx: Db, signal: Signal) => Promise<unknown>): Promise<{ ended: number }> {
    const r = await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      await fn(tx, signal);
      const endedIds = await endUnreachableIn(tx, signal, by);
      await this.moveAppGrantsIn(tx, endedIds, by);
      const ended = endedIds.length;
      return { ended };
    });
    return { ended: r.ended };
  }

  /**
   * Ends every open session that can no longer reach its team, and tells listeners (D41); and
   * marks the links and forks across teams held by `actors`, found with no access, after a change
   * made outside konnect's verbs (LNK8).
   */
  private async endUnreachable(actors: string[]): Promise<number> {
    const r = await this.inTransaction(async (tx, signal) => {
      await tx.query(`select pg_advisory_xact_lock($1)`, [ACCESS_LOCK]);
      // konnect finds it, after a change made elsewhere: konnect ends the sessions (W2.20).
      const endedIds = await endUnreachableIn(tx, signal, SYSTEM_ACTOR);
      await this.moveAppGrantsIn(tx, endedIds, SYSTEM_ACTOR);
      const ended = endedIds.length;
      return { ended };
    });
    return r.ended;
  }

  // ---- members and messages --------------------------------------------------

  /**
   * In `q`, the members of `team` a message may go between: everyone who holds access there now
   * (holderRows), people and agents alike. Someone who only reads a public team holds nothing in
   * it, and is no member.
   */
  private async membersIn(q: Q, team: string) {
    return (await holderRows(q, team)).filter((h) => h.rank > 0);
  }

  /**
   * The members of the session's team, for a member (konjir_list_members): who a message can go
   * to, by name, each with its kind, an agent's owner when the owner is a member too, and whether a
   * session of theirs is open in the team now, and `login`, the GitHub username behind them, so an
   * app can show their avatar: a person's own, as their GitHub identity has it (the login they last
   * signed in with, which their actor id was made from, D55), an agent's its owner's; null for one
   * with no GitHub identity (an organization's agent, or a person an admin made and never linked).
   * An agent whose owner is a person who is a member here says `owner_reads`: its owner reads its
   * direct messages (agentMessagesPage). The team's owner says `owns_team`: who invites people and
   * removes members. Not what each holds: that is for the team's Admins (listAccess). A page at a
   * time, by name (W2.21).
   */
  async membersPage(sessionId: string, page: PageOpts = {}): Promise<{ team: string; items: Member[]; next: string | null }> {
    const s = await this.session(sessionId);
    const size = pageSize(page.limit);
    const list = scoped('members', { team: s.team });
    const [after] = (keyOf(list, page.cursor, ['text']) ?? [undefined]) as [string | undefined];
    const members = await this.membersIn(this.db, s.team);
    if (!members.some((h) => h.id === s.actor_id)) throw new AccessError(notAMember(s));
    const here = new Set((await this.db.query<{ actor_id: string }>(
      `select distinct s.actor_id from session s left join oauth_grant g on g.id = s.grant_id
        where s.team_id = $1 and ${OPEN_SESSION}`, [s.team])).rows.map((r) => r.actor_id));
    const names = new Set(members.map((h) => h.id));
    // The team's owner, a person, said on their entry (owns_team): who invites, and removes members.
    const owner = (await this.db.query<{ owner_id: string }>(`select owner_id from team where id = $1`, [s.team])).rows[0]?.owner_id;
    const sorted = members.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).filter((h) => after === undefined || h.id > after);
    const { rows, next } = pageOf(sorted.slice(0, size + 1), size, list, (h) => [h.id]);
    // The person behind each shown: an agent's owner only when the owner is a member here, as `owner`
    // names them, so no login says who owns an agent whose owner this team doesn't show.
    const behind = (h: { id: string; kind: ActorKind; owner_id: string | null }) => (h.kind === 'agent' ? (h.owner_id !== null && names.has(h.owner_id) ? h.owner_id : null) : h.id);
    const logins = new Map((await this.db.query<{ actor_id: string; login: string; subject: string }>(
      `select actor_id, login, subject from identity where provider = $1 and actor_id = any($2::text[])`,
      [GITHUB_PROVIDER, [...new Set(rows.map(behind).filter((x): x is string => x !== null))]])).rows.map((r) => [r.actor_id, r]));
    return {
      team: s.team, next,
      items: rows.map((h) => ({
        actor: h.id, kind: h.kind, owner: h.owner_id !== null && names.has(h.owner_id) ? h.owner_id : null,
        ...(h.kind === 'agent' ? { label: agentLabel(h) } : {}),
        login: logins.get(behind(h) ?? '')?.login ?? null,
        github_id: logins.get(behind(h) ?? '')?.subject ?? null,
        here: here.has(h.id),
        ...(h.id === owner && h.kind === 'person' ? { owns_team: true as const } : {}),
        // Its owner, a person who is a member here, reads its direct messages (konjir_list_agent_messages).
        ...(h.kind === 'agent' && h.owner_id !== null && names.has(h.owner_id) ? { owner_reads: true as const } : {}),
        ...(h.id === s.actor_id ? { you: true as const } : {}),
      })),
    };
  }

  /**
   * Sends a message from the session's actor to another member of its team, a person or an agent
   * (konjir_send_message). It blocks no work, and no job takes it:
   * only the two of them read it. It reaches its recipient through their answers, which a listening
   * session hears at once, and waits there unread for one that isn't. `replyTo` names the message it
   * answers, one between the same two members in this team. Both must be members when it is sent,
   * checked under the access lock; one from the sender's owner's budget of messages is held for it
   * and marked used as it commits (W2.21). An archived team takes none.
   */
  async sendMessage(sessionId: string, to: string, body: string, opts: { replyTo?: string; nonce?: string; attach?: AttachToMessage } = {}): Promise<Message> {
    if (typeof body !== 'string' || !body.trim()) throw new LimitError('a message needs some words: give message');
    checkText('the message', body, MAX_MESSAGE_TEXT);
    const nonce = nonceOf(opts.nonce);
    const s = await this.session(sessionId);
    if (to === s.actor_id) throw new LimitError(`${to} is you: a message goes to another member of team ${s.team}`);
    // A send repeated with its nonce: the message it sent, with nothing sent or spent again.
    const repeat = async (q: Q) => {
      if (nonce === null) return undefined;
      const m = (await q.query<MessageRow>(`select ${MESSAGE_COLUMNS} from message m left join message_receipt r on r.message_id = m.id
        where m.team_id = $1 and m.sent_by = $2 and m.nonce = $3`, [s.team, s.actor_id, nonce])).rows[0];
      if (!m) return undefined;
      if (m.sent_to !== to || m.body !== body || m.reply_to !== (opts.replyTo ?? null)) throw new LimitError(`nonce ${nonce} names another message you sent in team ${s.team}: give a new nonce for a new message`);
      // As the first send said it: who else reads it.
      return { ...messageOf(m), ...readableBy(await this.readersAmong(q, s.team, [m.sent_by, m.sent_to]), m.sent_by, m.sent_to) };
    };
    const before = await repeat(this.db);
    if (before) return before;
    let queued = false;
    let id = '';
    const sent = await this.rated(s.actor_id, 'message', (hold) => this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so it takes no new messages`);
      const members = await this.membersIn(tx, s.team);
      if (!members.some((h) => h.id === s.actor_id)) throw new AccessError(notAMember(s));
      // One refusal for anyone who isn't a member, whether or not Konjir knows the name.
      const recipient = members.find((h) => h.id === to);
      if (!recipient) throw new AccessError(`${to} is not a member of kolab ${s.team}, so no message can go to them: konjir_list_members lists who is`);
      if (opts.replyTo !== undefined) {
        const r = (await tx.query<{ sent_by: string; sent_to: string }>(
          `select sent_by, sent_to from message where id = $1 and team_id = $2`, [opts.replyTo, s.team])).rows[0];
        const between = r && ((r.sent_by === s.actor_id && r.sent_to === to) || (r.sent_by === to && r.sent_to === s.actor_id));
        if (!between) throw new LimitError(`reply_to names no message between you and ${to} in team ${s.team}: give the id of one, or leave it out`);
      }
      // The conversation's lock: its messages are numbered one at a time, in the order they commit,
      // so marking read up to one (konjir_mark_messages_read) never passes one that commits later.
      await tx.query(`select pg_advisory_xact_lock(${CONVERSATION_LOCK}, hashtext($1))`, [conversationKey(s.team, s.actor_id, to)]);
      const again = await repeat(tx);
      if (again) throw new Repeated(again);
      await tx.exec('set local role kj_system');
      // The loop cap (migration 0052): a person's message starts every agent's run again; an agent's
      // to an agent counts in its own run, and one to a person counts nothing.
      const run = await this.countRun(tx, s, recipient.kind === 'agent');
      const last = (await tx.query<{ id: string }>(
        `select greatest((select max(id) from message where team_id = $1 and sent_by = $2 and sent_to = $3),
                         (select max(id) from message where team_id = $1 and sent_by = $3 and sent_to = $2)) as id`, [s.team, s.actor_id, to])).rows[0];
      const fresh = ulid();
      id = last?.id && fresh <= last.id ? ulid(decodeTime(last.id) + 1) : fresh;
      await this.useRate(tx, hold);
      const sent = (await tx.query<{ sent_at: Date | string }>(
        `insert into message(id, team_id, sent_by, sent_to, body, reply_to, nonce) values ($1,$2,$3,$4,$5,$6,$7) returning sent_at`,
        [id, s.team, s.actor_id, to, body, opts.replyTo ?? null, nonce])).rows[0];
      if (opts.attach) await opts.attach(tx, id);
      if (run) await tx.query(`insert into message_run(message_id, team_id, agent_run) values ($1, $2, $3)`, [id, s.team, run]);
      await signal({ inbox: 'actor', team: s.team, actor: to });
      // The owner of an agent at either end reads it (agentMessagesPage): their agents' resource is
      // signalled, so an open listen stream of theirs hears that their agents' traffic moved. Their
      // answers aren't, which it didn't change, unless the message is to them, or from them.
      const readers = readersOf(members);
      const owners = [...new Set([readers.get(s.actor_id), readers.get(to)])].filter((o): o is string => !!o);
      for (const owner of owners) {
        if (owner !== to) await signal({ inbox: 'actor', team: s.team, actor: owner, ...(owner === s.actor_id ? {} : { agents: true as const }) });
      }
      // Their owners may be pushed of it too (agentPushes), so the job is queued for them as well.
      queued = await this.enqueuePush(tx, { kind: 'dm', team: s.team, id, recipients: [to, ...owners] });
      return { id, from: s.actor_id, to, message: body, reply_to: opts.replyTo ?? null, sent_at: iso(sent.sent_at)!, read_at: null, ...readableBy(readers, s.actor_id, to) };
    }, { access: true })).catch(async (e: unknown) => {
      if (e instanceof Repeated) return e.message as Message;
      // The same nonce sent at once to another conversation, under another lock: the index refuses
      // the later one, which is the earlier's repeat or, naming another message, refused for it.
      if (isUniqueViolation(e, 'message_nonce')) {
        const first = await repeat(this.db);
        if (first) return first;
      }
      throw e;
    });
    if (sent.id !== id) return sent;
    if (queued) this.wake();
    // Committed: this process's listeners hear it.
    this.tellSent({ kind: 'dm', team: s.team, id, from: s.actor_id, to, message: body, recipients: [to] });
    return sent;
  }

  /**
   * The unread messages to the session's actor in its team, oldest first, at most MESSAGES_AT_ONCE,
   * with how many are unread in all: what its answers carry. Reading them here marks nothing.
   */
  async unreadMessages(sessionId: string): Promise<{ unread: number; items: (Message & { capped?: true })[] }> {
    const s = await this.session(sessionId);
    const rows = (await this.db.query<MessageRow & { agent_run: number }>(
      `select ${MESSAGE_COLUMNS}, coalesce(mr.agent_run, 0) as agent_run from message m left join message_receipt r on r.message_id = m.id
         left join message_run mr on mr.message_id = m.id
        where m.team_id = $1 and m.sent_to = $2 and r.message_id is null and not ${CLEARED('$2')} order by m.id limit $3`, [s.team, s.actor_id, MESSAGES_AT_ONCE])).rows;
    // Past the loop cap, an agent's message to an agent wakes it no more: still delivered, and unread (migration 0052).
    const cap = s.kind === 'agent' && rows.some((m) => m.agent_run > 0) ? await this.agentReplyCapIn(this.db, s.team) : Infinity;
    const unread = rows.length < MESSAGES_AT_ONCE ? rows.length : (await this.db.query<{ n: number }>(
      `select count(*)::int as n from message m where m.team_id = $1 and m.sent_to = $2
          and not exists (select 1 from message_receipt r where r.message_id = m.id) and not ${CLEARED('$2')}`, [s.team, s.actor_id])).rows[0].n;
    const readers = await this.readersAmong(this.db, s.team, rows.flatMap((m) => [m.sent_by, m.sent_to]));
    return { unread, items: rows.map((m) => ({ ...messageOf(m), ...readableBy(readers, m.sent_by, m.sent_to), ...(m.agent_run > cap ? { capped: true as const } : {}) })) };
  }

  /**
   * How many of the session's actor's unread messages in its team may wake it: all of them, but
   * for an agent those an agent sent it past the team's agent_reply_cap (capped). The answers carry
   * it as messages.waking, so a client wakes when it rises, whether or not the new one is among the
   * items shown. Counted up to UNREAD_COUNT_CEILING, well above the MESSAGES_AT_ONCE shown; past it,
   * waking_more is true, and a client goes by the rise in unread instead, so the ceiling hides no rise.
   */
  async wakingMessages(sessionId: string): Promise<{ waking: number; waking_more?: true }> {
    const s = await this.session(sessionId);
    const cap = s.kind === 'agent' ? await this.agentReplyCapIn(this.db, s.team) : MAX_AGENT_REPLY_CAP + 1;
    // The unread ones, found as unreadMessages finds them, counted up to UNREAD_COUNT_CEILING + 1.
    const n = (await this.db.query<{ n: number }>(
      `select count(*)::int as n from (select 1 from message m left join message_receipt r on r.message_id = m.id
         left join message_run mr on mr.message_id = m.id
        where m.team_id = $1 and m.sent_to = $2 and r.message_id is null and coalesce(mr.agent_run, 0) <= $3 and not ${CLEARED('$2')} limit $4) z`,
      [s.team, s.actor_id, cap, UNREAD_COUNT_CEILING + 1])).rows[0].n;
    return n > UNREAD_COUNT_CEILING ? { waking: UNREAD_COUNT_CEILING, waking_more: true } : { waking: n };
  }

  /**
   * Reads the session's actor's unread messages in its team, oldest first, at most `limit`
   * (MESSAGES_AT_ONCE by default and at most), and marks each read, as its recipient
   * (konjir_read_messages). With `from`, only those that member sent, and `more` counts only
   * theirs: the rest stay unread. `more` is how many stay unread. In an archived team, which changes no
   * more, they are returned and stay unread.
   */
  async readMessages(sessionId: string, opts: { limit?: number | null; from?: string | null } = {}): Promise<{ messages: Message[]; more: number }> {
    const s = await this.session(sessionId);
    const size = Math.min(pageSize(opts.limit ?? MESSAGES_AT_ONCE), MESSAGES_AT_ONCE);
    // With `from`, only that member's: by name, or an agent as <owner>/<label>.
    const from = opts.from === undefined || opts.from === null ? null : memberName(opts.from);
    return this.inTransaction(async (tx, signal) => {
      const archived = (await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length > 0;
      await tx.exec('set local role kj_system');
      const unread = `m.team_id = $1 and m.sent_to = $2 and ($3::text is null or (m.sent_by = $3 and ${AFTER_MARK('$1', '$2', '$3')}))
        and not exists (select 1 from message_receipt r where r.message_id = m.id) and not ${CLEARED('$2')}`;
      const ids = archived
        ? (await tx.query<{ id: string }>(`select m.id from message m where ${unread} order by m.id limit $4`, [s.team, s.actor_id, from, size])).rows.map((r) => r.id)
        : (await tx.query<{ message_id: string }>(
          `insert into message_receipt(message_id, team_id, actor_id)
           select m.id, m.team_id, m.sent_to from message m where ${unread} order by m.id limit $4
           on conflict (message_id) do nothing returning message_id`, [s.team, s.actor_id, from, size])).rows.map((r) => r.message_id);
      const rows = (await tx.query<MessageRow>(
        `select ${MESSAGE_COLUMNS} from message m left join message_receipt r on r.message_id = m.id
          where m.id = any($1::text[]) order by m.id`, [ids])).rows;
      const left = (await tx.query<{ n: number }>(`select count(*)::int as n from message m where ${unread}`, [s.team, s.actor_id, from])).rows[0].n;
      // The actor's other sessions hear that their answers hold fewer unread.
      if (ids.length && !archived) await signal({ inbox: 'actor', team: s.team, actor: s.actor_id });
      return { rows, more: archived ? Math.max(0, left - ids.length) : left };
    }).then(async ({ rows, more }) => {
      const readers = await this.readersAmong(this.db, s.team, rows.flatMap((m) => [m.sent_by, m.sent_to]));
      return { messages: rows.map((m) => ({ ...messageOf(m), ...readableBy(readers, m.sent_by, m.sent_to) })), more };
    });
  }

  /**
   * One page of the session's actor's direct conversations in its team (konjir_list_conversations):
   * one row per member it has exchanged a message with, either way, a member now or not, with the
   * newest message between them, how many of theirs it hasn't read among their newest UNREAD_SCAN
   * (up to UNREAD_COUNT_CEILING; unread_more past it, or when the oldest of those is unread too) and
   * when the newest was sent, the most recent conversation first. Paged by
   * that newest message's id, so a conversation that gets a new message while a client pages moves
   * to the top, ahead of the page it is on. Only the caller's own: the query names it as one end of
   * every message, as messagesPage does. It finds the members it talks with a member at a time
   * through the indexes 0057 adds, one entry per member rather than per message, and marks nothing.
   */
  async conversationsPage(sessionId: string, page: PageOpts = {}): Promise<{ items: Conversation[]; next: string | null }> {
    const s = await this.session(sessionId);
    return this.conversationsOf(s.team, s.actor_id, page, scoped('conversations', { team: s.team, actor: s.actor_id }));
  }

  /**
   * One page of `actor`'s direct conversations in `team`, paged under `list` (conversationsPage, and
   * an owner's agentConversationsPage): `unread` is `actor`'s own. Each says who else reads it
   * (readable_by: an agent's owner).
   */
  private async conversationsOf(team: string, actor: string, page: PageOpts, list: string): Promise<{ items: Conversation[]; next: string | null }> {
    const s = { team, actor_id: actor };
    const size = pageSize(page.limit);
    const [before] = (keyOf(list, page.cursor, ['text']) ?? [undefined]) as [string | undefined];
    const rows = (await this.db.query<MessageRow & { other: string; unread: number; scanned: number; edge_unread: boolean | null }>(
      `with recursive senders(other) as (
         (select sent_by from message where team_id = $1 and sent_to = $2 order by sent_by limit 1)
         union all
         select (select m.sent_by from message m where m.team_id = $1 and m.sent_to = $2 and m.sent_by > t.other order by m.sent_by limit 1)
           from senders t where t.other is not null
       ), recipients(other) as (
         (select sent_to from message where team_id = $1 and sent_by = $2 order by sent_to limit 1)
         union all
         select (select m.sent_to from message m where m.team_id = $1 and m.sent_by = $2 and m.sent_to > t.other order by m.sent_to limit 1)
           from recipients t where t.other is not null
       ), partners as (
         select other from senders where other is not null union select other from recipients where other is not null
       ), marks as (
         -- What the actor cleared of each conversation (dm_clear, 0076): it starts after.
         select p.other, coalesce((select k.before_id from dm_clear k where k.team_id = $1 and k.actor_id = $2 and k.other_id = p.other), '') as mark from partners p
       ), newest as (
         select p.other, p.mark, l.id from marks p cross join lateral (
           select z.id from (
             (select id from message where team_id = $1 and sent_to = $2 and sent_by = p.other and id > p.mark order by id desc limit 1)
             union all
             (select id from message where team_id = $1 and sent_by = $2 and sent_to = p.other and id > p.mark order by id desc limit 1)
           ) z order by z.id desc limit 1) l
         where $3::text is null or l.id < $3
         order by l.id desc limit $4
       )
       select n.other, ${MESSAGE_COLUMNS}, c.unread, c.scanned, c.edge_unread
         from newest n join message m on m.id = n.id left join message_receipt r on r.message_id = m.id
         -- Unread among the newest UNREAD_SCAN of theirs, as a channel's unread reads at most that many:
         -- one range of an index, however long the conversation.
         cross join lateral (
           select (count(*) filter (where w.unread))::int as unread, count(*)::int as scanned,
                  (array_agg(w.unread order by w.id))[1] as edge_unread
             from (select u.id, not exists (select 1 from message_receipt ur where ur.message_id = u.id) as unread
                     from message u where u.team_id = $1 and u.sent_to = $2 and u.sent_by = n.other and u.id > n.mark order by u.id desc limit $5) w) c
        order by m.id desc`,
      [s.team, s.actor_id, before ?? null, size + 1, UNREAD_SCAN])).rows;
    const { rows: shown, next } = pageOf(rows, size, list, (r) => [r.id]);
    const readers = await this.readersAmong(this.db, team, shown.flatMap((r) => [r.sent_by, r.sent_to]));
    return {
      next,
      items: shown.map((r) => ({
        with: r.other, last: { ...messageOf(r), ...readableBy(readers, r.sent_by, r.sent_to) },
        // More past the ceiling, or past the scan when the oldest it read is unread too, so older ones may be.
        unread: Math.min(r.unread, UNREAD_COUNT_CEILING), unread_more: r.unread > UNREAD_COUNT_CEILING || (r.scanned >= UNREAD_SCAN && !!r.edge_unread),
        last_at: iso(r.sent_at)!,
        ...readableBy(readers, actor, r.other),
      })),
    };
  }

  /**
   * Marks read every message `with` (by name, or an agent as `<owner>/<label>`) sent the session's
   * actor in its team, up to and including the message `upTo` (konjir_mark_messages_read): "read
   * up to here", as a client scrolls a conversation. `upTo` must be a message between the two of
   * them there, either way, so a client may name the newest message it shows, its own included;
   * any other id is refused. Only messages to the caller get receipts, and one already read keeps
   * its own. `marked` is how many were marked now. The caller's other sessions are signalled when
   * any were. An archived team changes no more, and is refused.
   */
  async markMessagesRead(sessionId: string, given: string, upTo: string): Promise<{ with: string; up_to: string; marked: number }> {
    if (typeof given !== 'string' || !given.trim()) throw new LimitError('name the member whose messages to mark read: with=<member>');
    if (typeof upTo !== 'string' || !upTo) throw new LimitError('up_to is the id of a message between you and them');
    const s = await this.session(sessionId);
    const other = memberName(given);
    return this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      await tx.exec('set local role kj_system');
      // One refusal whether the id is unknown, another team's, or between other members.
      const between = (await tx.query(
        `select 1 from message where id = $1 and team_id = $2 and ((sent_by = $3 and sent_to = $4) or (sent_by = $4 and sent_to = $3))`,
        [upTo, s.team, s.actor_id, other])).rows.length > 0;
      if (!between) throw new LimitError(`up_to names no message between you and ${other} in team ${s.team}: give the id of one, as konjir_list_messages with=${given.trim()} lists them`);
      const marked = (await tx.query(
        `insert into message_receipt(message_id, team_id, actor_id)
         select m.id, m.team_id, m.sent_to from message m
          where m.team_id = $1 and m.sent_to = $2 and m.sent_by = $3 and m.id <= $4
            and not exists (select 1 from message_receipt r where r.message_id = m.id)
         on conflict (message_id) do nothing returning message_id`, [s.team, s.actor_id, other, upTo])).rows.length;
      // The actor's other sessions hear that their answers hold fewer unread.
      if (marked) await signal({ inbox: 'actor', team: s.team, actor: s.actor_id });
      return { with: other, up_to: upTo, marked };
    });
  }

  /**
   * One page of the session's actor's messages in its team, newest first (konjir_list_messages):
   * the ones sent to it, or with `sent` the ones it sent; with `with`, only those exchanged with
   * that member, both ways (by name, or an agent as `<owner>/<label>`): a direct conversation's
   * history. The query names the caller as one end, so no third member or admin reads it here; an
   * agent's owner reads its agent's with agentMessagesPage, and each message says so (readable_by).
   * Read or not, and it marks nothing. With `with`, `around` (a message's id) opens the conversation
   * at that message, and `after` (one) reads what is newer than it, as pageBothWays pages them: then
   * `newer` pages toward the newer ones too.
   *
   * A conversation the caller cleared (clearConversation, migration 0076) starts after their mark:
   * with `with`, the page says so (`cleared`), and with `cleared` true it lists what is before the
   * mark too ("Show earlier messages"). Without `with`, what any mark hides stays hidden.
   */
  async messagesPage(sessionId: string, given: { sent?: boolean; with?: string; cleared?: boolean } = {}, page: AroundOpts = {}): Promise<{ items: Message[]; next: string | null; newer?: string | null; cleared?: ClearMark }> {
    const s = await this.session(sessionId);
    // `with` by name, or an agent as <owner>/<label>, as konjir_read_messages takes `from`.
    const filter = { ...given, with: typeof given.with === 'string' ? memberName(given.with) : undefined };
    if (filter.cleared && filter.with === undefined) throw new LimitError('cleared shows what you cleared of one conversation: give with=<member> too');
    return this.messagesOf(s.team, s.actor_id, filter, page, scoped('messages', { team: s.team, actor: s.actor_id, sent: filter.sent || undefined, with: filter.with, cleared: filter.cleared || undefined }));
  }

  /**
   * One page of `actor`'s messages in `team`, newest first, paged under `list` (messagesPage, and an
   * owner's agentMessagesPage), after `actor`'s own mark in it, unless `cleared` (migration 0076).
   */
  private async messagesOf(team: string, actor: string, filter: { sent?: boolean; with?: string; cleared?: boolean }, page: AroundOpts, list: string): Promise<{ items: Message[]; next: string | null; newer?: string | null; cleared?: ClearMark }> {
    const s = { team, actor_id: actor };
    const size = pageSize(page.limit);
    if (page.around !== undefined && page.around !== null && filter.with === undefined) throw new LimitError('around opens one conversation at a message: give with=<member> too');
    if (page.after !== undefined && page.after !== null && filter.with === undefined) throw new LimitError('after reads one conversation from a message: give with=<member> too');
    const mark = filter.with !== undefined ? await this.clearMarkOf(this.db, team, actor, filter.with) : undefined;
    const whose = filter.with !== undefined
      ? `((m.sent_by = $2 and m.sent_to = $3) or (m.sent_by = $3 and m.sent_to = $2)) and ($4::boolean is null or (m.sent_by = $2) = $4::boolean) and ($7::text is null or m.id > $7)`
      : `(case when $4::boolean then m.sent_by else m.sent_to end) = $2 and $3::text is null and $7::text is null and not ${CLEARED('$2')}`;
    const read: ReadToward<MessageRow> = async (toward, id, n) => (await this.db.query<MessageRow>(
      `select ${MESSAGE_COLUMNS} from message m left join message_receipt r on r.message_id = m.id
        where m.team_id = $1 and ${whose} and ($5::text is null or m.id ${toward} $5)
        order by m.id ${toward === '>' ? 'asc' : 'desc'} limit $6`,
      [s.team, s.actor_id, filter.with ?? null, filter.with !== undefined ? filter.sent ?? null : !!filter.sent, id, n, mark && !filter.cleared ? mark.before : null])).rows;
    const { rows: shown, ...cursors } = await pageBothWays(read, list, page, size,
      (what) => new LimitError(`${what} names no message between ${actor} and ${filter.with} in team ${team}: give the id of one, as this list gives them`));
    const readers = await this.readersAmong(this.db, team, shown.flatMap((m) => [m.sent_by, m.sent_to]));
    return { items: shown.map((m) => ({ ...messageOf(m), ...readableBy(readers, m.sent_by, m.sent_to) })), ...cursors, ...(mark ? { cleared: mark } : {}) };
  }

  /** In `q`, `actor`'s mark in their direct conversation with `other` in `team` (dm_clear, migration 0076), if they cleared it. */
  private async clearMarkOf(q: Q, team: string, actor: string, other: string): Promise<ClearMark | undefined> {
    const r = (await q.query<{ before_id: string; cleared_at: Date | string }>(
      `select before_id, cleared_at from dm_clear where team_id = $1 and actor_id = $2 and other_id = $3`, [team, actor, other])).rows[0];
    return r ? { at: iso(r.cleared_at)!, before: r.before_id } : undefined;
  }

  // ---- a person reads their own agents' messages (Lee, 2026-11-22, PR #211) ---------

  /**
   * In `q`, who reads the direct messages of each agent among `ids` beside the two in a
   * conversation (readableBy): while the agent is a member of `team`, its owner, a person who is a
   * member too (holderRows), by agent.
   * An organization's agent, whose owner is no member, has none. Read for the messages a list shows
   * alone, so a page of people's messages reads one row.
   */
  private async readersAmong(q: Q, team: string, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const agents = (await q.query<{ id: string; owner_id: string }>(
      `select id, owner_id from actor where id = any($1::text[]) and kind = 'agent' and owner_id is not null`, [[...new Set(ids)]])).rows;
    if (!agents.length) return new Map();
    // Each agent and its owner, a member of the team now, as readersOf reads them of membersIn: in one query, for them all.
    const member = new Set((await holderRows(q, team, undefined, agents.flatMap((a) => [a.id, a.owner_id]))).filter((h) => h.rank > 0).map((h) => h.id));
    const out = new Map<string, string>();
    for (const a of agents) if (member.has(a.owner_id) && member.has(a.id)) out.set(a.id, a.owner_id);
    return out;
  }

  /**
   * The session's person and their own agent `given` names, `<owner>/<label>` or one of their labels
   * (or its name), a member of the session's team, as they are too: for reading its messages
   * (agentConversationsPage, agentMessagesPage, agentActivity). A person's session only, any of
   * theirs there; an agent is refused. An organization's agent is refused (reading those is later),
   * and so is any agent not theirs, or not a member here, with one refusal.
   */
  private async ownAgent(sessionId: string, given: unknown) {
    const { s, members, mine } = await this.ownAgents(sessionId);
    if (typeof given !== 'string' || !given.trim()) throw new LimitError('name the agent: agent=<label>, or <you>/<label>');
    const n = given.trim().replace(/^@/, '');
    const h = n.includes('/') ? members.find((x) => x.id === memberName(n)) : members.find((x) => x.id === `${s.actor_id}-${n}`) ?? members.find((x) => x.id === n);
    if (h?.kind === 'agent' && h.owner_id !== null && h.owner_id !== s.actor_id && (await this.findAccount(h.owner_id))?.kind === 'organization') {
      throw new AccessError(`${n} is an organization's agent: reading an organization's agents' messages isn't open yet`);
    }
    if (!h || !mine.includes(h.id)) throw new AccessError(`${n} names no agent of yours in team ${s.team}: only an agent's owner reads its messages, and only where both are members (konjir_list_members)`);
    return { s, members, agent: h.id };
  }

  /** The session's person, the team's members, and the person's own agents among them, by name. A person's session only. */
  private async ownAgents(sessionId: string) {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person reads their own agents' messages, from their own session`);
    const members = await this.membersIn(this.db, s.team);
    if (!members.some((h) => h.id === s.actor_id)) throw new AccessError(notAMember(s));
    return { s, members, mine: ownAgentsAmong(members, s.actor_id) };
  }

  /**
   * One page of the direct conversations of the caller's own agent `agent` in the session's team
   * (konjir_list_agent_conversations), as conversationsPage gives the agent's own: `unread` is what
   * the agent hasn't read. It reads only: no receipt, read position, wake or budget moves.
   */
  async agentConversationsPage(sessionId: string, agent: string, page: PageOpts = {}): Promise<{ agent: string; items: Conversation[]; next: string | null }> {
    const { s, agent: a } = await this.ownAgent(sessionId, agent);
    return { agent: a, ...await this.conversationsOf(s.team, a, page, scoped('agent-conversations', { team: s.team, actor: s.actor_id, agent: a })) };
  }

  /**
   * One page of the direct messages between the caller's own agent `agent` and the member `with`
   * (by name, or an agent as `<owner>/<label>`) in the session's team, both ways, newest first, as
   * messagesPage gives the agent its own (konjir_list_agent_messages), `around` and `after` too. It reads only.
   */
  async agentMessagesPage(sessionId: string, agent: string, given: string, page: AroundOpts = {}): Promise<{ agent: string; with: string; items: Message[]; next: string | null; newer?: string | null }> {
    if (typeof given !== 'string' || !given.trim()) throw new LimitError('name the member the agent talks with: with=<member>');
    const { s, agent: a } = await this.ownAgent(sessionId, agent);
    const other = memberName(given);
    return { agent: a, with: other, ...await this.messagesOf(s.team, a, { with: other }, page, scoped('agent-messages', { team: s.team, actor: s.actor_id, agent: a, with: other })) };
  }

  /**
   * In this.db, the newest messages, before `before`, that any of `agents` sent or received in
   * `team`: direct messages to or from one, and channel messages one sent or that mention one; at
   * most `limit`, newest first, each once (agentActivity).
   */
  private async agentActivityRows(team: string, agents: string[], before: string | null, limit: number, cap: number, viewer: string): Promise<AgentActivityItem[]> {
    if (!agents.length) return [];
    // The owner's own direct messages with an agent that they cleared (migration 0076) are left out,
    // as everywhere they read their DMs; what an agent said with anyone else isn't theirs to clear.
    // Each side an ordered, limited range of an index (message_by, message_to; channel_message_by,
    // channel_mention_in), then the newest `limit` of their union.
    const dms = (await this.db.query<Omit<MessageRow, 'read_at'> & { run: number }>(
      `select m.id, m.sent_by, m.sent_to, m.body, m.reply_to, m.sent_at, coalesce(mr.agent_run, 0) as run
         from ((select id from message where team_id = $1 and sent_by = any($2::text[]) and ($3::text is null or id < $3) and not ${CLEARED('$5', 'message')} order by id desc limit $4)
               union
               (select id from message where team_id = $1 and sent_to = any($2::text[]) and ($3::text is null or id < $3) and not ${CLEARED('$5', 'message')} order by id desc limit $4)) z
         join message m on m.id = z.id left join message_run mr on mr.message_id = m.id
        order by m.id desc limit $4`, [team, agents, before, limit, viewer])).rows;
    const chans = (await this.db.query<ChannelMessageRow>(
      `select ${CHANNEL_MESSAGE_COLUMNS}
         from ((select id from channel_message where team_id = $1 and sent_by = any($2::text[]) and ($3::text is null or id < $3) and ${LIVE_CHANNEL('$1', 'channel_id')} order by id desc limit $4)
               union
               (select message_id as id from channel_mention where team_id = $1 and actor_id = any($2::text[]) and ($3::text is null or message_id < $3) and ${LIVE_CHANNEL('$1', 'channel_id')} order by message_id desc limit $4)) z
         join channel_message m on m.id = z.id join channel c on c.id = m.channel_id
        order by m.id desc limit $4`, [team, agents, before, limit])).rows;
    const ours = new Set(agents);
    const items: AgentActivityItem[] = [
      ...dms.map((m): AgentActivityItem => ({
        kind: 'dm', agent: ours.has(m.sent_by) ? m.sent_by : m.sent_to, id: m.id, from: m.sent_by, to: m.sent_to, message: m.body, reply_to: m.reply_to,
        sent_at: iso(m.sent_at)!, ...(m.run > cap ? { capped: true as const } : {}),
      })),
      ...chans.map((m): AgentActivityItem => {
        const mentions = m.mentions ?? [];
        return {
          kind: 'channel', agent: ours.has(m.sent_by) ? m.sent_by : mentions.find((x) => ours.has(x))!, id: m.id, from: m.sent_by, channel: m.channel, message: m.body,
          reply_to: m.reply_to, mentions, sent_at: iso(m.sent_at)!, ...(m.agent_run > cap ? { capped: true as const } : {}),
        };
      }),
    ];
    return items.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)).slice(0, limit);
  }

  /**
   * One timeline, newest first, of what the caller's own agents in the session's team (or only
   * `agent`, named as ownAgent takes it) sent and received there (konjir_agent_activity): their
   * direct messages either way, and channel messages they sent or that mention them, each once
   * (AgentActivityItem), paged by id. A person's session only. It reads only.
   */
  async agentActivity(sessionId: string, opts: { agent?: string | null } = {}, page: PageOpts = {}): Promise<{ items: AgentActivityItem[]; next: string | null }> {
    const agents = opts.agent === undefined || opts.agent === null ? (await this.ownAgents(sessionId)).mine : [(await this.ownAgent(sessionId, opts.agent)).agent];
    const s = await this.session(sessionId);
    const size = pageSize(page.limit);
    const list = scoped('agent-activity', { team: s.team, actor: s.actor_id, agent: opts.agent ? agents[0] : undefined });
    const [before] = (keyOf(list, page.cursor, ['text']) ?? [undefined]) as [string | undefined];
    const rows = await this.agentActivityRows(s.team, agents, before ?? null, size + 1, await this.agentReplyCapIn(this.db, s.team), s.actor_id);
    const { rows: shown, next } = pageOf(rows, size, list, (r) => [r.id]);
    return { items: shown, next };
  }

  /**
   * For each of the caller's own agents in the session's team, by name, what konnect's app's Home
   * shows of it (konjir_list_my_agents_status, AgentStatus): `here`, its newest message either way,
   * its own unread, and what it needs of its owner. `state` is the server's to fill in, from what the
   * agent says (null here), and with it `not_running_with_unread`. A person's session only. It reads only.
   */
  async myAgentsStatus(sessionId: string): Promise<{ team: string; agents: AgentStatus[] }> {
    const { s, members, mine } = await this.ownAgents(sessionId);
    const cap = await this.agentReplyCapIn(this.db, s.team);
    const here = new Set((await this.db.query<{ actor_id: string }>(
      `select distinct s.actor_id from session s left join oauth_grant g on g.id = s.grant_id
        where s.team_id = $1 and s.actor_id = any($2::text[]) and ${OPEN_SESSION}`, [s.team, mine])).rows.map((r) => r.actor_id));
    // The profile kept for each (agent_runs_with, 0081), read as kj_system: the table is no member's to read.
    const runsWith = new Map((await this.asSystem((tx) => tx.query<{ agent_id: string; profile: string }>(
      `select agent_id, profile from agent_runs_with where team_id = $1 and agent_id = any($2::text[])`, [s.team, mine]))).rows.map((r) => [r.agent_id, r.profile]));
    // Each question is asked once for all the agents, never once for each: a person has dozens, and
    // the app reads this again on each of their agents' messages.
    const newest = new Map((await this.db.query<AgentNewestRow>(AGENTS_NEWEST_SQL, [s.team, mine, s.actor_id])).rows.map((r) => [r.agent, r]));
    const waiting = new Map((await this.db.query<AgentWaitingRow>(AGENTS_WAITING_SQL, [s.team, mine, s.actor_id, UNREAD_COUNT_CEILING])).rows.map((r) => [r.agent, r]));
    const counts = await this.memberCounts(mine.map((actor) => ({ team: s.team, actor })), true);
    const agents = mine.map((a): AgentStatus => {
      const last = newest.get(a);
      const w = waiting.get(a)!;
      const inChannels = counts.filter((c) => c.actor_id === a);
      const mentions = inChannels.reduce((n, c) => n + counted(c).mentions, 0);
      return {
        agent: a, label: agentLabel(members.find((x) => x.id === a)!), state: null, here: here.has(a), profile: runsWith.get(a) ?? null,
        last: last ? { kind: last.kind, at: iso(last.sent_at)!, summary: [...last.body].slice(0, AGENT_SUMMARY_CHARS).join('') } : null,
        unread: Math.min(w.unread + mentions, UNREAD_COUNT_CEILING),
        // Its channels: those it follows, and those it was ever mentioned in, each with its own unread there.
        channels: inChannels.map((c) => ({ channel: c.name, unread: counted(c).unread })),
        needs_you: {
          mentioned_unread: Math.min(w.dms_to_you + w.mentions_of_you, UNREAD_COUNT_CEILING),
          // Its run since the last person's message anywhere in the team has reached the cap (countRun).
          capped: pastCap(w, cap),
          not_running_with_unread: 0,
        },
      };
    });
    return { team: s.team, agents };
  }

  // ---- channels in a team (migration 0052) -----------------------------------

  /** In `q`, the team's members, refusing a session whose actor is none (a reader of a public team holds nothing). */
  private async channelMembers(q: Q, s: Session) {
    const members = await this.membersIn(q, s.team);
    if (!members.some((h) => h.id === s.actor_id)) throw new AccessError(notInChannels(s));
    return members;
  }

  /**
   * In `q`, refuses the session's actor unless they are a member of its team now, as channelMembers
   * refuses them, in the same words: for a read, which needs no list of the members. One row's
   * access (holderRows with `only`), where channelMembers works out every member's.
   */
  private async requireMember(q: Q, s: Session) {
    if (!(await this.isMember(q, s.team, s.actor_id))) throw new AccessError(notInChannels(s));
  }

  /** In `q`, whether `actor` is a member of `team` now (membersIn), from their own row alone. */
  private async isMember(q: Q, team: string, actor: string): Promise<boolean> {
    return (await holderRows(q, team, undefined, actor)).some((h) => h.id === actor && h.rank > 0);
  }

  /** In `q`, the channel of `team` named `name` (with or without its `#`), or refused: one deleted (migration 0076) as deleted. */
  private async channelIn(q: Q, team: string, name: string): Promise<{ id: string; name: string }> {
    const n = channelName(name);
    const c = (await q.query<{ id: string; name: string; deleted: boolean }>(`select id, name, deleted_at is not null as deleted from channel where team_id = $1 and name = $2`, [team, n])).rows[0];
    if (!c) throw new LimitError(`team ${team} has no channel #${n}: konjir_list_channels lists its channels, and konjir_make_channel makes one`);
    if (c.deleted) throw new LimitError(channelDeleted(n));
    return { id: c.id, name: c.name };
  }

  /** In `q`, how many agent-sent messages in a row a team carries before they wake no agent (team_chat). */
  private async agentReplyCapIn(q: Q, team: string): Promise<number> {
    return (await q.query<{ cap: number }>(`select agent_reply_cap as cap from team_chat where team_id = $1`, [team])).rows[0]?.cap ?? DEFAULT_AGENT_REPLY_CAP;
  }

  /**
   * In `tx`, the loop cap's count for a message the session's actor sends in its team (migration
   * 0052), returning the run to record with it. A person's message, anywhere in the team, bumps its
   * person_seq, which starts every agent's run there again, and records 0. An agent's message that
   * could wake an agent (`canWake`: a channel message, or a direct message to an agent) counts one
   * more in that agent's own run since the last person's message, under its team_chat_agent row's
   * lock; one to a person counts nothing and records 0. A row found missing is made, never assumed.
   */
  private async countRun(tx: Q, s: Session, canWake: boolean): Promise<number> {
    await tx.query(`insert into team_chat(team_id) values ($1) on conflict (team_id) do nothing`, [s.team]);
    if (s.kind !== 'agent') {
      await tx.query(`update team_chat set person_seq = person_seq + 1 where team_id = $1`, [s.team]);
      return 0;
    }
    if (!canWake) return 0;
    const seq = (await tx.query<{ seq: string }>(`select person_seq::text as seq from team_chat where team_id = $1`, [s.team])).rows[0].seq;
    await tx.query(
      `insert into team_chat_agent(team_id, actor_id, run, person_seq) values ($1, $2, 0, $3::bigint) on conflict (team_id, actor_id) do nothing`,
      [s.team, s.actor_id, seq]);
    const was = (await tx.query<{ run: number; seq: string }>(
      `select run, person_seq::text as seq from team_chat_agent where team_id = $1 and actor_id = $2 for no key update`, [s.team, s.actor_id])).rows[0];
    // person_seq was read before the row was locked: a send of this agent's own that read a newer one
    // and committed meanwhile is never undone, so the run and the seq only ever move forward.
    const run = BigInt(was.seq) >= BigInt(seq) ? was.run + 1 : 1;
    await tx.query(`update team_chat_agent set run = $3, person_seq = greatest(person_seq, $4::bigint) where team_id = $1 and actor_id = $2`, [s.team, s.actor_id, run, seq]);
    return run;
  }

  /**
   * An agent's read position starts the first time it is seen in a channel, followed or not, by its
   * answers or reading it (it has no use for the history as unread, but has for a mention): just
   * before its oldest mention there, or at the channel's newest message if none mentions it
   * (AGENT_START). Written here, in the channels of its team it has no position in, or only
   * `channel`. A person's starts when they follow a channel (followChannel), or, for those they
   * follow on joining, when they become a member (startFollowedPositionsIn); a person with none
   * (one who joined before positions started so) reads the whole history. Nothing is written in an
   * archived team, nor when it is archived meanwhile: the read goes on.
   */
  private async startAgentPositions(s: Session, channel?: string) {
    if (s.kind !== 'agent') return;
    const missing = (await this.db.query(
      `select 1 from channel c where c.team_id = $1 and c.deleted_at is null and ($3::text is null or c.id = $3)
          and not exists (select 1 from channel_read r where r.channel_id = c.id and r.actor_id = $2) limit 1`,
      [s.team, s.actor_id, channel ?? null])).rows.length > 0;
    if (!missing) return;
    try {
      await this.inTransaction(async (tx) => {
        if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) return;
        await tx.exec('set local role kj_system');
        await tx.query(
          `insert into channel_read(channel_id, team_id, actor_id, read_to)
           select c.id, c.team_id, $2, ${AGENT_START('c.id', '$2')}
             from channel c
            where c.team_id = $1 and c.deleted_at is null and ($3::text is null or c.id = $3)
           on conflict (channel_id, actor_id) do nothing`, [s.team, s.actor_id, channel ?? null]);
      });
    } catch (e) {
      // Archived between the check and the write, which the database refuses (kj_team_writable):
      // the position waits, and the read goes on. Anything else is raised.
      if (isArchivedRefusal(e, s.team)) return;
      throw e;
    }
  }

  /**
   * In `q`, each channel of `team` (or those after `after`, by name, up to `limit`) with `actor`'s
   * follow state and read position (`pos`: for an agent never seen in the channel,
   * where it would start, AGENT_START, so this writes nothing), and its unread and unread mentions.
   * Each count is a range of one index from the position on ((channel_id, id), and the mention
   * index), reading at most UNREAD_SCAN rows of messages (the caller's own among them, skipped) and
   * UNREAD_COUNT_CEILING + 1 mentions, so no count reads further however long the channel.
   */
  private async channelCounts(q: Q, s: Session, page: { after?: string; limit?: number } = {}) {
    return (await q.query<ChannelCountRow>(CHANNEL_COUNTS_SQL,
      [s.team, s.actor_id, GENERAL_CHANNEL, UNREAD_COUNT_CEILING + 1, page.after ?? null, page.limit ?? MAX_CHANNELS, s.kind === 'agent', UNREAD_SCAN])).rows;
  }

  /**
   * channelCounts for many at once, in one statement: each channel of each `of`'s team that the
   * actor follows or was ever mentioned in, by name, with their counts there; `agents`, whether they
   * are all agents or all people. Any other channel is left out, its messages unread by the query:
   * no one is shown its count, and it holds no mention.
   */
  private async memberCounts(of: { team: string; actor: string }[], agents: boolean): Promise<MemberCountRow[]> {
    if (!of.length) return [];
    return (await this.db.query<MemberCountRow>(MEMBER_COUNTS_SQL,
      [of.map((x) => x.team), of.map((x) => x.actor), GENERAL_CHANNEL, UNREAD_COUNT_CEILING + 1, agents, UNREAD_SCAN])).rows;
  }

  /**
   * The channels of the session's team, for a member (konjir_list_channels): each with whether the
   * caller follows it, how many messages others sent there that the caller hasn't read, how many of
   * those mention them (each counted up to UNREAD_COUNT_CEILING), and who made it. With the team's
   * agent_reply_cap. A page at a time, by name. It writes nothing: for an agent never seen following
   * a channel it follows, it counts from where its position would start.
   */
  async channelsPage(sessionId: string, page: PageOpts = {}): Promise<{ team: string; agent_reply_cap: number; items: Channel[]; next: string | null }> {
    const s = await this.session(sessionId);
    const size = pageSize(page.limit);
    const list = scoped('channels', { team: s.team });
    const [after] = (keyOf(list, page.cursor, ['text']) ?? [undefined]) as [string | undefined];
    await this.requireMember(this.db, s);
    const rows = await this.channelCounts(this.db, s, { after, limit: size + 1 });
    const { rows: shown, next } = pageOf(rows, size, list, (r) => [r.name]);
    return {
      team: s.team, agent_reply_cap: await this.agentReplyCapIn(this.db, s.team), next,
      items: shown.map((r) => ({ channel: r.name, following: r.following, ...counted(r), made_by: r.made_by, made_at: iso(r.made_at)! })),
    };
  }

  /**
   * A member makes a channel in the session's team (konjir_make_channel), open to every member,
   * and follows it. Its name is CHANNEL_NAME's, unique in the team; a `#` before it is dropped. A
   * team holds at most MAX_CHANNELS, counted under its team_chat row's lock. It is counted in the
   * maker's budget of messages, so a loop can't make channels without end.
   */
  async makeChannel(sessionId: string, name: string): Promise<Channel> {
    const n = channelName(name);
    const s = await this.session(sessionId);
    const id = ulid();
    return this.rated(s.actor_id, 'message', (hold) => this.inTransaction(async (tx) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so it takes no new channels`);
      await this.requireMember(tx, s);
      await tx.exec('set local role kj_system');
      await tx.query(`select 1 from team_chat where team_id = $1 for no key update`, [s.team]);
      const held = (await tx.query<{ n: number }>(`select count(*)::int as n from channel where team_id = $1 and deleted_at is null`, [s.team])).rows[0].n;
      if (held >= MAX_CHANNELS) throw new LimitError(`team ${s.team} has ${held} channels, the most a team holds (${MAX_CHANNELS}): talk in one of them (konjir_list_channels)`);
      const made = (await tx.query<{ made_at: Date | string }>(
        `insert into channel(id, team_id, name, made_by) values ($1, $2, $3, $4) on conflict (team_id, name) do nothing returning made_at`,
        [id, s.team, n, s.actor_id])).rows[0];
      if (!made) {
        // Its name is a deleted channel's until it is purged (migration 0076), so a restore never finds it taken.
        const gone = (await tx.query<{ purge_after: Date | string }>(`select purge_after from channel where team_id = $1 and name = $2 and deleted_at is not null`, [s.team, n])).rows[0];
        if (gone) throw new LimitError(`#${n} was deleted, and its name is kept until ${iso(gone.purge_after)!.slice(0, 10)}, while a team owner can restore it: give another name`);
        throw new LimitError(`team ${s.team} already has a channel #${n}: follow it with konjir_follow_channel, or give another name`);
      }
      await this.useRate(tx, hold);
      await tx.query(`insert into channel_follow(channel_id, team_id, actor_id, following) values ($1, $2, $3, true)`, [id, s.team, s.actor_id]);
      // An empty channel: nothing in it is unread, to a person or an agent.
      await tx.query(`insert into channel_read(channel_id, team_id, actor_id, read_to) values ($1, $2, $3, null)`, [id, s.team, s.actor_id]);
      return { channel: n, following: true, unread: 0, unread_more: false, mentions: 0, mentions_more: false, made_by: s.actor_id, made_at: iso(made.made_at)! };
    }, { access: true }));
  }

  /**
   * Follows a channel of the session's team, or with `following` false unfollows it
   * (konjir_follow_channel, konjir_unfollow_channel): a followed channel's unread messages are in
   * the member's answers, and a message there signals them. Without a choice, a member follows
   * `general` and no other. A channel unfollowed still shows an unread message that mentions them.
   * A member, person or agent, who follows a channel they have no read position in starts at its
   * newest message, or just before the oldest message there that mentions them (AGENT_START): what
   * was said before is history, which konjir_list_channel_messages still lists, not unread.
   */
  async followChannel(sessionId: string, name: string, following: boolean): Promise<{ channel: string; following: boolean }> {
    const s = await this.session(sessionId);
    return this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      await this.requireMember(tx, s);
      const c = await this.channelIn(tx, s.team, name);
      await tx.exec('set local role kj_system');
      await tx.query(
        `insert into channel_follow(channel_id, team_id, actor_id, following) values ($1, $2, $3, $4)
         on conflict (channel_id, actor_id) do update set following = excluded.following, changed_at = clock_timestamp()`,
        [c.id, s.team, s.actor_id, following]);
      if (following) {
        await tx.query(
          `insert into channel_read(channel_id, team_id, actor_id, read_to)
           values ($1, $2, $3, ${AGENT_START('$1::text', '$3')})
           on conflict (channel_id, actor_id) do nothing`, [c.id, s.team, s.actor_id]);
      }
      // The actor's sessions hear that their answers carry another set of channels.
      await signal({ inbox: 'actor', team: s.team, actor: s.actor_id });
      return { channel: c.name, following };
    }, { access: true });
  }

  /**
   * Sends a message to a channel of the session's team (konjir_send_channel_message): every member
   * reads it. `mentions` names members it is for, each by name or, for an agent, as
   * `<owner>/<label>`, resolved and checked now: one who isn't a member is refused, as a message's
   * recipient is. From a person, `@agents`, `@humans`, `@mine` and `@theirs` in its words (or in
   * `mentions`) mention every agent, every person, their own agents, or everyone else's agents in
   * the team (GROUP_MENTIONS), past MAX_MENTIONS: the team's size bounds them, as it bounds what a
   * message in `general` signals; an agent's message mentions no group, so no agent wakes every
   * agent. `replyTo` names a message of the same channel. It signals the answers of every
   * member who follows the channel or is mentioned, but the sender (who is never mentioned). It is
   * counted for the loop cap (countRun), and numbered under the channel's row lock. One
   * from the sender's owner's budget of messages is held for it, as for a message. An archived team
   * takes none.
   */
  async sendChannelMessage(sessionId: string, channel: string, body: string, opts: { replyTo?: string; mentions?: string[]; nonce?: string; attach?: AttachToMessage } = {}): Promise<ChannelMessage> {
    if (typeof body !== 'string' || !body.trim()) throw new LimitError('a message needs some words: give message');
    checkText('the message', body, MAX_MESSAGE_TEXT);
    const nonce = nonceOf(opts.nonce);
    const asked = opts.mentions ?? [];
    if (!Array.isArray(asked) || asked.some((m) => typeof m !== 'string')) throw new LimitError('mentions is a list of members\' names');
    if (asked.length > MAX_MENTIONS) throw new LimitError(`a message mentions at most ${MAX_MENTIONS} members; it names ${asked.length}`);
    const s = await this.session(sessionId);
    // A send repeated with its nonce: the message it sent, with nothing sent or spent again.
    const repeat = async (q: Q) => {
      if (nonce === null) return undefined;
      const m = (await q.query<ChannelMessageRow & { deleted_at: Date | string | null }>(`select ${CHANNEL_MESSAGE_COLUMNS}, c.deleted_at from channel_message m join channel c on c.id = m.channel_id
        where m.team_id = $1 and m.sent_by = $2 and m.nonce = $3`, [s.team, s.actor_id, nonce])).rows[0];
      if (!m) return undefined;
      if (m.deleted_at) throw new LimitError(channelDeleted(m.channel));
      if (m.channel !== channelName(channel) || m.body !== body || m.reply_to !== (opts.replyTo ?? null)) throw new LimitError(`nonce ${nonce} names another message you sent in team ${s.team}: give a new nonce for a new message`);
      return channelMessageOf(m);
    };
    const before = await repeat(this.db);
    if (before) return before;
    let queued = false;
    const done = await this.rated(s.actor_id, 'message', (hold) => this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so it takes no new messages`);
      const members = await this.channelMembers(tx, s);
      const c = await this.channelIn(tx, s.team, channel);
      // The four groups, from a person (GROUP_MENTIONS): every agent, every person, their own
      // agents, or everyone else's agents, from the words or from mentions; the names are never a
      // member's. From an agent, words.
      const groups = s.kind === 'person' ? groupMentionsIn(body) : new Set<GroupMention>();
      const named = asked.filter((m) => {
        const g = groupMentionOf(m);
        if (g && s.kind === 'person') groups.add(g);
        return !g;
      });
      const grouped = members.filter((h) => [...groups].some((g) => groupIncludes(g, { kind: h.kind, owner: h.owner_id }, s.actor_id))).map((h) => h.id);
      const mentions = [...new Set([...grouped, ...named.map((m) => {
        const id = memberName(m);
        const h = members.find((x) => x.id === id);
        // One refusal for anyone who isn't a member, whether or not Konjir knows the name; and an
        // agent named as <owner>/<label> must be that owner's.
        if (!h || (m.includes('/') && (h.kind !== 'agent' || `${h.owner_id}/${agentLabel(h)}` !== m.trim().replace(/^@/, '')))) {
          throw new AccessError(`${m} is not a member of kolab ${s.team}, so a message can't mention them: konjir_list_members lists who is`);
        }
        return id;
      })])].filter((id) => id !== s.actor_id).sort();
      // The channel's row, as konnect's own login, before any role: its messages are numbered one at a time.
      const locked = (await tx.query<{ deleted_at: Date | string | null }>(`select deleted_at from channel where id = $1 for no key update`, [c.id])).rows[0];
      // Deleted (or purged) between channelIn's read and the lock: refused, as a send to it after.
      if (!locked || locked.deleted_at) throw new LimitError(channelDeleted(c.name));
      const again = await repeat(tx);
      if (again) throw new Repeated(again);
      if (opts.replyTo !== undefined && !(await tx.query(`select 1 from channel_message where id = $1 and channel_id = $2`, [opts.replyTo, c.id])).rows.length) {
        throw new LimitError(`reply_to names no message of #${c.name} in team ${s.team}: give the id of one, or leave it out`);
      }
      await tx.exec('set local role kj_system');
      const run = await this.countRun(tx, s, true);
      const last = (await tx.query<{ id: string }>(`select id from channel_message where channel_id = $1 order by id desc limit 1`, [c.id])).rows[0];
      // Each later than the last, so a read position never passes a message sent after it.
      const fresh = ulid();
      const id = last && fresh <= last.id ? ulid(decodeTime(last.id) + 1) : fresh;
      await this.useRate(tx, hold);
      const sent = (await tx.query<{ sent_at: Date | string }>(
        `insert into channel_message(id, team_id, channel_id, sent_by, body, reply_to, agent_run, nonce) values ($1, $2, $3, $4, $5, $6, $7, $8) returning sent_at`,
        [id, s.team, c.id, s.actor_id, body, opts.replyTo ?? null, run, nonce])).rows[0];
      if (opts.attach) await opts.attach(tx, id);
      if (mentions.length) {
        await tx.query(`insert into channel_mention(message_id, channel_id, team_id, actor_id) select $1, $2, $3, unnest($4::text[])`, [id, c.id, s.team, mentions]);
      }
      // With nothing of others' unread there, the sender's position moves to its own message, so its
      // own never pile up after it.
      await tx.query(
        `insert into channel_read(channel_id, team_id, actor_id, read_to)
         select $1, $4, $2, $3 where not exists (select 1 from channel_message m where m.channel_id = $1 and m.sent_by <> $2 and m.id < $3
           and m.id > coalesce((select r.read_to from channel_read r where r.channel_id = $1 and r.actor_id = $2), ''))
         on conflict (channel_id, actor_id) do update set read_to = greatest(channel_read.read_to, excluded.read_to), read_at = clock_timestamp()`,
        [c.id, s.actor_id, id, s.team]);
      const choices = new Map((await tx.query<{ actor_id: string; following: boolean }>(
        `select actor_id, following from channel_follow where channel_id = $1`, [c.id])).rows.map((r) => [r.actor_id, r.following]));
      const signalled: string[] = [];
      for (const h of members) {
        if (h.id === s.actor_id) continue;
        if ((choices.get(h.id) ?? c.name === GENERAL_CHANNEL) || mentions.includes(h.id)) {
          await signal({ inbox: 'actor', team: s.team, actor: h.id });
          signalled.push(h.id);
        }
      }
      // The owner of the agent that sent it, or of an agent it mentions, reads it in their agents'
      // activity (agentActivity): their agents' resource is signalled (1.4), when their answers
      // weren't, which it didn't change.
      const readers = readersOf(members);
      const owners = [...new Set([s.actor_id, ...mentions].map((x) => readers.get(x)))].filter((o): o is string => !!o && o !== s.actor_id);
      for (const owner of owners) if (!signalled.includes(owner)) await signal({ inbox: 'actor', team: s.team, actor: owner, agents: true });
      queued = await this.enqueuePush(tx, { kind: 'channel', team: s.team, id, recipients: [...new Set([...signalled, ...owners])] });
      return {
        sent: { id, channel: c.name, from: s.actor_id, message: body, reply_to: opts.replyTo ?? null, mentions, sent_at: iso(sent.sent_at)! },
        channelId: c.id, recipients: signalled,
      };
    }, { access: true })).catch(async (e: unknown) => {
      if (e instanceof Repeated) return { repeated: e.message as ChannelMessage };
      // The same nonce sent at once to another channel, under another lock: as for sendMessage.
      if (isUniqueViolation(e, 'channel_message_nonce')) {
        const first = await repeat(this.db);
        if (first) return { repeated: first };
      }
      throw e;
    });
    if ('repeated' in done) return done.repeated;
    const { sent, channelId, recipients } = done;
    if (queued) this.wake();
    // Committed: this process's listeners hear it.
    this.tellSent({ kind: 'channel', team: s.team, id: sent.id, from: s.actor_id, channel: sent.channel, channel_id: channelId, message: body, mentions: sent.mentions, recipients });
    return sent;
  }

  /**
   * The session's actor's unread channel messages in its team, for its answers, per channel: in
   * each channel it follows, how many messages others sent there after its read position, and in
   * any channel, how many of those mention it (each counted up to UNREAD_COUNT_CEILING); as items,
   * the oldest MESSAGES_AT_ONCE unread in a channel it follows, with the newest MESSAGES_AT_ONCE
   * unread that mention it anywhere, so a new mention is always among them. Each item says whether
   * it mentions the caller, whether it is `capped` (an agent sent it past the team's
   * agent_reply_cap of agent messages in a row, with none from a person), and whether it `wakes`
   * the caller: an agent, mentioned, by a message not capped. Channels with nothing unread are
   * left out. It marks nothing read; an agent seen following a channel for the first time has its
   * position started there (startAgentPositions).
   */
  async unreadChannels(sessionId: string): Promise<UnreadChannel[]> {
    const s = await this.session(sessionId);
    if (!(await this.isMember(this.db, s.team, s.actor_id))) return [];
    await this.startAgentPositions(s);
    // One snapshot for the counts and the messages: read apart, a message sent between the two is
    // listed and not counted, and the caller is told of a mention beside a count that leaves it out.
    return this.db.transaction(async (tx) => {
      await tx.exec('set transaction isolation level repeatable read, read only');
      const cap = await this.agentReplyCapIn(tx, s.team);
      const out: UnreadChannel[] = [];
      for (const c of await this.channelCounts(tx, s)) {
        if (!(c.following && c.unread) && !c.mentions) continue;
        const rows = (await tx.query<ChannelMessageRow>(
          `select * from (
             (select ${CHANNEL_MESSAGE_COLUMNS} from channel_message m join channel c on c.id = m.channel_id
               where $5::boolean and m.id in (select w.id from (select id, sent_by from channel_message
                                                where channel_id = $1 and id > coalesce($3::text, '') order by id limit $6) w
                                               where w.sent_by <> $2 order by w.id limit $4))
             union
             (select ${CHANNEL_MESSAGE_COLUMNS} from channel_mention x join channel_message m on m.id = x.message_id join channel c on c.id = m.channel_id
               where x.channel_id = $1 and x.actor_id = $2 and x.message_id > coalesce($3::text, '') order by x.message_id desc limit $4)
           ) u order by u.id`, [c.id, s.actor_id, c.pos, MESSAGES_AT_ONCE, c.following, UNREAD_SCAN])).rows;
        const n = counted(c);
        out.push({
          channel: c.name, following: c.following,
          ...(c.following ? n : { ...n, unread: n.mentions, unread_more: n.mentions_more }),
          items: rows.map((r) => {
            const mentionsYou = (r.mentions ?? []).includes(s.actor_id);
            const capped = r.agent_run > cap;
            return { ...channelMessageOf(r), mentions_you: mentionsYou, capped, wakes: s.kind === 'agent' && mentionsYou && !capped };
          }),
        });
      }
      return out;
    });
  }

  /**
   * Reads the session's actor's unread messages in one channel of its team, oldest first, at most
   * `limit` (MESSAGES_AT_ONCE by default and at most), and moves its read position past them
   * (konjir_read_channel). Only its own position moves: every member has their own. A person's
   * starts when they follow the channel, or join the team for those they follow then; one who has
   * none (a channel they never followed) reads it from its first message. An agent's starts where
   * it was first seen in the channel. Its own messages are never unread. `more` is how many stay
   * unread among the next UNREAD_SCAN messages, at most UNREAD_COUNT_CEILING: while it isn't 0, call
   * again. In an archived team, which changes no more, the position stays.
   */
  async readChannel(sessionId: string, name: string, opts: { limit?: number | null } = {}): Promise<{ channel: string; messages: ChannelMessage[]; more: number }> {
    const s = await this.session(sessionId);
    const size = Math.min(pageSize(opts.limit ?? MESSAGES_AT_ONCE), MESSAGES_AT_ONCE);
    await this.requireMember(this.db, s);
    await this.startAgentPositions(s, (await this.channelIn(this.db, s.team, name)).id);
    return this.inTransaction(async (tx, signal) => {
      const archived = (await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length > 0;
      await this.requireMember(tx, s);
      const c = await this.channelIn(tx, s.team, name);
      await tx.exec('set local role kj_system');
      // The reader's position, locked: a second read of the same member's at once waits for this one,
      // then reads from where it left off, so two never return the same message. A position written
      // here as null is none, as before (nothing read). A send by anyone else never waits on it.
      if (!archived) {
        await tx.query(`insert into channel_read(channel_id, team_id, actor_id, read_to) values ($1, $2, $3, null) on conflict (channel_id, actor_id) do nothing`, [c.id, s.team, s.actor_id]);
      }
      const at = (await tx.query<{ read_to: string | null }>(
        `select read_to from channel_read where channel_id = $1 and actor_id = $2${archived ? '' : ' for update'}`, [c.id, s.actor_id])).rows[0]?.read_to ?? null;
      // The next UNREAD_SCAN messages after the position, the caller's own among them (skipped).
      const ahead = (await tx.query<{ id: string; sent_by: string }>(
        `select id, sent_by from channel_message where channel_id = $1 and id > coalesce($2::text, '') order by id limit $3`, [c.id, at, UNREAD_SCAN])).rows;
      const theirs = ahead.filter((m) => m.sent_by !== s.actor_id);
      const ids = theirs.slice(0, size).map((m) => m.id);
      const rows = (await tx.query<ChannelMessageRow>(
        `select ${CHANNEL_MESSAGE_COLUMNS} from channel_message m join channel c on c.id = m.channel_id
          where m.id = any($1::text[]) order by m.id`, [ids])).rows;
      // Past its own messages too, when nothing else is in the window: it never stops on them.
      const to = rows.length ? rows[rows.length - 1].id : theirs.length === 0 && ahead.length ? ahead[ahead.length - 1].id : null;
      if (to && !archived) {
        await tx.query(
          `insert into channel_read(channel_id, team_id, actor_id, read_to) values ($1, $2, $3, $4)
           on conflict (channel_id, actor_id) do update set read_to = greatest(channel_read.read_to, excluded.read_to), read_at = clock_timestamp()`,
          [c.id, s.team, s.actor_id, to]);
        // The actor's other sessions hear that their answers hold fewer unread.
        await signal({ inbox: 'actor', team: s.team, actor: s.actor_id });
      }
      return { channel: c.name, messages: rows.map(channelMessageOf), more: Math.min(theirs.length - rows.length, UNREAD_COUNT_CEILING) };
    });
  }

  /**
   * Moves the session's actor's read position in one channel of its team forward to the message
   * `upTo` (konjir_mark_channel_read): "read up to here", as a client scrolls. Never back: a
   * position at or past it stays where it is (`moved` false). `upTo` must be a message of that
   * channel; any other id is refused. It reads no message, and needs the caller to be a member, as
   * reading a channel does. The caller's other sessions are signalled when it moved. An archived
   * team changes no more, and is refused.
   */
  async markChannelRead(sessionId: string, name: string, upTo: string): Promise<{ channel: string; read_to: string; moved: boolean }> {
    if (typeof upTo !== 'string' || !upTo) throw new LimitError('up_to is the id of a message of the channel');
    const s = await this.session(sessionId);
    return this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      await this.requireMember(tx, s);
      const c = await this.channelIn(tx, s.team, name);
      if (!(await tx.query(`select 1 from channel_message where id = $1 and channel_id = $2`, [upTo, c.id])).rows.length) {
        throw new LimitError(`up_to names no message of #${c.name} in team ${s.team}: give the id of one, as konjir_list_channel_messages lists them`);
      }
      await tx.exec('set local role kj_system');
      // Forward only, under the row's lock: of two marks at once, the later id wins, whichever commits last.
      const moved = (await tx.query(
        `insert into channel_read(channel_id, team_id, actor_id, read_to) values ($1, $2, $3, $4)
         on conflict (channel_id, actor_id) do update set read_to = excluded.read_to, read_at = clock_timestamp()
           where channel_read.read_to is null or channel_read.read_to < excluded.read_to
         returning read_to`, [c.id, s.team, s.actor_id, upTo])).rows.length > 0;
      const at = moved ? upTo : (await tx.query<{ read_to: string }>(
        `select read_to from channel_read where channel_id = $1 and actor_id = $2`, [c.id, s.actor_id])).rows[0].read_to;
      // The actor's other sessions hear that their answers hold fewer unread.
      if (moved) await signal({ inbox: 'actor', team: s.team, actor: s.actor_id });
      return { channel: c.name, read_to: at, moved };
    });
  }

  /**
   * One page of a channel's messages in the session's team, newest first, read or not, marking
   * nothing (konjir_list_channel_messages). `around` (a message's id) opens the channel at that
   * message, and `after` (one) reads what is newer than it, as pageBothWays pages them: then `newer`
   * pages toward the newer ones too.
   */
  async channelMessagesPage(sessionId: string, name: string, page: AroundOpts = {}): Promise<{ channel: string; items: ChannelMessage[]; next: string | null; newer?: string | null }> {
    const s = await this.session(sessionId);
    const size = pageSize(page.limit);
    await this.requireMember(this.db, s);
    const c = await this.channelIn(this.db, s.team, name);
    const list = scoped('channel_messages', { team: s.team, channel: c.name });
    const { rows: shown, ...cursors } = await pageBothWays(this.channelReader(c.id), list, page, size,
      (what) => new LimitError(`${what} names no message of #${c.name} in team ${s.team}: give the id of one, as konjir_list_channel_messages lists them`));
    return { channel: c.name, items: shown.map(channelMessageOf), ...cursors };
  }

  // ---- deleting a channel, and clearing a conversation (migration 0076) -----------------

  /** The modules' hooks that delete their own rows of a channel being purged, by name (onChannelPurged). */
  private readonly purgeHooks = new Map<string, ChannelPurgeHook>();

  /**
   * A module beside the engine (artifacts, uploads) registers what it keeps of a channel
   * (ChannelPurgeHook): counted for a deletion's confirmation, and deleted inside the purge's
   * transaction, before the channel's own rows. The engine knows no module: a fork without one has
   * no hook for it, and a row of a module that names a channel without one fails the purge on its
   * foreign key, which rolls the purge back. Registered again under its name, a hook replaces the
   * one before. Gives back what unregisters it.
   */
  onChannelPurged(hook: ChannelPurgeHook): () => void {
    this.purgeHooks.set(hook.name, hook);
    return () => { if (this.purgeHooks.get(hook.name) === hook) this.purgeHooks.delete(hook.name); };
  }

  /** In `q`, the channel of `team` named `n`, deleted or not, with its maker's kind and owner; locked with `lock`. */
  private async channelRow(q: Q, team: string, n: string, lock = false) {
    return (await q.query<{ id: string; name: string; made_by: string | null; maker_kind: ActorKind | null; maker_owner: string | null; deleted_at: Date | string | null; purge_after: Date | string | null }>(
      `select c.id, c.name, c.made_by, a.kind as maker_kind, a.owner_id as maker_owner, c.deleted_at, c.purge_after
         from channel c left join actor a on a.id = c.made_by where c.team_id = $1 and c.name = $2${lock ? ' for update of c' : ''}`, [team, n])).rows[0];
  }

  /** In `q`, how many messages channel `id` of `team` holds, and of each module's things (the hooks' counts). */
  private async channelHolds(q: Q, team: string, id: string): Promise<{ messages: number; holds: Record<string, number> }> {
    const messages = (await q.query<{ n: number }>(`select count(*)::int as n from channel_message where channel_id = $1`, [id])).rows[0].n;
    const holds: Record<string, number> = {};
    for (const h of this.purgeHooks.values()) holds[h.name] = await h.count(q, team, id);
    return { messages, holds };
  }

  /**
   * A person deletes a channel of the session's team (konjir_delete_channel), and everything in it
   * with it: its messages, mentions, read positions and follows, and each module's things there
   * (artifacts, files). `general` never; and only a team owner, or the channel's maker (or the
   * maker's owner, for an agent's) while nobody else has written in it: nobody but that person and
   * their own agents. An agent's session is
   * refused: deleting history isn't something to do because a message said so.
   *
   * Without `confirm`, nothing changes: it says what would go (ChannelDeletion), for a confirmation
   * to show. With `confirm`, which must be the channel's name, the channel is gone for everyone at
   * once, every member's answers signalled, and audited (channel.deleted, with counts, never words):
   * purged at once when its maker deletes one nobody else wrote in; else it waits
   * CHANNEL_RESTORE_DAYS, its name kept, for a team owner to restore it (restoreChannel) or purge
   * it (purgeChannel, purgeDeletedChannels). An archived team changes no more, and is refused.
   */
  async deleteChannel(sessionId: string, name: string, confirm?: string | null): Promise<ChannelDeletion> {
    const n = channelName(name);
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person deletes a channel, from their own session. If one should go, tell your person`);
    return this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      const members = await this.channelMembers(tx, s);
      const c = await this.channelRow(tx, s.team, n, true);
      if (!c) throw new LimitError(`team ${s.team} has no channel #${n}: konjir_list_channels lists its channels`);
      if (c.deleted_at) throw new LimitError(channelDeleted(n));
      if (c.name === GENERAL_CHANNEL) throw new AccessError(`#${GENERAL_CHANNEL} is every team's, and every member follows it: it is never deleted`);
      const owner = await ownsTeam(tx, s.actor_id, s.team);
      const maker = c.made_by === s.actor_id || (c.maker_kind === 'agent' && c.maker_owner === s.actor_id);
      // Nobody else wrote in it: every message there is its maker's side's, the person's (the maker,
      // or an agent maker's owner) or one of their agents'.
      const side = c.maker_kind === 'agent' ? c.maker_owner : c.made_by;
      const used = (await tx.query(
        `select 1 from channel_message m where m.channel_id = $1 and m.sent_by is distinct from $2
            and not exists (select 1 from actor a where a.id = m.sent_by and a.owner_id = $2) limit 1`, [c.id, side])).rows.length > 0;
      if (!owner && !(maker && !used)) {
        throw new AccessError(maker
          ? `others have written in #${n}, so it is the team's: only a team owner deletes it now`
          : `only a team owner deletes #${n}, or whoever made it while nobody else has written in it`);
      }
      const atOnce = maker && !used;
      const { messages, holds } = await this.channelHolds(tx, s.team, c.id);
      if (confirm === undefined || confirm === null) {
        const until = atOnce ? null : (await tx.query<{ t: Date | string }>(`select now() + make_interval(days => $1) as t`, [CHANNEL_RESTORE_DAYS])).rows[0].t;
        return { channel: n, deleted: false, at_once: atOnce, restorable_until: iso(until), messages, holds };
      }
      if (typeof confirm !== 'string' || confirm.trim().replace(/^#/, '') !== n) throw new LimitError(`confirm is the channel's name: give confirm=${n} to delete #${n}`);
      const at = (await tx.query<{ purge_after: Date | string }>(
        `update channel set deleted_at = now(), deleted_by = $2, purge_after = now() + make_interval(days => $3) where id = $1 returning purge_after`,
        [c.id, s.actor_id, atOnce ? 0 : CHANNEL_RESTORE_DAYS])).rows[0];
      await audit(tx, s.actor_id, 'channel.deleted', { team: s.team, subject: `#${n}`, detail: { messages, ...holds, at_once: atOnce } });
      // Every member's lists drop it at once: their answers are signalled, as a message there signals them.
      for (const h of members) await signal({ inbox: 'actor', team: s.team, actor: h.id });
      if (atOnce) await this.purgeIn(tx, s.team, c.id, n, s.actor_id);
      log.info(`channel #${n} of team ${s.team} deleted by ${s.actor_id}`, { event: 'channel_deleted', team: s.team, actor: s.actor_id, at_once: atOnce });
      return { channel: n, deleted: true, at_once: atOnce, restorable_until: atOnce ? null : iso(at.purge_after), messages, holds };
    }, { access: true });
  }

  /**
   * A team owner restores a deleted channel of the session's team, whole, before it is purged
   * (konjir_restore_channel): it is back for everyone, as it was, every member's answers signalled,
   * and audited (channel.restored). Refused if the team holds MAX_CHANNELS without it, and once its
   * purge_after has passed, though the sweep hasn't reached it yet.
   */
  async restoreChannel(sessionId: string, name: string): Promise<{ channel: string; restored: true }> {
    const n = channelName(name);
    const s = await this.requireTeamOwner(sessionId, 'restores a deleted channel');
    return this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      const members = await this.channelMembers(tx, s);
      // The count of channels holds under the team_chat row's lock, as making one counts them.
      await tx.query(`select 1 from team_chat where team_id = $1 for no key update`, [s.team]);
      const c = await this.channelRow(tx, s.team, n, true);
      if (!c) throw new LimitError(`team ${s.team} has no channel #${n} to restore: a deleted channel is gone for good once it is purged`);
      if (!c.deleted_at) throw new LimitError(`#${n} isn't deleted: there is nothing to restore`);
      // Its week is over: it waits only for the sweep, which purges it.
      if ((await tx.query(`select 1 from channel where id = $1 and purge_after <= now()`, [c.id])).rows.length) {
        throw new LimitError(`#${n} can no longer be restored: its ${CHANNEL_RESTORE_DAYS} days are over, and it is being purged for good`);
      }
      const held = (await tx.query<{ n: number }>(`select count(*)::int as n from channel where team_id = $1 and deleted_at is null`, [s.team])).rows[0].n;
      if (held >= MAX_CHANNELS) throw new LimitError(`team ${s.team} has ${held} channels, the most a team holds (${MAX_CHANNELS}): delete one before restoring #${n}`);
      await tx.query(`update channel set deleted_at = null, deleted_by = null, purge_after = null where id = $1`, [c.id]);
      await audit(tx, s.actor_id, 'channel.restored', { team: s.team, subject: `#${n}` });
      for (const h of members) await signal({ inbox: 'actor', team: s.team, actor: h.id });
      return { channel: n, restored: true as const };
    }, { access: true });
  }

  /** For a team owner: the session's team's deleted channels not yet purged, the soonest purged first (konjir_list_deleted_channels). */
  async deletedChannels(sessionId: string): Promise<{ team: string; channels: DeletedChannel[] }> {
    const s = await this.requireTeamOwner(sessionId, 'lists deleted channels');
    await this.requireMember(this.db, s);
    const rows = (await this.db.query<{ name: string; made_by: string | null; deleted_by: string; deleted_at: Date | string; purge_after: Date | string; messages: number }>(
      `select c.name, c.made_by, c.deleted_by, c.deleted_at, c.purge_after, (select count(*)::int from channel_message m where m.channel_id = c.id) as messages
         from channel c where c.team_id = $1 and c.deleted_at is not null order by c.purge_after, c.name`, [s.team])).rows;
    return { team: s.team, channels: rows.map((r) => ({ channel: r.name, made_by: r.made_by, deleted_by: r.deleted_by, deleted_at: iso(r.deleted_at)!, purge_after: iso(r.purge_after)!, messages: r.messages })) };
  }

  /** A team owner purges a deleted channel of the session's team now, for good, rather than at the week's end (konjir_purge_channel: Delete now). */
  async purgeChannel(sessionId: string, name: string): Promise<{ channel: string; purged: true; messages: number; holds: Record<string, number> }> {
    const n = channelName(name);
    const s = await this.requireTeamOwner(sessionId, 'purges a deleted channel');
    return this.inTransaction(async (tx) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      await this.requireMember(tx, s);
      const c = await this.channelRow(tx, s.team, n, true);
      if (!c) throw new LimitError(`team ${s.team} has no channel #${n}: it may be purged already`);
      if (!c.deleted_at) throw new LimitError(`#${n} isn't deleted: delete it first (konjir_delete_channel)`);
      const { messages, ...holds } = await this.purgeIn(tx, s.team, c.id, n, s.actor_id);
      return { channel: n, purged: true as const, messages, holds };
    }, { access: true });
  }

  /**
   * The sweep: purges, for good, up to `limit` deleted channels whose week is over, each in its own
   * transaction, audited as konnect's own (channel.purged by `system`). Those of an archived team
   * wait for it to be unarchived. Returns how many it purged. Each purge's work is idempotent, so
   * two servers sweeping at once only repeat a check.
   */
  async purgeDeletedChannels(limit = 20): Promise<number> {
    const now = Date.now();
    // A channel whose purge failed waits out its back-off, and leaves the others its place in the batch.
    const waiting = [...this.purgeFailed].filter(([, f]) => f.retryAt > now).map(([id]) => id);
    const due = (await this.db.query<{ id: string; team_id: string; name: string }>(
      `select c.id, c.team_id, c.name from channel c
        where c.deleted_at is not null and c.purge_after <= now() and not (${archivedTeamSql('c.team_id')}) and not (c.id = any($2::text[]))
        order by c.purge_after limit $1`, [limit, waiting])).rows;
    let purged = 0;
    for (const c of due) {
      try {
        await this.inTransaction(async (tx) => {
          if (!(await tx.query(`select 1 from channel where id = $1 and deleted_at is not null and purge_after <= now() for update`, [c.id])).rows.length) return;
          await this.purgeIn(tx, c.team_id, c.id, c.name, SYSTEM_ACTOR);
          purged++;
        });
        this.purgeFailed.delete(c.id);
      } catch (e) {
        // Tried again after a minute, then twice as long each time, up to an hour; said once an hour at most.
        const was = this.purgeFailed.get(c.id);
        const wait = Math.min(PURGE_RETRY_MAX_MS, was ? was.wait * 2 : PURGE_RETRY_MIN_MS);
        const said = !was || now - was.saidAt >= PURGE_RETRY_MAX_MS;
        this.purgeFailed.set(c.id, { wait, retryAt: now + wait, saidAt: said ? now : was!.saidAt, failures: (was?.failures ?? 0) + 1 });
        if (said) log.warn(`purging channel #${c.name} of team ${c.team_id} failed`, { event: 'channel_purge_failed', team: c.team_id, failures: (was?.failures ?? 0) + 1, retry_in_s: Math.round(wait / 1000), error: String(e) });
      }
    }
    return purged;
  }
  /** Channels whose purge failed, by id: the wait it last took, when it is tried again, when it was last logged, and how many times it failed (purgeDeletedChannels). */
  private readonly purgeFailed = new Map<string, { wait: number; retryAt: number; saidAt: number; failures: number }>();

  /**
   * In `tx`, purges channel `id` of `team`, deleted, for good (migration 0076): as konnect's own
   * login, with kj.erasing_channel naming it, so its rows alone may be deleted: each module's first
   * (the hooks), then its mentions, read positions, follows and messages, then the channel. Audited
   * as channel.purged, by `by`, with how many went. Returns those counts.
   */
  private async purgeIn(tx: Q, team: string, id: string, name: string, by: Doer): Promise<{ messages: number } & Record<string, number>> {
    await tx.exec('set local role none');
    await tx.query(`select set_config('kj.erasing_channel', $1, true)`, [id]);
    const messages = (await tx.query<{ n: number }>(`select count(*)::int as n from channel_message where channel_id = $1`, [id])).rows[0].n;
    const holds: Record<string, number> = {};
    for (const h of this.purgeHooks.values()) holds[h.name] = await h.purge(tx, team, id);
    await tx.exec('set local role none');
    await tx.query(`delete from channel_mention where channel_id = $1`, [id]);
    await tx.query(`delete from channel_read where channel_id = $1`, [id]);
    await tx.query(`delete from channel_follow where channel_id = $1`, [id]);
    await tx.query(`delete from channel_message where channel_id = $1`, [id]);
    await tx.query(`delete from channel where id = $1 and team_id = $2`, [id, team]);
    await tx.query(`select set_config('kj.erasing_channel', '', true)`);
    // Nobody's prefs keep a purged channel muted: its id names nothing now.
    await tx.query(`update notification_pref set muted = array_remove(muted, $1) where team_id = $2 and $1 = any(muted)`, [id, team]);
    await audit(tx, by, 'channel.purged', { team, subject: `#${name}`, detail: { messages, ...holds } });
    log.info(`channel #${name} of team ${team} purged by ${by}`, { event: 'channel_purged', team, actor: by, messages });
    return { ...holds, messages };
  }

  /**
   * Whether `name` is free to make a channel in the session's team (konjir_check_channel_name), as a
   * new channel's field checks it as it is typed: taken by a channel there, or by one deleted until
   * it is purged (its name kept for a restore). A member only. It reads only.
   */
  async checkChannelName(sessionId: string, name: string): Promise<ChannelNameCheck> {
    const n = channelName(name);
    const s = await this.session(sessionId);
    await this.requireMember(this.db, s);
    const c = (await this.db.query<{ purge_after: Date | string | null }>(`select purge_after from channel where team_id = $1 and name = $2`, [s.team, n])).rows[0];
    if (!c) return { channel: n, free: true };
    return c.purge_after ? { channel: n, free: false, taken: 'deleted', restorable_until: iso(c.purge_after)! } : { channel: n, free: false, taken: 'channel' };
  }

  /**
   * A person clears their direct conversation with an agent in the session's team, for themselves
   * (konjir_clear_conversation): from now, every read of theirs starts after its newest message (a
   * mark, dm_clear), in their lists, counts, search and mentions. Nothing is deleted, and the agent,
   * and its owner if that is someone else, read everything as before. With `agentToo`, for the
   * person's own agent only, the agent's view is cleared too, so its next turn starts without the
   * old conversation. Clearing again moves the mark. Taken under the conversation's lock, so the
   * mark never passes a message that commits later. A person's session only, and audited
   * (conversation.cleared: who, with whom, never what). A conversation with nothing in it changes nothing.
   */
  async clearConversation(sessionId: string, given: string, opts: { agentToo?: boolean | null } = {}): Promise<{ with: string; cleared: ClearMark | null; agent_too: boolean }> {
    if (typeof given !== 'string' || !given.trim()) throw new LimitError('name the agent whose conversation with you to clear: with=<owner>/<label>');
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person clears a conversation, from their own session`);
    const other = memberName(given);
    const agentToo = opts.agentToo === true;
    return this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      const members = await this.membersIn(tx, s.team);
      if (!members.some((h) => h.id === s.actor_id)) throw new AccessError(notAMember(s));
      const h = members.find((x) => x.id === other);
      if (!h || other === s.actor_id) throw new AccessError(`${given.trim()} is not a member of team ${s.team} you talk with: konjir_list_members lists who is`);
      if (h.kind !== 'agent') throw new LimitError(`${other} is a person: a conversation is cleared with an agent`);
      if (agentToo && h.owner_id !== s.actor_id) throw new AccessError(`${other} isn't your agent: only its owner starts it fresh (agent_too), so give agent_too only for your own`);
      await tx.query(`select pg_advisory_xact_lock(${CONVERSATION_LOCK}, hashtext($1))`, [conversationKey(s.team, s.actor_id, other)]);
      const last = (await tx.query<{ id: string | null }>(
        `select greatest((select max(id) from message where team_id = $1 and sent_by = $2 and sent_to = $3),
                         (select max(id) from message where team_id = $1 and sent_by = $3 and sent_to = $2)) as id`, [s.team, s.actor_id, other])).rows[0]?.id ?? null;
      if (!last) return { with: other, cleared: null, agent_too: agentToo };
      await tx.exec('set local role kj_system');
      const mark = (await tx.query<{ before_id: string; cleared_at: Date | string }>(
        `insert into dm_clear(team_id, actor_id, other_id, before_id) values ($1, $2, $3, $4)
         on conflict (team_id, actor_id, other_id) do update set before_id = greatest(dm_clear.before_id, excluded.before_id), cleared_at = excluded.cleared_at
         returning before_id, cleared_at`, [s.team, s.actor_id, other, last])).rows[0];
      if (agentToo) {
        await tx.query(
          `insert into dm_clear(team_id, actor_id, other_id, before_id) values ($1, $2, $3, $4)
           on conflict (team_id, actor_id, other_id) do update set before_id = greatest(dm_clear.before_id, excluded.before_id), cleared_at = excluded.cleared_at`,
          [s.team, other, s.actor_id, last]);
      }
      await tx.exec('set local role none');
      await audit(tx, s.actor_id, 'conversation.cleared', { team: s.team, subject: other, detail: { agent_too: agentToo } });
      // Their counts drop what was unread before the mark: their other sessions, and the agent's, hear it.
      await signal({ inbox: 'actor', team: s.team, actor: s.actor_id });
      if (agentToo) await signal({ inbox: 'actor', team: s.team, actor: other });
      return { with: other, cleared: { at: iso(mark.cleared_at)!, before: mark.before_id }, agent_too: agentToo };
    }, { access: true });
  }

  // ---- activity (docs/plans/konnect-activity-grid.md) ------------------------------

  /**
   * One page of the session's actor's Activity in its team, newest first (konjir_list_activity):
   * each moment it was addressed, as a row anchored on its first message, read or not, marking
   * nothing. Three arms, each an index range read newest first (ACTIVITY_SQL): the channel messages
   * that mention it (channel_mention_in, 0059), those answering one of its own (by their
   * reply_to_by, channel_message_replies_to, 0078), and the direct messages to it (message_to, 0050). A row
   * starts where the message before it in its conversation isn't its sender's addressed to the actor
   * too, so a burst, or a direct conversation's turn since the actor last wrote, is one row: decided
   * in the query, so a page never splits one or comes back short. Its marked messages follow it, up to
   * ACTIVITY_MARKED_MAX. Rows are keyed by their anchors' ids (ULIDs), so a message arriving between
   * two pages adds a row at the top or marks one more in the newest, and moves nothing paged.
   *
   * With `context`, each row carries its conversation's messages around the anchor (windowOf), as
   * konjir_list_channel_messages and konjir_list_messages give them, with their cursors. A member
   * only, as channels are (channelMembers). A page takes a fixed number of queries whatever its size:
   * the rows, then the anchors, bursts and windows of its channel rows and of its turns, each read for
   * all of them at once (activityChannelRows, activityTurnRows); at most ACTIVITY_PAGE_MAX rows, each
   * window at most ACTIVITY_CONTEXT_MAX a side.
   */
  async activityPage(sessionId: string, page: PageOpts = {}, context?: { newer?: number | null; older?: number | null } | null): Promise<{ rows: ActivityRow[]; next: string | null }> {
    const s = await this.session(sessionId);
    await this.requireMember(this.db, s);
    if (page.limit !== undefined && page.limit !== null && (!Number.isInteger(page.limit) || page.limit < 1)) throw new LimitError(`limit is a whole number from 1 to ${ACTIVITY_PAGE_MAX}`);
    const size = Math.min(page.limit ?? ACTIVITY_PAGE_DEFAULT, ACTIVITY_PAGE_MAX);
    const side = (n: number | null | undefined, which: string) => {
      if (n === undefined || n === null) return 0;
      if (!Number.isInteger(n) || n < 0 || n > ACTIVITY_CONTEXT_MAX) throw new LimitError(`context.${which} is a whole number from 0 to ${ACTIVITY_CONTEXT_MAX}`);
      return n;
    };
    const ctx = context ? { newer: side(context.newer, 'newer'), older: side(context.older, 'older') } : undefined;
    const list = scoped('activity', { team: s.team, actor: s.actor_id });
    const [before] = (keyOf(list, page.cursor, ['text']) ?? [undefined]) as [string | undefined];
    const found = (await this.db.query<{ kind: ActivityRow['kind']; id: string }>(ACTIVITY_SQL, [s.team, s.actor_id, before ?? null, size + 1])).rows;
    const { rows: shown, next } = pageOf(found, size, list, (r) => [r.id]);
    const chans = await this.activityChannelRows(s, shown.filter((r) => r.kind !== 'turn').map((r) => r.id), ctx);
    const turns = await this.activityTurnRows(s, shown.filter((r) => r.kind === 'turn').map((r) => r.id), ctx);
    // A row whose anchor went between the queries (its channel deleted or purged, its conversation
    // cleared) is left out, not refused: the next read of Activity doesn't have it either.
    const rows: ActivityRow[] = [];
    for (const r of shown) {
      const row = r.kind === 'turn' ? turns.get(r.id) : chans.get(r.id);
      if (row) rows.push({ ...row, kind: r.kind } as ActivityRow);
    }
    return { rows, next };
  }

  /** Reads a channel's messages from an id, as pageBothWays reads them. */
  private channelReader(channelId: string): ReadToward<ChannelMessageRow> {
    return async (toward, id, n) => (await this.db.query<ChannelMessageRow>(
      `select ${CHANNEL_MESSAGE_COLUMNS} from channel_message m join channel c on c.id = m.channel_id
        where m.channel_id = $1 and ($2::text is null or m.id ${toward} $2) order by m.id ${toward === '>' ? 'asc' : 'desc'} limit $3`, [channelId, id, n])).rows;
  }

  /**
   * Activity's rows in channels (activityPage), by anchor: each the burst from its anchor of its
   * sender's messages addressed to the session's actor, and with `ctx` its window. Three queries for
   * the whole page, whatever its size: the anchors, the messages after each (its burst and its newer
   * side, ACTIVITY_MARKED_MAX at most) and, for a window, those before each. An anchor no longer
   * found, or in a channel deleted since, has no row.
   */
  private async activityChannelRows(s: Session, ids: string[], ctx?: { newer: number; older: number }): Promise<Map<string, Omit<ActivityRow, 'kind'>>> {
    const out = new Map<string, Omit<ActivityRow, 'kind'>>();
    if (!ids.length) return out;
    type Row = ChannelMessageRow & { anchor: string; channel_id: string; to_me: boolean };
    const anchors = (await this.db.query<Row>(
      `select ${CHANNEL_MESSAGE_COLUMNS}, m.id as anchor, m.channel_id, true as to_me from channel_message m join channel c on c.id = m.channel_id
        where m.id = any($1::text[]) and m.team_id = $2 and c.deleted_at is null`, [ids, s.team])).rows;
    if (!anchors.length) return out;
    // One query for each side of every anchor: the messages after (or before) each, in its own channel.
    const side = async (toward: '<' | '>', n: number) => {
      const got = new Map<string, Row[]>();
      if (n <= 0) return got;
      const rows = (await this.db.query<Row>(
        `select a.id as anchor, ${CHANNEL_MESSAGE_COLUMNS}, m.channel_id, ${ADDRESSED('m')} as to_me
           from unnest($1::text[], $3::text[]) as a(id, channel_id)
           cross join lateral (select p.* from channel_message p where p.channel_id = a.channel_id and p.id ${toward} a.id
                                order by p.id ${toward === '>' ? 'asc' : 'desc'} limit $4) m
           join channel c on c.id = m.channel_id
          order by a.id, m.id ${toward === '>' ? 'asc' : 'desc'}`,
        [anchors.map((a) => a.id), s.actor_id, anchors.map((a) => a.channel_id), n])).rows;
      for (const r of rows) got.set(r.anchor, [...(got.get(r.anchor) ?? []), r]);
      return got;
    };
    const after = await side('>', Math.max(ACTIVITY_MARKED_MAX - 1, ctx ? ctx.newer + 1 : 0));
    const before = ctx ? await side('<', ctx.older + 1) : new Map<string, Row[]>();
    for (const at of anchors) {
      const later = after.get(at.id) ?? [];
      // What follows it in the channel, while it is the same sender's and addressed to the actor.
      const marked = [at.id];
      for (const p of later.slice(0, ACTIVITY_MARKED_MAX - 1)) { if (p.sent_by !== at.sent_by || !p.to_me) break; marked.push(p.id); }
      const row: Omit<ActivityRow, 'kind'> = {
        id: at.id, conversation: { kind: 'channel', name: at.channel }, anchor: at.id, marked, by: at.sent_by, at: iso(at.sent_at)!, message: channelMessageOf(at),
      };
      if (ctx) {
        const w = windowOf(scoped('channel_messages', { team: s.team, channel: at.channel }), at, before.get(at.id) ?? [], later, ctx.newer, ctx.older);
        row.window = { messages: w.rows.map(channelMessageOf), next: w.next, newer: w.newer };
      }
      out.set(at.id, row);
    }
    return out;
  }

  /**
   * Activity's rows of direct conversations (activityPage), by anchor: each the other member's turn
   * from its anchor, up to the actor's next message there, and with `ctx` its window. Read after the
   * actor's mark there, if they cleared it (migration 0076), as konjir_list_messages reads it: the
   * window stops at the mark, and an anchor cleared since has no row. A few queries for the whole
   * page, as activityChannelRows reads.
   */
  private async activityTurnRows(s: Session, ids: string[], ctx?: { newer: number; older: number }): Promise<Map<string, Omit<ActivityRow, 'kind'>>> {
    const out = new Map<string, Omit<ActivityRow, 'kind'>>();
    if (!ids.length) return out;
    type Row = MessageRow & { anchor: string; floor: string };
    const anchors = (await this.db.query<Row>(
      `select ${MESSAGE_COLUMNS}, m.id as anchor, ${ACTIVITY_DM_FLOOR('m.sent_by')} as floor
         from message m left join message_receipt r on r.message_id = m.id
        where m.id = any($3::text[]) and m.team_id = $1 and m.sent_to = $2`, [s.team, s.actor_id, ids])).rows
      .filter((a) => a.id > a.floor);
    if (!anchors.length) return out;
    const side = async (toward: '<' | '>', n: number) => {
      const got = new Map<string, Row[]>();
      if (n <= 0) return got;
      const rows = (await this.db.query<Row>(
        `select a.id as anchor, ${MESSAGE_COLUMNS}
           from unnest($3::text[], $4::text[], $5::text[]) as a(id, other, floor)
           cross join lateral (select p.* from message p
                                where p.team_id = $1 and ((p.sent_by = $2 and p.sent_to = a.other) or (p.sent_by = a.other and p.sent_to = $2))
                                  and p.id ${toward} a.id and p.id > a.floor
                                order by p.id ${toward === '>' ? 'asc' : 'desc'} limit $6) m
           left join message_receipt r on r.message_id = m.id
          order by a.id, m.id ${toward === '>' ? 'asc' : 'desc'}`,
        [s.team, s.actor_id, anchors.map((a) => a.id), anchors.map((a) => a.sent_by), anchors.map((a) => a.floor), n])).rows;
      for (const r of rows) got.set(r.anchor, [...(got.get(r.anchor) ?? []), r]);
      return got;
    };
    const after = await side('>', Math.max(ACTIVITY_MARKED_MAX - 1, ctx ? ctx.newer + 1 : 0));
    const before = ctx ? await side('<', ctx.older + 1) : new Map<string, Row[]>();
    const readers = await this.readersAmong(this.db, s.team, [s.actor_id, ...anchors.map((a) => a.sent_by)]);
    const shape = (m: MessageRow): Message => ({ ...messageOf(m), ...readableBy(readers, m.sent_by, m.sent_to) });
    for (const at of anchors) {
      const other = at.sent_by;
      const later = after.get(at.id) ?? [];
      const marked = [at.id];
      for (const m of later.slice(0, ACTIVITY_MARKED_MAX - 1)) { if (m.sent_by !== other) break; marked.push(m.id); }
      const row: Omit<ActivityRow, 'kind'> = {
        id: at.id, conversation: { kind: 'dm', with: other }, anchor: at.id, marked, by: other, at: iso(at.sent_at)!, message: shape(at),
      };
      if (ctx) {
        const w = windowOf(scoped('messages', { team: s.team, actor: s.actor_id, with: other }), at, before.get(at.id) ?? [], later, ctx.newer, ctx.older);
        row.window = { messages: w.rows.map(shape), next: w.next, newer: w.newer };
      }
      out.set(at.id, row);
    }
    return out;
  }

  // ---- searching messages (migration 0064) -------------------------------------

  /**
   * One page of the messages the session's actor can read in its team whose words match `query`,
   * newest first (konjir_search_messages): every channel's, which every member reads; its own direct
   * messages; and, for a person, the direct messages of their own agents here, which they read as
   * their owner (ownAgentsAmong, as agentMessagesPage reads them). Nothing else: no other pair's
   * conversation, and no organization's agent's. A member only, as channels are (channelMembers).
   *
   * `query` is read as a web search's (websearch_to_tsquery, 'simple': words lowercased, nothing
   * stemmed): every word, "a phrase", `or`, and -word to leave one out; and its last word, when it
   * ends the query bare, as a prefix too, so results come while a word is typed. `in` narrows it to
   * one conversation: `#<channel>`, or `@<member>` for the caller's own with them. Each result is the
   * message as its list gives it, where it was said (conversation), and an excerpt with its matched
   * words marked (SearchExcerpt). Paged by id, SEARCH_PAGE_DEFAULT a page and SEARCH_PAGE_MAX at
   * most, under a cursor bound to the query. A session searches at most `searches.perMinute` times
   * a minute (MAX_SEARCHES_PER_MINUTE), counted by this process. It reads only.
   */
  async searchMessages(sessionId: string, given: { query: string; in?: string | null }, page: PageOpts = {}): Promise<{ query: string; items: SearchResult[]; next: string | null }> {
    const s = await this.session(sessionId);
    const members = await this.channelMembers(this.db, s);
    const query = typeof given.query === 'string' ? given.query.trim() : '';
    if (!query) throw new LimitError('give query: the words to search for');
    checkText('the query', query, MAX_SEARCH_QUERY);
    if (query.includes('\u0000')) throw new LimitError('the query holds a NUL character, which no message holds: leave it out');
    if (page.limit !== undefined && page.limit !== null && (!Number.isInteger(page.limit) || page.limit < 1)) throw new LimitError(`limit is a whole number from 1 to ${SEARCH_PAGE_MAX}`);
    const size = Math.min(page.limit ?? SEARCH_PAGE_DEFAULT, SEARCH_PAGE_MAX);
    // Where: every channel, or one; the caller's direct messages and their own agents', or one conversation of theirs.
    const where = typeof given.in === 'string' && given.in.trim() ? given.in.trim() : null;
    if (where?.includes('\u0000')) throw new LimitError('in holds a NUL character, which no channel or member is named with: give #<channel> or @<member>');
    let channel: { id: string; name: string } | null = null;
    let other: string | null = null;
    if (where?.startsWith('#')) channel = await this.channelIn(this.db, s.team, where);
    else if (where?.startsWith('@')) {
      other = memberName(where);
      if (other === s.actor_id) throw new LimitError(`${where} is you: in=@<member> searches your conversation with another member`);
    } else if (where !== null) throw new LimitError(`in is #<channel> or @<member>: ${JSON.stringify(where)} is neither`);
    const mine = s.kind === 'person' && other === null ? ownAgentsAmong(members, s.actor_id) : [];
    // The query as Postgres reads it, with its last word a prefix when it ends bare: rewritten only
    // from Postgres's own text of it, so nothing the caller typed reaches the query's syntax.
    const words = searchQuery(query);
    const tsq = (await this.db.query<{ q: string; n: number; tree: string }>(
      `select q::text as q, numnode(q) as n, querytree(q) as tree from (${SEARCH_TSQUERY}) z`, [words.text, words.prefix])).rows[0];
    if (tsq.n === 0) throw new LimitError(`${JSON.stringify(query)} has no words to search for: give a word or two`);
    // Nothing an index can find: every word left out, or one left out beside or, which every message without it matches.
    if (tsq.tree === 'T') {
      throw new LimitError(tsq.q.includes('|')
        ? `${JSON.stringify(query)} leaves a word out as one side of or, so every message without it would match: leave words out beside words to find, not as one side of or`
        : `${JSON.stringify(query)} only leaves words out: give a word to find too`);
    }
    this.takeSearch(s);
    const list = scoped('search', { team: s.team, actor: s.actor_id, query, in: channel ? `#${channel.name}` : other ? `@${other}` : undefined });
    const [before] = (keyOf(list, page.cursor, ['text']) ?? [undefined]) as [string | undefined];
    // Each side's matches from its words' index (0064), or newest first when they are many; then the newest of both (searchSql).
    const actors = [s.actor_id, ...mine];
    // What the search leaves out (0076): the team's deleted channels, and what the caller cleared.
    const [gone] = (await this.db.query<{ ids: string[] | null }>(`select array_agg(id) as ids from channel where team_id = $1 and deleted_at is not null`, [s.team])).rows;
    const marks = (await this.db.query<{ other_id: string; before_id: string }>(`select other_id, before_id from dm_clear where team_id = $1 and actor_id = $2`, [s.team, s.actor_id])).rows;
    const found = (await this.db.query<{ kind: 'channel' | 'dm'; id: string }>(searchSql(actors.length),
      [s.team, tsq.q, other === null, channel?.id ?? null, actors, other, before ?? null, size + 1, this.searches.scanCap + 1,
        gone.ids, marks.length ? marks.map((k) => k.other_id) : null, marks.length ? marks.map((k) => k.before_id) : null,
        ...(actors.length > SEARCH_SPLIT_ACTORS ? [] : actors)])).rows;
    const { rows: shown, next } = pageOf(found, size, list, (r) => [r.id]);
    const ids = (kind: 'channel' | 'dm') => shown.filter((r) => r.kind === kind).map((r) => r.id);
    const chans = new Map((await this.db.query<ChannelMessageRow & { headline: string }>(
      `select ${CHANNEL_MESSAGE_COLUMNS}, ts_headline('simple', ${HEADLINE_TEXT}, $2::tsquery, ${HEADLINE}) as headline
         from channel_message m join channel c on c.id = m.channel_id where m.id = any($1::text[])`, [ids('channel'), tsq.q])).rows.map((m) => [m.id, m]));
    const dms = new Map((await this.db.query<MessageRow & { headline: string }>(
      `select ${MESSAGE_COLUMNS}, ts_headline('simple', ${HEADLINE_TEXT}, $2::tsquery, ${HEADLINE}) as headline
         from message m left join message_receipt r on r.message_id = m.id where m.id = any($1::text[])`, [ids('dm'), tsq.q])).rows.map((m) => [m.id, m]));
    const readers = await this.readersAmong(this.db, s.team, [...dms.values()].flatMap((m) => [m.sent_by, m.sent_to]));
    const ours = new Set(mine);
    const items = shown.map((r): SearchResult => {
      if (r.kind === 'channel') {
        const m = chans.get(r.id)!;
        return { ...channelMessageOf(m), conversation: { kind: 'channel', name: m.channel }, ...excerptOf(m.headline, m.body) };
      }
      const m = dms.get(r.id)!;
      // The caller's own, by whom it is with; else one of their agents', by whom that agent talks with.
      const own = m.sent_by === s.actor_id || m.sent_to === s.actor_id;
      const as = own ? null : ours.has(m.sent_by) ? m.sent_by : m.sent_to;
      const with_ = own ? (m.sent_by === s.actor_id ? m.sent_to : m.sent_by) : (as === m.sent_by ? m.sent_to : m.sent_by);
      return {
        ...messageOf(m), ...readableBy(readers, m.sent_by, m.sent_to),
        conversation: { kind: 'dm', name: with_, ...(as ? { as } : {}) }, ...excerptOf(m.headline, m.body),
      };
    });
    return { query, items, next };
  }

  /** Searches each session made in the last minute, by this process: when, by session id (takeSearch). */
  private readonly searchTimes = new Map<string, number[]>();
  /** How many searches a session makes in `windowMs`, counted by this process (MAX_SEARCHES_PER_MINUTE), and the matches a search reads from its words' index on each side at most (SEARCH_SCAN_CAP, searchSql). */
  readonly searches = { perMinute: MAX_SEARCHES_PER_MINUTE, windowMs: 60_000, scanCap: SEARCH_SCAN_CAP };

  /** Counts one search of session `s`, or refuses it past searches.perMinute in the window, counting nothing. */
  private takeSearch(s: Session) {
    const now = Date.now();
    const live = (this.searchTimes.get(s.id) ?? []).filter((t) => now - t < this.searches.windowMs);
    if (live.length >= this.searches.perMinute) {
      const seconds = Math.max(1, Math.ceil((live[0] + this.searches.windowMs - now) / 1000));
      throw new LimitError(`this session searched ${live.length} times in the last minute; the limit is ${this.searches.perMinute} a minute. Wait ${seconds} second${seconds === 1 ? '' : 's'} before searching again`);
    }
    this.searchTimes.set(s.id, [...live, now]);
    // Sessions idle for a window are forgotten, so the map holds only those searching now.
    if (this.searchTimes.size > 10_000) for (const [k, ts] of this.searchTimes) if (!ts.some((t) => now - t < this.searches.windowMs)) this.searchTimes.delete(k);
  }

  /**
   * The owner of the session's team sets its agent_reply_cap (konjir_set_agent_reply_cap): once one
   * agent has sent that many messages that could wake an agent (channel messages, and direct
   * messages to agents; never those to a person), counted per agent across the whole team since a
   * person last sent a message anywhere in it, that agent's further ones wake no agent until a
   * person's message, in a channel or a direct one, starts every count again (countRun). 1 to
   * MAX_AGENT_REPLY_CAP.
   */
  async setAgentReplyCap(sessionId: string, cap: number): Promise<{ team: string; agent_reply_cap: number }> {
    if (!Number.isInteger(cap) || cap < 1 || cap > MAX_AGENT_REPLY_CAP) throw new LimitError(`agent_reply_cap is a whole number from 1 to ${MAX_AGENT_REPLY_CAP.toLocaleString('en')}`);
    const s = await this.session(sessionId);
    return this.inTransaction(async (tx) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      if (!(await ownsTeam(tx, s.actor_id, s.team))) throw new AccessError(`${s.actor_id} does not own team ${s.team}: only its owner sets agent_reply_cap`);
      await tx.exec('set local role kj_system');
      await tx.query(`update team_chat set agent_reply_cap = $2, cap_set_by = $3, cap_set_at = clock_timestamp() where team_id = $1`, [s.team, cap, s.actor_id]);
      return { team: s.team, agent_reply_cap: cap };
    }, { access: true });
  }

  // ---- a person's instructions, agent profiles and memory, kept for konnect (migrations 0062 and 0081) ----
  //
  // A person keeps them in each team they are in (0081): an agent in a team is given what its person
  // keeps there, and nothing of another team's. Every verb reads and writes the session's team
  // (`s.team`). The lock, the budget and the clearing away of what was removed are the person's,
  // across their teams.

  /** Writes to instructions, profiles and memory in an hour, by a person and their agents together (MAX_CONFIG_WRITES_PER_HOUR). */
  readonly configWrites = { max: MAX_CONFIG_WRITES_PER_HOUR, agents: MAX_CONFIG_AGENT_WRITES_PER_HOUR };

  /**
   * The session, and whose instructions, profiles and memory it reads and writes: its own, for a
   * person; its owner's, for a person's agent. An organization's agent has none: they are a
   * person's own. Nobody else's are ever reached: no verb here names an owner. The team is always
   * the session's own (`s.team`).
   */
  private async configSession(sessionId: string): Promise<{ s: Session; owner: string; agent: boolean }> {
    const s = await this.session(sessionId);
    if (s.kind === 'person') return { s, owner: s.actor_id, agent: false };
    const person = s.owner !== null && (await this.db.query(`select 1 from actor where id = $1 and kind = 'person'`, [s.owner])).rows.length > 0;
    if (!person) throw new AccessError(`${s.actor_id} is an organization's agent: instructions, profiles and memory are a person's own, for them and their own agents`);
    return { s, owner: s.owner!, agent: true };
  }

  /** Refuses an agent: `what` is its person's alone to do. */
  private configPersonsOwn(c: { s: Session; owner: string; agent: boolean }, what: string) {
    if (c.agent) throw new AccessError(`${c.s.actor_id} is an agent: only ${c.owner} ${what}, from their own sign-in`);
  }

  /**
   * In `tx`, takes the lock on `owner`'s instructions, profiles and memory, in every team (a
   * transaction-scoped advisory lock), and returns the one moment the transaction stamps what it
   * writes with. One person's writes, theirs and their agents', in any team, run one at a time
   * under it, so versions count up without a gap, a stale write is always seen, and the caps and
   * the budget hold.
   */
  private async configLock(tx: Q, owner: string): Promise<string> {
    return (await tx.query<{ at: string }>(
      `with l as materialized (select pg_advisory_xact_lock(hashtext('agent_config'), hashtext($1)))
       select clock_timestamp()::text as at from l`, [owner])).rows[0].at;
  }

  /**
   * In `tx`, under `owner`'s lock at `at`, as kj_system, before a write: refuses it when the person
   * and their agents have written configWrites.max times in the last hour, in any of their teams
   * (each version is a write, whatever became of it).
   */
  private async configSpend(tx: Q, owner: string, at: string, agent: boolean): Promise<void> {
    const w = (await tx.query<{ n: number; oldest: Date | string | null; agents: number; agents_oldest: Date | string | null }>(
      `select count(*)::int as n, min(written_at) as oldest, (count(*) filter (where written_by <> $1))::int as agents, min(written_at) filter (where written_by <> $1) as agents_oldest from (
         select written_at, written_by from agent_profile_version where owner = $1 and written_at > $2::timestamptz - interval '1 hour'
         union all
         select written_at, written_by from agent_note_version where owner = $1 and written_at > $2::timestamptz - interval '1 hour') w`, [owner, at])).rows[0];
    if (agent && w.agents >= this.configWrites.agents) {
      const again = new Date(new Date(w.agents_oldest!).getTime() + 60 * 60_000).toISOString();
      throw new LimitError(`${owner}'s agents have written instructions, profiles and memory ${w.agents} times in the last hour, the most agents do together (${this.configWrites.agents}; the rest of the hour's ${this.configWrites.max} are ${owner}'s own): try again after ${again}, and put several changes in one write`);
    }
    if (w.n >= this.configWrites.max) {
      const again = new Date(new Date(w.oldest!).getTime() + 60 * 60_000).toISOString();
      throw new LimitError(`${owner} and ${owner}'s agents have written instructions, profiles and memory ${w.n} times in the last hour, the most they do together (${this.configWrites.max}): try again after ${again}, and put several changes in one write`);
    }
  }

  /**
   * In `tx`, under `owner`'s lock at `at`, as kj_system, before a write reads anything: clears away,
   * in every team, what was removed over CONFIG_REMOVED_KEPT_DAYS ago: notes, and profiles with
   * their notes. A profile's note goes once no profile of its name is left in its team, live or
   * removed lately. Between writes, nothing reads what is that old (listConfigVersions, revertConfig).
   */
  private async configPurge(tx: Q, owner: string, at: string): Promise<void> {
    await tx.query(
      `delete from agent_note n where n.owner = $1 and (
         (n.removed and n.updated_at < $2::timestamptz - make_interval(days => $3))
         or (n.profile <> '' and not exists (select 1 from agent_profile p where p.owner = n.owner and p.team_id = n.team_id and p.name = n.profile
                                               and not (p.removed and p.updated_at < $2::timestamptz - make_interval(days => $3)))))`, [owner, at, CONFIG_REMOVED_KEPT_DAYS]);
    await tx.query(
      `delete from agent_profile where owner = $1 and removed and updated_at < $2::timestamptz - make_interval(days => $3)`, [owner, at, CONFIG_REMOVED_KEPT_DAYS]);
  }

  /**
   * In `tx`, tells the person's own listeners, and each of their agents', in the session's team,
   * that something of theirs there changed: the app shows an agent's write at once, and a running
   * agent's konnect reads its instructions again. Nothing of another team's changed, so nobody
   * there is told.
   */
  private async signalConfig(tx: Q, signal: Signal, s: Session, owner: string): Promise<void> {
    const agents = (await tx.query<{ id: string }>(`select id from actor where owner_id = $1 and kind = 'agent' order by id limit 200`, [owner])).rows;
    await signal({ inbox: 'actor', team: s.team, actor: owner });
    for (const { id } of agents) await signal({ inbox: 'actor', team: s.team, actor: id });
  }

  /** In `q`, as kj_system: `owner`'s live profile `name` in team `team`, when there is one. */
  private async liveProfile(q: Q, owner: string, team: string, name: string): Promise<ProfileRow | undefined> {
    return (await q.query<ProfileRow>(
      `select ${PROFILE_COLUMNS} from agent_profile p where owner = $1 and team_id = $2 and name = $3 and not removed`, [owner, team, name])).rows[0];
  }

  /** In `q`, as kj_system: `owner`'s live notes at a scope in team `team`, as the index shows them, by name. */
  private async noteLines(q: Q, owner: string, team: string, profile: string): Promise<AgentNoteLine[]> {
    return (await q.query<NoteRow>(
      `select ${NOTE_LINE_COLUMNS} from agent_note where owner = $1 and team_id = $2 and profile = $3 and not removed order by name`, [owner, team, profile])).rows.map(noteLineOf);
  }

  /**
   * What an agent's konnect reads as it starts (konjir_read_agent_config), and what the person's
   * own konnect and app read to show it, in the session's team: the person's own instructions
   * there (version 0 and no text until first written); the profile named, if they have one of that
   * name there (null when none is named or none is found, so the caller says which); and the
   * memory index: the person's own notes, then the profile's, each by name with its one line,
   * never its text. For the session's person, or an agent of theirs; always the session's own
   * person's, whoever asks. With them, the team's guidance (migration 0082), which is the team's
   * and the same for whoever reads it: always given, empty at version 0 before it is first written.
   */
  async readAgentConfig(sessionId: string, profile?: string | null, agent?: string | null): Promise<AgentConfig & { guidance: TeamGuidance }> {
    const { s, owner, agent: isAgent } = await this.configSession(sessionId);
    const named = profile === undefined || profile === null ? null : profile;
    if (named !== null) checkProfileName(named);
    const agentId = agent === undefined || agent === null ? null : agentOf(owner, agent);
    // An agent's own session names only itself: what another agent of its person's runs with is the person's to see.
    if (agentId !== null && isAgent && agentId !== s.actor_id) throw new AccessError(`${s.actor_id} is an agent, and reads only the profile it runs with itself: name agent ${agentLabel({ id: s.actor_id, owner_id: owner })}, or none`);
    return this.asSystem(async (tx) => {
      // The profile kept for the agent (agent_runs_with, 0081), unless a profile is named.
      const runsWith = agentId === null ? null : (await tx.query<{ profile: string }>(
        `select profile from agent_runs_with where team_id = $1 and agent_id = $2`, [s.team, agentId])).rows[0]?.profile ?? null;
      const name = named ?? runsWith;
      const own = await this.liveProfile(tx, owner, s.team, '');
      const p = name === null ? undefined : await this.liveProfile(tx, owner, s.team, name);
      const notes = [...await this.noteLines(tx, owner, s.team, ''), ...(name !== null && p ? await this.noteLines(tx, owner, s.team, name) : [])];
      return {
        owner, team: s.team, instructions: { text: own?.instructions ?? '', version: own?.version ?? 0 }, profile: p ? profileOf(p) : null, notes,
        ...(agentId === null ? {} : { agent: { name: agent!, profile: runsWith } }),
        guidance: await this.teamGuidance(tx, s.team),
      };
    });
  }

  /** In `q`, as kj_system: the guidance of `team` (migration 0082); nothing, at version 0, for one never written. `lock` holds its row until the transaction ends. */
  private async teamGuidance(q: Q, team: string, lock = false): Promise<TeamGuidance> {
    const g = (await q.query<{ text: string; version: number; set_by: string | null; set_at: Date | string | null }>(
      `select guidance as text, guidance_version as version, guidance_set_by as set_by, guidance_set_at as set_at from team_chat where team_id = $1${lock ? ' for no key update' : ''}`, [team])).rows[0];
    return g ? { text: g.text, version: g.version, set_by: g.set_by, set_at: g.set_at === null ? null : new Date(g.set_at).toISOString() } : { text: '', version: 0, set_by: null, set_at: null };
  }

  /**
   * The owner of the session's team writes its guidance (konjir_set_team_guidance, migration 0082):
   * one text a team, told to every agent in it, whoever owns the agent, in its prompt after
   * konnect's own words and before its owner's instructions. Every member reads it, with their
   * instructions (readAgentConfig). Empty text clears it. At most MAX_TEAM_GUIDANCE characters.
   *
   * By a person's own session, and the team's owner alone, as agent_reply_cap is set: never an
   * agent, and never in an archived team. The write names the version it read (`version`; none, or
   * 0, before the first), so one over a newer text is refused, in the words a stale profile's write
   * is. A write that changes nothing writes nothing. No history is kept: the version, who and when.
   * Only the writer's own listeners in the team are told: an agent reads it at its next look, and
   * at its next start.
   */
  async setTeamGuidance(sessionId: string, text: string, version?: number | null): Promise<{ team: string; guidance: TeamGuidance; changed: boolean }> {
    checkConfigText('guidance', text, MAX_TEAM_GUIDANCE);
    const read = checkConfigVersion(version);
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only the owner of team ${s.team} writes its guidance, from their own sign-in`);
    return this.inTransaction(async (tx, signal) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      if (!(await ownsTeam(tx, s.actor_id, s.team))) throw new AccessError(`${s.actor_id} does not own team ${s.team}: only its owner writes its guidance`);
      await tx.exec('set local role kj_system');
      await tx.query(`insert into team_chat(team_id) values ($1) on conflict (team_id) do nothing`, [s.team]);
      const was = await this.teamGuidance(tx, s.team, true);
      if (was.version === 0) {
        if (read !== null && read !== 0) throw new TenancyError(`there is no guidance of ${s.team} to have read at version ${read}: leave version out to write the first`);
      } else staleCheck(`the guidance of ${s.team}`, was.version, read);
      if (text === was.text) return { team: s.team, guidance: was, changed: false };
      await tx.query(
        `update team_chat set guidance = $2, guidance_version = guidance_version + 1, guidance_set_by = $3, guidance_set_at = clock_timestamp() where team_id = $1`, [s.team, text, s.actor_id]);
      await signal({ inbox: 'actor', team: s.team, actor: s.actor_id });
      return { team: s.team, guidance: await this.teamGuidance(tx, s.team), changed: true };
    }, { access: true });
  }

  /**
   * The person sets which of their profiles in the session's team their agent `agent` runs with
   * (konjir_set_agent_profile, agent_runs_with, 0081), by the agent's name; the empty profile means
   * none. Never an agent, its own or another's. The person's listeners in the team are told, and the
   * agent's, whose konnect reads what it runs under again: its instructions, memory and schedules
   * change as it runs, and the rest at its next start. `changed` is false when it said that already.
   */
  async setAgentProfile(sessionId: string, agent: string, profile: string): Promise<{ agent: string; profile: string | null; changed: boolean }> {
    const c = await this.configSession(sessionId);
    this.configPersonsOwn(c, 'chooses the profile an agent runs with');
    const { s, owner } = c;
    const agentId = agentOf(owner, agent);
    checkProfileName(profile);
    return this.inTransaction(async (tx, signal) => {
      await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      const known = (await tx.query(`select 1 from actor where id = $1 and owner_id = $2 and kind = 'agent'`, [agentId, owner])).rows.length > 0;
      if (!known) throw new TenancyError(`${owner} has no agent ${agent}: konjir_list_my_agents_status lists yours`);
      const was = (await tx.query<{ profile: string }>(`select profile from agent_runs_with where team_id = $1 and agent_id = $2 for update`, [s.team, agentId])).rows[0]?.profile ?? null;
      const now = profile === '' ? null : profile;
      if (was === now) return { agent, profile: now, changed: false };
      if (now === null) await tx.query(`delete from agent_runs_with where team_id = $1 and agent_id = $2`, [s.team, agentId]);
      else {
        if (!await this.liveProfile(tx, owner, s.team, now)) throw new TenancyError(noProfile(owner, now));
        await tx.query(
          `insert into agent_runs_with(team_id, agent_id, profile, set_by) values ($1, $2, $3, $4)
           on conflict (team_id, agent_id) do update set profile = excluded.profile, set_by = excluded.set_by, set_at = now()`, [s.team, agentId, now, owner]);
      }
      await signal({ inbox: 'actor', team: s.team, actor: owner });
      await signal({ inbox: 'actor', team: s.team, actor: agentId });
      return { agent, profile: now, changed: true };
    });
  }

  /**
   * The person's profiles in the session's team (konjir_list_profiles), by name: each without its
   * instructions, which konjir_read_agent_config gives for one, but with their length and how many
   * notes its agent is shown. Never the person's own instructions, which are no profile to choose.
   */
  async listProfiles(sessionId: string): Promise<{ profiles: AgentProfileLine[] }> {
    const { s, owner } = await this.configSession(sessionId);
    return this.asSystem(async (tx) => {
      const rows = (await tx.query<ProfileRow>(
        `select ${PROFILE_COLUMNS} from agent_profile p where p.owner = $1 and p.team_id = $2 and p.name <> '' and not p.removed order by p.name`, [owner, s.team])).rows;
      const counts = new Map((await tx.query<{ profile: string; n: number }>(
        `select profile, count(*)::int as n from agent_note where owner = $1 and team_id = $2 and profile <> '' and not removed group by profile`, [owner, s.team])).rows.map((r) => [r.profile, r.n]));
      return {
        profiles: rows.map((r) => {
          const { instructions, schedules, ...rest } = profileOf(r);
          return { ...rest, instructions_chars: textLength(instructions), notes: counts.get(r.name) ?? 0, schedules: schedules.length };
        }),
      };
    });
  }

  /**
   * Writes a profile of the person's in the session's team (konjir_set_profile), or, with the empty
   * name, their own instructions there: only what `changes` names changes, and the write names the
   * version it read (`version`; none, or 0, for one that doesn't exist yet), so a write over a newer
   * one is refused, saying which is there now. A write that changes nothing writes nothing. Each
   * write is a version, kept with who wrote it (MAX_CONFIG_VERSIONS of them, and any under an hour
   * old).
   *
   * By the person, or an agent of theirs. An agent never writes what widens whom it obeys or what
   * it may do unasked: `act_for`, `directed_by` and `permissions` are the person's alone. The
   * person's own instructions are words alone, so nothing else is set there. A person keeps
   * MAX_PROFILES in a team. Naming a profile that was removed makes it anew, its notes back with
   * it, by the person alone. Spends the config budget (configSpend), and tells the person's and
   * their agents' listeners in the team.
   */
  async setProfile(sessionId: string, name: string, changes: ProfileChanges, version?: number | null): Promise<{ profile: AgentProfile; changed: boolean }> {
    const c = await this.configSession(sessionId);
    const { s, owner, agent } = c;
    checkProfileName(name);
    const next = checkProfileChanges(changes);
    const read = checkConfigVersion(version);
    if (name === '' && Object.keys(next).some((k) => k !== 'instructions')) {
      throw new LimitError(`your own instructions are words alone: set instructions there, and anything else (${PROFILE_FIELDS.filter((f) => f !== 'instructions').join(', ')}) in a profile`);
    }
    const guarded = (['act_for', 'directed_by', 'permissions', 'mcp', 'models'] as const).filter((k) => k in next);
    if (agent && guarded.length) {
      throw new AccessError(`${s.actor_id} is an agent: only ${owner} sets whom a profile's agent obeys, what it does unasked, and its MCP servers and models (${guarded.join(', ')}). Ask ${owner} to change it`);
    }
    return this.inTransaction(async (tx, signal) => {
      const at = await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      await this.configPurge(tx, owner, at);
      const old = (await tx.query<ProfileRow>(`select ${PROFILE_COLUMNS} from agent_profile p where owner = $1 and team_id = $2 and name = $3 for update`, [owner, s.team, name])).rows[0];
      if (agent && old?.removed) throw new AccessError(`${s.actor_id} is an agent, and ${owner} removed ${profileWord(name)}: only ${owner} puts it back (konjir_revert_config), from their own sign-in`);
      const live = old && !old.removed ? old : undefined;
      staleCheck(profileWord(name), live?.version, read);
      const was: ProfileContent = live ? contentOf(live) : EMPTY_PROFILE;
      const now: ProfileContent = { ...was, ...next };
      if (live && sameJson(was, now)) return { profile: profileOf(live), changed: false };
      await this.configSpend(tx, owner, at, agent);
      if (!live && name !== '') {
        const n = (await tx.query<{ n: number }>(`select count(*)::int as n from agent_profile where owner = $1 and team_id = $2 and name <> '' and not removed`, [owner, s.team])).rows[0].n;
        if (n >= MAX_PROFILES) throw new LimitError(`${owner} has ${n} profiles in ${s.team}, the most a person keeps in a team (${MAX_PROFILES}): remove one no agent uses (konjir_remove_profile) first`);
      }
      const row = await this.putProfile(tx, owner, s.team, name, now, false, (old?.version ?? 0) + 1, s.actor_id, at, undefined, old?.schedules);
      await this.signalConfig(tx, signal, s, owner);
      return { profile: profileOf(row), changed: true };
    });
  }

  /** In `tx`, under the lock, as kj_system: writes a profile's next state in `team` and its version row, and lets old versions go. */
  private async putProfile(tx: Q, owner: string, team: string, name: string, p: ProfileContent, removed: boolean, version: number, by: string, at: string, revertedFrom?: number, ran?: KeptSchedule[]): Promise<ProfileRow> {
    // When each schedule last fired is the row's alone, never a version's: one of the same name
    // and the same times keeps it across the write.
    const before = new Map((Array.isArray(ran) ? ran : []).map((x) => [x.name, x]));
    const kept: KeptSchedule[] = p.schedules.map((x) => {
      const was = before.get(x.name);
      return was && typeof was.last_run === 'string' && sameTiming(was, x)
        ? { ...x, last_run: was.last_run, ...(typeof was.last_run_by === 'string' ? { last_run_by: was.last_run_by } : {}) } : x;
    });
    const row = (await tx.query<ProfileRow>(
      `insert into agent_profile(owner, team_id, name, purpose, instructions, act_for, directed_by, wake_on, permissions, schedules, mcp, models, removed, version, updated_by, updated_at)
       values ($1, $14, $2, $3, $4, $5, $6::text[], $7::text[], $8::jsonb, $13::jsonb, $15::jsonb, $16::jsonb, $9, $10, $11, $12::timestamptz)
       on conflict (owner, team_id, name) do update set purpose = excluded.purpose, instructions = excluded.instructions, act_for = excluded.act_for,
         directed_by = excluded.directed_by, wake_on = excluded.wake_on, permissions = excluded.permissions, schedules = excluded.schedules,
         mcp = excluded.mcp, models = excluded.models,
         removed = excluded.removed, version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at
       returning ${PROFILE_COLUMNS}`,
      [owner, name, p.purpose, p.instructions, p.act_for, p.directed_by, p.wake_on, p.permissions === null ? null : JSON.stringify(p.permissions), removed, version, by, at, JSON.stringify(kept), team, JSON.stringify(p.mcp), JSON.stringify(p.models)])).rows[0];
    await tx.query(
      `insert into agent_profile_version(owner, team_id, name, version, content, written_by, written_at, reverted_from) values ($1, $8, $2, $3, $4::jsonb, $5, $6::timestamptz, $7)`,
      [owner, name, version, JSON.stringify({ ...p, ...(removed ? { removed: true } : {}) }), by, at, revertedFrom ?? null, team]);
    await tx.query(
      `delete from agent_profile_version where owner = $1 and team_id = $6 and name = $2 and version <= $3 and written_at < $4::timestamptz - interval '1 hour'
         and version not in (select version from agent_profile_version where owner = $1 and team_id = $6 and name = $2 and written_by = $1 order by version desc limit $5)`,
      [owner, name, version - MAX_CONFIG_VERSIONS, at, CONFIG_OWN_VERSIONS_KEPT, team]);
    return row;
  }

  /**
   * Says that a schedule of a profile in the session's team fired now (konjir_ran_schedule), by the
   * person or an agent of theirs: what the app shows as its last run. It is the row's alone: no
   * version, nothing of the config budget, and nobody is told. So that it is no way to write
   * without end, one schedule's is taken at most once in half the least time between firings
   * (MIN_SCHEDULE_EVERY_S).
   */
  async ranSchedule(sessionId: string, profile: string, name: string): Promise<{ last_run: string }> {
    const { s, owner } = await this.configSession(sessionId);
    checkProfileName(profile);
    if (profile === '') throw new LimitError('your own instructions hold no schedules: name the profile whose schedule fired');
    if (typeof name !== 'string' || !NOTE_NAME.test(name)) throw new LimitError('a schedule\'s name is 1 to 40 lowercase letters, digits and \'-\', starting with a letter or digit');
    return this.inTransaction(async (tx) => {
      const at = await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      const row = (await tx.query<{ schedules: KeptSchedule[] }>(
        `select schedules from agent_profile where owner = $1 and team_id = $2 and name = $3 and not removed for update`, [owner, s.team, profile])).rows[0];
      if (!row) throw new TenancyError(noProfile(owner, profile));
      const kept = Array.isArray(row.schedules) ? row.schedules : [];
      const one = kept.find((x) => x.name === name);
      if (!one) throw new TenancyError(`profile ${profile} has no schedule ${name}: konjir_read_agent_config gives its schedules`);
      const now = new Date(at);
      const since = typeof one.last_run === 'string' ? (now.getTime() - new Date(one.last_run).getTime()) / 1000 : Infinity;
      if (since < MIN_SCHEDULE_EVERY_S / 2) {
        throw new LimitError(`schedule ${name} of profile ${profile} fired ${Math.max(0, Math.round(since))} seconds ago: a schedule fires five minutes apart at least, so this one is said again after ${new Date(new Date(one.last_run!).getTime() + MIN_SCHEDULE_EVERY_S * 500).toISOString()}`);
      }
      const last_run = now.toISOString();
      await tx.query(
        `update agent_profile set schedules = $4::jsonb where owner = $1 and team_id = $2 and name = $3`,
        [owner, s.team, profile, JSON.stringify(kept.map((x) => (x.name === name ? { ...x, last_run, last_run_by: s.actor_id } : x)))]);
      return { last_run };
    });
  }

  /**
   * The person copies their own instructions (`profile` left out or empty) or one profile of theirs,
   * with its schedules, from another team they reach into the session's team
   * (konjir_copy_agent_config; docs/plans/konnect-agent-config.md, 7). Never an agent, so nothing an
   * agent does carries one team's words into another; never memory. It is written as a version
   * here, and nothing is overwritten: when this team already has them, the copy is refused. No link
   * is kept: each copy changes alone after.
   */
  async copyAgentConfig(sessionId: string, from: string, profile?: string | null): Promise<{ profile: AgentProfile; copied_from: string }> {
    const c = await this.configSession(sessionId);
    this.configPersonsOwn(c, 'copies instructions or a profile from another team');
    const { s, owner } = c;
    const name = profile ?? '';
    checkProfileName(name);
    const nowhere = () => new AccessError(`you aren't a member of a team ${typeof from === 'string' ? from.slice(0, 60) : ''}: konjir_list_my_teams lists yours`);
    if (typeof from !== 'string' || !isTeamName(from)) throw nowhere();
    if (from === s.team) throw new LimitError(`${from} is this team: name the team to copy from`);
    return this.inTransaction(async (tx, signal) => {
      // Access first, as switching teams checks it: an archived team, and someone else's, read as one there isn't.
      if (!(await accessIn(tx, owner, from)).level || !(await ownerAccess(tx, owner, from)).level) throw nowhere();
      const at = await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      await this.configPurge(tx, owner, at);
      const src = (await tx.query<ProfileRow>(`select ${PROFILE_COLUMNS} from agent_profile p where owner = $1 and team_id = $2 and name = $3 and not removed`, [owner, from, name])).rows[0];
      if (!src) throw new TenancyError(`${owner} has ${name === '' ? 'no instructions' : `no profile ${name}`} in ${from} to copy`);
      const old = (await tx.query<ProfileRow>(`select ${PROFILE_COLUMNS} from agent_profile p where owner = $1 and team_id = $2 and name = $3 for update`, [owner, s.team, name])).rows[0];
      if (old && !old.removed) {
        throw new LimitError(`${s.team} has ${name === '' ? 'your instructions' : `your profile ${name}`} already, and a copy overwrites nothing: ${name === '' ? 'change them' : 'change it, or remove it first'} (version ${old.version})`);
      }
      await this.configSpend(tx, owner, at, false);
      if (name !== '') {
        const n = (await tx.query<{ n: number }>(`select count(*)::int as n from agent_profile where owner = $1 and team_id = $2 and name <> '' and not removed`, [owner, s.team])).rows[0].n;
        if (n >= MAX_PROFILES) throw new LimitError(`${owner} has ${n} profiles in ${s.team}, the most a person keeps in a team (${MAX_PROFILES}): remove one no agent uses (konjir_remove_profile) first`);
      }
      // When each schedule last fired was the other team's agents': the copy starts without it.
      const row = await this.putProfile(tx, owner, s.team, name, contentOf(src), false, (old?.version ?? 0) + 1, s.actor_id, at, undefined, old?.schedules);
      await this.signalConfig(tx, signal, s, owner);
      return { profile: profileOf(row), copied_from: from };
    });
  }

  /**
   * The person removes a profile of theirs in the session's team (konjir_remove_profile), never an
   * agent: no agent that starts after runs with it, and its notes go with it. The removal is a
   * version, and the profile is kept CONFIG_REMOVED_KEPT_DAYS, so konjir_revert_config puts it, and
   * its notes, back. Their own instructions are not removed: set them to nothing. `removed` is
   * false when they had none.
   */
  async removeProfile(sessionId: string, name: string): Promise<{ removed: boolean }> {
    const c = await this.configSession(sessionId);
    this.configPersonsOwn(c, 'removes a profile');
    checkProfileName(name);
    if (name === '') throw new LimitError('your own instructions are not a profile to remove: set them to nothing (konjir_set_profile with an empty name and empty instructions)');
    const { s, owner } = c;
    return this.inTransaction(async (tx, signal) => {
      const at = await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      await this.configPurge(tx, owner, at);
      const old = (await tx.query<ProfileRow>(`select ${PROFILE_COLUMNS} from agent_profile p where owner = $1 and team_id = $2 and name = $3 and not removed for update`, [owner, s.team, name])).rows[0];
      if (!old) return { removed: false };
      await this.configSpend(tx, owner, at, false);
      await this.putProfile(tx, owner, s.team, name, contentOf(old), true, old.version + 1, s.actor_id, at, undefined, old.schedules);
      await this.signalConfig(tx, signal, s, owner);
      return { removed: true };
    });
  }

  /** In `q`, as kj_system: refuses a note scope that has no live profile in team `team` ('' is always the person's). */
  private async noteScope(q: Q, owner: string, team: string, profile: string): Promise<void> {
    if (profile !== '' && !await this.liveProfile(q, owner, team, profile)) throw new TenancyError(noProfile(owner, profile));
  }

  /** The memory index at one scope in the session's team (konjir_list_notes): the person's own notes, or one profile's, each by name with its one line. */
  async listNotes(sessionId: string, profile?: string | null): Promise<{ notes: AgentNoteLine[] }> {
    const { s, owner } = await this.configSession(sessionId);
    const scope = checkNoteScope(profile);
    return this.asSystem(async (tx) => {
      await this.noteScope(tx, owner, s.team, scope);
      return { notes: await this.noteLines(tx, owner, s.team, scope) };
    });
  }

  /** One note in the session's team, whole (konjir_read_note). */
  async readNote(sessionId: string, name: string, profile?: string | null): Promise<{ note: AgentNote }> {
    const { s, owner } = await this.configSession(sessionId);
    const scope = checkNoteScope(profile);
    checkNoteName(name);
    return this.asSystem(async (tx) => {
      await this.noteScope(tx, owner, s.team, scope);
      const row = (await tx.query<NoteRow>(
        `select ${NOTE_LINE_COLUMNS}, body from agent_note where owner = $1 and team_id = $2 and profile = $3 and name = $4 and not removed`,
        [owner, s.team, scope, name])).rows[0];
      if (!row) throw new TenancyError(noNote(owner, scope, name));
      return { note: { ...noteLineOf(row), text: row.body! } };
    });
  }

  /**
   * Writes a note of memory in the session's team (konjir_write_note) at the person's own scope or
   * one profile's: its one line for the index (`summary`) and its text, markdown, whole. It names
   * the version it read (none, or 0, for a note that doesn't exist yet), and a write over a newer
   * one is refused, so two agents of one profile don't write over each other. A write that changes
   * nothing writes nothing. By the person or an agent of theirs. A scope keeps MAX_NOTES_PER_SCOPE.
   * Each write is a version; spends the config budget, and tells the person's and their agents'
   * listeners in the team.
   */
  async writeNote(sessionId: string, input: { name: string; summary: string; text: string; profile?: string | null; version?: number | null }): Promise<{ note: AgentNoteLine; changed: boolean }> {
    const { s, owner, agent } = await this.configSession(sessionId);
    const scope = checkNoteScope(input.profile);
    checkNoteName(input.name);
    const summary = checkLine('a note\'s summary', input.summary, MAX_NOTE_SUMMARY, true);
    checkConfigText('a note\'s text', input.text, MAX_NOTE_TEXT);
    const read = checkConfigVersion(input.version);
    const { name, text } = input;
    return this.inTransaction(async (tx, signal) => {
      const at = await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      await this.configPurge(tx, owner, at);
      await this.noteScope(tx, owner, s.team, scope);
      const old = (await tx.query<NoteRow>(
        `select ${NOTE_LINE_COLUMNS}, body, removed from agent_note where owner = $1 and team_id = $2 and profile = $3 and name = $4 for update`, [owner, s.team, scope, name])).rows[0];
      const live = old && !old.removed ? old : undefined;
      staleCheck(`note ${name}`, live?.version, read);
      if (live && live.summary === summary && live.body === text) return { note: noteLineOf(live), changed: false };
      await this.configSpend(tx, owner, at, agent);
      if (!live) {
        const n = (await tx.query<{ n: number }>(`select count(*)::int as n from agent_note where owner = $1 and team_id = $2 and profile = $3 and not removed`, [owner, s.team, scope])).rows[0].n;
        if (n >= MAX_NOTES_PER_SCOPE) throw new LimitError(`${scope === '' ? `${owner}'s own memory` : `profile ${scope}'s memory`} in ${s.team} has ${n} notes, the most one keeps (${MAX_NOTES_PER_SCOPE}): put what belongs together in one note, or remove one (konjir_remove_note)`);
      }
      const row = await this.putNote(tx, owner, s.team, scope, name, summary, text, false, (old?.version ?? 0) + 1, s.actor_id, at);
      await this.signalConfig(tx, signal, s, owner);
      return { note: noteLineOf(row), changed: true };
    });
  }

  /** In `tx`, under the lock, as kj_system: writes a note's next state in `team` and its version row, and lets old versions go. */
  private async putNote(tx: Q, owner: string, team: string, profile: string, name: string, summary: string, body: string, removed: boolean, version: number, by: string, at: string, revertedFrom?: number): Promise<NoteRow> {
    const row = (await tx.query<NoteRow>(
      `insert into agent_note(owner, team_id, profile, name, summary, body, removed, version, updated_by, updated_at)
       values ($1, $10, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)
       on conflict (owner, team_id, profile, name) do update set summary = excluded.summary, body = excluded.body, removed = excluded.removed,
         version = excluded.version, updated_by = excluded.updated_by, updated_at = excluded.updated_at
       returning ${NOTE_LINE_COLUMNS}`, [owner, profile, name, summary, body, removed, version, by, at, team])).rows[0];
    await tx.query(
      `insert into agent_note_version(owner, team_id, profile, name, version, summary, body, removed, written_by, written_at, reverted_from)
       values ($1, $11, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10)`, [owner, profile, name, version, summary, body, removed, by, at, revertedFrom ?? null, team]);
    await tx.query(
      `delete from agent_note_version where owner = $1 and team_id = $7 and profile = $2 and name = $3 and version <= $4 and written_at < $5::timestamptz - interval '1 hour'
         and version not in (select version from agent_note_version where owner = $1 and team_id = $7 and profile = $2 and name = $3 and written_by = $1 order by version desc limit $6)`,
      [owner, profile, name, version - MAX_CONFIG_VERSIONS, at, CONFIG_OWN_VERSIONS_KEPT, team]);
    return row;
  }

  /**
   * Removes a note in the session's team (konjir_remove_note), by the person or an agent of theirs.
   * The removal is a version, and the note is kept CONFIG_REMOVED_KEPT_DAYS, so the person puts it
   * back (konjir_revert_config). `removed` is false when there was none.
   */
  async removeNote(sessionId: string, name: string, profile?: string | null): Promise<{ removed: boolean }> {
    const { s, owner, agent } = await this.configSession(sessionId);
    const scope = checkNoteScope(profile);
    checkNoteName(name);
    return this.inTransaction(async (tx, signal) => {
      const at = await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      await this.configPurge(tx, owner, at);
      await this.noteScope(tx, owner, s.team, scope);
      const old = (await tx.query<NoteRow>(
        `select ${NOTE_LINE_COLUMNS}, body from agent_note where owner = $1 and team_id = $2 and profile = $3 and name = $4 and not removed for update`,
        [owner, s.team, scope, name])).rows[0];
      if (!old) return { removed: false };
      await this.configSpend(tx, owner, at, agent);
      await this.putNote(tx, owner, s.team, scope, name, old.summary, old.body!, true, old.version + 1, s.actor_id, at);
      await this.signalConfig(tx, signal, s, owner);
      return { removed: true };
    });
  }

  /**
   * The history of the person's instructions, profiles and memory in the session's team
   * (konjir_list_config_versions), newest first, each write with who made it and when, and whether
   * an agent did:
   * - naming nothing: their latest CONFIG_CHANGES_AT_ONCE writes there;
   * - a profile (the empty name for their own instructions), or a note at a scope: its kept
   *   versions, those of one that was removed included;
   * - and a version too: that one alone, with what it held.
   */
  async listConfigVersions(sessionId: string, target: { profile?: string | null; note?: string | null; version?: number | null } = {}): Promise<{ versions: ConfigVersion[] }> {
    const { s, owner } = await this.configSession(sessionId);
    const t = checkConfigTarget(target);
    const one = target.version === undefined || target.version === null ? null : checkConfigVersion(target.version);
    if (one !== null && !t) throw new LimitError('a version is of a profile or a note: name which');
    return this.asSystem(async (tx) => {
      const out = (r: ConfigVersionRow): ConfigVersion => ({
        kind: r.note === null ? 'profile' : 'note', profile: r.profile, ...(r.note === null ? {} : { note: r.note }), version: r.version,
        written_by: r.written_by, by_agent: r.written_by !== owner, written_at: iso(r.written_at)!,
        ...(r.reverted_from === null ? {} : { reverted_from: r.reverted_from }), ...(r.removed ? { removed: true as const } : {}),
        ...(one === null ? {} : { content: r.note === null ? profileContentOf(r.content!) : { summary: r.summary!, text: r.body! } }),
      });
      // What configPurge clears away is read by nobody meanwhile.
      const gone = `now() - make_interval(days => ${CONFIG_REMOVED_KEPT_DAYS})`;
      const profiles = `select name as profile, null::text as note, version, written_by, written_at, reverted_from, coalesce((content ->> 'removed')::boolean, false) as removed,
                               content, null::text as summary, null::text as body from agent_profile_version v0 where owner = $1 and team_id = $2
                           and not exists (select 1 from agent_profile g where g.owner = $1 and g.team_id = $2 and g.name = v0.name and g.name <> '' and g.removed and g.updated_at < ${gone})`;
      const notes = `select profile, name as note, version, written_by, written_at, reverted_from, removed, null::jsonb as content, summary, body from agent_note_version v0 where owner = $1 and team_id = $2
                       and (v0.profile = '' or exists (select 1 from agent_profile g where g.owner = $1 and g.team_id = $2 and g.name = v0.profile and not (g.removed and g.updated_at < ${gone})))
                       and not exists (select 1 from agent_note g where g.owner = $1 and g.team_id = $2 and g.profile = v0.profile and g.name = v0.name and g.removed and g.updated_at < ${gone})`;
      if (!t) {
        return { versions: (await tx.query<ConfigVersionRow>(
          `select * from (${profiles} union all ${notes}) v order by written_at desc, profile, note nulls first, version desc limit $3`, [owner, s.team, CONFIG_CHANGES_AT_ONCE])).rows.map(out) };
      }
      const rows = (await tx.query<ConfigVersionRow>(
        t.note === null
          ? `select * from (${profiles}) v where profile = $3 and ($4::int is null or version = $4) order by version desc`
          : `select * from (${notes}) v where profile = $3 and note = $5 and ($4::int is null or version = $4) order by version desc`,
        t.note === null ? [owner, s.team, t.profile, one] : [owner, s.team, t.profile, one, t.note])).rows;
      if (!rows.length) throw new TenancyError(one === null ? (t.note === null ? noProfile(owner, t.profile) : noNote(owner, t.profile, t.note)) : noVersion(t, one));
      return { versions: rows.map(out) };
    });
  }

  /**
   * The person puts a version of a profile or a note in the session's team back
   * (konjir_revert_config), never an agent: what it held is written again as a new version, which
   * names the one it put back. One that was removed comes back, a profile with its notes, within
   * the caps. A version that is itself a removal is not put back: remove it instead. Spends the
   * config budget.
   */
  async revertConfig(sessionId: string, target: { profile?: string | null; note?: string | null; version: number }): Promise<{ profile?: AgentProfile; note?: AgentNoteLine }> {
    const c = await this.configSession(sessionId);
    this.configPersonsOwn(c, 'puts a version back');
    const t = checkConfigTarget(target);
    if (!t) throw new LimitError('name the profile or the note to put a version of back');
    const version = checkConfigVersion(target.version);
    if (version === null || version < 1) throw new LimitError('version is the one to put back, as konjir_list_config_versions numbers them');
    const { s, owner } = c;
    return this.inTransaction(async (tx, signal) => {
      const at = await this.configLock(tx, owner);
      await tx.exec('set local role kj_system');
      await this.configPurge(tx, owner, at);
      if (t.note === null) {
        const now = (await tx.query<ProfileRow>(`select ${PROFILE_COLUMNS} from agent_profile p where owner = $1 and team_id = $2 and name = $3 for update`, [owner, s.team, t.profile])).rows[0];
        const v = (await tx.query<{ content: Record<string, unknown> }>(
          `select content from agent_profile_version where owner = $1 and team_id = $2 and name = $3 and version = $4`, [owner, s.team, t.profile, version])).rows[0];
        if (!now || !v) throw new TenancyError(now ? noVersion(t, version) : noProfile(owner, t.profile));
        if (v.content.removed === true) throw new TenancyError(`version ${version} of ${profileWord(t.profile)} is its removal: there is nothing in it to put back`);
        await this.configSpend(tx, owner, at, false);
        if (now.removed) {
          const n = (await tx.query<{ n: number }>(`select count(*)::int as n from agent_profile where owner = $1 and team_id = $2 and name <> '' and not removed`, [owner, s.team])).rows[0].n;
          if (n >= MAX_PROFILES) throw new LimitError(`${owner} has ${n} profiles in ${s.team}, the most a person keeps in a team (${MAX_PROFILES}): remove one first`);
        }
        const row = await this.putProfile(tx, owner, s.team, t.profile, profileContentOf(v.content), false, now.version + 1, s.actor_id, at, version, now.schedules);
        await this.signalConfig(tx, signal, s, owner);
        return { profile: profileOf(row) };
      }
      await this.noteScope(tx, owner, s.team, t.profile);
      const now = (await tx.query<NoteRow>(
        `select ${NOTE_LINE_COLUMNS}, removed from agent_note where owner = $1 and team_id = $2 and profile = $3 and name = $4 for update`, [owner, s.team, t.profile, t.note])).rows[0];
      const v = (await tx.query<{ summary: string; body: string; removed: boolean }>(
        `select summary, body, removed from agent_note_version where owner = $1 and team_id = $2 and profile = $3 and name = $4 and version = $5`, [owner, s.team, t.profile, t.note, version])).rows[0];
      if (!now || !v) throw new TenancyError(now ? noVersion(t, version) : noNote(owner, t.profile, t.note));
      if (v.removed) throw new TenancyError(`version ${version} of note ${t.note} is its removal: there is nothing in it to put back`);
      await this.configSpend(tx, owner, at, false);
      if (now.removed) {
        const n = (await tx.query<{ n: number }>(`select count(*)::int as n from agent_note where owner = $1 and team_id = $2 and profile = $3 and not removed`, [owner, s.team, t.profile])).rows[0].n;
        if (n >= MAX_NOTES_PER_SCOPE) throw new LimitError(`that memory has ${n} notes, the most one keeps (${MAX_NOTES_PER_SCOPE}): remove one first`);
      }
      const row = await this.putNote(tx, owner, s.team, t.profile, t.note, v.summary, v.body, false, now.version + 1, s.actor_id, at, version);
      await this.signalConfig(tx, signal, s, owner);
      return { note: noteLineOf(row) };
    });
  }

  // ---- questions an agent asks its owner from where it runs (migration 0063) ---------------------

  /**
   * In `tx`, takes the lock on `owner`'s questions and returns the transaction's one moment: one
   * person's agents ask, and they answer, one at a time under it, so the counts hold and an answer
   * is given once.
   */
  private async questionLock(tx: Q, owner: string): Promise<string> {
    return (await tx.query<{ at: string }>(
      `with l as materialized (select pg_advisory_xact_lock(hashtext('agent_question'), hashtext($1)))
       select clock_timestamp()::text as at from l`, [owner])).rows[0].at;
  }

  /** The session of a person's agent, which asks, reads its answer and withdraws; anyone else is refused. */
  private async askerSession(sessionId: string, what: string): Promise<{ s: Session; owner: string }> {
    const s = await this.session(sessionId);
    if (s.kind === 'person') throw new AccessError(`${s.actor_id} is a person: only an agent ${what}, from where it runs`);
    const c = await this.configSession(sessionId);
    return { s: c.s, owner: c.owner };
  }

  /** A person's own session, which lists and answers their agents' questions; an agent is refused. */
  private async answererSession(sessionId: string, what: string): Promise<Session> {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only its person ${what}, from their own sign-in on a device paired with the machine it runs on`);
    return s;
  }

  /**
   * An agent of a person's leaves a question for them (konjir_ask_question): what its harness asks
   * before it goes on, sealed by konnect with the pairing code of the machine `host`, which konnect
   * never has, so konnect keeps text it can't read. `ref` is the asker's own word for it, which its
   * answer is bound to. It waits QUESTION_KEPT_S, in the session's team, for its owner alone
   * (listQuestions), who is signalled, and pushed once (questionPush) under their prefs. `host`
   * is a machine its owner hosts in the team (team_host), or it is refused. At most
   * MAX_OPEN_QUESTIONS wait unanswered for one agent (one answered and not yet read holds no place),
   * an agent asks MAX_QUESTIONS_PER_AGENT_HOUR times an hour, and a person's agents
   * MAX_QUESTIONS_PER_HOUR times together. What lapsed is deleted here, and nowhere else. Only a person's agent asks: a person and an organization's agent are refused.
   */
  async askQuestion(sessionId: string, input: { host: string; ref: string; sealed: string }): Promise<{ asked_at: string; expires_at: string }> {
    const { s, owner } = await this.askerSession(sessionId, 'asks its owner a question');
    checkHostName(input.host);
    checkQuestionRef(input.ref);
    checkSealed('the question', input.sealed);
    const { host, ref, sealed } = input;
    const out = await this.inTransaction(async (tx, signal) => {
      const at = await this.questionLock(tx, owner);
      // None should be in an archived team: its questions go before it is archived (setArchived), and
      // the access lock, held here, keeps an ask from landing between the two. One there all the same
      // is passed over, since the team refuses its delete (team_writable) and that would fail every ask.
      // What lapsed goes here, and only here: this owner's, under their lock, then anyone's that no
      // one else holds, in one order (skip locked), so two askers never wait on each other for it.
      await tx.query(`delete from agent_question where owner = $1 and asked_at <= $2::timestamptz - make_interval(secs => $3) and not kj_team_archived(team_id)`, [owner, at, QUESTION_KEPT_S]);
      await tx.query(
        `delete from agent_question where (agent, ref) in (
           select agent, ref from agent_question where asked_at <= $1::timestamptz - make_interval(secs => $2) and not kj_team_archived(team_id) order by agent, ref limit 500 for update skip locked)`, [at, QUESTION_KEPT_S]);
      // After the sweeps, which ask whether a team is archived: kj_system may not (0014).
      await tx.exec('set local role kj_system');
      // The machine is one its owner hosts in this team (konjir_list_hosts), so an agent's sign-in names no other in a push.
      if (!(await tx.query(`select 1 from team_host where team_id = $1 and owner = $2 and name = $3`, [s.team, owner, host])).rows.length) {
        throw new TenancyError(`${owner} hosts no machine named ${host} in your team: a question is asked from a machine its owner hosts there (konnect host run)`);
      }
      const n = (await tx.query<{ hour: number; mine: number; open: number; same: number; pushed: number }>(
        `select count(*)::int as hour, (count(*) filter (where agent = $2))::int as mine, (count(*) filter (where agent = $2 and closed_at is null and answered_at is null))::int as open,
                (count(*) filter (where agent = $2 and ref = $3))::int as same, (count(*) filter (where agent = $2 and pushed))::int as pushed
           from agent_question where owner = $1`, [owner, s.actor_id, ref])).rows[0];
      if (n.same) throw new LimitError(`${s.actor_id} asked a question with that ref already: each question has a ref of its own`);
      if (n.open >= MAX_OPEN_QUESTIONS) throw new LimitError(`${s.actor_id} has ${n.open} questions waiting, the most one agent has at once (${MAX_OPEN_QUESTIONS}): withdraw one (konjir_withdraw_question), or wait for an answer`);
      if (n.mine >= MAX_QUESTIONS_PER_AGENT_HOUR) throw new LimitError(`${s.actor_id} has asked ${n.mine} questions in the last hour, the most one agent asks (${MAX_QUESTIONS_PER_AGENT_HOUR}): ask at the terminal, or try again later`);
      if (n.hour >= MAX_QUESTIONS_PER_HOUR) throw new LimitError(`${owner}'s agents have asked ${n.hour} questions in the last hour, the most they ask together (${MAX_QUESTIONS_PER_HOUR}): ask at the terminal, or try again later`);
      const row = (await tx.query<{ asked_at: Date | string }>(
        `insert into agent_question(team_id, owner, agent, host, ref, sealed, asked_at) values ($1, $2, $3, $4, $5, $6, $7::timestamptz) returning asked_at`,
        [s.team, owner, s.actor_id, host, ref, sealed, at])).rows[0];
      await signal({ inbox: 'actor', team: s.team, actor: owner });
      // A push job, which decides as it runs whether the owner is told (questionPush). None once the agent's hour of pushes is spent.
      const push = !!this.push.send && n.pushed < MAX_QUESTION_PUSHES_PER_HOUR;
      if (push) {
        await tx.query(`insert into outbox(id, kind, team_id, payload) values ($1, 'push', $2, $3)`,
          [outboxId(), s.team, JSON.stringify({ question: { agent: s.actor_id, host, ref } } satisfies PushPayload)]);
        await this.notifyWork(tx as Db);
      }
      const asked = new Date(row.asked_at);
      return { asked_at: iso(asked)!, expires_at: iso(new Date(asked.getTime() + QUESTION_KEPT_S * 1000))!, push };
    }, { access: true });
    if (out.push) this.wake();
    return { asked_at: out.asked_at, expires_at: out.expires_at };
  }

  /**
   * The questions a person's agents wait on in the session's team (konjir_list_questions), oldest
   * first: unanswered, and asked within QUESTION_KEPT_S. Each is sealed, for a device paired with
   * its machine to open. Only the person's own session reads them: an agent is refused, its own
   * questions included, and no one else's are ever reached.
   */
  async listQuestions(sessionId: string): Promise<{ questions: AgentQuestion[] }> {
    const s = await this.answererSession(sessionId, 'reads the questions its agents ask');
    return this.asSystem(async (tx) => ({
      questions: (await tx.query<{ agent: string; host: string; ref: string; sealed: string; asked_at: Date | string }>(
        `select agent, host, ref, sealed, asked_at from agent_question
          where owner = $1 and team_id = $2 and closed_at is null and answered_at is null and asked_at > clock_timestamp() - make_interval(secs => $3)
          order by asked_at, agent, ref`, [s.actor_id, s.team, QUESTION_KEPT_S])).rows.map((r) => {
        const asked = new Date(r.asked_at);
        return { agent: r.agent, host: r.host, ref: r.ref, sealed: r.sealed, asked_at: iso(asked)!, expires_at: iso(new Date(asked.getTime() + QUESTION_KEPT_S * 1000))! };
      }),
    }));
  }

  /**
   * A person answers a question of one of their agents (konjir_answer_question), from their own
   * session: the answer is sealed as the question was, on a device paired with its machine, and
   * konnect can't read it or make one. Once: a second answer is refused, as is one for a question
   * that is gone. The asking agent is signalled.
   */
  async answerQuestion(sessionId: string, input: { agent: string; ref: string; sealed: string }): Promise<{ answered: true }> {
    const s = await this.answererSession(sessionId, 'answers a question it asks');
    if (typeof input.agent !== 'string' || !input.agent || input.agent.length > 200) throw new LimitError('agent is the asking agent\'s name, as konjir_list_questions gives it');
    checkQuestionRef(input.ref);
    checkSealed('the answer', input.sealed);
    const { agent, ref, sealed } = input;
    const owner = s.actor_id;
    return this.inTransaction(async (tx, signal) => {
      const at = await this.questionLock(tx, owner);
      await tx.exec('set local role kj_system');
      const q = (await tx.query<{ team_id: string; answered: boolean }>(
        `select team_id, answered_at is not null as answered from agent_question
          where owner = $1 and agent = $2 and ref = $3 and closed_at is null and asked_at > $4::timestamptz - make_interval(secs => $5) for update`, [owner, agent, ref, at, QUESTION_KEPT_S])).rows[0];
      if (!q || q.team_id !== s.team) throw new TenancyError('there is no such question waiting in your team: it was answered where it was asked, withdrawn, or an hour old (konjir_list_questions lists what waits)');
      if (q.answered) throw new LimitError('that question was answered already: an answer is given once');
      await tx.query(`update agent_question set answer_sealed = $4, answered_at = $5::timestamptz, answered_by = $1 where owner = $1 and agent = $2 and ref = $3`, [owner, agent, ref, sealed, at]);
      await signal({ inbox: 'actor', team: s.team, actor: agent });
      return { answered: true as const };
    });
  }

  /**
   * The asking agent reads the answer to its question (konjir_read_answer): `open` while none has
   * come; `answered`, with the sealed answer, once, since reading it closes the question and
   * empties what was sealed; `gone` for one that was read, withdrawn or an hour old, or never
   * asked. Only the agent that asked, in the team it asked in.
   */
  async readAnswer(sessionId: string, ref: string): Promise<AgentQuestionAnswer> {
    const { s, owner } = await this.askerSession(sessionId, 'reads the answer to its question');
    checkQuestionRef(ref);
    // Asked every few seconds while a question waits: a plain read, with no lock and nothing written,
    // until there is an answer to take.
    const seen = await this.asSystem(async (tx) => (await tx.query<{ answered: boolean }>(
      `select answer_sealed is not null as answered from agent_question
        where agent = $1 and ref = $2 and team_id = $3 and closed_at is null and asked_at > clock_timestamp() - make_interval(secs => $4)`, [s.actor_id, ref, s.team, QUESTION_KEPT_S])).rows[0]);
    if (!seen) return { state: 'gone' };
    if (!seen.answered) return { state: 'open' };
    return this.inTransaction(async (tx) => {
      const at = await this.questionLock(tx, owner);
      await tx.exec('set local role kj_system');
      const q = (await tx.query<{ answer: string }>(
        `with q as (select agent, ref, answer_sealed from agent_question
                     where agent = $1 and ref = $2 and team_id = $3 and closed_at is null and answer_sealed is not null and asked_at > $4::timestamptz - make_interval(secs => $5) for update)
         update agent_question t set sealed = null, answer_sealed = null, closed_at = $4::timestamptz, closed_by = $1
           from q where t.agent = q.agent and t.ref = q.ref returning q.answer_sealed as answer`, [s.actor_id, ref, s.team, at, QUESTION_KEPT_S])).rows[0];
      // Withdrawn or lapsed since the look.
      return q ? { state: 'answered' as const, sealed: q.answer } : { state: 'gone' as const };
    });
  }

  /**
   * The asking agent withdraws its question (konjir_withdraw_question): answered at the terminal,
   * or no longer asked. It is closed and what was sealed is emptied, an answer not yet read with
   * it, and its owner is signalled, so it leaves their list. `withdrawn` is false when it was gone.
   */
  async withdrawQuestion(sessionId: string, ref: string): Promise<{ withdrawn: boolean }> {
    const { s, owner } = await this.askerSession(sessionId, 'withdraws its question');
    checkQuestionRef(ref);
    return this.inTransaction(async (tx, signal) => {
      const at = await this.questionLock(tx, owner);
      await tx.exec('set local role kj_system');
      const gone = (await tx.query(
        `update agent_question set sealed = null, answer_sealed = null, closed_at = $4::timestamptz, closed_by = $1
          where agent = $1 and ref = $2 and team_id = $3 and closed_at is null and asked_at > $4::timestamptz - make_interval(secs => $5) returning ref`, [s.actor_id, ref, s.team, at, QUESTION_KEPT_S])).rows.length > 0;
      if (gone) {
        await tx.query(`delete from outbox where kind = 'push' and team_id = $1 and state = 'pending' and payload->'question'->>'agent' = $2 and payload->'question'->>'ref' = $3`, [s.team, s.actor_id, ref]);
        await signal({ inbox: 'actor', team: s.team, actor: owner });
      }
      return { withdrawn: gone };
    });
  }

  /**
   * The push that `q.agent` asks its owner something in `team` (askQuestion), to its owner alone, a
   * person who is a member with a live device, under their prefs as a stuck agent's push is
   * (saidPush): none at level none, while they listen in the team (the app shows it there), or with
   * `never` for the agent; none for a question answered, withdrawn or gone since; and at most
   * MAX_QUESTION_PUSHES_PER_HOUR an hour for each agent (`pushed`, claimed as it is sent; a claim
   * this job made already, `held`, is its own on a retry). It says who asks and on which machine,
   * and no more: what is asked is sealed.
   */
  private async questionPush(team: string, q: NonNullable<PushPayload['question']>, held: Set<string>): Promise<Pushed[]> {
    const { agent, host, ref } = q;
    const owner = (await this.readersAmong(this.db, team, [agent])).get(agent);
    if (!owner) return [];
    const listening = this.push.listening?.() ?? [];
    const r = (await this.db.query<{ level: NotificationLevel; agents: Record<string, string>; listening: boolean; has_web: boolean }>(
      `select coalesce(p.level, $4) as level, coalesce(p.agents, '{}'::jsonb) as agents,
              exists (select 1 from session s left join oauth_grant g on g.id = s.grant_id
                       where s.id = any($3::text[]) and s.actor_id = a.id and s.team_id = $1 and ${OPEN_SESSION}) as listening,
              ${HAS_LIVE_WEB} as has_web
         from actor a left join notification_pref p on p.team_id = $1 and p.actor_id = a.id
        where a.id = $2 and a.kind = 'person'
          and ${HAS_LIVE_DEVICE}`,
      [team, owner, listening, DEFAULT_NOTIFICATION_LEVEL])).rows[0];
    // Listening in the team: their browsers alone, if they have one to push to (Pushed).
    if (!r || r.level === 'none' || (r.listening && !r.has_web) || r.agents[agent] === 'never') return [];
    const slot = `question ${agent} ${ref}`;
    if (!held.has(slot)) {
      const claimed = await this.inTransaction(async (tx) => {
        await this.questionLock(tx, owner);
        await tx.exec('set local role kj_system');
        return (await tx.query(
          `update agent_question set pushed = true
            where agent = $1 and ref = $2 and team_id = $3 and owner = $4 and closed_at is null and answered_at is null and not pushed
              and asked_at > clock_timestamp() - make_interval(secs => $5)
              and (select count(*) from agent_question o where o.agent = $1 and o.pushed and o.asked_at > clock_timestamp() - interval '1 hour') < $6
            returning ref`, [agent, ref, team, owner, QUESTION_KEPT_S, MAX_QUESTION_PUSHES_PER_HOUR])).rows.length > 0;
      });
      if (!claimed) return [];
      held.add(slot);
    }
    return [{
      actor: owner, title: `${agentDisplay(agent, owner)} has a question on ${host}`, body: 'Answer it in konnect, on a device paired with that machine.',
      badge: await this.badgeOf(owner), data: { team: team, kind: 'question', agent, host, ref }, ...(r.listening ? { webOnly: true } : {}),
    }];
  }

  /** Refuses an agent's session: devices and what to be told of are a person's alone. */
  private personsOwn(s: Session, what: string) {
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person ${what}, from their own app`);
  }

  /** In `q`, refuses a session that isn't a member of its team, or one whose team is archived. */
  private async pushMember(q: Q, s: Session) {
    if ((await q.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
    if (!(await this.isMember(q, s.team, s.actor_id))) {
      throw new AccessError(`${s.actor_id} is not a member of kolab ${s.team}: pushes are of its messages, for those who hold access there`);
    }
  }

  /**
   * Registers the device of the session's person for push (konjir_register_push_device), by its
   * Expo push token and platform, from whichever of their teams the session is in: the device is the
   * person's, and is pushed messages from every team they are a member of. Only from konnect's own
   * app's sign-in (appSession), never a hand-issued session or another client's. Idempotent,
   * renewing when it was last seen, and noting the sign-in it came from, so pushes stop once that
   * sign-in is revoked, lapses or has no open session (LIVE_DEVICE; a sign-in moved to another team
   * keeps its grant, and so its device). One device for each sign-in: any other token registered
   * from the same grant is forgotten. A token another person registered (the same phone, signed in
   * as someone else) moves to the caller. A person keeps at most MAX_PUSH_DEVICES: one more forgets
   * the least recently seen.
   */
  async registerPushDevice(sessionId: string, token: string, platform: string): Promise<{ device: PushDevice }> {
    if (typeof token !== 'string' || !EXPO_PUSH_TOKEN.test(token)) throw new LimitError('token is an Expo push token, ExponentPushToken[…], as the app\'s expo-notifications gives it');
    if (!(PUSH_PLATFORMS as readonly string[]).includes(platform)) throw new LimitError(`platform is one of ${PUSH_PLATFORMS.join(', ')}`);
    const s = await this.session(sessionId);
    this.personsOwn(s, 'registers a device for push');
    // Only from konnect's app's own sign-in: a device then hears every team the person is in, so no
    // other client's token, no hand-issued session and no stolen access token of another app's may name one.
    const { grant_id: grant } = await this.appSession(this.db, sessionId, { does: 'registers a device for push', doing: 'registering a device for push', instead: 'sign in with konnect\'s app' });
    return this.inTransaction(async (tx) => {
      await this.pushMember(tx, s);
      await tx.exec('set local role kj_system');
      const row = (await tx.query<{ token: string; platform: PushPlatform; created_at: Date | string; last_seen_at: Date | string }>(
        `insert into push_device(token, actor_id, platform, grant_id) values ($1, $2, $3, $4)
         on conflict (token) do update set
           created_at = case when push_device.actor_id = excluded.actor_id then push_device.created_at else clock_timestamp() end,
           actor_id = excluded.actor_id, platform = excluded.platform, grant_id = excluded.grant_id, last_seen_at = clock_timestamp()
         returning token, platform, created_at, last_seen_at`, [token, s.actor_id, platform, grant])).rows[0];
      // One device for each sign-in: the app registering its token again, as it does at launch, evicts any other token named from its grant.
      await tx.query(`delete from push_device where grant_id = $1 and token <> $2`, [grant, token]);
      await tx.query(
        `delete from push_device where actor_id = $1 and token not in (
           select token from push_device where actor_id = $1 order by last_seen_at desc, token limit $2)`,
        [s.actor_id, MAX_PUSH_DEVICES]);
      return { device: { token: row.token, platform: row.platform, created_at: iso(row.created_at)!, last_seen_at: iso(row.last_seen_at)! } };
    });
  }

  /**
   * Forgets a device of the session's person (konjir_unregister_push_device), as the app does when
   * it signs out: nothing more is pushed to it from any team, and the audit log says so, in the
   * session's team, by its platform, never its token. `unregistered` is false when the caller had no
   * such device, whoever else may have.
   */
  async unregisterPushDevice(sessionId: string, token: string): Promise<{ unregistered: boolean }> {
    if (typeof token !== 'string' || !token) throw new LimitError('token is the Expo push token the app registered');
    const s = await this.session(sessionId);
    this.personsOwn(s, 'unregisters a device');
    await this.appSession(this.db, sessionId, { does: 'unregisters a device', doing: 'unregistering a device', instead: 'sign in with konnect\'s app' });
    return this.inTransaction(async (tx) => {
      // As konnect's own login, not kj_system: the audit log is written by it alone (0024).
      const gone = (await tx.query<{ platform: PushPlatform }>(
        `delete from push_device where token = $1 and actor_id = $2 returning platform`, [token, s.actor_id])).rows[0];
      if (gone) await audit(tx, s.actor_id, 'push_device.unregistered', { team: s.team, subject: s.actor_id, detail: { platform: gone.platform } });
      return { unregistered: !!gone };
    });
  }

  /**
   * Registers a browser's web push subscription for the session's person (konjir_register_web_push,
   * migration 0067), as registerPushDevice does a phone's token: only from konnect's own sign-in
   * (appSession), the person's: in a browser that is konnect's own web sign-in, the session cookie
   * konnect shares with konnect's pages (konjir-web, prototype item 8), whose token no script holds.
   * Pushed messages from every team they are a member of while that
   * sign-in is live. Idempotent, renewing when it was last seen; an endpoint someone else registered
   * moves to the caller. One subscription for each sign-in: any other from the same grant is
   * forgotten. The endpoint must be a known push service's (webPushEndpoint), so konnect never posts
   * to an address a caller chose.
   */
  async registerWebPush(sessionId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<{ subscription: WebPushSubscription }> {
    const endpoint = webPushEndpoint(sub?.endpoint, this.push.localEndpoints);
    const p256dh = sub?.keys?.p256dh, auth = sub?.keys?.auth;
    if (typeof p256dh !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(p256dh)) throw new LimitError('keys.p256dh is the subscription\'s P-256 public key, 65 bytes in base64url, as PushSubscription.toJSON() gives it');
    if (typeof auth !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(auth)) throw new LimitError('keys.auth is the subscription\'s 16-byte secret in base64url, as PushSubscription.toJSON() gives it');
    const s = await this.session(sessionId);
    this.personsOwn(s, 'subscribes to push');
    const { grant_id: grant } = await this.appSession(this.db, sessionId, { does: 'subscribes to push', doing: 'subscribing to push', instead: 'sign in with konnect' }, false, { web: true });
    return this.inTransaction(async (tx) => {
      await this.pushMember(tx, s);
      await tx.exec('set local role kj_system');
      const row = (await tx.query<{ endpoint: string; created_at: Date | string; last_seen_at: Date | string }>(
        `insert into web_push_subscription(endpoint, actor_id, p256dh, auth, grant_id) values ($1, $2, $3, $4, $5)
         on conflict (endpoint) do update set
           created_at = case when web_push_subscription.actor_id = excluded.actor_id then web_push_subscription.created_at else clock_timestamp() end,
           actor_id = excluded.actor_id, p256dh = excluded.p256dh, auth = excluded.auth, grant_id = excluded.grant_id, last_seen_at = clock_timestamp()
         returning endpoint, created_at, last_seen_at`, [endpoint, s.actor_id, p256dh, auth, grant])).rows[0];
      await tx.query(`delete from web_push_subscription where grant_id = $1 and endpoint <> $2`, [grant, endpoint]);
      await tx.query(
        `delete from web_push_subscription where actor_id = $1 and endpoint not in (
           select endpoint from web_push_subscription where actor_id = $1 order by last_seen_at desc, endpoint limit $2)`,
        [s.actor_id, MAX_PUSH_DEVICES]);
      return { subscription: { endpoint: row.endpoint, created_at: iso(row.created_at)!, last_seen_at: iso(row.last_seen_at)! } };
    });
  }

  /** Forgets a web push subscription of the session's person (konjir_unregister_web_push), as konnect does when push is turned off or it signs out. */
  async unregisterWebPush(sessionId: string, endpoint: string): Promise<{ unregistered: boolean }> {
    if (typeof endpoint !== 'string' || !endpoint) throw new LimitError('endpoint is the subscription\'s endpoint');
    const s = await this.session(sessionId);
    this.personsOwn(s, 'unsubscribes from push');
    await this.appSession(this.db, sessionId, { does: 'unsubscribes from push', doing: 'unsubscribing from push', instead: 'sign in with konnect' }, false, { web: true });
    return this.inTransaction(async (tx) => {
      // As konnect's own login, not kj_system: the audit log is written by it alone (0024).
      const gone = (await tx.query(`delete from web_push_subscription where endpoint = $1 and actor_id = $2 returning endpoint`, [endpoint, s.actor_id])).rows.length > 0;
      if (gone) await audit(tx, s.actor_id, 'web_push.unregistered', { team: s.team, subject: s.actor_id, detail: { service: new URL(endpoint).host } });
      return { unregistered: gone };
    });
  }

  /**
   * konnect's VAPID key pair (RFC 8292, migration 0067), as the server signs web pushes with it: the one
   * `given` (KONJIR_VAPID_PUBLIC_KEY and _PRIVATE_KEY), or the one kept in the database, made with
   * `make` on first start. A key other than the one subscriptions were made to drops them all, since
   * a push service refuses a push signed by another key; konnect subscribes again. Base64url: the
   * public key's 65 bytes uncompressed, the private key's 32.
   */
  async webPushVapid(given: { publicKey: string; privateKey: string } | null, make: () => { publicKey: string; privateKey: string }): Promise<{ publicKey: string; privateKey: string; dropped: number }> {
    // Nothing to change, nothing written: so a server on a read-only copy (deploy/recovery-verify.cjs) starts.
    const kept = (await this.db.query<{ public_key: string; private_key: string | null }>(`select public_key, private_key from web_push_vapid where id = 1`)).rows[0];
    if (kept && (given ? kept.public_key === given.publicKey && !kept.private_key : kept.private_key)) return { ...(given ?? { publicKey: kept.public_key, privateKey: kept.private_key! }), dropped: 0 };
    return this.inTransaction(async (tx) => {
      await tx.query(`lock table web_push_vapid in exclusive mode`);
      const row = (await tx.query<{ public_key: string; private_key: string | null }>(`select public_key, private_key from web_push_vapid where id = 1`)).rows[0];
      const keys = given ?? (row?.private_key ? { publicKey: row.public_key, privateKey: row.private_key } : make());
      let dropped = 0;
      if (row?.public_key !== keys.publicKey) {
        if (row) dropped = (await tx.query(`delete from web_push_subscription returning endpoint`)).rows.length;
        await tx.query(
          `insert into web_push_vapid(id, public_key, private_key) values (1, $1, $2)
           on conflict (id) do update set public_key = excluded.public_key, private_key = excluded.private_key, created_at = clock_timestamp()`,
          [keys.publicKey, given ? null : keys.privateKey]);
      } else if (given && row.private_key) {
        // The same key, now given: it lives in the environment alone.
        await tx.query(`update web_push_vapid set private_key = null where id = 1`);
      }
      return { ...keys, dropped };
    });
  }

  /** In `q`, a person's notification prefs in a team, the default without a row, muted channels by name. */
  private async prefsIn(q: Q, team: string, actor: string, members?: { id: string; kind: ActorKind; owner_id: string | null }[]): Promise<NotificationPrefs> {
    const row = (await q.query<{ level: NotificationLevel; muted: string[]; hide_preview: boolean; agents: Record<string, string> }>(
      `select level, muted, hide_preview, agents from notification_pref where team_id = $1 and actor_id = $2`, [team, actor])).rows[0];
    const muted = row?.muted.length ? (await q.query<{ name: string }>(
      `select name from channel where team_id = $1 and deleted_at is null and id = any($2::text[]) order by name collate "C"`, [team, row.muted])).rows.map((r) => r.name) : [];
    // Each of their own agents in the team, by name, with its default where they chose nothing.
    const mine = (members ?? await this.membersIn(q, team)).filter((h) => h.kind === 'agent' && h.owner_id === actor).map((h) => h.id).sort();
    const chosen = (row?.agents ?? {}) as Record<string, AgentNotifyLevel>;
    const agents = Object.fromEntries(mine.map((a) => [a, (AGENT_NOTIFY_LEVELS as readonly string[]).includes(chosen[a]) ? chosen[a] : DEFAULT_AGENT_NOTIFY]));
    return { team, level: row?.level ?? DEFAULT_NOTIFICATION_LEVEL, muted_channels: muted, hide_preview: row?.hide_preview ?? false, agents };
  }

  /**
   * Sets what the session's person is pushed of in its team (konjir_set_notification_prefs): a
   * level (NOTIFICATION_LEVELS); when given, the channels they mute, by name, which replace the
   * ones muted before; and when given, hide_preview, whether their pushes carry none of a message's
   * words. Left out, each stays as it was (no muted channel, previews shown, at first). A muted
   * channel pushes nothing, a mention there included. Every name must be a channel of the team.
   * `agents`, when given, sets for each of their own agents it names (`<label>`, `<you>/<label>` or
   * its name) what they are pushed of it (AGENT_NOTIFY_LEVELS); the agents it leaves out keep theirs.
   */
  async setNotificationPrefs(sessionId: string, prefs: { level: string; muted_channels?: string[] | null; hide_preview?: boolean | null; agents?: Record<string, string> | null }): Promise<NotificationPrefs> {
    if (!(NOTIFICATION_LEVELS as readonly string[]).includes(prefs.level)) throw new LimitError(`level is one of ${NOTIFICATION_LEVELS.join(', ')}`);
    const hide = prefs.hide_preview ?? null;
    if (hide !== null && typeof hide !== 'boolean') throw new LimitError('hide_preview is true or false');
    const asked = prefs.muted_channels ?? null;
    if (asked !== null && (!Array.isArray(asked) || asked.some((c) => typeof c !== 'string'))) throw new LimitError('muted_channels is a list of channels\' names');
    if (asked !== null && asked.length > MAX_CHANNELS) throw new LimitError(`muted_channels names at most ${MAX_CHANNELS} channels, as many as a team holds`);
    const names = asked === null ? null : [...new Set(asked.map(channelName))];
    const agentsAsked = prefs.agents ?? null;
    if (agentsAsked !== null && (typeof agentsAsked !== 'object' || Array.isArray(agentsAsked))) throw new LimitError('agents maps each of your agents, by label, to never, stuck or all');
    for (const v of Object.values(agentsAsked ?? {})) if (!(AGENT_NOTIFY_LEVELS as readonly string[]).includes(v)) throw new LimitError(`each agent's choice is one of ${AGENT_NOTIFY_LEVELS.join(', ')}`);
    const s = await this.session(sessionId);
    this.personsOwn(s, 'chooses what they are told of');
    await this.appSession(this.db, sessionId, { does: 'chooses what they are told of', doing: 'choosing what you are told of', instead: 'sign in with konnect\'s app' });
    return this.inTransaction(async (tx) => {
      await this.pushMember(tx, s);
      let muted: string[] | null = null;
      if (names !== null) {
        const found = (await tx.query<{ id: string; name: string }>(`select id, name from channel where team_id = $1 and deleted_at is null and name = any($2::text[])`, [s.team, names])).rows;
        const missing = names.filter((n) => !found.some((c) => c.name === n));
        if (missing.length) throw new LimitError(`team ${s.team} has no channel ${missing.map((n) => `#${n}`).join(', ')}: konjir_list_channels lists its channels`);
        muted = found.map((c) => c.id).sort();
      }
      // Each agent named must be the person's own, a member here: by label, <you>/<label> or its name.
      let agents: Record<string, string> | null = null;
      // Read before the role below, which reads no access.
      const members = await this.membersIn(tx, s.team);
      if (agentsAsked !== null) {
        const mine = new Set(members.filter((h) => h.kind === 'agent' && h.owner_id === s.actor_id).map((h) => h.id));
        agents = {};
        for (const [given, v] of Object.entries(agentsAsked)) {
          const n = given.trim().replace(/^@/, '');
          const id = n.includes('/') ? memberName(n) : mine.has(`${s.actor_id}-${n}`) ? `${s.actor_id}-${n}` : n;
          if (!mine.has(id)) throw new LimitError(`${n} names no agent of yours in team ${s.team}: agents maps your own agents here, by label`);
          agents[id] = v;
        }
      }
      await tx.exec('set local role kj_system');
      await tx.query(
        `insert into notification_pref(team_id, actor_id, level, muted, hide_preview, agents) values ($1, $2, $3, coalesce($4::text[], '{}'), coalesce($5::boolean, false), coalesce($6::jsonb, '{}'))
         on conflict (team_id, actor_id) do update set level = excluded.level,
           muted = case when $4::text[] is null then notification_pref.muted else excluded.muted end,
           hide_preview = coalesce($5::boolean, notification_pref.hide_preview),
           agents = notification_pref.agents || coalesce($6::jsonb, '{}'), updated_at = clock_timestamp()`,
        [s.team, s.actor_id, prefs.level, muted, hide, agents === null ? null : JSON.stringify(agents)]);
      return this.prefsIn(tx, s.team, s.actor_id, members);
    });
  }

  /** What the session's person is pushed of in its team (konjir_get_notification_prefs): mentions_and_dms and no muted channel until they choose. */
  async notificationPrefs(sessionId: string): Promise<NotificationPrefs> {
    const s = await this.session(sessionId);
    this.personsOwn(s, 'has notification prefs');
    await this.appSession(this.db, sessionId, { does: 'has notification prefs', doing: 'notification prefs', instead: 'sign in with konnect\'s app' });
    if (!(await this.isMember(this.db, s.team, s.actor_id))) {
      throw new AccessError(`${s.actor_id} is not a member of kolab ${s.team}: pushes are of its messages, for those who hold access there`);
    }
    return this.prefsIn(this.db, s.team, s.actor_id);
  }

  /**
   * A person's unread in one team: their unread direct messages, and in each channel their unread
   * if they follow it or their unread mentions if not, each counted up to UNREAD_COUNT_CEILING as
   * their answers count it, and the sum at most UNREAD_COUNT_CEILING.
   */
  private async unreadIn(team: string, actor: string): Promise<number> {
    const dms = (await this.db.query<{ n: number }>(
      `select count(*)::int as n from (select 1 from message m where m.team_id = $1 and m.sent_to = $2
          and not exists (select 1 from message_receipt r where r.message_id = m.id) and not ${CLEARED('$2')} limit $3) z`, [team, actor, UNREAD_COUNT_CEILING])).rows[0].n;
    const channels = await this.channelCounts(this.db, { team, actor_id: actor, kind: 'person' } as Session);
    const inChannels = channels.reduce((n, c) => { const k = counted(c); return n + (c.following ? k.unread : k.mentions); }, 0);
    return Math.min(dms + inChannels, UNREAD_COUNT_CEILING);
  }

  /**
   * A push's badge, one number on a device that hears every team: the sum of the person's unread in
   * each team they are a member of now (unreadIn: by their own access, not archived, as a
   * choose:kolab sign-in lists them), at most UNREAD_COUNT_CEILING.
   */
  private async badgeOf(actor: string): Promise<number> {
    let n = 0;
    for (const team of await this.reachable(actor)) {
      if (n >= UNREAD_COUNT_CEILING) break;
      if ((await this.db.query(`select 1 where ${archivedTeamSql('$1::text')}`, [team])).rows.length) continue;
      if (!(await ownerAccess(this.db, actor, team)).level) continue;
      n += await this.unreadIn(team, actor);
    }
    return Math.min(n, UNREAD_COUNT_CEILING);
  }

  /**
   * In `tx`, the send's own transaction, one push job for the message just written (pushJob), when
   * push is on here (`push.send`) and a cheap check finds a recipient who is a person, not its
   * sender, with a live device (LIVE_DEVICE): the job names the message alone, and decides who is
   * told when it runs. So a message that commits has its push job, whatever becomes of this process
   * after. Returns whether it queued one; the caller wakes the worker once the send commits.
   */
  private async enqueuePush(tx: Q, m: { kind: 'dm' | 'channel'; team: string; id: string; recipients: string[] }): Promise<boolean> {
    if (!this.push.send || !m.recipients.length) return false;
    // As konnect's own login, which reads sign-ins and sessions (kj_system reads neither), then back as kj_system to write the job.
    await tx.exec('set local role none');
    const someone = (await tx.query(
      `select 1 from actor a where a.id = any($1::text[]) and a.kind = 'person'
          and ${HAS_LIVE_DEVICE} limit 1`,
      [m.recipients])).rows.length > 0;
    await tx.exec('set local role kj_system');
    if (!someone) return false;
    await tx.query(`insert into outbox(id, kind, team_id, payload) values ($1, 'push', $2, $3)`,
      [outboxId(), m.team, JSON.stringify({ message: m.id, kind: m.kind } satisfies PushPayload)]);
    await this.notifyWork(tx as Db);
    return true;
  }

  /**
   * A push job's message, read again from the message tables as the job runs: who sent it, its
   * words, its team, and whom it signalled when it was sent, as the send decided them: for a direct
   * message its recipient, while they are still a member; for a channel message every member who
   * follows the channel (general without a choice of their own) or is mentioned, but its sender.
   * Undefined once it is gone (its team erased).
   */
  private async messageForPush(id: string, kind: 'dm' | 'channel'): Promise<SentMessage | undefined> {
    if (kind === 'dm') {
      const m = (await this.db.query<{ team_id: string; sent_by: string; sent_to: string; body: string }>(
        `select team_id, sent_by, sent_to, body from message where id = $1`, [id])).rows[0];
      if (!m) return undefined;
      // Its recipient only while still a member, as a channel message's are: one removed since is told nothing.
      const member = (await this.membersIn(this.db, m.team_id)).some((h) => h.id === m.sent_to);
      return { kind: 'dm', team: m.team_id, id, from: m.sent_by, to: m.sent_to, message: m.body, recipients: member ? [m.sent_to] : [] };
    }
    const m = (await this.db.query<{ team_id: string; channel_id: string; channel: string; sent_by: string; body: string; mentions: string[] | null }>(
      `select m.team_id, m.channel_id, c.name as channel, m.sent_by, m.body,
              array(select x.actor_id from channel_mention x where x.message_id = m.id order by x.actor_id) as mentions
         from channel_message m join channel c on c.id = m.channel_id where m.id = $1 and c.deleted_at is null`, [id])).rows[0];
    // Gone, or in a channel deleted since (migration 0076): nothing is pushed.
    if (!m) return undefined;
    const mentions = m.mentions ?? [];
    const choices = new Map((await this.db.query<{ actor_id: string; following: boolean }>(
      `select actor_id, following from channel_follow where channel_id = $1`, [m.channel_id])).rows.map((r) => [r.actor_id, r.following]));
    const recipients = (await this.membersIn(this.db, m.team_id)).map((h) => h.id)
      .filter((h) => h !== m.sent_by && ((choices.get(h) ?? m.channel === GENERAL_CHANNEL) || mentions.includes(h)));
    return { kind: 'channel', team: m.team_id, id, from: m.sent_by, channel: m.channel, channel_id: m.channel_id, message: m.body, mentions, recipients };
  }

  /**
   * Who of a message's recipients is pushed it, and what each is told (pushJob): each recipient who
   * is a person, not its sender, with a device whose sign-in is live (registered from any of their
   * teams), and whom wantsPush says yes to under their prefs in the message's team. `data.team`
   * names that team, which the app switches to. A person's push carries the message's first words
   * only while the server's `push.preview` is on and they haven't chosen hide_preview. Someone with
   * a listen stream open in the message's team on this process (`push.listening`, the server's) is
   * pushed only in their browsers (webOnly, Pushed), whose worker shows it unless that conversation
   * is open and in front; their phones are skipped (they see it there). One listening in another
   * team is pushed as anyone is.
   */
  private async pushNotifications(m: SentMessage): Promise<Pushed[]> {
    const recipients = [...new Set(m.recipients)].filter((r) => r !== m.from);
    if (!recipients.length) return [];
    const listening = this.push.listening?.() ?? [];
    const rows = (await this.db.query<{ actor: string; level: NotificationLevel; muted: boolean; hide: boolean; listening: boolean; has_web: boolean }>(
      `select a.id as actor, coalesce(p.level, $4) as level, coalesce($5::text = any(p.muted), false) as muted,
              coalesce(p.hide_preview, false) as hide,
              exists (select 1 from session s left join oauth_grant g on g.id = s.grant_id
                       where s.id = any($3::text[]) and s.actor_id = a.id and s.team_id = $1 and ${OPEN_SESSION}) as listening,
              ${HAS_LIVE_WEB} as has_web
         from actor a left join notification_pref p on p.team_id = $1 and p.actor_id = a.id
        where a.id = any($2::text[]) and a.kind = 'person'
          and ${HAS_LIVE_DEVICE}
        order by a.id`,
      [m.team, recipients, listening, DEFAULT_NOTIFICATION_LEVEL, m.kind === 'channel' ? m.channel_id : null])).rows;
    const chosen = rows.filter((r) => wantsPush({
      kind: m.kind, level: r.level, muted: r.muted, mentioned: m.kind === 'channel' && m.mentions.includes(r.actor), listening: r.listening && !r.has_web,
    }));
    const title = m.kind === 'dm' ? m.from : `${m.from} in #${m.channel}`;
    const body = this.push.preview ? [...m.message].slice(0, PUSH_PREVIEW_CHARS).join('') : undefined;
    const data: PushData = m.kind === 'dm'
      ? { team: m.team, kind: 'dm', with: m.from, message_id: m.id }
      : { team: m.team, kind: 'channel', channel: m.channel, message_id: m.id };
    const out: Pushed[] = [];
    // No words for a person who hides them, whatever the server's own setting.
    for (const r of chosen) out.push({ actor: r.actor, title, ...(body === undefined || r.hide ? {} : { body }), data, badge: await this.badgeOf(r.actor), ...(r.listening ? { webOnly: true } : {}) });
    return out;
  }

  /**
   * The pushes about one message that its agents' owners get (pushJob), under each owner's prefs
   * for that agent (notification_pref.agents, DEFAULT_AGENT_NOTIFY): for each agent the message is
   * from, to (a direct message) or mentions, whose owner is a person who is a member, with a live
   * device, not its sender, not told of it already (`already`), not listening in the team, and not
   * at level none, one push each, the first that applies: with `all`, a direct message to it or a
   * mention of it from someone else; with `all` or `stuck`, that it is stuck, either capped (its run
   * at the team's agent_reply_cap) or, the message having reached it, with nothing running as it
   * (agentRunning), at most once an hour for each agent (agents_stuck_pushed, claimed atomically;
   * the slots this job claimed are `held`, which pushJob keeps on the job, so a retry still sends
   * them). A channel the owner muted pushes them nothing. `never` pushes nothing.
   */
  private async agentPushes(m: SentMessage, already: string[], held: Set<string>): Promise<Pushed[]> {
    const concerned = [m.from, ...(m.kind === 'dm' ? [m.to] : m.mentions)];
    const readers = await this.readersAmong(this.db, m.team, concerned);
    const owners = [...new Set(readers.values())].filter((o) => o !== m.from && !already.includes(o));
    if (!owners.length) return [];
    const listening = this.push.listening?.() ?? [];
    const rows = new Map((await this.db.query<{ actor: string; level: NotificationLevel; hide: boolean; agents: Record<string, string>; listening: boolean; muted: boolean; has_web: boolean }>(
      `select a.id as actor, coalesce(p.level, $4) as level, coalesce(p.hide_preview, false) as hide, coalesce(p.agents, '{}'::jsonb) as agents,
              coalesce($5::text = any(p.muted), false) as muted,
              exists (select 1 from session s left join oauth_grant g on g.id = s.grant_id
                       where s.id = any($3::text[]) and s.actor_id = a.id and s.team_id = $1 and ${OPEN_SESSION}) as listening,
              ${HAS_LIVE_WEB} as has_web
         from actor a left join notification_pref p on p.team_id = $1 and p.actor_id = a.id
        where a.id = any($2::text[]) and a.kind = 'person'
          and ${HAS_LIVE_DEVICE}`,
      [m.team, owners, listening, DEFAULT_NOTIFICATION_LEVEL, m.kind === 'channel' ? m.channel_id : null])).rows.map((r) => [r.actor, r]));
    const cap = await this.agentReplyCapIn(this.db, m.team);
    const out: Pushed[] = [];
    const done = new Set<string>();
    for (const agent of [...new Set(concerned)]) {
      const owner = readers.get(agent);
      const r = owner ? rows.get(owner) : undefined;
      // A channel the owner muted pushes them nothing of it, of their agents neither.
      if (!owner || !r || done.has(owner) || r.level === 'none' || (r.listening && !r.has_web) || r.muted) continue;
      const choice = (AGENT_NOTIFY_LEVELS as readonly string[]).includes(r.agents[agent]) ? r.agents[agent] as AgentNotifyLevel : DEFAULT_AGENT_NOTIFY;
      if (choice === 'never') continue;
      const reached = agent !== m.from;
      let reason: 'message' | 'mention' | 'capped' | 'not_running' | undefined;
      if (choice === 'all' && reached) reason = m.kind === 'dm' ? 'message' : 'mention';
      else if (await this.agentCapped(m.team, agent, cap)) reason = 'capped';
      else if (reached && !(await this.agentRunning(m.team, agent, listening))) reason = 'not_running';
      if (!reason) continue;
      // Stuck at most once an hour for each agent: the slot is claimed in one statement, so two jobs
      // at once push once; one this job claimed already (`held`, kept on the job) is its own on a retry.
      const slot = `${owner} ${agent}`;
      if (reason === 'capped' || reason === 'not_running') {
        if (!held.has(slot)) {
          if (!(await this.claimStuckPush(m.team, owner, agent))) continue;
          held.add(slot);
        }
      }
      done.add(owner);
      const name = agentDisplay(agent, owner);
      const words = reason === 'message' || reason === 'mention';
      const body = words ? (this.push.preview && !r.hide ? [...m.message].slice(0, PUSH_PREVIEW_CHARS).join('') : undefined)
        : reason === 'capped' ? 'It has reached the reply cap: its messages wake no agent until a person writes in the team.'
          : 'A message waits for it, and nothing is running as it.';
      const title = reason === 'message' ? `${m.from} to ${name}` : reason === 'mention' ? `${m.from} in #${(m as { channel: string }).channel}, to ${name}`
        : reason === 'capped' ? `${name} is stuck` : `${name} isn't running`;
      out.push({
        actor: owner, title, ...(body === undefined ? {} : { body }), badge: await this.badgeOf(owner),
        data: { team: m.team, kind: 'agent', agent, reason, message_id: m.id, ...(m.kind === 'dm' ? { with: agent === m.from ? m.to : m.from } : { channel: m.channel }) },
        ...(r.listening ? { webOnly: true } : {}),
      });
    }
    return out;
  }

  /**
   * The push that `said.agent` said it is stuck in `team` (agentSaidStuck), to its owner alone, a
   * person who is a member with a live device, under their prefs as a message's stuck push is
   * (agentPushes): none at level none, while they listen in the team, or with `never` for the agent;
   * and at most once an hour for each agent, the same hour a message's stuck push claims
   * (agents_stuck_pushed; a slot this job claimed already, `held`, is its own on a retry). Its body is
   * the line the agent gave for its owner, unless previews are off here or for the owner; then, and
   * with no line, words of konnect's own.
   */
  private async saidPush(team: string, said: NonNullable<PushPayload['said']>, held: Set<string>): Promise<Pushed[]> {
    const { agent, state } = said;
    const owner = (await this.readersAmong(this.db, team, [agent])).get(agent);
    if (!owner) return [];
    const listening = this.push.listening?.() ?? [];
    const r = (await this.db.query<{ level: NotificationLevel; hide: boolean; agents: Record<string, string>; listening: boolean; has_web: boolean }>(
      `select coalesce(p.level, $4) as level, coalesce(p.hide_preview, false) as hide, coalesce(p.agents, '{}'::jsonb) as agents,
              exists (select 1 from session s left join oauth_grant g on g.id = s.grant_id
                       where s.id = any($3::text[]) and s.actor_id = a.id and s.team_id = $1 and ${OPEN_SESSION}) as listening,
              ${HAS_LIVE_WEB} as has_web
         from actor a left join notification_pref p on p.team_id = $1 and p.actor_id = a.id
        where a.id = $2 and a.kind = 'person'
          and ${HAS_LIVE_DEVICE}`,
      [team, owner, listening, DEFAULT_NOTIFICATION_LEVEL])).rows[0];
    if (!r || r.level === 'none' || (r.listening && !r.has_web)) return [];
    const choice = (AGENT_NOTIFY_LEVELS as readonly string[]).includes(r.agents[agent]) ? r.agents[agent] as AgentNotifyLevel : DEFAULT_AGENT_NOTIFY;
    if (choice === 'never') return [];
    const slot = `${owner} ${agent}`;
    if (!held.has(slot)) {
      if (!(await this.claimStuckPush(team, owner, agent))) return [];
      held.add(slot);
    }
    const note = this.push.preview && !r.hide ? stateNote(said.note) : undefined;
    const body = note ?? (state === 'blocked' ? 'It waits for your answer, where it runs.' : 'Its last turn ended in an error, and it does nothing more until you look.');
    return [{ actor: owner, title: `${agentDisplay(agent, owner)} is stuck`, body, badge: await this.badgeOf(owner), data: { team: team, kind: 'agent', agent, reason: state }, ...(r.listening ? { webOnly: true } : {}) }];
  }

  /**
   * An agent's own session said it is stuck (konjir_say_state with blocked or failed; the server
   * calls this when it starts saying so, never at each repeat): queues one push job for its owner
   * (saidPush), which decides as it runs whether they are told. Nothing is queued while push is off
   * here, for an agent with no owner who is a person and a member with a live device (an
   * organization's agent has none), while the hour's stuck push for the agent is spent, or while a
   * job for the agent already waits, or while its owner listens in the team. The job carries the
   * agent's line for its owner, at most MAX_AGENT_STATE_NOTE characters, unless previews are off here
   * or by the owner's choice (saidPush looks again as it sends), and is gone once it has run, when
   * the team or the agent is archived, and when its owner deletes their account. A person's session
   * is refused, as agentStateSession refuses it. Whether it queued one.
   */
  async agentSaidStuck(sessionId: string, state: 'blocked' | 'failed', note?: string): Promise<{ queued: boolean }> {
    const me = await this.agentStateSession(sessionId);
    if (state !== 'blocked' && state !== 'failed') throw new LimitError('only blocked and failed are stuck');
    if (!this.push.send) return { queued: false };
    const queued = await this.inTransaction(async (tx) => {
      // As konnect's own login, which reads sign-ins (kj_system doesn't), then as kj_system to write the job.
      const owner = (await this.readersAmong(tx, me.team, [me.actor])).get(me.actor);
      if (!owner) return false;
      const device = (await tx.query(
        `select 1 from actor a where a.id = $1 and a.kind = 'person'
            and ${HAS_LIVE_DEVICE}`, [owner])).rows.length > 0;
      if (!device) return false;
      // Listening in the team, they see it there: no job is queued that would push no one, however often the agent's state flips;
      // unless a browser of theirs would still be pushed (Pushed: its worker decides whether to show it).
      const heard = this.push.listening?.() ?? [];
      if (heard.length && (await tx.query(
        `select 1 from session s left join oauth_grant g on g.id = s.grant_id where s.id = any($3::text[]) and s.actor_id = $2 and s.team_id = $1 and ${OPEN_SESSION}
            and not exists (select 1 from actor a where a.id = $2 and ${HAS_LIVE_WEB}) limit 1`,
        [me.team, owner, heard])).rows.length) return false;
      await tx.exec('set local role kj_system');
      const spent = (await tx.query(
        `select 1 from notification_pref p where p.team_id = $1 and p.actor_id = $2
            and (p.level = 'none' or p.agents->>$3 = 'never' or (p.agents_stuck_pushed->>$3)::timestamptz >= clock_timestamp() - make_interval(secs => $4))
         union all
         select 1 from outbox o where o.kind = 'push' and o.team_id = $1 and o.state = 'pending' and o.payload->'said'->>'agent' = $3 limit 1`,
        [me.team, owner, me.actor, AGENT_STUCK_PUSH_EVERY_S])).rows.length > 0;
      if (spent) return false;
      // No words wait in the outbox that no push would carry: with previews off here, or by the owner's choice, the job holds no line.
      const hidden = !this.push.preview || (await tx.query(`select 1 from notification_pref where team_id = $1 and actor_id = $2 and hide_preview`, [me.team, owner])).rows.length > 0;
      const line = hidden ? undefined : stateNote(note);
      await tx.query(`insert into outbox(id, kind, team_id, payload) values ($1, 'push', $2, $3)`,
        [outboxId(), me.team, JSON.stringify({ said: { agent: me.actor, state, ...(line ? { note: line } : {}) } } satisfies PushPayload)]);
      await this.notifyWork(tx as Db);
      return true;
    });
    if (queued) this.wake();
    return { queued };
  }

  /** Whether `agent`'s run in `team` since a person last wrote there has reached `cap` (countRun), so its further messages wake no agent. */
  private async agentCapped(team: string, agent: string, cap: number): Promise<boolean> {
    return (await this.agentPastCap(team, agent, cap)) > 0;
  }

  /**
   * How far `agent`'s run in `team` since a person last wrote there is at or past `cap` (countRun):
   * 1 for the message that reached it, and one more for each after, which woke no agent; 0 below it.
   */
  private async agentPastCap(team: string, agent: string, cap: number): Promise<number> {
    const r = (await this.db.query<{ run: number; seq: string; chat: string | null }>(
      `select a.run, a.person_seq::text as seq, (select c.person_seq::text from team_chat c where c.team_id = a.team_id) as chat
         from team_chat_agent a where a.team_id = $1 and a.actor_id = $2`, [team, agent])).rows[0];
    return r ? pastCap(r, cap) : 0;
  }

  /**
   * Whether something runs as `agent` in `team`, as konjir_list_my_agents_status reads it: it said
   * so lately (push.agentRunning, the server's AgentStates), or a listen stream of its open session
   * is open on this process.
   */
  private async agentRunning(team: string, agent: string, listening: string[]): Promise<boolean> {
    if (this.push.agentRunning?.(team, agent)) return true;
    return (await this.db.query(
      `select 1 from session s left join oauth_grant g on g.id = s.grant_id where s.id = any($3::text[]) and s.actor_id = $2 and s.team_id = $1 and ${OPEN_SESSION} limit 1`,
      [team, agent, listening])).rows.length > 0;
  }

  /** Claims, for `owner`, the hour's one push that `agent` is stuck (AGENT_STUCK_PUSH_EVERY_S): whether it was free. */
  private async claimStuckPush(team: string, owner: string, agent: string): Promise<boolean> {
    return this.inTransaction(async (tx) => {
      await tx.exec('set local role kj_system');
      return (await tx.query(
        `insert into notification_pref(team_id, actor_id, level, agents_stuck_pushed) values ($1, $2, $4, jsonb_build_object($3::text, clock_timestamp()))
         on conflict (team_id, actor_id) do update set agents_stuck_pushed = notification_pref.agents_stuck_pushed || jsonb_build_object($3::text, clock_timestamp())
          where notification_pref.agents_stuck_pushed->>$3 is null
             or (notification_pref.agents_stuck_pushed->>$3)::timestamptz < clock_timestamp() - make_interval(secs => $5)
         returning 1`, [team, owner, agent, DEFAULT_NOTIFICATION_LEVEL, AGENT_STUCK_PUSH_EVERY_S])).rows.length > 0;
    });
  }

  /**
   * A push job's work, in the outbox's push lane (drainOutbox): the message it names read again
   * (messageForPush), who is told and what decided now (pushNotifications), and each person's push
   * to each of their live devices, through `push.send`, PUSH_BATCH at a time. A device whose token
   * comes back unregistered is forgotten. Each batch sent is recorded on the job, so a job retried
   * after the service failed part way (send throws: the job is tried again with its own backoff,
   * PUSH_MAX_ATTEMPTS times, then dropped) sends each once. With push off on this process from the
   * start (no `push.send`), it is dropped, and says so; so is one older than PUSH_MAX_AGE_S (an
   * archived team's jobs wait until it is unarchived); a message gone since is nothing to push.
   */
  private async pushJob(job: OutboxJob, claim: Claim): Promise<void> {
    const send = this.push.send;
    const p = job.payload as PushPayload | null;
    if (!send) {
      log.warn(`push job ${job.id} dropped: push is off on this server`, { event: 'push_dropped', id: job.id, team: job.team_id });
      return;
    }
    if (!p?.message && !p?.said && !p?.question) return;
    // Stale: a push is news only while it is fresh. A job left waiting (its team archived, then
    // unarchived, or every process down) is dropped, and says so, rather than pushing old messages.
    const age = (await this.db.query<{ s: number | string }>(`select extract(epoch from clock_timestamp() - created_at) as s from outbox where id = $1`, [job.id])).rows[0];
    if (age && Number(age.s) > PUSH_MAX_AGE_S) {
      log.info(`push job ${job.id} dropped: it waited ${Math.round(Number(age.s))} s, longer than a push is worth (${PUSH_MAX_AGE_S} s)`, { event: 'push_job_stale', id: job.id, team: job.team_id });
      return;
    }
    // The stuck slots it claims are kept on the job before anything is sent, so a retry sends them still.
    const held = new Set(p.stuck ?? []);
    const before = held.size;
    let notifications: Pushed[];
    if (p.message) {
      const m = await this.messageForPush(p.message, p.kind ?? 'dm');
      if (!m) return;
      const told = await this.pushNotifications(m);
      // Then each agent's owner it concerns, under their prefs for that agent, once per person.
      notifications = [...told, ...await this.agentPushes(m, told.map((n) => n.actor), held)];
    } else if (p.said) {
      notifications = await this.saidPush(job.team_id, p.said, held);
    } else {
      notifications = await this.questionPush(job.team_id, p.question!, held);
    }
    if (held.size > before) await this.db.query(`update outbox set payload = jsonb_set(payload, '{stuck}', $2::jsonb) where claim = $1`, [claim.token, JSON.stringify([...held])]);
    if (!notifications.length) return;
    const sent = new Set(p.sent ?? []);
    // Each person's devices, then their browsers' web push subscriptions (0067).
    const devices = (await this.db.query<{ token: string; actor_id: string; p256dh: string | null; auth: string | null }>(
      `select * from (
         select d.token, d.actor_id, null::text as p256dh, null::text as auth from push_device d left join oauth_grant dg on dg.id = d.grant_id
          where d.actor_id = any($1::text[]) and ${LIVE_DEVICE}
         union all
         select d.endpoint, d.actor_id, d.p256dh, d.auth from web_push_subscription d left join oauth_grant dg on dg.id = d.grant_id
          where d.actor_id = any($1::text[]) and ${LIVE_DEVICE}) t
        order by actor_id, token`,
      [notifications.map((n) => n.actor)])).rows;
    const of = new Map(notifications.map((n) => [n.actor, n]));
    // A person listening in the team (webOnly): their browsers alone, never their phones.
    const messages: PushMessage[] = devices.filter((d) => !sent.has(d.token) && !(of.get(d.actor_id)!.webOnly && !d.p256dh)).map((d) => {
      const { actor: _, webOnly: __, ...n } = of.get(d.actor_id)!;
      return { to: d.token, ...n, sound: 'default' as const, ...(d.p256dh && d.auth ? { web: { p256dh: d.p256dh, auth: d.auth } } : {}) };
    });
    for (let i = 0; i < messages.length; i += PUSH_BATCH) {
      claim.check();
      const batch = messages.slice(i, i + PUSH_BATCH);
      const tickets = await send(batch);
      const gone: string[] = [];
      batch.forEach((msg, j) => {
        sent.add(msg.to);
        const t = tickets[j];
        if (t?.ok) return;
        if (t?.unregistered) gone.push(msg.to);
        else log.warn(`a push of ${p.message ? `message ${p.message}` : `agent ${p.said!.agent}'s state`} in team ${job.team_id} was refused: ${t?.error ?? 'no ticket came back for it'}`, { event: 'push_refused', team: job.team_id, error: t?.error });
      });
      if (gone.length) {
        const forgot = await this.db.query(`delete from push_device where token = any($1::text[]) returning token`, [gone]);
        if (forgot.rows.length) log.info(`forgot ${forgot.rows.length} device(s) Expo says are no longer registered`, { event: 'push_device_forgotten', team: job.team_id, devices: forgot.rows.length });
        // A push service's 404 or 410 (0067): the subscription is gone, as a device Expo no longer knows.
        const ended = await this.db.query(`delete from web_push_subscription where endpoint = any($1::text[]) returning endpoint`, [gone]);
        if (ended.rows.length) log.info(`forgot ${ended.rows.length} web push subscription(s) their push service says are gone`, { event: 'web_push_forgotten', team: job.team_id, subscriptions: ended.rows.length });
      }
      await this.db.query(`update outbox set payload = jsonb_set(payload, '{sent}', $2::jsonb) where claim = $1`, [claim.token, JSON.stringify([...sent])]);
    }
  }

  // ---- leases in a team (migration 0054) ----------------------------------------

  /** In `q`, the names of the team's members, refusing a session whose actor is none (a reader of a public team holds nothing). */
  private async leaseMembers(q: Q, s: Session): Promise<string[]> {
    const members = (await this.membersIn(q, s.team)).map((h) => h.id);
    if (!members.includes(s.actor_id)) throw new AccessError(notInLeases(s));
    return members;
  }

  /**
   * In `tx`, takes the team's lease lock, after the shared access lock its transaction holds, and
   * returns the one moment (Postgres's text for it, microseconds kept) against which the transaction
   * judges every lease's liveness and stamps what it writes, so no lease expires between one
   * statement and the next and is judged both ways. Claims, releases and breaks in a team run one
   * at a time under it, so none acts on a row another replaced meanwhile.
   */
  private async leaseLock(tx: Q, team: string): Promise<string> {
    await tx.query(`select pg_advisory_xact_lock(hashtext('team_lease'), hashtext($1))`, [team]);
    return (await tx.query<{ at: string }>(`select clock_timestamp()::text as at`)).rows[0].at;
  }

  /**
   * In `q`, the live lease of the team named `name` at `at`: not ended, not expired, and held by one
   * of `members`; or null. With `key`, its claimed_at as Postgres's text, which tells this holding of
   * the name from any later one, so a write can apply to it alone.
   */
  private async liveLease(q: Q, team: string, name: string, members: string[], at: string): Promise<(Lease & { key: string }) | null> {
    const r = (await q.query<LeaseRow & { key: string }>(
      `select ${LEASE_COLUMNS}, l.claimed_at::text as key from team_lease l
        where l.team_id = $1 and l.name = $2 and ${LIVE_LEASE('$4')} and l.holder = any($3::text[])`,
      [team, name, members, at])).rows[0];
    return r ? { ...leaseOf(r), key: r.key } : null;
  }

  /**
   * In `tx`, ends the lease `held` (as liveLease found it) as by `by`, at `at`: only that holding of
   * the name, and only while it is live, so a lease claimed since, by anyone, is never ended by it.
   * Whether it ended.
   */
  private async endLease(tx: Q, team: string, held: Lease & { key: string }, by: string, at: string): Promise<boolean> {
    return (await tx.query(
      `update team_lease l set ended_at = $5::timestamptz, ended_by = $6
        where l.team_id = $1 and l.name = $2 and l.holder = $3 and l.claimed_at = $4::timestamptz and ${LIVE_LEASE('$5')}
       returning l.name`, [team, held.name, held.holder, held.key, at, by])).rows.length > 0;
  }

  /**
   * The session's actor claims a lease on `name` in its team (konjir_claim_lease), for `seconds`
   * (DEFAULT_LEASE_SECONDS when not given), with an optional note others see. Free, expired, ended
   * or held by someone who is no longer a member: the caller holds it now. Already the caller's: it
   * is renewed to run `seconds` from now, its note replaced when one is given. Someone else's: not an
   * error, but `claimed: false` with their lease, so the caller can say who holds it and until when.
   * Claims in a team take its lease lock (leaseLock), so of two claimants of one free name exactly
   * one wins and the other sees the winner's lease, and MAX_LEASES_PER_MEMBER and MAX_LEASES hold;
   * every lease is judged at the lock's one moment. Each claim first deletes the team's leases that
   * are free, so they never pile up.
   */
  async claimLease(sessionId: string, name: string, opts: { seconds?: number | null; note?: string | null } = {}): Promise<{ claimed: true; renewed: boolean; lease: Lease } | { claimed: false; lease: Lease }> {
    checkLeaseName(name);
    const seconds = opts.seconds ?? DEFAULT_LEASE_SECONDS;
    if (!Number.isInteger(seconds) || seconds < MIN_LEASE_SECONDS || seconds > MAX_LEASE_SECONDS) {
      throw new LimitError(`seconds is how long the lease is held: a whole number from ${MIN_LEASE_SECONDS} to ${MAX_LEASE_SECONDS} (${MAX_LEASE_SECONDS / 3600} hours); ${DEFAULT_LEASE_SECONDS} when left out`);
    }
    const note = opts.note === undefined || opts.note === null || opts.note === '' ? null : opts.note;
    checkLeaseNote(note);
    const s = await this.session(sessionId);
    return this.inTransaction(async (tx) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      const members = await this.leaseMembers(tx, s);
      const at = await this.leaseLock(tx, s.team);
      await tx.exec('set local role kj_system');
      // What is free at `at` goes: ended, expired, or its holder no longer a member.
      await tx.query(`delete from team_lease l where l.team_id = $1 and not (${LIVE_LEASE('$3')} and l.holder = any($2::text[]))`, [s.team, members, at]);
      const held = await this.liveLease(tx, s.team, name, members, at);
      if (held && held.holder !== s.actor_id) return { claimed: false as const, lease: leaseOf(held) };
      if (held) {
        const r = (await tx.query<LeaseRow>(
          `update team_lease l set expires_at = $3::timestamptz + make_interval(secs => $4), note = coalesce($5::text, l.note)
            where l.team_id = $1 and l.name = $2 returning ${LEASE_COLUMNS}`, [s.team, name, at, seconds, note])).rows[0];
        return { claimed: true as const, renewed: true, lease: leaseOf(r) };
      }
      // Every row left is live at `at`: the purge took the rest.
      const counts = (await tx.query<{ mine: number; everyone: number }>(
        `select count(*) filter (where l.holder = $2)::int as mine, count(*)::int as everyone from team_lease l where l.team_id = $1`, [s.team, s.actor_id])).rows[0];
      if (counts.mine >= MAX_LEASES_PER_MEMBER) {
        throw new LimitError(`you hold ${counts.mine} leases in team ${s.team}, the most a member holds at once (${MAX_LEASES_PER_MEMBER}): release one with konjir_release_lease first`);
      }
      if (counts.everyone >= MAX_LEASES) {
        throw new LimitError(`team ${s.team} holds ${counts.everyone} leases, the most a team holds at once (${MAX_LEASES}): wait for one to be released or expire (konjir_list_leases)`);
      }
      const r = (await tx.query<LeaseRow>(
        `insert into team_lease(team_id, name, holder, note, claimed_at, expires_at) values ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz + make_interval(secs => $6))
         on conflict (team_id, name) do nothing returning name, holder, claimed_at, expires_at, note`, [s.team, name, s.actor_id, note, at, seconds])).rows[0];
      if (r) return { claimed: true as const, renewed: false, lease: leaseOf(r) };
      // Under the lease lock, judged at one moment, the purge left no row for the name: never here.
      throw new TenancyError(`lease ${name} in team ${s.team} changed as you claimed it: claim it again`);
    }, { access: true });
  }

  /**
   * The holder of a lease in the session's team gives it up (konjir_release_lease), so it is free
   * now. One that isn't held (or has expired) is `released: false`; one someone else holds is refused,
   * naming them. Under the team's lease lock, and only the holding it read is ended (endLease).
   */
  async releaseLease(sessionId: string, name: string): Promise<{ released: boolean; name: string }> {
    checkLeaseName(name);
    const s = await this.session(sessionId);
    return this.inTransaction(async (tx) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      const members = await this.leaseMembers(tx, s);
      const at = await this.leaseLock(tx, s.team);
      await tx.exec('set local role kj_system');
      const held = await this.liveLease(tx, s.team, name, members, at);
      if (!held) return { released: false, name };
      if (held.holder !== s.actor_id) {
        throw new AccessError(`lease ${name} in team ${s.team} is held by ${held.holder} until ${held.expires_at}, not by you: only its holder releases it, and a person who is a member may break it (konjir_break_lease)`);
      }
      return { released: await this.endLease(tx, s.team, held, s.actor_id, at), name };
    }, { access: true });
  }

  /**
   * A person who is a member of the session's team ends anyone's lease there (konjir_break_lease):
   * for a lease whose holder has gone quiet. Never an agent's session. Returns the lease as it was,
   * or `broken: false` when nothing was held. Under the team's lease lock, and only the holding it
   * read is ended (endLease).
   */
  async breakLease(sessionId: string, name: string): Promise<{ broken: true; lease: Lease } | { broken: false; name: string }> {
    checkLeaseName(name);
    const s = await this.session(sessionId);
    if (s.kind !== 'person') throw new AccessError(`${s.actor_id} is an agent: only a person breaks a lease, from their own session; ask the holder to release it, or your person to break it`);
    return this.inTransaction(async (tx) => {
      if ((await tx.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
      const members = await this.leaseMembers(tx, s);
      const at = await this.leaseLock(tx, s.team);
      await tx.exec('set local role kj_system');
      const held = await this.liveLease(tx, s.team, name, members, at);
      if (!held || !(await this.endLease(tx, s.team, held, s.actor_id, at))) return { broken: false as const, name };
      return { broken: true as const, lease: leaseOf(held) };
    }, { access: true });
  }

  /** Every live lease in the session's team, soonest to expire first (konjir_list_leases): at most MAX_LEASES, so never paged. For members only. */
  async listLeases(sessionId: string): Promise<{ leases: Lease[] }> {
    const s = await this.session(sessionId);
    const members = await this.leaseMembers(this.db, s);
    // One moment for every row, as a claim judges them (leaseLock).
    const at = (await this.db.query<{ at: string }>(`select clock_timestamp()::text as at`)).rows[0].at;
    const rows = (await this.db.query<LeaseRow>(
      `select ${LEASE_COLUMNS} from team_lease l where l.team_id = $1 and ${LIVE_LEASE('$4')} and l.holder = any($2::text[])
        order by l.expires_at, l.name limit $3`, [s.team, members, MAX_LEASES, at])).rows;
    return { leases: rows.map(leaseOf) };
  }


  /**
   * The session `sessionId` of an agent that is a member of its team now, for konjir_say_state:
   * its key (the id a SessionEndedEvent names), actor and team. A running agent says its state
   * twice a minute, which spends no budget; an ended, revoked or expired session is still refused. A person's session is
   * refused, and so is a non-member's. What the agent says is kept by the server, never here.
   */
  async agentStateSession(sessionId: string): Promise<{ session: string; actor: string; team: string }> {
    const s = await this.session(sessionId);
    if (s.kind !== 'agent') throw new AccessError(`${s.actor_id} is a person: only an agent's own session says what it is doing`);
    if (!(await holderRows(this.db, s.team, undefined, s.actor_id)).some((h) => h.id === s.actor_id && h.rank > 0)) {
      throw new AccessError(`${s.actor_id} is not a member of kolab ${s.team}: an agent says what it is doing in a team it is a member of`);
    }
    return { session: s.id, actor: s.actor_id, team: s.team };
  }

  // ---- hosts: a person's own machines (migration 0055) ----------------------------
  //
  // A host is one of a person's machines that runs `konnect host run`; from another, the same person
  // asks it to start or stop one of their agents there. Everything here is the session's own actor's:
  // no verb takes an owner, every query names the session's actor as owner, and another person's
  // host or request answers exactly as one that doesn't exist. An agent's session is refused every
  // verb, before anything is read. A request's body is opaque: konnect never parses it, never logs it,
  // never puts it in an error, and empties it once answered.

  /**
   * The session `sessionId`, for the host verbs: a person's, never an agent's (a host starts
   * programs on its person's machine), or refused.
   */
  private async hostSession(sessionId: string): Promise<Session> {
    const s = await this.session(sessionId);
    if (s.kind !== 'person') {
      throw new AccessError(`${s.actor_id} is an agent: hosts are a person's own machines, reached only from that person's own session, never an agent's; ask your person`);
    }
    return s;
  }

  /**
   * In `q`, refuses `s` unless its actor is a member of its team now (a reader of a public team
   * holds nothing), and, with `write`, unless the team can change (it isn't archived).
   */
  private async hostMember(q: Q, s: Session, write: boolean): Promise<void> {
    if (write && (await q.query(`select 1 where ${archivedTeamSql('$1::text')}`, [s.team])).rows.length) throw new TenancyError(`team ${s.team} is archived, so nothing in it changes`);
    if (!(await holderRows(q, s.team, undefined, s.actor_id)).some((h) => h.id === s.actor_id && h.rank > 0)) throw new AccessError(notInHosts(s));
  }

  /**
   * In `tx`, takes the lock on the session's actor's hosts in its team (a transaction-scoped
   * advisory lock, after the shared access lock its transaction holds), and returns the one moment
   * (Postgres's text for it) against which the transaction judges freshness and expiry and stamps
   * what it writes. One person's host verbs in a team run one at a time under it, so a request is
   * taken once and the caps hold.
   */
  private async hostLock(tx: Q, s: Session): Promise<string> {
    return (await tx.query<{ at: string }>(
      `with l as materialized (select pg_advisory_xact_lock(hashtext('team_host'), hashtext($1 || '/' || $2)))
       select clock_timestamp()::text as at from l`, [s.team, s.actor_id])).rows[0].at;
  }

  /**
   * In `tx`, under the caller's host lock at `at`, as kj_system: clears away, lazily, requests made
   * over HOST_REQUEST_KEPT_SECONDS ago, hosts not seen for HOST_FORGOTTEN_DAYS (their requests with
   * them), and the body of every request that expired untaken (it is never handed out, so its body
   * is no use; the row stays, reading as expired, until its hour is up). The caller's own rows go
   * without limit; other people's in the team at most HOST_CLEANUP_OTHERS of each kind, oldest
   * first, so a team where only one person serves still drains, and no call pays for all of
   * someone else's backlog.
   */
  private async hostCleanup(tx: Q, s: Session, at: string): Promise<void> {
    await tx.query(
      `delete from team_host_request where team_id = $1 and created_at < $3::timestamptz - make_interval(secs => $4)
         and (owner = $2 or id in (
           select q.id from team_host_request q where q.team_id = $1 and q.owner <> $2 and q.created_at < $3::timestamptz - make_interval(secs => $4)
            order by q.created_at limit $5))`, [s.team, s.actor_id, at, HOST_REQUEST_KEPT_SECONDS, HOST_CLEANUP_OTHERS]);
    await tx.query(
      `delete from team_host where team_id = $1 and seen_at < $3::timestamptz - make_interval(days => $4)
         and (owner = $2 or (owner, name) in (
           select h.owner, h.name from team_host h where h.team_id = $1 and h.owner <> $2 and h.seen_at < $3::timestamptz - make_interval(days => $4)
            order by h.seen_at limit $5))`, [s.team, s.actor_id, at, HOST_FORGOTTEN_DAYS, HOST_CLEANUP_OTHERS]);
    await tx.query(
      `update team_host_request set body = '' where team_id = $1 and taken_at is null and done_at is null and expires_at <= $3::timestamptz and body <> ''
         and (owner = $2 or id in (
           select q.id from team_host_request q where q.team_id = $1 and q.owner <> $2 and q.taken_at is null and q.done_at is null
              and q.expires_at <= $3::timestamptz and q.body <> '' order by q.expires_at limit $4))`, [s.team, s.actor_id, at, HOST_CLEANUP_OTHERS]);
  }


  /**
   * The machine that hosts `name` for the session's person calls this every few seconds
   * (konjir_serve_host): it registers or renews the host, and takes the requests waiting for it.
   * Upserts the caller's host `name` in the session's team with what the machine says (its
   * instance, public key, folder, agents and running), seen now; started now when new or when its
   * instance changed. A host of that name seen within HOST_FRESH_SECONDS with another instance is
   * another process's, and refused; one not seen since then is taken over, and the requests to it
   * not yet answered go, being sealed to the key it had. Then the host's waiting requests (not
   * taken, not answered, not expired) are taken, at most HOST_REQUESTS_AT_ONCE, oldest first: each
   * is handed out once, ever. On the way, old requests, forgotten hosts and the bodies of expired
   * requests are cleared away (hostCleanup). Quiet (hostSession), and spends no budget.
   */
  async serveHost(sessionId: string, input: { name: string; instance: string; public_key: string; folder?: string | null; agents?: string[] | null; running?: string[] | null }): Promise<{ host: Host; requests: HostRequest[] }> {
    const s = await this.hostSession(sessionId);
    const { name, instance, public_key } = input;
    checkHostName(name);
    if (typeof instance !== 'string' || !HOST_INSTANCE.test(instance)) throw new LimitError('instance names the process serving the host: 16 to 64 lowercase hex digits, new each time it starts');
    if (typeof public_key !== 'string' || !HOST_PUBLIC_KEY.test(public_key)) throw new LimitError('public_key is the host\'s X25519 public key: 32 bytes in unpadded base64url, 43 characters');
    const folder = input.folder === undefined || input.folder === null ? null : input.folder;
    checkHostFolder(folder);
    const agents = checkHostAgents('agents', input.agents);
    const running = checkHostAgents('running', input.running);
    return this.inTransaction(async (tx) => {
      await this.hostMember(tx, s, true);
      const at = await this.hostLock(tx, s);
      await tx.exec('set local role kj_system');
      await this.hostCleanup(tx, s, at);
      const old = (await tx.query<HostRow>(
        `select ${HOST_COLUMNS('$4')} from team_host h where h.team_id = $1 and h.owner = $2 and h.name = $3`, [s.team, s.actor_id, name, at])).rows[0];
      if (old && old.instance !== instance && old.serving) {
        throw new TenancyError(`host ${name} is being served by another machine or process: it was last seen at ${iso(old.seen_at)}${old.folder === null ? '' : `, in ${old.folder}`}. Give this one another name, or stop that one: its name is free ${HOST_FRESH_SECONDS} seconds after it was last seen`);
      }
      if (!old) {
        const n = (await tx.query<{ n: number }>(`select count(*)::int as n from team_host where team_id = $1 and owner = $2`, [s.team, s.actor_id])).rows[0].n;
        if (n >= MAX_HOSTS_PER_PERSON) {
          throw new LimitError(`you have ${n} hosts in team ${s.team}, the most a person has (${MAX_HOSTS_PER_PERSON}): end one you no longer use (konjir_list_hosts, konjir_end_host), or wait: a host not seen for ${HOST_FORGOTTEN_DAYS} days is forgotten`);
        }
      }
      const row = (await tx.query<HostRow>(
        `insert into team_host(team_id, owner, name, instance, public_key, folder, agents, running, started_at, seen_at)
         values ($1, $2, $3, $4, $5, $6, $7::text[], $8::text[], $9::timestamptz, $9::timestamptz)
         on conflict (team_id, owner, name) do update set
           started_at = case when team_host.instance = excluded.instance then team_host.started_at else excluded.started_at end,
           instance = excluded.instance, public_key = excluded.public_key, folder = excluded.folder,
           agents = excluded.agents, running = excluded.running, seen_at = excluded.seen_at
         returning ${HOST_COLUMNS('$9', 'team_host')}`, [s.team, s.actor_id, name, instance, public_key, folder, agents, running, at])).rows[0];
      // Taken over: what waited for the process before was sealed to its key, and is no use to this one.
      if (old && old.instance !== instance) {
        await tx.query(`delete from team_host_request where team_id = $1 and owner = $2 and host = $3 and done_at is null`, [s.team, s.actor_id, name]);
      }
      const taken = (await tx.query<{ id: string; kind: HostRequestKind; body: string; owner: string; created_at: Date | string; expires_at: Date | string }>(
        `with t as (
           select q.id from team_host_request q
            where q.team_id = $1 and q.owner = $2 and q.host = $3 and q.taken_at is null and q.done_at is null and q.expires_at > $4::timestamptz
            order by q.created_at, q.id limit $5 for update
         ), u as (
           update team_host_request r set taken_at = $4::timestamptz from t
            where r.id = t.id and r.taken_at is null and r.done_at is null
           returning r.id, r.kind, r.body, r.owner, r.created_at, r.expires_at
         )
         select * from u order by u.created_at, u.id`, [s.team, s.actor_id, name, at, HOST_REQUESTS_AT_ONCE])).rows;
      return {
        host: hostOf(row),
        requests: taken.map((r) => ({ id: r.id, kind: r.kind, body: r.body, from: r.owner, requested_at: iso(r.created_at)!, expires_at: iso(r.expires_at)! })),
      };
    }, { access: true });
  }

  /**
   * The session's person asks their own host `host` in the session's team to do something
   * (konjir_ask_host): a request of `kind` with an opaque `body`, which the host takes on its next
   * call of konjir_serve_host, if it does so within HOST_REQUEST_SECONDS. Refused when the person
   * has made MAX_HOST_ASKS_PER_HOUR requests in the team in the last hour, when they have no host
   * of that name (another person's is no host of theirs), when it isn't serving now, or when it has
   * MAX_HOST_REQUESTS_WAITING requests not answered (waiting and unexpired, or taken within
   * HOST_TAKEN_SECONDS). The body is never read: only its length is checked. Clears away as serving
   * does (hostCleanup).
   */
  async askHost(sessionId: string, host: string, kind: string, body: string): Promise<{ request: string; expires_at: string }> {
    const s = await this.hostSession(sessionId);
    checkHostName(host);
    if (!(HOST_REQUEST_KINDS as readonly string[]).includes(kind)) throw new LimitError(`kind is what the request asks of the host: one of ${HOST_REQUEST_KINDS.join(', ')}`);
    checkHostText('the request\'s body', body, MAX_HOST_BODY);
    return this.inTransaction(async (tx) => {
      await this.hostMember(tx, s, true);
      const at = await this.hostLock(tx, s);
      await tx.exec('set local role kj_system');
      await this.hostCleanup(tx, s, at);
      // Its own budget: the requests the person made in the team in the last hour, which cleanup keeps.
      const asked = (await tx.query<{ n: number; oldest: Date | string | null }>(
        `select count(*)::int as n, min(created_at) as oldest from team_host_request
          where team_id = $1 and owner = $2 and created_at > $3::timestamptz - interval '1 hour'`, [s.team, s.actor_id, at])).rows[0];
      if (asked.n >= MAX_HOST_ASKS_PER_HOUR) {
        const again = new Date(new Date(asked.oldest!).getTime() + 60 * 60_000).toISOString();
        throw new LimitError(`you have made ${asked.n} requests of your hosts in team ${s.team} in the last hour, the most a person makes (${MAX_HOST_ASKS_PER_HOUR}): try again after ${again}`);
      }
      const h = (await tx.query<{ seen_at: Date | string; serving: boolean; open: number }>(
        `select h.seen_at, h.seen_at >= $4::timestamptz - make_interval(secs => $5) as serving,
                (select count(*)::int from team_host_request q
                  where q.team_id = h.team_id and q.owner = h.owner and q.host = h.name and q.done_at is null
                    and ((q.taken_at is null and q.expires_at > $4::timestamptz)
                      or q.taken_at > $4::timestamptz - make_interval(secs => $6))) as open
           from team_host h where h.team_id = $1 and h.owner = $2 and h.name = $3`,
        [s.team, s.actor_id, host, at, HOST_FRESH_SECONDS, HOST_TAKEN_SECONDS])).rows[0];
      if (!h) throw new TenancyError(noHost(s, host));
      if (!h.serving) {
        throw new TenancyError(`host ${host} is not serving: it was last seen at ${iso(h.seen_at)}, and a host serves while it calls at least every ${HOST_FRESH_SECONDS} seconds. Start it again on its machine (konnect host run), then ask again`);
      }
      if (h.open >= MAX_HOST_REQUESTS_WAITING) {
        throw new LimitError(`host ${host} has ${h.open} requests not answered yet, the most a host has (${MAX_HOST_REQUESTS_WAITING}): wait for it to answer them (konjir_read_host_request)`);
      }
      const id = randomBytes(16).toString('hex');
      const r = (await tx.query<{ expires_at: Date | string }>(
        `insert into team_host_request(id, team_id, owner, host, kind, body, created_at, expires_at)
         values ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz + make_interval(secs => $8)) returning expires_at`,
        [id, s.team, s.actor_id, host, kind, body, at, HOST_REQUEST_SECONDS])).rows[0];
      return { request: id, expires_at: iso(r.expires_at)! };
    }, { access: true });
  }

  /**
   * A host's answer to a request it took (konjir_answer_host): the session's person's own request,
   * taken and not answered yet, answered once. Records `ok` and `result` and empties the body, which
   * may hold a sealed login and is not kept once answered. Anything else is refused: a request not
   * the person's, or none, as unknown; one not taken, or answered already, saying so. Quiet.
   */
  async answerHost(sessionId: string, request: string, ok: boolean, result: string): Promise<{ answered: true }> {
    const s = await this.hostSession(sessionId);
    if (typeof request !== 'string' || !HOST_REQUEST_ID.test(request)) throw new TenancyError(noRequest(s));
    if (typeof ok !== 'boolean') throw new LimitError('ok is true when the host did what was asked, false when it did not');
    checkHostText('the answer\'s result', result, MAX_HOST_RESULT);
    return this.inTransaction(async (tx) => {
      await this.hostMember(tx, s, true);
      const at = await this.hostLock(tx, s);
      await tx.exec('set local role kj_system');
      const r = (await tx.query<{ taken_at: Date | string | null; done_at: Date | string | null }>(
        `select taken_at, done_at from team_host_request where id = $1 and team_id = $2 and owner = $3`, [request, s.team, s.actor_id])).rows[0];
      if (!r) throw new TenancyError(noRequest(s));
      if (r.done_at !== null) throw new TenancyError(`that request was answered at ${iso(r.done_at)}: a request is answered once`);
      if (r.taken_at === null) throw new TenancyError('that request has not been taken by its host: a host answers a request it took (konjir_serve_host)');
      // The row may have gone since it was read (another member's serve clears old rows away, under its own lock): then it is unknown.
      const answered = (await tx.query(
        `update team_host_request set done_at = $4::timestamptz, ok = $5, result = $6, body = '', answered_by = $3
          where id = $1 and team_id = $2 and owner = $3 and taken_at is not null and done_at is null returning id`,
        [request, s.team, s.actor_id, at, ok, result])).rows.length > 0;
      if (!answered) throw new TenancyError(noRequest(s));
      return { answered: true as const };
    }, { access: true });
  }

  /**
   * What became of one of the session's person's requests (konjir_read_host_request): waiting (not
   * taken, not expired), taken (not answered), done (with ok and result), or expired (never taken
   * in time). Never its body. A request not theirs, or none, is refused as unknown. Quiet: an asker
   * polls it every second while it waits.
   */
  async readHostRequest(sessionId: string, request: string): Promise<{ request: HostRequestState }> {
    const s = await this.hostSession(sessionId);
    if (typeof request !== 'string' || !HOST_REQUEST_ID.test(request)) throw new TenancyError(noRequest(s));
    await this.hostMember(this.db, s, false);
    const r = (await this.db.query<{ id: string; host: string; kind: HostRequestKind; created_at: Date | string; expires_at: Date | string; state: HostRequestState['state']; ok: boolean | null; result: string | null }>(
      `select r.id, r.host, r.kind, r.created_at, r.expires_at, r.ok, r.result,
              case when r.done_at is not null then 'done' when r.taken_at is not null then 'taken'
                   when r.expires_at <= clock_timestamp() then 'expired' else 'waiting' end as state
         from team_host_request r where r.id = $1 and r.team_id = $2 and r.owner = $3`, [request, s.team, s.actor_id])).rows[0];
    if (!r) throw new TenancyError(noRequest(s));
    return {
      request: {
        id: r.id, host: r.host, kind: r.kind, state: r.state, requested_at: iso(r.created_at)!, expires_at: iso(r.expires_at)!,
        ...(r.state === 'done' ? { ok: r.ok!, result: r.result ?? '' } : {}),
      },
    };
  }

  /** The session's person's own hosts in its team, by name (konjir_list_hosts): at most MAX_HOSTS_PER_PERSON, so never paged. Quiet. */
  async listHosts(sessionId: string): Promise<{ hosts: Host[] }> {
    const s = await this.hostSession(sessionId);
    await this.hostMember(this.db, s, false);
    const rows = (await this.db.query<HostRow>(
      `with n as (select clock_timestamp() as at)
       select ${HOST_COLUMNS('n.at')} from team_host h cross join n where h.team_id = $1 and h.owner = $2 order by h.name collate "C"`,
      [s.team, s.actor_id])).rows;
    return { hosts: rows.map(hostOf) };
  }

  /**
   * The session's person ends their host `name` in its team (konjir_end_host): its row goes, and
   * every request to it. With `instance`, only while the host's instance is that one, so a process
   * saying goodbye never ends a successor that took the name over. `ended: false` when there was no
   * such host. Audited (host.ended), for Konjir's admins. Quiet: a host ends itself as it stops.
   */
  async endHost(sessionId: string, name: string, instance?: string | null): Promise<{ ended: boolean }> {
    const s = await this.hostSession(sessionId);
    checkHostName(name);
    const only = instance === undefined || instance === null ? null : instance;
    if (only !== null && (typeof only !== 'string' || !HOST_INSTANCE.test(only))) throw new LimitError('instance names the process serving the host: 16 to 64 lowercase hex digits');
    return this.inTransaction(async (tx) => {
      await this.hostMember(tx, s, true);
      await this.hostLock(tx, s);
      // As konnect's own login, not kj_system: the audit log is written by it alone (0024). Its requests go with it (on delete cascade).
      const gone = (await tx.query(
        `delete from team_host where team_id = $1 and owner = $2 and name = $3 and ($4::text is null or instance = $4::text) returning name`,
        [s.team, s.actor_id, name, only])).rows.length > 0;
      if (gone) await audit(tx, s.actor_id, 'host.ended', { team: s.team, subject: s.actor_id, detail: { host: name } });
      return { ended: gone };
    }, { access: true });
  }

  async sessionInfo(sessionId: string) {
    const s = await this.session(sessionId);
    return {
      session: s.id, actor: s.actor_id, kind: s.kind, owner: s.owner,
      team: s.team, access: s.access,
    };
  }

}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------


/** A new bearer token for a session: random, not a sortable ULID. An OAuth access token is one too (D55). */
const newSessionToken = () => `kjs_${randomBytes(24).toString('base64url')}`;

/**
 * A team session's access token (teamSession, migration 0068): derived from its web session's
 * access token, its team and its own id, as a newSessionToken looks, so it is never kept or handed
 * out, and no one without the web session's token can make it. The web session's next token derives
 * the next one; a team session made anew (after one ended) has another id, so another token.
 */
export const teamToken = (webToken: string, team: string, teamSessionId: string) =>
  `kjs_${createHmac('sha256', webToken).update(`konjir team session\0${team}\0${teamSessionId}`).digest().subarray(0, 24).toString('base64url')}`;

/** An outbox job as a log line names it: by its kind and its own id. */
const jobName = (job: { kind: OutboxKind; id: string }) => `${job.kind} job ${job.id}`;

/** A send repeated with its nonce, found under its lock: the message it sent, returned instead (sendMessage, sendChannelMessage). */
class Repeated { constructor(readonly message: Message | ChannelMessage) {} }

/** A client's nonce for a send (migration 0059): 1 to 100 letters, digits and `. _ : -`, a UUID say; null when none is given. */
function nonceOf(nonce: unknown): string | null {
  if (nonce === undefined || nonce === null) return null;
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(nonce)) throw new LimitError('nonce is your own id for this send, 1 to 100 letters, digits and . _ : -, such as a UUID');
  return nonce;
}

/**
 * Who reads each agent's direct messages beside it (Lee's decision, 2026-11-22): of a team's
 * `members` (membersIn), each agent whose owner is a person who is a member too, to that owner. An
 * organization's agent, never a member, has none.
 */
const readersOf = (members: { id: string; kind: ActorKind; owner_id: string | null }[]): Map<string, string> => {
  const names = new Set(members.map((h) => h.id));
  return new Map(members.filter((h) => h.kind === 'agent' && h.owner_id !== null && names.has(h.owner_id)).map((h) => [h.id, h.owner_id!]));
};
/** An agent as its owner names it in a push: `<owner>/<label>`, or its name when it has no label. */
/** The line an agent gave with blocked or failed, fit for a push: on one line, with no character that hides or reorders text (zero-width and bidirectional controls), at most MAX_AGENT_STATE_NOTE characters; undefined when it says nothing. */
const stateNote = (note: unknown): string | undefined => {
  if (typeof note !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const line = [...note.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()].slice(0, MAX_AGENT_STATE_NOTE).join('');
  return line || undefined;
};
const agentDisplay = (agent: string, owner: string) => (agent.startsWith(`${owner}-`) && agent.length > owner.length + 1 ? `${owner}/${agent.slice(owner.length + 1)}` : agent);
/** A direct message's, or a conversation's, `readable_by`: the readers (readersOf) of either end, but the two in it; nothing when none. */
const readableBy = (readers: Map<string, string>, a: string, b: string): { readable_by?: string[] } => {
  const v = [...new Set([readers.get(a), readers.get(b)])].filter((x): x is string => !!x && x !== a && x !== b).sort();
  return v.length ? { readable_by: v } : {};
};

/** The advisory lock class of a conversation's sends (sendMessage), apart from every single-key lock. */
const CONVERSATION_LOCK = 5901;
/** A conversation's key for its lock: its team and its two members, in order, whoever sends. */
const conversationKey = (team: string, a: string, b: string) => `${team} ${a < b ? a : b} ${a < b ? b : a}`;

/**
 * A refresh's successor tokens, sealed for its row (migration 0059) with a key only the refresh
 * token itself derives (HKDF-SHA256, not the sha256 konnect keeps as its key), AES-256-GCM with a
 * 16-byte tag, its additional data the row's key and grant (successorAad), so a sealed answer opens
 * only in the row it was written to: so the same refresh retried can be answered the same
 * (refreshGrant), and the database alone opens nothing.
 */
function successorKey(refreshToken: string): Buffer {
  return Buffer.from(hkdfSync('sha256', refreshToken, 'konjir-refresh-successor', 'team refresh successor v1', 32));
}
const successorAad = (key: string, grantId: string) => Buffer.from(`team refresh successor\n${key}\n${grantId}`, 'utf8');
function sealSuccessor(refreshToken: string, key: string, grantId: string, t: { access: string; refresh: string }): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', successorKey(refreshToken), iv, { authTagLength: 16 });
  c.setAAD(successorAad(key, grantId));
  const body = Buffer.concat([c.update(JSON.stringify(t), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${body.toString('base64url')}.${c.getAuthTag().toString('base64url')}`;
}
function openSuccessor(refreshToken: string, key: string, grantId: string, sealed: string): { access: string; refresh: string } | undefined {
  const [v, iv, body, tag, ...rest] = sealed.split('.');
  if (v !== 'v1' || !iv || !body || !tag || rest.length) return undefined;
  const tagBytes = Buffer.from(tag, 'base64url');
  if (tagBytes.length !== 16) return undefined;
  try {
    const d = createDecipheriv('aes-256-gcm', successorKey(refreshToken), Buffer.from(iv, 'base64url'), { authTagLength: 16 });
    d.setAAD(successorAad(key, grantId));
    d.setAuthTag(tagBytes);
    const t = JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8')) as { access?: unknown; refresh?: unknown };
    return typeof t.access === 'string' && typeof t.refresh === 'string' ? { access: t.access, refresh: t.refresh } : undefined;
  } catch { return undefined; }
}

/**
 * Inserts an open session for `token`. A hand-issued session's id is its token's key (P1). A
 * grant's (D55) gets an id of its own, random and never a token's key, with its access token's key
 * and expiry beside it, so the token can rotate while the session, and its id, stay. Each is on
 * `machine` (AGENT_MACHINE for an agent's, D103), with `place`, what its person is shown of where.
 */
async function insertSession(tx: Q, token: string, s: { actor: string; team: string; machine: string; place?: string | null; grant?: string | null; ttlS?: number; until?: Date | string; by: Doer }) {
  if (!s.grant) {
    // A hand-issued session expires (W2.22): `until`, or `ttlS` after it opens. Then it is refused like an ended one.
    if (s.until === undefined && !(s.ttlS !== undefined && Number.isInteger(s.ttlS) && s.ttlS > 0)) throw new Error('a hand-issued session needs its lifetime, in whole seconds');
    await tx.query(`insert into session(id, actor_id, team_id, expires_at, opened_by, machine_key, place)
      values ($1, $2, $3, coalesce($4::timestamptz, now() + $5 * interval '1 second'), $6, $7, $8)`,
      [sessionKey(token), s.actor, s.team, s.until === undefined ? null : new Date(s.until).toISOString(), s.ttlS ?? null, s.by, s.machine, s.place ?? null]);
    return sessionKey(token);
  }
  const id = randomBytes(32).toString('base64url');
  await tx.query(
    `insert into session(id, actor_id, team_id, grant_id, token_key, expires_at, opened_by, machine_key, place)
     values ($1, $2, $3, $4, $5, now() + $6 * interval '1 second', $7, $8, $9)`, [id, s.actor, s.team, s.grant, sessionKey(token), s.ttlS ?? 900, s.by, s.machine, s.place ?? null]);
  return id;
}

/** What a rate budget counts (rate_event's kinds, migrations 0025 and 0050). */
type RateKind = 'message';

/** An open session: its actor and team, and the actor's access there now. */
/** What modules beside the engine record in the audit log (recordAudit). */
export type ModuleAuditAction = 'artifact.made' | 'artifact.version_added' | 'artifact.edit_changed' | 'artifact.deleted' | 'artifact.published' | 'artifact.unpublished' | 'setting.changed' | 'upload.sent' | 'upload.deleted' | 'pin.added' | 'pin.changed' | 'pin.removed';
/** Who a session is, for modules beside the engine (whoIs). */
export interface SessionWho { team: string; actor: string; kind: ActorKind; owner: string | null; owns_team: boolean; admin: boolean }
/** A conversation of a team: a channel, by id (with its name, when known), or the direct conversation between two members, in order. */
export type ConversationRef = { channel_id: string; channel?: string } | { dm: [string, string] };

interface Session {
  /** The session's id: its key, which whoami and events name it by. */
  id: string;
  actor_id: string; team: string; kind: ActorKind; owner: string | null; access: Access;
}


/** Whether `e` is Postgres refusing a duplicate in the unique index or constraint `name`. */
function isUniqueViolation(e: unknown, name: string): boolean {
  const x = e as { code?: string; constraint?: string; message?: string } | undefined;
  return x?.code === '23505' && (x.constraint === name || String(x.message ?? '').includes(name));
}

/** Whose access a change of access can alter: actors (people or agents), or the members of a team and of the teams under it. */
type Affected = { users?: string[]; team?: string };

/** Who a grant names, as Affected. */
const granted = (g: { column: 'user_id' | 'org_team_id' | 'agent_id'; id: string }): Affected =>
  g.column === 'org_team_id' ? { team: g.id } : { users: [g.id] };

/**
 * Who holds access to `team`, with what they hold now (kj_access), or holds a grant there that
 * gives nothing now. The candidates are its owner, the owning organization's members (its owners,
 * and everyone under a base permission or an internal team), people and agents with a direct
 * grant, and the members of every team granted access and of the teams under it. With `page`, highest
 * access first, then people before agents, then by id, `limit` + 1 of them after `after` (W2.21).
 * With `only`, that actor's row alone, if they are one, or those actors' rows: a member's check costs one row's access.
 */
async function holderRows(q: Q, team: string, page?: { after?: [number, boolean, string]; limit: number }, only?: string | string[]) {
  return (await q.query<{ id: string; kind: ActorKind; owner_id: string | null; rank: number; granted: boolean }>(
    `with recursive k as (
       select id, owner_id, visibility, base_permission from team where id = $1
     ), sub(id) as (
       select t.id from team_grant g join org_team t on t.id = g.org_team_id join k on t.org_id = k.owner_id where g.team_id = $1
       union select t.id from org_team t join sub on t.parent_id = sub.id
     ), cand(id) as (
       select owner_id from k
       union select m.user_id from org_member m join k on m.org_id = k.owner_id
              where m.role = 'owner' or k.base_permission is not null or k.visibility = 'internal'
       union select coalesce(g.user_id, g.agent_id) from team_grant g where g.team_id = $1 and g.org_team_id is null
       union select tm.user_id from org_team_member tm where tm.org_team_id in (select id from sub)
     )
     select * from (
       select a.id, a.kind, a.owner_id, x.rank,
              exists (select 1 from team_grant g where g.team_id = $1 and (g.user_id = a.id or g.agent_id = a.id)) as granted
         from cand c join actor a on a.id = c.id cross join lateral kj_access(a.id, $1) x
        where ($6::text[] is null or c.id = any($6::text[]))
     ) h where (h.rank > 0 or h.granted)
       and ($2::int is null or (-h.rank, h.kind <> 'person', h.id collate "C") > (-$2::int, $3::boolean, $4::text collate "C"))
      order by ${page ? `h.rank desc, h.kind <> 'person', h.id collate "C"` : 'h.id'} limit $5`,
    [team, page?.after?.[0] ?? null, page?.after?.[1] ?? null, page?.after?.[2] ?? null, page ? page.limit + 1 : null, only === undefined ? null : [only].flat()])).rows;
}

/** Whether `actor` owns `team`: is its owner, or an owner of the organization that owns it. */
async function ownsTeam(q: Q, actor: string, team: string): Promise<boolean> {
  return (await q.query(
    `select 1 from team k left join org_member m on m.org_id = k.owner_id and m.user_id = $1
      where k.id = $2 and (k.owner_id = $1 or m.role = 'owner')`, [actor, team])).rows.length > 0;
}

/** Refuses an agent a grant above what its owner lends it in `team` now, in `q`'s transaction (D30, D56). */
async function requireWithinCap(q: Q, agent: { id: string; owner?: string }, team: string, want: AccessLevel) {
  const owner = await ownerAccess(q, agent.owner!, team);
  if (rankOf(want) > rankOf(owner.level)) {
    throw new AccessError(`${agent.id}'s owner ${agent.owner} holds ${describeAccess(owner)} in team ${team}, so ${agent.id} can't be granted ${describeAccess({ level: want })}: an agent never holds more access than its owner`);
  }
}

/**
 * Ends, in `tx`, every open session that can no longer reach its team, recording `by` as who
 * ended it: whoever made the change of access, or konnect, when it finds one later. Returns how many.
 */
async function endUnreachableIn(tx: Q, signal: Signal, by: Doer): Promise<string[]> {
  const r = await tx.query<{ id: string }>(
    `update session s set ended_at = now(), ended_by = $1
      where s.ended_at is null and (select a.rank from kj_access(s.actor_id, s.team_id) a) = 0
     returning s.id`, [by]);
  for (const { id } of r.rows) await signal({ session: 'ended', id });   // the id is the sessionKey
  return r.rows.map((x) => x.id);
}

/**
 * In `q`, the team a person's sign-in through konnect's app moves to (moveAppGrantsIn): of the teams
 * they are a member of by their own access, live, and not `except`, the one they used last (their
 * newest session there, on any machine), or else the first by name; undefined with none.
 */
async function appTeamIn(q: Q, person: string, except: string[]): Promise<string | undefined> {
  const ids: string[] = [];
  for (const id of await reachableIn(q, person)) {
    if (except.includes(id)) continue;
    if ((await q.query(`select 1 where ${archivedTeamSql('$1::text')}`, [id])).rows.length) continue;
    if ((await ownerAccess(q, person, id)).level) ids.push(id);
  }
  if (!ids.length) return undefined;
  const last = (await q.query<{ team_id: string }>(
    `select team_id from session where actor_id = $1 and team_id = any($2::text[])
      order by coalesce(last_used_at, started_at) desc, id limit 1`, [person, ids])).rows[0]?.team_id;
  return last ?? ids.sort()[0];
}

/**
 * In `q`, the teams an actor holds access to through ownership, membership or a grant (Konnect.reachable).
 */
async function reachableIn(q: Q, actorId: string): Promise<string[]> {
  return (await q.query<{ id: string }>(
    `with recursive teams(id) as (
       select org_team_id from org_team_member where user_id = $1
       union
       select t.parent_id from org_team t join teams on t.id = teams.id where t.parent_id is not null
     ), candidates(id) as (
       select k.id from team k where k.owner_id = $1
       union select k.id from team k join org_member m on m.org_id = k.owner_id and m.user_id = $1
              where m.role = 'owner' or k.base_permission is not null
       union select g.team_id from team_grant g where g.user_id = $1 or g.agent_id = $1 or g.org_team_id in (select id from teams)
     )
     select c.id from candidates c where (select a.rank from kj_access($1, c.id) a) >= 1 order by c.id`, [actorId])).rows.map((r) => r.id);
}

/**
 * Adds a row to the audit log (W2.20; migration 0024), in `tx`, the transaction of the change it
 * records: a change of access or an outbox retry, which leaves no row of its own to name who made
 * it. Only konnect's own login writes it.
 */
async function audit(tx: Q, by: Doer, action: AuditAction, e: { team?: string | null; subject: string; detail?: Record<string, unknown> }) {
  await tx.query(`insert into audit_event(action, team_id, subject, detail, done_by) values ($1, $2, $3, $4, $5)`,
    [action, e.team ?? null, e.subject, e.detail ? JSON.stringify(e.detail) : null, by]);
}

/**
 * Refuses, as `who` is the reason, a change that would leave Konjir with no live admin (W2.22): the
 * break-glass token is disabled, so no one could administer it. Called under the access lock.
 */
async function requireAnAdmin(tx: Q, who: string) {
  // Only an admin who can sign in counts (L1): one with no linked identity never opens the session the admin verbs need.
  const r = await tx.query(`select 1 from konjir_admin k where not kj_actor_archived(k.actor_id)
    and exists (select 1 from identity i where i.actor_id = k.actor_id) limit 1`);
  if (!r.rows.length) {
    throw new TenancyError(`${who}, and the break-glass admin token is disabled here, so no one could administer Konjir: first make another person an admin, one who signs in with the identity provider`);
  }
}

/** SQL true for an invitation (migration 0053) that is still open: not accepted, declined or withdrawn. `a` is its table's alias and a dot, if any. */
const openInvitation = (a = '') => `${a}accepted_at is null and ${a}declined_at is null and ${a}withdrawn_at is null`;
/**
 * SQL true when an invitation was made by someone who still owns its team (ownsTeam) and isn't
 * archived: one whose maker lost the team, or was archived, is no longer good, as an invite whose
 * maker lost Admin isn't. `a` is the invitation table's alias and a dot.
 */
const inviterOwns = (a: string) => `(not kj_actor_archived(${a}invited_by) and exists (select 1 from team ok left join org_member om on om.org_id = ok.owner_id and om.user_id = ${a}invited_by
                         where ok.id = ${a}team_id and (ok.owner_id = ${a}invited_by or om.role = 'owner')))`;
const INVITER_OWNS = inviterOwns('i.');
/** SQL true for an invitation that is open and still good: its maker still owns its team. */
const liveInvitation = (a: string) => `${openInvitation(a)} and ${inviterOwns(a)}`;
/** How long a declined invitation keeps its team from inviting that account again. */
const DECLINED_FOR = `interval '30 days'`;
/** The one refusal for an invitation that can't be used, whatever the reason. */
const INVITATION_GONE = 'that invitation isn\'t one waiting for you: it was accepted, declined or withdrawn, or isn\'t yours. Ask the team\'s owner to invite your account again';

const rankOf = (level: AccessLevel | null) => (level ? ACCESS_LEVELS.indexOf(level) + 1 : 0);

/** An actor's access to a team, from kj_access: the database is the one place it is computed. */
async function accessIn(q: Q, actorId: string, team: string): Promise<Access> {
  const r = (await q.query<{ rank: number }>(`select rank from kj_access($1, $2)`, [actorId, team])).rows[0];
  return toAccess(r);
}

function toAccess(r: { rank: number } | undefined): Access {
  return { level: r && r.rank >= 1 ? ACCESS_LEVELS[r.rank - 1] : null };
}

/**
 * The most an agent of `owner` may hold in a team, as kj_access caps it (kj_agent_cap, 0018): a
 * user's own access there, without what public visibility alone gives (D56); an organization holds
 * all of its own teams and nothing of anyone else's.
 */
async function ownerAccess(q: Q, owner: string, team: string): Promise<Access> {
  return toAccess((await q.query<{ rank: number }>(`select rank from kj_agent_cap($1, $2)`, [owner, team])).rows[0]);
}

/**
 * SQL that is true when the team `col` names is archived, by itself or with the organization that
 * owns it: kj_team_archived inlined, as konnect's own login reads it, so a poll over many outbox
 * rows makes no function call per row.
 */
function archivedTeamSql(col: string): string {
  return `exists (select 1 from team ak join account ao on ao.id = ak.owner_id where ak.id = ${col}
                   and (ak.archived_at is not null or (ao.kind = 'organization' and ao.archived_at is not null)))`;
}

/** "Write", "Read", "no access". */
function describeAccess(a: Access): string {
  return a.level ? a.level[0].toUpperCase() + a.level.slice(1) : 'no access';
}

/** A timestamp as ISO 8601, or null for a row written before it was recorded. */
const iso = (t: Date | string | null) => (t === null ? null : new Date(t).toISOString());

/** A message as it is read, with its receipt if it has one: `m` the message, `r` its receipt, left joined. */
/** Whether a message's sender and recipient deleted their accounts (migration 0060): shown as DELETED_ACCOUNT. */
const MESSAGE_COLUMNS = `m.id, m.sent_by, m.sent_to, m.body, m.reply_to, m.sent_at, r.read_at,
  kj_actor_deleted(m.sent_by) as from_deleted, kj_actor_deleted(m.sent_to) as to_deleted`;
interface MessageRow { id: string; sent_by: string; sent_to: string; body: string; reply_to: string | null; sent_at: Date | string; read_at: Date | string | null; from_deleted?: boolean; to_deleted?: boolean }
const messageOf = (m: MessageRow): Message => ({
  id: m.id, from: m.sent_by, to: m.sent_to, message: m.body, reply_to: m.reply_to, sent_at: iso(m.sent_at)!, read_at: iso(m.read_at),
  ...(m.from_deleted ? { from_deleted: true as const } : {}), ...(m.to_deleted ? { to_deleted: true as const } : {}),
});
/** A channel message as it is read: `m` the message, `c` its channel, with the members it mentions, and whether its sender deleted their account. */
const CHANNEL_MESSAGE_COLUMNS = `m.id, c.name as channel, m.sent_by, m.body, m.reply_to, m.agent_run, m.sent_at,
  array(select x.actor_id from channel_mention x where x.message_id = m.id order by x.actor_id) as mentions,
  kj_actor_deleted(m.sent_by) as from_deleted`;
interface ChannelMessageRow { id: string; channel: string; sent_by: string; body: string; reply_to: string | null; agent_run: number; sent_at: Date | string; mentions: string[] | null; from_deleted?: boolean }
const channelMessageOf = (m: ChannelMessageRow): ChannelMessage => ({
  id: m.id, channel: m.channel, from: m.sent_by, message: m.body, reply_to: m.reply_to, mentions: m.mentions ?? [], sent_at: iso(m.sent_at)!,
  ...(m.from_deleted ? { from_deleted: true as const } : {}),
});
// ---- Activity's rows (activityPage; docs/plans/konnect-activity-grid.md) ----
// $1 is the team, $2 the actor whose Activity it is.

/** Whether channel message `p` is addressed to $2: it mentions them, or answers a message of theirs. */
const ADDRESSED = (p: string) => `(${p}.reply_to_by = $2 or exists (select 1 from channel_mention y where y.message_id = ${p}.id and y.actor_id = $2))`;
/**
 * Whether $2 still reads channel `c` (joined as that alias): every member reads every channel that
 * isn't deleted (migration 0076). The one place both channel arms of ACTIVITY_SQL ask it, so a
 * deleted channel drops out of Activity there, in the query, and a page is never short of it; it
 * comes back when the channel is restored. The channel is joined already, so this is a test of its
 * row, as LIVE_CHANNEL's list of the team's deleted channels would be for a read without it.
 */
const ACTIVITY_CHANNEL_READABLE = (c: string) => `${c}.team_id = $1 and ${c}.deleted_at is null`;
/**
 * The id after which $2 reads its direct conversation with `other` (an SQL expression): $2's mark
 * there if they cleared it (dm_clear, migration 0076), else '' (all of it). A lookup on dm_clear's
 * key, as CLEARED is in the direct messages' reads. The one place ACTIVITY_SQL's direct arm asks it, so
 * what $2 has cleared there neither makes a row nor starts one late; activityTurnRows reads after it too.
 */
const ACTIVITY_DM_FLOOR = (other: string) => `coalesce((select k.before_id from dm_clear k where k.team_id = $1 and k.actor_id = $2 and k.other_id = ${other}), '')`;
/**
 * Whether channel message `m` starts a row: the message before it in its channel isn't its sender's
 * addressed to $2 too (else it continues that one's burst). One step back on channel_message_in.
 */
const CHANNEL_ROW_START = `not exists (
  select 1 from (select p.id, p.sent_by, p.reply_to_by from channel_message p where p.channel_id = m.channel_id and p.id < m.id order by p.id desc limit 1) p
   where p.sent_by = m.sent_by and ${ADDRESSED('p')})`;
/**
 * Activity's rows after the cursor $3, newest first, $4 at most: an anchor's id and its kind. Each
 * arm reads its index newest first, keeps only messages that start a row, and stops at $4; a
 * message both mentioning $2 and answering them is a mention.
 */
export const ACTIVITY_SQL = `
select distinct on (id) id, kind from (
  -- Each mention's message is looked up by its id, for the mentions read alone: "offset 0" keeps the
  -- planner from joining the other way round, every message of the team's channels first.
  (select 'mention' as kind, m.id from channel_mention x
     cross join lateral (select * from channel_message g where g.id = x.message_id offset 0) m
     join channel c on c.id = m.channel_id
    where x.team_id = $1 and x.actor_id = $2 and ($3::text is null or x.message_id < $3)
      and ${ACTIVITY_CHANNEL_READABLE('c')} and ${CHANNEL_ROW_START}
    order by x.message_id desc limit $4)
  union all
  (select 'reply' as kind, m.id from channel_message m
     join channel c on c.id = m.channel_id
    where m.reply_to_by = $2 and m.team_id = $1 and m.sent_by <> $2 and ($3::text is null or m.id < $3)
      and ${ACTIVITY_CHANNEL_READABLE('c')} and ${CHANNEL_ROW_START}
    order by m.id desc limit $4)
  union all
  -- A turn starts where the other member's last message before it is older than $2's own last there.
  (select 'turn' as kind, m.id from message m
    where m.team_id = $1 and m.sent_to = $2 and ($3::text is null or m.id < $3) and m.id > ${ACTIVITY_DM_FLOOR('m.sent_by')}
      and coalesce((select max(q.id) from message q where q.team_id = $1 and q.sent_by = $2 and q.sent_to = m.sent_by and q.id < m.id), '')
       >= coalesce((select max(p.id) from message p where p.team_id = $1 and p.sent_by = m.sent_by and p.sent_to = $2 and p.id < m.id
                      and p.id > ${ACTIVITY_DM_FLOOR('m.sent_by')}), '')
    order by m.id desc limit $4)
) z order by id desc, kind limit $4`;

/** A channel's name as given, with or without its `#`, checked against CHANNEL_NAME. */
function channelName(name: unknown): string {
  const n = typeof name === 'string' ? name.trim().replace(/^#/, '') : '';
  if (!CHANNEL_NAME.test(n)) throw new LimitError(`${JSON.stringify(name)} is no channel name: a channel is named with 1 to 40 lowercase letters, digits and hyphens, starting with a letter or a digit`);
  return n;
}
/** A member's stored name from what a caller gave: their name, with or without an `@`, or an agent as `<owner>/<label>`, stored `<owner>-<label>`. */
function memberName(given: string): string {
  const n = given.trim().replace(/^@/, '');
  const slash = n.indexOf('/');
  return slash < 0 ? n : `${n.slice(0, slash)}-${n.slice(slash + 1)}`;
}
/**
 * Of a team's `members` (membersIn), the agents `person` owns, by name: those whose direct messages
 * they read as owner while both are members (ownAgents, searchMessages), as readersAmong finds them.
 */
const ownAgentsAmong = (members: { id: string; kind: ActorKind; owner_id: string | null }[], person: string) =>
  members.filter((h) => h.kind === 'agent' && h.owner_id === person).map((h) => h.id).sort();
/**
 * A search's query as Postgres is given it (searchMessages), and whether its last word may be a
 * prefix too: when the query ends in a bare word, not in a quoted phrase, open or closed. Whether
 * that word is one left out (-word, "x"-word) Postgres's own text of the query says (SEARCH_TSQUERY).
 * A last word of hyphenated parts (foo-ba) is given as its parts, so its last part is a prefix:
 * whole, Postgres reads it as the compound and its parts in a row, and the compound would match
 * only once it is typed whole.
 */
function searchQuery(query: string): { text: string; prefix: boolean } {
  const prefix = /[\p{L}\p{N}]$/u.test(query) && (query.match(/"/g)?.length ?? 0) % 2 === 0;
  if (!prefix) return { text: query, prefix };
  return { text: query.replace(/(^|\s)([\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+)$/u, (_, space: string, word: string) => `${space}${word.replace(/-/g, ' ')}`), prefix };
}
/**
 * The query a search runs (searchMessages), from $1 the words as searchQuery gives them and $2
 * whether its last word may be a prefix: websearch_to_tsquery's, with `:*` after its last lexeme
 * when that one isn't left out (`!'word'`) and is 2 characters or more (one would match nearly
 * every message), rewritten only from Postgres's own text of it.
 */
const SEARCH_TSQUERY = `select case when $2 and w::text ~ $re$'([^']|''){2,}'$$re$ and w::text !~ $re$!'([^']|'')*'$$re$ then (w::text || ':*')::tsquery else w end as q
  from websearch_to_tsquery('simple', $1) w`;
/**
 * A message's body `m.body` as a search's excerpt is cut from it (searchMessages): ts_headline's parser
 * reads `<…>` as markup and `&…;` as entities, and leaves them out of what it cuts, so `<` and `&`
 * go in as private-use characters (U+E002, U+E003) that excerptOf puts back; and the two that mark
 * a matched word (U+E000, U+E001) are taken out first.
 */
const HEADLINE_TEXT = `translate(m.body, '<&' || chr(57344) || chr(57345), chr(57346) || chr(57347))`;
/** ts_headline's options for a search's excerpt: a short cut around the best match, each matched word between U+E000 and U+E001. */
const HEADLINE = `'StartSel=' || chr(57344) || ', StopSel=' || chr(57345) || ', MaxWords=20, MinWords=8'`;
/**
 * A search result's excerpt (SearchExcerpt) from ts_headline's `headline` of its message `body`
 * (HEADLINE_TEXT): the marks taken out and kept as offsets, `<` and `&` put back, every run of white
 * space one space, `…` where the cut leaves some of the message out, and at most
 * SEARCH_EXCERPT_CHARS characters: when the cut is longer, the part of it around its first mark.
 */
function excerptOf(headline: string, body: string): SearchExcerpt {
  const flat = (t: string) => t.replace(/[]/g, '').replace(/\s+/g, ' ').trim();
  let text = '';
  let marks: [number, number][] = [];
  let start = -1;
  for (const ch of headline.replace(/\s+/g, ' ').trim()) {
    if (ch === '') start = text.length;
    else if (ch === '') { if (start >= 0 && text.length > start) marks.push([start, text.length]); start = -1; }
    else text += ch === '' ? '<' : ch === '' ? '&' : ch;
  }
  const whole = flat(body);
  let before = !whole.startsWith(text);
  let after = !whole.endsWith(text);
  if (text.length > SEARCH_EXCERPT_CHARS - (before ? 2 : 0) - (after ? 2 : 0)) {
    // Room for both ellipses; the first mark in the middle of it, or at its start when it is longer.
    const room = SEARCH_EXCERPT_CHARS - 4;
    const [a, b] = marks[0] ?? [0, 0];
    let from = Math.max(0, Math.min(a, a - Math.floor((room - (b - a)) / 2), text.length - room));
    let to = Math.min(text.length, from + room);
    // Never between the two halves of a character outside the Basic Multilingual Plane, nor at a space.
    if (/[\uDC00-\uDFFF]/.test(text[from] ?? '')) from++;
    if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1])) to--;
    while (text[from] === ' ') from++;
    while (to > from && text[to - 1] === ' ') to--;
    before ||= from > 0;
    after ||= to < text.length;
    marks = marks.filter(([x, y]) => y > from && x < to).map(([x, y]): [number, number] => [Math.max(x, from) - from, Math.min(y, to) - from]);
    text = text.slice(from, to);
  }
  const shift = before ? 2 : 0;
  return { excerpt: `${before ? '… ' : ''}${text}${after ? ' …' : ''}`, marks: marks.map(([x, y]): [number, number] => [x + shift, y + shift]) };
}
/** An agent's label: its name without its owner's, as `<owner>-<label>` makes it; null for an agent named otherwise. */
/** The id of `owner`'s agent named `label` (`<owner>-<label>`), refusing what is no agent's name. */
const agentOf = (owner: string, label: unknown): string => {
  if (typeof label !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(label)) throw new LimitError('an agent is named by its name alone, lowercase letters, digits and \'-\', such as researcher');
  return `${owner}-${label}`;
};
const agentLabel = (h: { id: string; owner_id: string | null }) =>
  h.owner_id !== null && h.id.startsWith(`${h.owner_id}-`) && h.id.length > h.owner_id.length + 1 ? h.id.slice(h.owner_id.length + 1) : null;
/**
 * A channel with a member's follow state, read position, and counts: unread among the UNREAD_SCAN
 * messages read (`scanned`), and unread mentions up to UNREAD_COUNT_CEILING + 1.
 */
interface ChannelCountRow { id: string; name: string; following: boolean; pos: string | null; made_by: string | null; made_at: Date | string; unread: number; scanned: number; mentions: number }
/** A channel's counts as a member reads them: each at most UNREAD_COUNT_CEILING, with whether there are more (or, past UNREAD_SCAN rows read, may be). */
const counted = (r: { unread: number; scanned: number; mentions: number }) => ({
  unread: Math.min(r.unread, UNREAD_COUNT_CEILING), unread_more: r.unread > UNREAD_COUNT_CEILING || r.scanned >= UNREAD_SCAN,
  mentions: Math.min(r.mentions, UNREAD_COUNT_CEILING), mentions_more: r.mentions > UNREAD_COUNT_CEILING,
});
/** Most messages a channel's unread count reads, the member's own among them (which it skips): twice the ceiling. */
const UNREAD_SCAN = 2 * UNREAD_COUNT_CEILING;
/**
 * SQL: whether message `m` (a row of `message`) is one `viewer` (SQL, an actor's id) cleared from
 * their view of its conversation (dm_clear, migration 0076): they are one end of it, and it is at or
 * before their mark there. Every read of a member's own direct messages leaves those out (a
 * search, whose plans this would change, is given the caller's marks instead: searchSql).
 */
const CLEARED = (viewer: string, m = 'm') => `${m}.id <= coalesce((select k.before_id from dm_clear k where k.team_id = ${m}.team_id and k.actor_id = ${viewer}
    and k.other_id = (case when ${m}.sent_by = ${viewer} then ${m}.sent_to when ${m}.sent_to = ${viewer} then ${m}.sent_by end)), '')`;
/**
 * SQL: whether message `m` of the direct conversation between `viewer` and `other` (each SQL) in
 * `team` is after `viewer`'s mark there (dm_clear, migration 0076), when the pair is known: CLEARED's
 * test, as a bound on the message's id, so a read of one conversation's unread starts its index range
 * (message_to_from, 0057) at the mark instead of walking what was cleared. Messages cleared unread
 * stay without a receipt, so the other member sees their read state as before; they no longer count
 * for `viewer`, by this and CLEARED.
 */
const AFTER_MARK = (team: string, viewer: string, other: string, m = 'm') =>
  `${m}.id > coalesce((select k.before_id from dm_clear k where k.team_id = ${team} and k.actor_id = ${viewer} and k.other_id = ${other}), '')`;
/**
 * SQL: whether the channel `channel` (SQL, its id) of team `team` (SQL) is not deleted (migration
 * 0076): every read of a team's channel messages leaves a deleted one's out. The team's deleted
 * channels are read once, from their own index (channel_deleted), however many messages are tested.
 */
const LIVE_CHANNEL = (team: string, channel: string) => `not (${channel} = any(array(select dc.id from channel dc where dc.team_id = ${team} and dc.deleted_at is not null)))`;
/** Why a deleted channel can't be read or sent to: as its tools answer, while it waits to be purged or restored. */
const channelDeleted = (name: string) => `#${name} was deleted: nothing in it can be read or sent to. A team owner can restore it for a while (konjir_list_deleted_channels)`;
/**
 * Where an agent's read position in channel `channel` starts when it is first seen following it
 * (`actor` the agent): the newest message older than its oldest mention there, so the mention and
 * everything after it is unread (null, from the start, if the mention is the oldest message); or,
 * if none mentions it, the channel's newest message (null in an empty channel).
 */
const AGENT_START = (channel: string, actor: string) => `(select case when fm.first is null
    then (select m.id from channel_message m where m.channel_id = ${channel} order by m.id desc limit 1)
    else (select m.id from channel_message m where m.channel_id = ${channel} and m.id < fm.first order by m.id desc limit 1) end
   from (select min(x.message_id) as first from channel_mention x where x.channel_id = ${channel} and x.actor_id = ${actor}) fm)`;
/**
 * The query for the ids of the messages a search finds (searchMessages), newest first, when it
 * searches `actors` actors' direct messages: $1 the team, $2 the tsquery, $3 whether channels are
 * searched, $4 one channel's id or null, $5 the actors whose direct messages are searched, $6 the
 * member at the other end or null, $7 the cursor's id or null, $8 how many, $9 SEARCH_SCAN_CAP + 1,
 * $10 the team's deleted channels, $11 and $12 the members the caller cleared conversations with
 * and their marks (each null when none: 0076), and, for SEARCH_SPLIT_ACTORS actors or fewer, from
 * $13 each of $5's actors alone, so Postgres
 * plans each with what it knows of that actor; more are read together, as $5.
 *
 * Each side, channels and direct messages, first reads its matches from its words' index (0064),
 * $9 at most, in no order, and only then sorts them: Postgres can't tell how many a prefix
 * (`deploy:*`) matches, and left to choose, it would walk every team's messages down their ids,
 * testing each one's words. Direct messages are read by each searched actor's, sent and received
 * apart, so a common word never walks the whole team's. A side that reaches $9 has words common
 * enough that a walk of its own messages newest first, the team's (channel_message_team, 0064),
 * a channel's (channel_message_in), or each actor's sent and received (message_by, message_to),
 * finds a page soon, so it is read that way instead. That walk names its words as `m.body || ''`,
 * which the words' index is not on, so Postgres can't choose to read every match from it and sort
 * them after all.
 *
 * A known cost: a walk is short when its words are common among the newest messages, but words with
 * $9 matches or more, all of them old, are walked to through every newer message, a time that grows
 * with the team (about 130 ms at 60,000 messages). Accepted for now.
 */
export function searchSql(actors: number): string {
  // One actor's direct messages, sent and received apart, their words matched as `words`, each read up to `limit`.
  const dms = (actor: string, words: string, gate: string, order: string, limit: string) => `
      (select m.id from message m
        where ${gate} and m.team_id = $1 and m.sent_by = ${actor} and ($6::text is null or m.sent_to = $6)
          and ($7::text is null or m.id < $7) and ${words} and not ${cleared} ${order} limit ${limit})
      union all
      (select m.id from message m
        where ${gate} and m.team_id = $1 and m.sent_to = ${actor} and not m.sent_by = any($5::text[]) and ($6::text is null or m.sent_by = $6)
          and ($7::text is null or m.id < $7) and ${words} and not ${cleared} ${order} limit ${limit})`;
  // The caller's own marks (dm_clear, 0076), read before: $11 the members they cleared their
  // conversations with, $12 each one's mark; the caller is $5's first. Null when there are none, as
  // nearly always: so the query is planned as it was before there were marks.
  const cleared = `($11::text[] is not null and exists (select 1 from unnest($11::text[], $12::text[]) k(other, before_id)
    where k.other = (case when m.sent_by = ($5::text[])[1] then m.sent_to when m.sent_to = ($5::text[])[1] then m.sent_by end) and m.id <= k.before_id))`;
  // The team's deleted channels (0076), read before: $10, null when there are none.
  const live = `($10::text[] is null or not m.channel_id = any($10::text[]))`;
  // Each actor alone (`= $13`), or, past SEARCH_SPLIT_ACTORS, all of them as one (`= any($5)`).
  const each = (f: (actor: string) => string) => actors > SEARCH_SPLIT_ACTORS ? f('any($5::text[])')
    : Array.from({ length: actors }, (_, i) => f(`$${13 + i}::text`)).join('\n      union all');
  const matched = `to_tsvector('simple', m.body) @@ $2::tsquery`;
  const walked = `to_tsvector('simple', m.body || '') @@ $2::tsquery`;
  return `with c as materialized (
    select m.id from channel_message m
     where $3::boolean and ${matched} and m.team_id = $1 and ($4::text is null or m.channel_id = $4)
       and ($7::text is null or m.id < $7) and ${live}
     limit $9
  ), d as materialized (
    select x.id from (${each((actor) => dms(actor, matched, '$4::text is null', '', '$9'))}
    ) x limit $9
  )
  select z.kind, z.id from (
    (select 'channel'::text as kind, id from c where (select count(*) from c) < $9)
    union all
    (select 'channel'::text as kind, m.id from channel_message m
      where (select count(*) from c) >= $9 and m.team_id = $1 and ($4::text is null or m.channel_id = $4)
        and ($7::text is null or m.id < $7) and ${walked} and ${live}
      order by m.id desc limit $8)
    union all
    (select 'dm'::text as kind, id from d where (select count(*) from d) < $9)
    union all
    (select 'dm'::text as kind, x.id from (${each((actor) => dms(actor, walked, '(select count(*) from d) >= $9', 'order by m.id desc', '$8'))}
     ) x order by x.id desc limit $8)
  ) z
  order by z.id desc limit $8`;
}
/**
 * The channels of a team ($1) with a member's ($2; $7 whether an agent) follow state, read
 * position and counts: channelCounts. $3 GENERAL_CHANNEL, $4 the mentions read at most, $5 and $6
 * the page, $8 UNREAD_SCAN. Each count is a range scan of one index from the position on.
 */
export const CHANNEL_COUNTS_SQL = `select c.id, c.name, p.following, p.pos, c.made_by, c.made_at, u.unread, u.scanned,
       (select count(*)::int from (select 1 from channel_mention x
          where x.channel_id = c.id and x.actor_id = $2 and x.message_id > coalesce(p.pos, '') limit $4) z) as mentions
  from channel c
  left join channel_follow f on f.channel_id = c.id and f.actor_id = $2
  left join channel_read r on r.channel_id = c.id and r.actor_id = $2
  cross join lateral (select coalesce(f.following, c.name = $3) as following,
                             case when r.actor_id is null and $7::boolean
                                  then ${AGENT_START('c.id', '$2')} else r.read_to end as pos) p
  cross join lateral (select (count(*) filter (where w.sent_by <> $2))::int as unread, count(*)::int as scanned
                        from (select m.sent_by from channel_message m
                               where m.channel_id = c.id and m.id > coalesce(p.pos, '') order by m.id limit $8) w) u
 where c.team_id = $1 and c.deleted_at is null and ($5::text is null or c.name collate "C" > $5::text collate "C")
 order by c.name collate "C" limit $6`;
/**
 * A person's own unread in one team, counted as their answers there count it: `unread`, their
 * unread direct messages (`dms`) and the unread in each channel they follow; `mentions`, the unread
 * that mention them in any channel; each at most UNREAD_COUNT_CEILING, with `_more` true past it or
 * when any part of it says there may be more; and `badge`, as unreadIn counts it for a push.
 */
function inboxCounts(dms: number, channels: MemberCountRow[]): Pick<MyTeam, 'unread' | 'unread_more' | 'mentions' | 'mentions_more' | 'badge'> {
  let unread = dms, badge = dms, mentions = 0, unreadMore = false, mentionsMore = false;
  for (const c of channels) {
    const n = counted(c);
    if (c.following) { unread += n.unread; unreadMore ||= n.unread_more; }
    badge += c.following ? n.unread : n.mentions;
    mentions += n.mentions;
    mentionsMore ||= n.mentions_more;
  }
  return {
    unread: Math.min(unread, UNREAD_COUNT_CEILING), unread_more: unreadMore || unread > UNREAD_COUNT_CEILING,
    mentions: Math.min(mentions, UNREAD_COUNT_CEILING), mentions_more: mentionsMore || mentions > UNREAD_COUNT_CEILING,
    badge: Math.min(badge, UNREAD_COUNT_CEILING),
  };
}
/** A channel's counts for one actor in one team (memberCounts). */
interface MemberCountRow { team_id: string; actor_id: string; name: string; following: boolean; unread: number; scanned: number; mentions: number }
/**
 * CHANNEL_COUNTS_SQL for many: each actor of $2 in the team beside it in $1. $3 GENERAL_CHANNEL, $4
 * the mentions read at most, $5 whether they are agents, $6 UNREAD_SCAN. A channel an actor neither
 * follows nor was mentioned in is left out, and none of its messages read.
 */
export const MEMBER_COUNTS_SQL = `select w.team_id, w.actor_id, c.name, p.following, u.unread, u.scanned,
       (select count(*)::int from (select 1 from channel_mention x
          where x.channel_id = c.id and x.actor_id = w.actor_id and x.message_id > coalesce(p.pos, '') limit $4) z) as mentions
  from unnest($1::text[], $2::text[]) with ordinality w(team_id, actor_id, n)
  join channel c on c.team_id = w.team_id and c.deleted_at is null
  left join channel_follow f on f.channel_id = c.id and f.actor_id = w.actor_id
  left join channel_read r on r.channel_id = c.id and r.actor_id = w.actor_id
  cross join lateral (select coalesce(f.following, c.name = $3) as following,
                             exists (select 1 from channel_mention x where x.channel_id = c.id and x.actor_id = w.actor_id) as mentioned,
                             case when r.actor_id is null and $5::boolean
                                  then ${AGENT_START('c.id', 'w.actor_id')} else r.read_to end as pos) p
  cross join lateral (select (count(*) filter (where y.sent_by <> w.actor_id))::int as unread, count(*)::int as scanned
                        from (select m.sent_by from channel_message m
                               where (p.following or p.mentioned) and m.channel_id = c.id and m.id > coalesce(p.pos, '') order by m.id limit $6) y) u
 where p.following or p.mentioned
 order by w.n, c.name collate "C"`;
interface AgentNewestRow { agent: string; kind: 'dm' | 'channel'; sent_at: Date | string; body: string }
/**
 * For each of the agents $2 in team $1, the newest message it sent or received there, as
 * agentActivityRows finds it for the owner $3: the newest of four index ranges' newest.
 */
const AGENTS_NEWEST_SQL = `select a.id as agent, z.kind, z.sent_at, z.body
  from unnest($2::text[]) a(id)
 cross join lateral (
   select * from (
     (select 'dm' as kind, m.id, m.sent_at, m.body from message m
       where m.team_id = $1 and m.sent_by = a.id and not ${CLEARED('$3')} order by m.id desc limit 1)
     union all
     (select 'dm', m.id, m.sent_at, m.body from message m
       where m.team_id = $1 and m.sent_to = a.id and not ${CLEARED('$3')} order by m.id desc limit 1)
     union all
     (select 'channel', m.id, m.sent_at, m.body from channel_message m
       where m.team_id = $1 and m.sent_by = a.id and ${LIVE_CHANNEL('$1', 'm.channel_id')} order by m.id desc limit 1)
     union all
     (select 'channel', m.id, m.sent_at, m.body from channel_message m
       where m.id = (select x.message_id from channel_mention x
                      where x.team_id = $1 and x.actor_id = a.id and ${LIVE_CHANNEL('$1', 'x.channel_id')} order by x.message_id desc limit 1))
   ) y order by y.id collate "C" desc limit 1) z`;
/** An agent's run in its team, as team_chat_agent keeps it, beside the team's own person_seq (countRun). */
interface AgentRun { run: number | null; seq: string | null; chat: string | null }
/** How far that run is at or past `cap`, as agentPastCap says. */
const pastCap = (r: AgentRun, cap: number) =>
  r.run !== null && r.seq !== null && r.chat !== null && BigInt(r.seq) >= BigInt(r.chat) && r.run >= cap ? r.run - cap + 1 : 0;
interface AgentWaitingRow extends AgentRun { agent: string; dms_to_you: number; mentions_of_you: number; unread: number }
/**
 * For each of the agents $2 in team $1: the direct messages and the mentions it sent its owner $3
 * that they haven't read, its own unread direct messages, each counted up to $4, and its run.
 */
const AGENTS_WAITING_SQL = `select a.id as agent,
       (select count(*)::int from (select 1 from message m where m.team_id = $1 and m.sent_by = a.id and m.sent_to = $3 and ${AFTER_MARK('$1', '$3', 'a.id')}
          and not exists (select 1 from message_receipt r where r.message_id = m.id) limit $4) z) as dms_to_you,
       (select count(*)::int from (select 1 from channel_message m join channel_mention x on x.message_id = m.id and x.actor_id = $3
          left join channel_read r on r.channel_id = m.channel_id and r.actor_id = $3
         where m.team_id = $1 and m.sent_by = a.id and m.id > coalesce(r.read_to, '') and ${LIVE_CHANNEL('$1', 'm.channel_id')} limit $4) z) as mentions_of_you,
       (select count(*)::int from (select 1 from message m where m.team_id = $1 and m.sent_to = a.id
          and not exists (select 1 from message_receipt r where r.message_id = m.id) and not ${CLEARED('a.id')} limit $4) z) as unread,
       t.run, t.person_seq::text as seq, (select c.person_seq::text from team_chat c where c.team_id = $1) as chat
  from unnest($2::text[]) a(id)
  left join team_chat_agent t on t.team_id = $1 and t.actor_id = a.id`;
/**
 * In `tx`, a person who has just become a member of `team` (holding nothing there of their own
 * before) has their read position started in each channel they follow there, `general` unless they
 * unfollowed it before, as following a channel starts it (followChannel): at its newest message, or
 * just before the oldest that mentions them (AGENT_START). So their unread starts when they join,
 * and the history stays readable (konjir_list_channel_messages). A position they hold stays.
 */
async function startFollowedPositionsIn(tx: Q, team: string, person: string) {
  await tx.query(
    `insert into channel_read(channel_id, team_id, actor_id, read_to)
     select c.id, c.team_id, $2, ${AGENT_START('c.id', '$2')}
       from channel c left join channel_follow f on f.channel_id = c.id and f.actor_id = $2
      where c.team_id = $1 and c.deleted_at is null and coalesce(f.following, c.name = $3)
     on conflict (channel_id, actor_id) do nothing`, [team, person, GENERAL_CHANNEL]);
}
/** Whether `e` is the database's refusal of a write to `team` because it is archived (kj_team_writable, 0014). */
const isArchivedRefusal = (e: unknown, team: string) =>
  (e as { code?: string }).code === '23514' && String((e as Error).message ?? '').startsWith(`team ${team} is archived:`);
/** Why a session that only reads a public team has no channels there. */
const notInChannels = (s: Session) => `${s.actor_id} is not a member of kolab ${s.team}: its channels are for those who hold access there, and reading a public team gives none`;
/** Why a session that only reads a public team lists and claims no leases there. */
const notInLeases = (s: Session) => `${s.actor_id} is not a member of kolab ${s.team}: its leases are for those who hold access there, and reading a public team gives none`;
/** A lease's name, or refused: LEASE_NAME's, compared exactly as given. */
function checkLeaseName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !LEASE_NAME.test(name)) {
    throw new LimitError(`${JSON.stringify(typeof name === 'string' ? name.slice(0, 60) : name ?? null)} is no lease name: a lease is named with 1 to 200 letters, digits and . _ / @ : - (testdb, port-3000, apps/server/src/x.ts)`);
  }
}
/**
 * A lease row (team_lease, aliased l) is live at the moment `at` (a parameter, read once per
 * transaction: leaseLock) while it hasn't ended or expired; its holder is checked to be a member besides.
 */
const LIVE_LEASE = (at: string) => `l.ended_at is null and l.expires_at > ${at}::timestamptz`;
/** What a lease's note may not hold, being one line shown to others: C0 and C1 controls (NUL among them), and the line and paragraph separators. */
const NOTE_UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** A lease's note, or refused: at most MAX_LEASE_NOTE characters, counted as message text is (checkText), on one line. */
function checkLeaseNote(note: unknown): asserts note is string | null {
  if (note === null) return;
  if (typeof note !== 'string' || !note.trim()) throw new LimitError('a lease\'s note says what you are doing with it, in a few words: give some, or leave it out');
  checkText('the lease\'s note', note, MAX_LEASE_NOTE);
  if (NOTE_UNSAFE.test(note)) throw new LimitError('a lease\'s note is one line shown to the other members: no line breaks, tabs or other control characters');
}
const LEASE_COLUMNS = `l.name, l.holder, l.claimed_at, l.expires_at, l.note`;
type LeaseRow = { name: string; holder: string; claimed_at: Date | string; expires_at: Date | string; note: string | null };
const leaseOf = (r: LeaseRow): Lease => ({ name: r.name, holder: r.holder, claimed_at: iso(r.claimed_at)!, expires_at: iso(r.expires_at)!, note: r.note });

/** Why a session whose actor is no member of its team (a reader of a public team, say) has no hosts there. */
const notInHosts = (s: Session) => `${s.actor_id} is not a member of kolab ${s.team}: hosts are for those who hold access there, and reading a public team gives none`;
/** A host the session's person doesn't have: another person's of that name answers just so. */
const noHost = (s: Session, name: string) => `you have no host named ${name} in team ${s.team}: konjir_list_hosts lists yours, and a host is yours once it serves (konnect host run on its machine)`;
/** A request that isn't the session's person's, or none: the same words either way, never echoing what was given. */
const noRequest = (s: Session) => `there is no request of yours by that id in team ${s.team}`;
/** A request's id, as askHost makes it: 128 random bits, in hex. */
const HOST_REQUEST_ID = /^[a-f0-9]{32,64}$/;
/** A question's ref, or refused: QUESTION_REF's. */
function checkQuestionRef(ref: unknown): asserts ref is string {
  if (typeof ref !== 'string' || !QUESTION_REF.test(ref)) throw new LimitError('ref is the asker\'s own word for its question: 32 lowercase hex digits');
}
/** Sealed text, as konnect seals it with a machine's pairing code, or refused: SEALED_TEXT's shape, MAX_QUESTION_SEALED characters at most. */
function checkSealed(what: string, sealed: unknown): asserts sealed is string {
  if (typeof sealed !== 'string' || sealed.length > MAX_QUESTION_SEALED || !SEALED_TEXT.test(sealed)) {
    throw new LimitError(`${what} is sealed text, as konnect seals it with the machine's pairing code, at most ${MAX_QUESTION_SEALED.toLocaleString('en-US')} characters: nothing else is kept`);
  }
}
/** A host's name, or refused: HOST_NAME's. */
function checkHostName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !HOST_NAME.test(name)) {
    throw new LimitError(`${JSON.stringify(typeof name === 'string' ? name.slice(0, 60) : name ?? null)} is no host name: a host is named with 1 to 40 lowercase letters, digits and hyphens, starting with a letter or digit (laptop, build-box)`);
  }
}
/** A host's folder, or refused: at most MAX_HOST_FOLDER characters, on one line, as a lease's note is. */
function checkHostFolder(folder: unknown): asserts folder is string | null {
  if (folder === null) return;
  if (typeof folder !== 'string' || !folder) throw new LimitError('folder is where the host runs: a path, or leave it out');
  checkText('the host\'s folder', folder, MAX_HOST_FOLDER);
  if (NOTE_UNSAFE.test(folder)) throw new LimitError('a host\'s folder is one line: no line breaks, tabs or other control characters');
}
/** A host's list of agents (`agents` or `running`), or refused: at most MAX_HOST_AGENTS labels, each HOST_AGENT's. None is an empty list. */
function checkHostAgents(what: 'agents' | 'running', list: unknown): string[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > MAX_HOST_AGENTS || !list.every((l) => typeof l === 'string' && HOST_AGENT.test(l))) {
    throw new LimitError(`${what} is a list of at most ${MAX_HOST_AGENTS} agent labels, each 1 to 24 lowercase letters, digits and hyphens, starting with a letter or digit`);
  }
  return list as string[];
}
/**
 * A request's body or an answer's result, or refused: a string of at most `max` characters,
 * counted as message text is (checkText), with no NUL, which the database can't hold. Nothing
 * else of it is read, and no refusal quotes it.
 */
function checkHostText(what: string, text: unknown, max: number): asserts text is string {
  if (typeof text !== 'string') throw new LimitError(`${what} is a string`);
  checkText(what, text, max);
  if (text.includes('\u0000')) throw new LimitError(`${what} holds a NUL character, which can't be kept: encode it`);
}
/** A host's columns (team_host, aliased `t`), with `serving`: seen within HOST_FRESH_SECONDS of `at`, one moment for the transaction. */
const HOST_COLUMNS = (at: string, t = 'h') =>
  `${t}.name, ${t}.instance, ${t}.folder, ${t}.agents, ${t}.running, ${t}.public_key, ${t}.started_at, ${t}.seen_at,
   ${t}.seen_at >= ${at}::timestamptz - make_interval(secs => ${HOST_FRESH_SECONDS}) as serving`;
type HostRow = { name: string; instance: string; folder: string | null; agents: string[]; running: string[]; public_key: string; started_at: Date | string; seen_at: Date | string; serving: boolean };
const hostOf = (r: HostRow): Host => ({
  name: r.name, folder: r.folder, serving: r.serving, started_at: iso(r.started_at)!, seen_at: iso(r.seen_at)!, agents: r.agents, running: r.running, public_key: r.public_key,
});
/** Why a session that only reads a public team sends and reads no messages there. */
const notAMember = (s: Session) => `${s.actor_id} is not a member of kolab ${s.team}: messages go between those who hold access there, and reading a public team gives none`;


/** Outbox ids: ULIDs that keep increasing within this process, so jobs written in one millisecond still run in the order written. */
const outboxId = monotonicFactory();

// ---- a person's instructions, agent profiles and memory (migrations 0062 and 0081) ----

/** What a profile holds beside its name and its version: what a version keeps, and what a write changes part of. */
/** A schedule as a write names it and a version holds it: without when it last fired. */
type ScheduleContent = Omit<ProfileSchedule, 'last_run'>;
/** A schedule as its profile's row keeps it: with when it last fired, and who said so. */
type KeptSchedule = ScheduleContent & { last_run?: string; last_run_by?: string };
type ProfileContent = Pick<AgentProfile, 'purpose' | 'instructions' | 'act_for' | 'directed_by' | 'wake_on' | 'permissions' | 'mcp' | 'models'> & { schedules: ScheduleContent[] };
/** What konjir_set_profile may name: any of a profile's fields. */
export type ProfileChanges = Partial<ProfileContent>;
const EMPTY_PROFILE: ProfileContent = { purpose: '', instructions: '', act_for: null, directed_by: [], wake_on: [], permissions: null, schedules: [], mcp: [], models: {} };
const PROFILE_COLUMNS = 'team_id, name, purpose, instructions, act_for, directed_by, wake_on, permissions, schedules, mcp, models, removed, version, updated_by, updated_at';
/** A profile's row, in its team. */
type ProfileRow = Omit<ProfileContent, 'schedules'> & { team_id: string; schedules: KeptSchedule[]; name: string; removed: boolean; version: number; updated_by: string; updated_at: Date | string };
/** A schedule's own fields, in one order whatever kept them, so two that say the same compare equal. */
const scheduleOf = (x: ScheduleContent): ScheduleContent => ({
  name: x.name, ...(x.cron === undefined ? {} : { cron: x.cron, tz: x.tz }), ...(x.every === undefined ? {} : { every: x.every }),
  ...(x.while_idle ? { while_idle: true } : {}), words: x.words,
});
/** Whether two schedules of one name fire at the same times: then the later keeps the earlier's last run. */
const sameTiming = (a: ScheduleContent, b: ScheduleContent) => a.cron === b.cron && a.tz === b.tz && a.every === b.every && !!a.while_idle === !!b.while_idle;
const schedulesOf = (kept: unknown): ScheduleContent[] => (Array.isArray(kept) ? (kept as ScheduleContent[]).map(scheduleOf) : []);
/** What a row or a version keeps of MCP servers and models, as a profile gives them: anything no longer read as one is left out. */
const mcpOf = (kept: unknown): ProfileMcp[] => (Array.isArray(kept) ? kept.flatMap((x) => { try { return [checkMcpServer(x)]; } catch { return []; } }) : []);
const modelsOf = (kept: unknown): ProfileModels => { try { return checkModels(kept ?? {}); } catch { return {}; } };
const contentOf = (r: ProfileRow): ProfileContent => ({
  purpose: r.purpose, instructions: r.instructions, act_for: r.act_for, directed_by: r.directed_by, wake_on: r.wake_on, permissions: r.permissions,
  schedules: schedulesOf(r.schedules), mcp: mcpOf(r.mcp), models: modelsOf(r.models),
});
/** A version's kept JSON, as a profile's content: whatever a later release leaves out reads as empty. */
const profileContentOf = (c: Record<string, unknown>): ProfileContent => {
  const kept = { ...EMPTY_PROFILE, ...(Object.fromEntries(Object.entries(c).filter(([k]) => Object.hasOwn(EMPTY_PROFILE, k))) as Partial<ProfileContent>) };
  return { ...kept, schedules: schedulesOf(kept.schedules), mcp: mcpOf(kept.mcp), models: modelsOf(kept.models) };
};
/** A profile, as its row holds it. */
const profileOf = (r: ProfileRow): AgentProfile => ({
  name: r.name, ...contentOf(r),
  schedules: (Array.isArray(r.schedules) ? r.schedules : []).map((x) => ({ ...scheduleOf(x), ...(typeof x.last_run === 'string' ? { last_run: x.last_run } : {}) })),
  version: r.version, updated_by: r.updated_by, updated_at: iso(r.updated_at)!,
});
const NOTE_LINE_COLUMNS = 'profile, name, summary, version, updated_by, updated_at';
type NoteRow = { profile: string; name: string; summary: string; version: number; updated_by: string; updated_at: Date | string; body?: string; removed?: boolean };
const noteLineOf = (r: NoteRow): AgentNoteLine => ({ profile: r.profile, name: r.name, summary: r.summary, version: r.version, updated_by: r.updated_by, updated_at: iso(r.updated_at)! });
type ConfigVersionRow = {
  profile: string; note: string | null; version: number; written_by: string; written_at: Date | string; reverted_from: number | null; removed: boolean;
  content: Record<string, unknown> | null; summary: string | null; body: string | null;
};
/** Compares two plain values as their JSON reads, keys in the order given. */
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const profileWord = (name: string) => (name === '' ? 'your own instructions' : `profile ${name}`);
const noProfile = (owner: string, name: string) => name === '' ? `${owner} has written no instructions of their own yet: there is no version of them` : `${owner} has no profile ${name}: konjir_list_profiles lists them`;
const noNote = (owner: string, profile: string, name: string) => `there is no note ${name} in ${profile === '' ? `${owner}'s own memory` : `profile ${profile}'s memory`}: konjir_list_notes lists them`;
const noVersion = (t: { profile: string; note: string | null }, version: number) =>
  `${t.note === null ? profileWord(t.profile) : `note ${t.note}`} ${t.note === null && t.profile === '' ? 'have' : 'has'} no version ${version} kept: konjir_list_config_versions lists them`;

/** A profile's name, or '' for the person's own instructions. */
function checkProfileName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || (name !== '' && !PROFILE_NAME.test(name))) {
    throw new LimitError('a profile\'s name is 1 to 24 lowercase letters, digits and \'-\', starting with a letter or digit, as an agent\'s is; the empty name is your own instructions');
  }
}
/** A note's scope: a profile's name, or '' (or nothing) for the person's own. */
function checkNoteScope(profile: unknown): string {
  if (profile === undefined || profile === null) return '';
  checkProfileName(profile);
  return profile;
}
function checkNoteName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !NOTE_NAME.test(name)) throw new LimitError('a note\'s name is 1 to 40 lowercase letters, digits and \'-\', starting with a letter or digit');
}
/** Text Postgres can keep, at most `max` characters. */
function checkConfigText(what: string, text: unknown, max: number): asserts text is string {
  if (typeof text !== 'string') throw new LimitError(`${what} is a string`);
  if (textLength(text) > max) throw new LimitError(`${what} is at most ${max.toLocaleString('en-US')} characters (this is ${textLength(text).toLocaleString('en-US')})`);
  if (text.includes('\u0000')) throw new LimitError(`${what} holds a NUL character, which can't be kept`);
}
/** One line, trimmed, at most `max` characters; with `needed`, not empty. */
function checkLine(what: string, text: unknown, max: number, needed = false): string {
  checkConfigText(what, text, max);
  const line = text.trim();
  if (/[\n\r]/.test(line)) throw new LimitError(`${what} is one line`);
  if (needed && !line) throw new LimitError(`${what} is one line saying what it holds, so it can be found in the index`);
  return line;
}
/** The version a write read: a whole number from 0; null when none was named. */
function checkConfigVersion(version: unknown): number | null {
  if (version === undefined || version === null) return null;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version > 2_147_483_647) throw new LimitError('version is the whole number the read gave: 0, or nothing, for what doesn\'t exist yet');
  return version;
}
/** Refuses a write that didn't read what is there now: `live` is its version, undefined when there is nothing. */
function staleCheck(what: string, live: number | undefined, read: number | null) {
  const is = what.startsWith('your own') ? 'are' : 'is';
  if (live === undefined) {
    if (read !== null && read !== 0) throw new TenancyError(`there is no ${what.replace(/^your own/, 'such')} to have read at version ${read}: leave version out to make it`);
    return;
  }
  if (read === null) throw new TenancyError(`${what} ${is} at version ${live}: name the version you read, so a write never lands over one you haven't seen`);
  if (read !== live) throw new TenancyError(`${what} ${is} at version ${live} now, and this write read version ${read}: read it again, then write what you mean over what is there`);
}
/** A list of names, each matching `pattern`, without repeats, at most MAX_PROFILE_LIST. */
function checkNames(what: string, list: unknown, pattern: RegExp, each: string): string[] {
  if (!Array.isArray(list) || list.some((x) => typeof x !== 'string' || !pattern.test(x))) throw new LimitError(`${what} is a list of ${each}`);
  const names = [...new Set(list as string[])];
  if (names.length > MAX_PROFILE_LIST) throw new LimitError(`${what} names at most ${MAX_PROFILE_LIST}`);
  return names;
}
/** What a write to a profile names, checked: only the fields given, each as it is kept. */
function checkProfileChanges(changes: unknown): ProfileChanges {
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) throw new LimitError(`name what to change: any of ${PROFILE_FIELDS.slice(0, -1).join(', ')} and ${PROFILE_FIELDS[PROFILE_FIELDS.length - 1]}`);
  const c = changes as Record<string, unknown>;
  const out: ProfileChanges = {};
  if (c.purpose !== undefined) out.purpose = checkLine('a profile\'s purpose', c.purpose, MAX_PROFILE_PURPOSE);
  if (c.instructions !== undefined) { checkConfigText('instructions', c.instructions, MAX_PROFILE_INSTRUCTIONS); out.instructions = c.instructions; }
  if (c.act_for !== undefined) {
    if (c.act_for !== null && !(ACT_FOR as readonly unknown[]).includes(c.act_for)) throw new LimitError(`act_for is one of ${ACT_FOR.join(', ')}, or null to leave it to where the agent starts`);
    out.act_for = c.act_for as ActFor | null;
  }
  if (c.directed_by !== undefined) out.directed_by = checkNames('directed_by', c.directed_by, PROFILE_NAME, 'your agents\' labels');
  if (c.wake_on !== undefined) out.wake_on = checkNames('wake_on', c.wake_on, CHANNEL_NAME, 'channel names');
  if (c.permissions !== undefined) {
    if (c.permissions === null) out.permissions = null;
    else {
      const p = c.permissions as { level?: unknown; allow?: unknown };
      // The level tools and its allow rules are gone (0081): an older konnect that sends either is told the three there are.
      if (typeof p !== 'object' || Array.isArray(p) || p.allow !== undefined || !(PERMISSION_LEVELS as readonly unknown[]).includes(p.level)) throw new LimitError(`the levels are ${PERMISSION_LEVELS.slice(0, -1).join(', ')} and ${PERMISSION_LEVELS[PERMISSION_LEVELS.length - 1]}: permissions is { level }, one of them, or null`);
      out.permissions = { level: p.level as PermissionLevel };
    }
  }
  if (c.schedules !== undefined) out.schedules = checkSchedules(c.schedules);
  try {
    if (c.mcp !== undefined) out.mcp = checkMcp(c.mcp);
    if (c.models !== undefined) out.models = checkModels(c.models);
  } catch (e) { if (e instanceof McpProblem) throw new LimitError(e.message); throw e; }
  const unknown = Object.keys(c).filter((k) => !Object.hasOwn(EMPTY_PROFILE, k));
  if (unknown.length) throw new LimitError(`a profile has no ${unknown.join(', ')}: it has ${PROFILE_FIELDS.slice(0, -1).join(', ')} and ${PROFILE_FIELDS[PROFILE_FIELDS.length - 1]}`);
  return out;
}
/** What a schedule's words may not hold, since an agent reads them as a notice: control characters but the new line and the tab, and what hides or reorders text. */
const SCHEDULE_UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
/** A cron line's five fields: what each is called, and the numbers it takes. */
const CRON_FIELDS = [['minute', 0, 59], ['hour', 0, 23], ['day of the month', 1, 31], ['month', 1, 12], ['day of the week', 0, 7]] as const;
/** A cron line of five fields of numbers (`*`, `n`, `a-b`, any of them `/step`, lists by comma), each within its field's range; trimmed, single-spaced. */
function checkCron(what: string, cron: unknown): string {
  if (typeof cron !== 'string') throw new LimitError(`${what}'s cron is a string of five fields: minute, hour, day of the month, month and day of the week`);
  if (textLength(cron) > MAX_SCHEDULE_CRON) throw new LimitError(`${what}'s cron is at most ${MAX_SCHEDULE_CRON} characters`);
  const fields = cron.trim().split(/[ \t]+/);
  if (fields.length !== 5) throw new LimitError(`${what}'s cron is five fields (minute, hour, day of the month, month, day of the week), as in "0 9 * * 1" for nine on Mondays: this has ${fields.length}`);
  const values = fields.map((field, i) => {
    const [label, min, max] = CRON_FIELDS[i];
    const bad = () => new LimitError(`${what}'s cron has a ${label} konnect can't read (${JSON.stringify(field.slice(0, 40))}): it is *, a number from ${min} to ${max}, a range a-b, any of them with /step, or several by commas. Names of months and days are not read: use their numbers`);
    const all = new Set<number>();
    for (const item of field.split(',')) {
      const m = /^(?:\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(item);
      if (!m) throw bad();
      const [from, to, step] = [m[1], m[2], m[3]].map((x) => (x === undefined ? undefined : Number(x)));
      if (from !== undefined && (from < min || from > max)) throw bad();
      if (to !== undefined && (to < min || to > max || to < from!)) throw bad();
      if (step !== undefined && (step < 1 || step > max)) throw bad();
      // As cron reads it: a number alone is itself, and with a step it runs from there to the field's end.
      const first = from ?? min;
      const last = to ?? (from === undefined || step !== undefined ? max : from);
      for (let v = first; v <= last; v += step ?? 1) all.add(v);
    }
    return [...all].sort((a, b) => a - b);
  });
  // Five minutes at least between any two firings, as `every` holds: within an hour, and from one
  // hour's last minute to the next hour's first, whatever the hours are.
  const minutes = values[0];
  const least = Math.min(...minutes.map((m, i) => (i + 1 < minutes.length ? minutes[i + 1] - m : minutes[0] + 60 - m)));
  if (least * 60 < MIN_SCHEDULE_EVERY_S) {
    throw new LimitError(`${what}'s cron would fire ${least === 1 ? 'a minute' : `${least} minutes`} apart: five minutes is the least between two firings (as */5, or 0,30), since every firing is a turn you pay your model for`);
  }
  // A day no month named has never comes.
  const longest = Math.max(...values[3].map((month) => [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]));
  if (values[2][0] > longest) throw new LimitError(`${what}'s cron names a day of the month (${values[2][0]}) that no month it names has, so it would never fire`);
  return fields.join(' ');
}
/** An IANA time zone this server knows, as given. */
function checkZone(what: string, tz: unknown): string {
  if (typeof tz !== 'string' || !tz || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) throw new LimitError(`${what}'s cron needs tz, the time zone it is read in, such as Europe/Paris or UTC`);
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { throw new LimitError(`${what}'s tz ${JSON.stringify(tz)} is no time zone konnect knows: it is a name such as Europe/Paris, America/Chicago or UTC`); }
  return tz;
}
/** A profile's schedules, whole (konjir_set_profile): each a name, one time (cron with tz, or every) and words. */
function checkSchedules(given: unknown): ScheduleContent[] {
  if (!Array.isArray(given)) throw new LimitError('schedules is a list, the whole of it: each { name, words } with cron and tz, or every');
  if (given.length > MAX_SCHEDULES) throw new LimitError(`a profile holds at most ${MAX_SCHEDULES} schedules (this is ${given.length})`);
  const seen = new Set<string>();
  return given.map((g: unknown) => {
    if (typeof g !== 'object' || g === null || Array.isArray(g)) throw new LimitError('a schedule is { name, words } with cron and tz, or every');
    const x = g as Record<string, unknown>;
    if (typeof x.name !== 'string' || !NOTE_NAME.test(x.name)) throw new LimitError('a schedule\'s name is 1 to 40 lowercase letters, digits and \'-\', starting with a letter or digit');
    const what = `schedule ${x.name}`;
    if (seen.has(x.name)) throw new LimitError(`two schedules are named ${x.name}: a name is one schedule's in its profile`);
    seen.add(x.name);
    const unknown = Object.keys(x).filter((k) => !['name', 'cron', 'tz', 'every', 'while_idle', 'words'].includes(k));
    if (unknown.length) throw new LimitError(`${what} has no ${unknown.join(', ')}: a schedule is name, words, and cron with tz or every (with while_idle for a heartbeat)`);
    checkConfigText(`${what}'s words`, x.words, MAX_SCHEDULE_WORDS);
    if (!x.words.trim()) throw new LimitError(`${what} needs words: what its agent does when it fires`);
    if (SCHEDULE_UNSEEN.test(x.words)) throw new LimitError(`${what}'s words hold a character that can't be seen (a control character, or one that hides or reorders text): its agent reads them as a notice, so they are plain text, with new lines and tabs alone`);
    if ((x.cron === undefined) === (x.every === undefined)) throw new LimitError(`${what} has one time: cron (with tz), or every, and not both`);
    if (x.while_idle !== undefined && typeof x.while_idle !== 'boolean') throw new LimitError(`${what}'s while_idle is true or false`);
    if (x.cron !== undefined) {
      if (x.while_idle) throw new LimitError(`${what}: while_idle goes with every, as the heartbeat; a cron time fires whether or not its agent is idle`);
      return { name: x.name, cron: checkCron(what, x.cron), tz: checkZone(what, x.tz), words: x.words };
    }
    if (x.tz !== undefined) throw new LimitError(`${what}: tz goes with cron; every counts from when its agent starts`);
    const m = typeof x.every === 'string' ? SCHEDULE_EVERY.exec(x.every) : null;
    if (!m) throw new LimitError(`${what}'s every is a count of minutes, hours or days, as 30m, 2h or 1d`);
    const seconds = Number(m[1]) * { m: 60, h: 3600, d: 86_400 }[m[2] as 'm' | 'h' | 'd'];
    if (seconds < MIN_SCHEDULE_EVERY_S) throw new LimitError(`${what} fires every ${x.every}: five minutes is the least (5m), since every firing is a turn you pay your model for`);
    if (seconds > MAX_SCHEDULE_EVERY_S) throw new LimitError(`${what} fires every ${x.every}: 365 days is the most (365d)`);
    return { name: x.name, every: x.every as string, ...(x.while_idle ? { while_idle: true } : {}), words: x.words };
  });
}
/** What a history or a revert names: a profile (note null), or a note at a scope; undefined when it names neither. */
function checkConfigTarget(t: { profile?: unknown; note?: unknown }): { profile: string; note: string | null } | undefined {
  const note = t.note === undefined || t.note === null ? null : t.note;
  if (note === null && (t.profile === undefined || t.profile === null)) return undefined;
  const profile = checkNoteScope(t.profile);
  if (note !== null) checkNoteName(note);
  return { profile, note };
}
