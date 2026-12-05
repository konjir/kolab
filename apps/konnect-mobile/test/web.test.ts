// konnect in a browser (docs/plans/konnect-web.md): the sign-in's two halves across a page load, the
// answer taken out of the address bar, and tabs that share one sign-in without replaying its
// refresh token.
import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { InvalidClient, SignInStopped } from '../src/auth/ask';
import { askKolab, redirectFor, takeResumed } from '../src/auth/authorize.web';
import { LoginStore, type Login, type SecureKV } from '../src/auth/store';
import { tabLock } from '../src/auth/tab-lock.web';
import { SignedOut, Tokens } from '../src/auth/tokens';

const KOLAB = 'http://127.0.0.1:7432';
const URL_ = `${KOLAB}/mcp`;
const ORIGIN = 'http://localhost:8081';

/** A tab: its address, its history's entry, and its sessionStorage, which a page load keeps. */
function tab() {
  const session = new Map<string, string>();
  const state = { href: `${ORIGIN}/sign-in`, replaced: [] as string[], assigned: [] as string[] };
  const w = {
    location: {
      get href() { return state.href; },
      get origin() { return new URL(state.href).origin; },
      assign: (u: string) => { state.assigned.push(u); },
    },
    history: { state: null, replaceState: (_s: unknown, _t: string, path: string) => { state.replaced.push(path); state.href = new URL(path, state.href).toString(); } },
  };
  const storage = { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => { session.set(k, v); }, removeItem: (k: string) => { session.delete(k); } };
  return { session, state, w, storage };
}

const ASK = {
  discovery: { authorizationEndpoint: `${KOLAB}/oauth/authorize`, tokenEndpoint: `${KOLAB}/oauth/token` },
  issuer: KOLAB, clientId: 'kjcl_web', redirectUri: `${ORIGIN}/oauth`, scopes: ['konjir', 'choose:kolab'], url: URL_,
};

describe('a browser\'s sign-in, in two halves', () => {
  const g = globalThis as unknown as { window: unknown; sessionStorage: unknown };
  const kept = { window: g.window, sessionStorage: g.sessionStorage };
  let t: ReturnType<typeof tab>;
  beforeEach(() => { t = tab(); g.window = t.w; g.sessionStorage = t.storage; });
  afterEach(() => { g.window = kept.window; g.sessionStorage = kept.sessionStorage; });

  /** The first half, as far as the page leaving: the URL Kolab's page was opened with. */
  const begin = async (over: Partial<typeof ASK> & { next?: string } = {}) => {
    void askKolab({ ...ASK, ...over });
    for (let i = 0; i < 50 && !t.state.assigned.length; i++) await new Promise((r) => setTimeout(r, 2));
    return new URL(t.state.assigned[0]!);
  };
  /** Kolab sends the page back. */
  const back = (query: Record<string, string>) => { t.state.href = `${ORIGIN}/oauth?${new URLSearchParams(query)}`; };

  test('the redirect is the page\'s own origin\'s /oauth, whichever build it is', () => {
    expect([redirectFor('production', 'com.konjir.konnect'), redirectFor('development', 'com.konjir.konnect.dev')]).toEqual([`${ORIGIN}/oauth`, `${ORIGIN}/oauth`]);
  });

  test('the page goes to Kolab\'s with PKCE and a state of its own, and keeps the verifier for this tab alone', async () => {
    const u = await begin({ next: '/c/channel/general' });
    const q = Object.fromEntries(u.searchParams);
    expect(`${u.origin}${u.pathname}`).toBe(`${KOLAB}/oauth/authorize`);
    expect(q).toMatchObject({ response_type: 'code', client_id: 'kjcl_web', redirect_uri: `${ORIGIN}/oauth`, code_challenge_method: 'S256', scope: 'konjir choose:kolab', resource: URL_ });
    expect([q.state, q.code_challenge].every((v) => /^[A-Za-z0-9_-]{43}$/.test(v!))).toBe(true);
    const pending = JSON.parse([...t.session.values()][0]!) as { state: string; verifier: string };
    expect(pending.state).toBe(q.state);
    // The verifier never goes to Kolab's page: only its hash does.
    expect(u.toString()).not.toContain(pending.verifier);
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pending.verifier).not.toBe(q.code_challenge);
  });

  test('the answer is taken once, out of the address bar first, with what the first half kept', async () => {
    const u = await begin({ next: '/c/channel/general' });
    const verifier = (JSON.parse([...t.session.values()][0]!) as { verifier: string }).verifier;
    back({ code: 'kjc_1', state: u.searchParams.get('state')!, iss: KOLAB });
    expect(takeResumed()).toEqual({ url: URL_, clientId: 'kjcl_web', redirectUri: `${ORIGIN}/oauth`, next: '/c/channel/general', answer: { code: 'kjc_1', verifier } });
    expect([t.state.replaced, t.state.href, t.session.size]).toEqual([['/oauth'], `${ORIGIN}/oauth`, 0]);
    // Asked again (a second render, a reload): there is no answer left to take.
    expect(takeResumed()).toBeUndefined();
  });

  test('any other page is no answer, and nothing is touched', async () => {
    await begin();
    for (const href of [`${ORIGIN}/`, `${ORIGIN}/sign-in?code=x&state=y`, `${ORIGIN}/oauth`, `${ORIGIN}/c/channel/oauth?code=x`]) {
      t.state.href = href;
      expect([href, takeResumed()]).toEqual([href, undefined]);
    }
    expect([t.state.replaced, t.session.size]).toEqual([[], 1]);
  });

  test('an answer to another sign-in, from another server, too late, or to none, is refused; the code leaves the address bar all the same', async () => {
    const refused = async (query: (state: string) => Record<string, string>, why: RegExp, setup?: () => void) => {
      t = tab(); g.window = t.w; g.sessionStorage = t.storage;
      const u = await begin();
      setup?.();
      back(query(u.searchParams.get('state')!));
      expect(() => takeResumed()).toThrow(why);
      expect([t.state.href, t.session.size]).toEqual([`${ORIGIN}/oauth`, 0]);
    };
    await refused(() => ({ code: 'kjc_1', state: 'someone-elses', iss: KOLAB }), /isn't the one this tab began/);
    await refused((state) => ({ code: 'kjc_1', state, iss: 'https://evil.example' }), /came back from https:\/\/evil\.example, not http:\/\/127\.0\.0\.1:7432/);
    await refused((state) => ({ code: 'kjc_1', state }), /a server that didn't say/);
    await refused((state) => ({ state, iss: KOLAB }), /had no code/);
    await refused((state) => ({ code: 'kjc_1', state, iss: KOLAB }), /no sign-in under way/, () => t.session.clear());
    await refused((state) => ({ code: 'kjc_1', state, iss: KOLAB }), /no sign-in under way/, () => {
      const [k, v] = [...t.session.entries()][0]!;
      t.session.set(k, JSON.stringify({ ...JSON.parse(v), at: Date.now() - 21 * 60_000 }));
    });
    await refused((state) => ({ error: 'access_denied', state, iss: KOLAB }), /closed before it finished/);
    await refused((state) => ({ error: 'server_error', error_description: 'Kolab said why', state, iss: KOLAB }), /Kolab said why/);
  });

  test('Kolab not knowing the registration is its own error, so the app registers again', async () => {
    const u = await begin();
    back({ error: 'invalid_client', state: u.searchParams.get('state')!, iss: KOLAB });
    let thrown: unknown;
    try { takeResumed(); } catch (e) { thrown = e; }
    expect([thrown instanceof InvalidClient, thrown instanceof SignInStopped]).toEqual([true, false]);
  });
});

describe('two tabs, one sign-in', () => {
  const login = (over: Partial<Login> = {}): Login => ({ actor: 'ann', team: 'hub', role: 'product', url: URL_, clientId: 'kjcl_web', accessToken: 'access-0', refreshToken: 'refresh-0', expiresAt: 0, ...over });

  /**
   * Kolab's token and revocation endpoints: each refresh token works once and rotates, a second use
   * is a replay, and a refresh ends the access token before it (`good` is the one that works now).
   */
  function kolab(opts: { delayMs?: number } = {}) {
    const live = new Set(['refresh-0']);
    const calls: string[] = [];
    const state = { good: 'access-0', down: false };
    let n = 0;
    const fetch = async (url: string, init: { body: string }) => {
      const body = new URLSearchParams(init.body);
      await new Promise((r) => setTimeout(r, opts.delayMs ?? 5));
      if (state.down) throw new Error('fetch failed');
      if (url.endsWith('/revoke')) { calls.push(`revoke ${body.get('token')}`); live.delete(body.get('token')!); return { ok: true, status: 200, json: async () => ({}) }; }
      const token = body.get('refresh_token')!;
      calls.push(token);
      if (!live.has(token)) return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
      live.delete(token);
      n++;
      live.add(`refresh-${n}`);
      state.good = `access-${n}`;
      return { ok: true, status: 200, json: async () => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 900 }) };
    };
    return { calls, fetch, state, live, endpoints: async () => ({ tokenEndpoint: 'http://k/oauth/token', revocationEndpoint: 'http://k/oauth/revoke' }) };
  }

  /** localStorage, which the tabs share, and the Web Locks API they take turns with. */
  function shared() {
    const m = new Map<string, string>();
    const kv: SecureKV = { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } };
    let turn: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (_name: string, a: unknown, b?: unknown) => {
        const f = (b ?? a) as () => Promise<unknown>;
        const signal = b ? (a as { signal?: AbortSignal }).signal : undefined;
        const mine = turn;
        const granted = new Promise<void>((resolve, reject) => {
          void mine.then(() => resolve());
          signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
        const done = granted.then(f);
        // A request given up never held the turn: those behind it wait only for the one before it.
        turn = done.then(() => undefined, () => mine);
        return done;
      },
    };
    return { m, kv, locks };
  }

  const g = globalThis as unknown as { navigator?: unknown };
  const keptNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let s: ReturnType<typeof shared>;
  beforeEach(() => { s = shared(); Object.defineProperty(globalThis, 'navigator', { value: { locks: s.locks }, configurable: true }); });
  afterEach(() => { if (keptNavigator) Object.defineProperty(globalThis, 'navigator', keptNavigator); else delete g.navigator; });
  const store = () => new LoginStore(s.kv, URL_);
  /** A tab's tokens, taking turns as the app's do (AuthProvider), on the browser's lock. */
  const tab = (k: ReturnType<typeof kolab>, over: Partial<ConstructorParameters<typeof Tokens>[0]> = {}) => {
    const st = store();
    return new Tokens({ store: st, endpoints: k.endpoints, fetch: k.fetch, lock: (f, waitMs) => tabLock(st.lockName(), f, waitMs), now: () => 1_000, ...over });
  };

  test('two tabs whose token ran out together refresh once: the one that waited uses what the first saved, which still works', async () => {
    const k = kolab();
    await store().put(login());
    const got = await Promise.all([tab(k), tab(k)].map((t) => t.accessToken()));
    expect(k.calls).toEqual(['refresh-0']);
    expect(got).toEqual([k.state.good, k.state.good]);
    expect((await store().get())?.refreshToken).toBe('refresh-1');
  });

  test('a tab Kolab refused refreshes, and one refused with the token before it takes the newer one', async () => {
    const k = kolab();
    await store().put(login({ expiresAt: 10 * 60_000 }));
    const [a, b] = [tab(k), tab(k)];
    expect(await Promise.all([a.renew('access-0'), b.renew('access-0')])).toEqual(['access-1', 'access-1']);
    expect(k.calls).toEqual(['refresh-0']);
    // Refused with the one in use now: that is a refresh.
    expect(await a.renew('access-1')).toBe('access-2');
    expect(k.calls).toEqual(['refresh-0', 'refresh-1']);
  });

  test('without the turn, both send the same refresh token: a refresh more than needed, and the one refused as a replay takes what the other saved', async () => {
    const k = kolab();
    await store().put(login());
    const got = await Promise.allSettled([0, 1].map(() => tab(k, { lock: undefined }).accessToken()));
    expect(k.calls).toEqual(['refresh-0', 'refresh-0']);
    expect(got.map((r) => r.status === 'fulfilled' && r.value)).toEqual(['access-1', 'access-1']);
  });

  test('a browser without the lock runs the turn at once', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    expect(await tabLock('n', async () => 'ran')).toBe('ran');
    expect(await tabLock('n', async () => 'ran', 10)).toBe('ran');
  });

  test('signing out doesn\'t hang on a tab that holds the turn while Kolab is out of reach, and that tab\'s refresh never puts the sign-in back', async () => {
    const k = kolab();
    k.state.down = true;
    await store().put(login());
    // Tab A's refresh keeps trying, holding the turn.
    const a = tab(k, { retryMs: 20, retryMaxMs: 20, retryWindowMs: 60_000 });
    const refreshing = a.refresh().catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 30));
    // Tab B signs out: it waits a little for the turn (here 3 s of fake patience is cut to the lock's own), then goes ahead.
    const b = tab(k, { unwaitedMs: 40 });
    const began = Date.now();
    expect(await b.signOut()).toEqual({ revoked: false });
    expect(Date.now() - began).toBeLessThan(1_000);
    expect(await store().get()).toBeUndefined();
    // Kolab comes back, and A's refresh is answered: the sign-in stays gone, and the token it got is revoked.
    k.state.down = false;
    await refreshing;
    await new Promise((r) => setTimeout(r, 80));
    expect(await store().get()).toBeUndefined();
    await expect(a.accessToken()).rejects.toThrow(SignedOut);
    expect(k.calls).toEqual(['refresh-0', 'revoke refresh-1']);
  });

  test('signing out doesn\'t hang behind this tab\'s own refresh either, queued for a turn another tab holds', async () => {
    const k = kolab();
    k.state.down = true;
    await store().put(login());
    const a = tab(k, { retryMs: 20, retryMaxMs: 20, retryWindowMs: 60_000 });
    const refreshing = a.refresh().catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 30));
    // Tab B's token ran out too: its refresh waits for A's turn, with no limit, and its sign-out is queued behind that.
    const b = tab(k, { retryMs: 20, retryMaxMs: 20, retryWindowMs: 60_000, unwaitedMs: 40 });
    const waiting = b.refresh().catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 10));
    const began = Date.now();
    expect(await b.signOut()).toEqual({ revoked: false });
    expect(Date.now() - began).toBeLessThan(1_000);
    expect(await store().get()).toBeUndefined();
    k.state.down = false;
    await refreshing;
    expect(await waiting).toBeInstanceOf(SignedOut);
    expect(await store().get()).toBeUndefined();
  });

  test('a refresh Kolab refuses leaves a newer sign-in alone: one made in another tab while this one was still trying', async () => {
    const k = kolab();
    k.state.down = true;
    await store().put(login());
    let ended = 0;
    const a2 = tab(k, { retryMs: 20, retryMaxMs: 20, retryWindowMs: 60_000, onSignedOut: () => { ended++; } });
    // The caller hears Unreachable at the first failed try; the refresh goes on behind it.
    await expect(a2.refresh()).rejects.toThrow(/can't be reached/);
    // Another tab signed out (which ended refresh-0 at Kolab) and signed in again, neither waiting for the turn.
    k.live.delete('refresh-0');
    k.live.add('refresh-new');
    const fresh = login({ accessToken: 'access-new', refreshToken: 'refresh-new', expiresAt: 10_000_000 });
    await store().put(fresh);
    k.state.down = false;
    await new Promise((r) => setTimeout(r, 120));
    expect(k.calls.at(-1)).toBe('refresh-0');
    expect(await store().get()).toEqual(fresh);
    expect(ended).toBe(0);
    expect(await a2.accessToken()).toBe('access-new');
  });

  test('a tab hears when another changed the sign-in, and only then', () => {
    const heard: string[] = [];
    const listeners = new Set<(key: string) => void>();
    const kv: SecureKV = {
      get: async () => null, set: async () => undefined, remove: async () => undefined,
      watch: (key, changed) => { const l = (k: string) => { if (k === key) changed(); }; listeners.add(l); return () => listeners.delete(l); },
    };
    const stop = new LoginStore(kv, URL_).watch(() => heard.push('changed'));
    for (const l of listeners) l('konnect.127.0.0.1_7432_mcp.login');
    for (const l of listeners) l('konnect.127.0.0.1_7432_mcp.client');
    stop();
    for (const l of listeners) l('konnect.127.0.0.1_7432_mcp.login');
    expect(heard).toEqual(['changed']);
    // A phone's store has nothing to watch: stopping it is nothing too.
    expect(new LoginStore({ get: kv.get, set: kv.set, remove: kv.remove }, URL_).watch(() => undefined)()).toBeUndefined();
  });
});
