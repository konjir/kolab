/**
 * konnect's session with its server: the server's HttpOnly cookie, on the one origin that serves
 * both this app and /mcp, carried by konnect's calls to /mcp (libs/browser/konnect-client's
 * konnectSession), so no token is ever in konnect's reach. Signing in goes through the server's own
 * sign-in and comes back.
 *
 * The session is the person's, across every team they are a member of (Lee, 2026-12-12): each
 * call names its team (`api(team)`, `client(team)`), and the server works there through a team session
 * of its own (the server's mcp-cookie.ts), so `/hub/…` and `/ops/…` are one sign-in apart. A team
 * the person isn't a member of is refused (403), and the session stays signed in. Signing out ends
 * them all.
 *
 * The cache is the signed-in person's own (`konnect.query-cache.<person>` in IndexedDB), so two
 * people on one browser never see each other's. Who that is is known only once the server answers; until
 * then (and offline) it is whoever was last signed in here, kept in localStorage (`konnect.person`,
 * a name, never a token). Signing out, or the server saying the session ended, deletes the person's cache.
 */
import { KonnectRefused, SignedOut, signInHref, type KonnectApi, type Me } from '@konjir/konnect-client';
import type { AccountDeleted } from '@konjir/types';
import { konnectSession, type KonnectSession } from '@konjir/konnect-client/mcp';
import { QUERY_CLIENT, idbPersister } from '@konjir/konnect-client/query';
import { QueryClient } from '@tanstack/svelte-query';
import { forgetOfflineArtifacts } from '@konjir/browser-artifacts/offline';
import { forgetActivity } from './activity-store.svelte.ts';
import { dropPush } from './pwa.ts';

/** The server: the origin that served this page. */
export const server: string | undefined = globalThis.location?.origin;

/** Who was last signed in on this browser: whose cache shows before the server answers. */
const LAST_PERSON = 'konnect.person';

/** A person's cache: a QueryClient, and its persister to IndexedDB (none when nobody is signed in). */
function cacheOf(person: string | null) {
  return {
    person,
    client: new QueryClient(QUERY_CLIENT),
    persister: person ? idbPersister(`konnect.query-cache.${person}`) : undefined,
  };
}
export type Cache = ReturnType<typeof cacheOf>;

class Session {
  /** Who is signed in: undefined until konnect has answered, null when nobody is. */
  me = $state<Me | null | undefined>(undefined);
  /** konnect said the session ended while konnect was using it. */
  ended = $state(false);
  /** The last check's error, when konnect couldn't be asked (offline, say). */
  error = $state<string | undefined>(undefined);
  /**
   * The account just deleted here (deleteAccount), and what its deletion did: Delete account's
   * last word, kept here since the screens are drawn afresh when the cache changes hands. Gone once
   * someone signs in, or konnect is loaded again.
   */
  deleted = $state.raw<(AccountDeleted & { was: string }) | undefined>(undefined);
  /** Delete account's last screen has been shown for `deleted`: nobody need be brought to it again (the root layout). */
  deletedSeen = false;
  /**
   * Delete account's request got no answer (deleteAccount), so the account may be deleted all the
   * same: kept here for what that screen says once konnect says nobody is signed in, which is how
   * the person learns it was. konnect is asked who is signed in at once, so it is gone again as
   * soon as konnect says they still are; and when konnect is loaded again.
   */
  deletionUnsure = $state(false);
  /** The cache shown: the signed-in person's, or the last one's until konnect says who. */
  cache = $state.raw<Cache>(cacheOf(globalThis.localStorage?.getItem(LAST_PERSON) ?? null));

  #session: KonnectSession | undefined;
  /** When konnect couldn't be asked: the next check, and how long after the one before. */
  #again: ReturnType<typeof setTimeout> | undefined;
  #delay = 2_000;
  /** The person's account is being deleted, or may have been (deletionUnsure): konnect ending the session is the deletion, which Delete account's screen says, not news to tell them. */
  #deleting = false;
  /** The session's client, made on first use. */
  private async session(): Promise<KonnectSession> {
    if (!server) throw new Error('konnect doesn\'t know where its server is');
    return (this.#session ??= konnectSession(server, {
      name: 'konnect-pwa',
      onSignedOut: () => { if (this.me && !this.#deleting && !this.deletionUnsure) this.ended = true; void this.forget(); },
    }));
  }

  /** konnect's calls, with the session's cookie, in `team` (or, without one, the team signed in to). */
  async api(team?: string): Promise<KonnectApi> { return (await this.session()).api(team); }
  /** The connected /mcp client in `team`, for its live stream. */
  async client(team?: string): ReturnType<KonnectSession['client']> { return (await this.session()).client(team); }

  async check() {
    if (!server) { this.me = null; this.error = 'konnect doesn\'t know where its server is'; return; }
    clearTimeout(this.#again);
    try {
      const me = await (await this.session()).whoami();
      this.error = undefined;
      if (!me) return void this.forget();
      this.me = me;
      this.ended = false;
      await this.use(me.actor);
      this.#delay = 2_000;
    } catch (e) {
      // konnect couldn't be asked (restarting for a release, say, or offline): the last person's
      // cache keeps showing, and konnect is asked again, 2 s doubling to a minute, until it answers.
      this.error = e instanceof Error ? e.message : String(e);
      this.#again = setTimeout(() => void this.check(), this.#delay);
      this.#delay = Math.min(this.#delay * 2, 60_000);
    }
  }

  /** Asks again at once if the last check couldn't ask konnect: the browser is back online, or konnect comes to the front. */
  retry() {
    if (this.error && server) void this.check();
  }

  /** Where to sign in, coming back to `next`, a page of konnect's own (any other address comes back to its start). */
  signInHref(next = '/') {
    const back = new URL(next.startsWith('/') && !next.startsWith('//') ? next : '/', location.origin);
    return server ? signInHref(server, back.origin === location.origin ? back.toString() : location.origin) : undefined;
  }

  async signOut() {
    const s = await this.session();
    await dropPush(() => s.api());
    await s.signOut();
    this.ended = false;
    await this.forget();
  }

  /**
   * Deletes the signed-in person's account, for good (konjir_delete_my_account), `named` their own
   * name as they typed it. konnect ends every session of theirs and forgets this browser's push
   * subscription with the rest; then nobody is signed in here, their cache deleted, as after
   * signing out, the browser drops its own subscription, and the cookies are cleared; `deleted`
   * says what went. Refused, nothing changes. With no answer at all (the connection lost, say),
   * nobody knows which: `deletionUnsure` says so.
   */
  async deleteAccount(named: string): Promise<AccountDeleted> {
    const s = await this.session();
    const was = this.me?.actor ?? named;
    this.#deleting = true;
    try {
      const done = await (await s.api()).deleteMyAccount(named).catch((e: unknown) => {
        // A refusal is an answer, and so is konnect saying nobody is signed in. Anything else is none:
        // the account may be deleted, so konnect is asked at once who is signed in (check), which
        // settles it: still them, and the doubt goes (use); nobody, and the screen says what that means.
        if (!(e instanceof KonnectRefused) && !(e instanceof SignedOut)) { this.deletionUnsure = true; void this.check(); }
        throw e;
      });
      this.deletionUnsure = false;
      // Nobody is signed in here from this moment: said at once, with what went, before the slower tidying below.
      this.deletedSeen = false;
      this.deleted = { ...done, was };
      this.ended = false;
      try {
        await this.forget();
      } finally {
        await dropPush();
        // The cookies name a session that is gone: cleared all the same, so the next sign-in starts clean.
        await s.signOut().catch(() => undefined);
      }
      return done;
    } finally {
      this.#deleting = false;
    }
  }

  /** Shows `person`'s cache; another person's, shown till now, is theirs no more here, and is deleted. */
  private async use(person: string) {
    this.deleted = undefined;
    this.deletionUnsure = false;
    localStorage.setItem(LAST_PERSON, person);
    forgetActivity(person);
    if (this.cache.person === person) return;
    const old = this.cache;
    this.cache = cacheOf(person);
    await this.retire(old);
  }

  /** Nobody is signed in: the cache shown is deleted, and nobody's shows. */
  private async forget() {
    this.me = null;
    forgetActivity();
    localStorage.removeItem(LAST_PERSON);
    // The team konnect last opened was theirs (the [team] layout keeps it, for konnect's start).
    localStorage.removeItem('konnect.team');
    // And the tab Home showed in each of their teams (Home.svelte), and the conversations the finder lists as Recent (finder/).
    for (const key of Object.keys(localStorage)) if (key.startsWith('konnect.home-tab.') || key.startsWith('konnect.recent.')) localStorage.removeItem(key);
    if (!this.cache.person) return;
    const old = this.cache;
    this.cache = cacheOf(null);
    await this.retire(old);
  }

  /** Another person's, or nobody's: the cache goes, and the artifacts kept offline (the service worker can't tell whose they were). */
  private async retire(c: Cache) {
    c.client.clear();
    await forgetOfflineArtifacts();
    await c.persister?.retire();
  }
}

export const session = new Session();
