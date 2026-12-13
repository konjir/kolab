/**
 * konnect's session with Kolab (prototype item 8): Kolab's HttpOnly cookie on Kolab's host, carried
 * by konnect's credentialed calls to Kolab's /mcp (libs/browser/kolab-client's kolabSession), so no
 * token is ever in konnect's reach. Kolab is where the server said it is, as it served this page
 * (kolabHere). Signing in goes through Kolab's own sign-in and comes back; signing in or out of
 * Kolab's pages signs in or out of konnect too.
 *
 * The MCP SDK (`@konjir/kolab-client/mcp`, about 300 kB minified, 80 kB gzipped, most of it zod's
 * schemas for the whole protocol) is loaded only when Kolab is first asked something, never before
 * a screen renders: what the cache in IndexedDB holds shows while it loads.
 *
 * The cache is the signed-in person's own (`konnect.query-cache.<person>` in IndexedDB), so two
 * people on one browser never see each other's. Who that is is known only once Kolab answers; until
 * then (and offline) it is whoever was last signed in here, kept in localStorage (`konnect.person`,
 * a name, never a token). Signing out, or Kolab saying the session ended, deletes the person's cache.
 */
import { kolabHere, signInHref, type KolabApi, type Me } from '@konjir/kolab-client';
import type { KolabSession } from '@konjir/kolab-client/mcp';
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

  #session: Promise<KolabSession> | undefined;
  /** The session's client, the MCP SDK loaded on first use. */
  private session(): Promise<KolabSession> {
    if (!kolab) return Promise.reject(new Error('konnect doesn\'t know where Kolab is'));
    return (this.#session ??= import('@konjir/kolab-client/mcp').then((m) => m.kolabSession(kolab, {
      name: 'konnect-pwa',
      onSignedOut: () => { if (this.me) this.ended = true; void this.forget(); },
    })));
  }

  /** Kolab's calls, with the session's cookie. */
  async api(): Promise<KolabApi> { return (await this.session()).api(); }
  /** The connected MCP client, for the live stream. */
  async client(): ReturnType<KolabSession['client']> { return (await this.session()).client(); }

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
