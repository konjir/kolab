/**
 * konnect's session with Kolab (prototype item 8): Kolab's HttpOnly cookie on Kolab's host, carried
 * by konnect's credentialed calls to Kolab's /mcp (libs/browser/kolab-client's kolabSession), so no
 * token is ever in konnect's reach. Kolab is where the server said it is, as it served this page
 * (kolabHere). Signing in goes through Kolab's own sign-in and comes back; signing in or out of
 * Kolab's pages signs in or out of konnect too.
 *
 * The session is the person's, across every team they are a member of (Lee, 2026-12-12): each
 * call names its team (`api(team)`, `client(team)`), and Kolab works there through a team session
 * of its own (the server's mcp-cookie.ts), so `/hub/…` and `/ops/…` are one sign-in apart. A team
 * the person isn't a member of is refused (403), and the session stays signed in. Signing out ends
 * them all.
 *
 * The cache is the signed-in person's own (`konnect.query-cache.<person>` in IndexedDB), so two
 * people on one browser never see each other's. Who that is is known only once Kolab answers; until
 * then (and offline) it is whoever was last signed in here, kept in localStorage (`konnect.person`,
 * a name, never a token). Signing out, or Kolab saying the session ended, deletes the person's cache.
 */
import { kolabHere, signInHref, type KolabApi, type Me } from '@konjir/kolab-client';
import { kolabSession, type KolabSession } from '@konjir/kolab-client/mcp';
import { QUERY_CLIENT, idbPersister } from '@konjir/kolab-client/query';
import { QueryClient } from '@tanstack/svelte-query';
import { dropPush } from './pwa.ts';

export const kolab = kolabHere();

/** Who was last signed in on this browser: whose cache shows before Kolab answers. */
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
  /** Who is signed in: undefined until Kolab has answered, null when nobody is. */
  me = $state<Me | null | undefined>(undefined);
  /** Kolab said the session ended while konnect was using it. */
  ended = $state(false);
  /** The last check's error, when Kolab couldn't be asked (offline, say). */
  error = $state<string | undefined>(undefined);
  /** The cache shown: the signed-in person's, or the last one's until Kolab says who. */
  cache = $state.raw<Cache>(cacheOf(globalThis.localStorage?.getItem(LAST_PERSON) ?? null));

  #session: KolabSession | undefined;
  /** The session's client, made on first use. */
  private async session(): Promise<KolabSession> {
    if (!kolab) throw new Error('konnect doesn\'t know where Kolab is');
    return (this.#session ??= kolabSession(kolab, {
      name: 'konnect-pwa',
      onSignedOut: () => { if (this.me) this.ended = true; void this.forget(); },
    }));
  }

  /** Kolab's calls, with the session's cookie, in `team` (or, without one, the team signed in to). */
  async api(team?: string): Promise<KolabApi> { return (await this.session()).api(team); }
  /** The connected /mcp client in `team`, for its live stream. */
  async client(team?: string): ReturnType<KolabSession['client']> { return (await this.session()).client(team); }

  async check() {
    if (!kolab) { this.me = null; this.error = 'konnect doesn\'t know where Kolab is'; return; }
    try {
      const me = await (await this.session()).whoami();
      this.error = undefined;
      if (!me) return void this.forget();
      this.me = me;
      this.ended = false;
      await this.use(me.actor);
    } catch (e) {
      // Kolab couldn't be asked: the last person's cache keeps showing.
      this.error = e instanceof Error ? e.message : String(e);
    }
  }

  /** Where to sign in, coming back to `next`, a page of konnect's own (any other address comes back to its start). */
  signInHref(next = '/') {
    const back = new URL(next.startsWith('/') && !next.startsWith('//') ? next : '/', location.origin);
    return kolab ? signInHref(kolab, back.origin === location.origin ? back.toString() : location.origin) : undefined;
  }

  async signOut() {
    const s = await this.session();
    await dropPush(() => s.api());
    await s.signOut();
    this.ended = false;
    await this.forget();
  }

  /** Shows `person`'s cache; another person's, shown till now, is theirs no more here, and is deleted. */
  private async use(person: string) {
    localStorage.setItem(LAST_PERSON, person);
    if (this.cache.person === person) return;
    const old = this.cache;
    this.cache = cacheOf(person);
    await this.retire(old);
  }

  /** Nobody is signed in: the cache shown is deleted, and nobody's shows. */
  private async forget() {
    this.me = null;
    localStorage.removeItem(LAST_PERSON);
    // The team konnect last opened was theirs (the [team] layout keeps it, for konnect's start).
    localStorage.removeItem('konnect.team');
    if (!this.cache.person) return;
    const old = this.cache;
    this.cache = cacheOf(null);
    await this.retire(old);
  }

  private async retire(c: Cache) {
    c.client.clear();
    await c.persister?.retire();
  }
}

export const session = new Session();
