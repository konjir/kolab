/**
 * The page's state, shared by every screen: who the session is, the cache of what Kolab said
 * (TanStack Query, through kolab-client's settings), the live stream that re-reads it, the toast,
 * and the page's actions (act), moves (to another kolab or role) and places (go, href). Ported
 * from apps/web's App.tsx.
 *
 * The session is Kolab's HttpOnly cookie on this host, the one konnect's calls carry too
 * (libs/browser/kolab-client's session.ts): signing in here signs in to konnect, and signing out of
 * either signs out of both. A move to another kolab or role ends this page's session and opens
 * another there (POST /api/session/switch), as apps/web's did.
 */
import { goto } from '$app/navigation';
import type { InvitePreview, WebEvent, WebMe, WebSignInMethods } from '@konjir/types';
import { signInHref, signOut } from '@konjir/kolab-client';
import { QUERY_CLIENT } from '@konjir/kolab-client/query';
import { QueryClient } from '@tanstack/svelte-query';
import { ApiError, api, backoff, clock, patiently, whoAmI } from './api.ts';
import { confirmMove } from './pages.ts';
import { placeLink } from './util.ts';

/**
 * Runs an action of the page's: `done` is what it says when it succeeds, or `told`, given what the
 * action returned, when that depends on Kolab's answer. A refusal says Kolab's message instead.
 */
export interface Act { run<T>(what: () => Promise<T>, done: string, told?: (out: T) => string): Promise<boolean> }

class App {
  /** Who the session is: undefined while the page finds out, null signed out. */
  me = $state<WebMe | null | undefined>(undefined);
  /** How a person signs in here, as Kolab says. */
  methods = $state<WebSignInMethods>();
  signInError = $state<string>();
  /** Kolab is away (restarting): the page waits for it, and says so, rather than signing out. */
  away = $state(false);
  /** The page's own retry of its first asks, under way. */
  retrying = $state(false);
  toast = $state<string>();
  /** A move to another kolab or role is under way: the picker and the role wait for it. */
  busy = $state(false);
  /** An invite opened from its link: its secret, and what it offers, once Kolab says. */
  invite = $state<{ token: string; preview?: InvitePreview; error?: string }>();
  /** The kolab an address asked for, until the session is there or Kolab refuses. */
  asked = $state<string>();

  /** Kolab's answers, for every screen; the session's kolab and role are in each key, so a move starts afresh. */
  readonly cache = new QueryClient(QUERY_CLIENT);
  #toastTimer: ReturnType<typeof setTimeout> | undefined;
  #checking: Promise<boolean> | undefined;
  #leaving = false;
  /** When Kolab's stream last said something changed: reads it causes are marked (D100). */
  #pushedAt = -Infinity;

  say = (text: string) => {
    this.toast = text;
    clearTimeout(this.#toastTimer);
    this.#toastTimer = setTimeout(() => { this.toast = undefined; }, 3600);
  };

  /** The key of a read of `path`, in the session's kolab and role. */
  key = (path: string) => ['web', this.me?.kolab ?? '', this.me?.role ?? '', path] as const;

  /**
   * Reads `path`, as a query's queryFn does: marked as Kolab's own when its live stream just said
   * something changed, and a 401 has the session checked (it may have ended, or moved in another tab).
   */
  read = async <T>(path: string): Promise<T> => {
    try {
      return await api<T>(path, undefined, undefined, { push: performance.now() - this.#pushedAt < 1500 });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) void this.recheck();
      throw e;
    }
  };

  /** Everything shown is read again: after an action, or as Kolab's stream says something changed. */
  refresh = (push = false) => {
    this.#pushedAt = push ? performance.now() : -Infinity;
    void this.cache.invalidateQueries();
  };

  /** A place's address in the session's kolab, as a link writes it. */
  href = (place: string) => placeLink(place);
  /** Goes to a place in the session's kolab. */
  go = (place: string) => { void goto(placeLink(place)); };

  act: Act = {
    run: async (what, done, told) => {
      try {
        const out = await what();
        const words = told ? told(out) : done;
        if (words) this.say(words);
        this.refresh();
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) { if (await this.recheck()) this.say('That didn’t go through while Kolab reconnected: try it again.'); } else this.say((e as Error).message);
        return false;
      }
    },
  };

  /** The page's first asks: how to sign in here, and who the session is. Kolab away is waited out. */
  async start(attempt = 0) {
    const alive = () => attempt === this.#attempt;
    this.#attempt = attempt;
    if (!this.methods) {
      void patiently(() => api<WebSignInMethods>('session/methods'), { alive })
        .then((m) => { if (alive()) this.methods = m; }, () => { if (alive()) this.methods = { provider: null, token: false }; });
    }
    try {
      const now = await whoAmI({ first: true, alive, onWait: () => { if (alive()) { this.away = true; this.retrying = false; } } });
      if (!alive()) return;
      this.away = false; this.retrying = false;
      this.me = now;
    } catch (e) {
      if (!alive()) return;
      this.away = false; this.retrying = false;
      this.signedOut((e as Error).message);
    }
  }
  #attempt = 0;
  /** Tries the first asks again at once, rather than at the next try while Kolab is away. */
  retry() { this.retrying = true; void this.start(this.#attempt + 1); }

  /** The page signs out: the next sign-in opens the address as a fresh load does. */
  signedOut(why?: string) {
    this.busy = false;
    this.me = null;
    this.signInError = why;
    this.cache.clear();
  }

  /**
   * Something said the session may have ended (a 401, or the live stream closing): Kolab is asked,
   * once however many say so, and a restart waited out. The page signs out only when Kolab says the
   * session is gone. The browser holds one session for all its tabs: when another tab moved it to
   * another kolab or role, this page follows, and says so. Resolves whether the session lives.
   */
  recheck(): Promise<boolean> {
    const ask = async () => {
      let now: WebMe | null;
      try { now = await whoAmI({ onWait: () => { this.away = true; }, push: true }); } catch (e) {
        if (!this.#leaving) this.signedOut((e as Error).message);
        return false;
      }
      if (this.#leaving) return !!now;
      if (!now) { this.signedOut('Your session ended. Sign in again.'); return false; }
      const was = this.me;
      if (was && !this.busy && (was.kolab !== now.kolab || was.role !== now.role)) {
        this.say(`${was.kolab !== now.kolab ? `Your session moved to ${now.kolab}` : `Your session now works as ${now.role}`} in another tab. This page follows it: what was drafted here is discarded.`);
      }
      if (JSON.stringify(was) !== JSON.stringify(now)) this.me = now;
      this.refresh(true);
      return true;
    };
    this.#checking ??= ask().finally(() => { this.away = false; this.#checking = undefined; });
    return this.#checking;
  }

  /** Signs in with a session token of one's own, where Kolab takes them (development). Resolves the refusal's words, if any. */
  async signInWithToken(token: string): Promise<string | undefined> {
    try {
      this.me = await api<WebMe>('session', { token });
      this.signInError = undefined;
      this.#leaving = false;
      return undefined;
    } catch (e) { return (e as Error).message; }
  }

  /** Where the identity provider's sign-in starts, coming back to this address. */
  signInHref = () => signInHref('', location.href);

  async signOut() {
    this.#leaving = true;
    await signOut('').catch(() => undefined);
    this.signedOut('Signed out. Your session has ended.');
    this.#leaving = false;
  }

  /** Whether a move may start: not while another is under way. */
  free() {
    if (this.busy) this.say('The session is on its way to another kolab or role: wait for it.');
    return !this.busy;
  }

  /**
   * Runs one move of the session: `how` asks Kolab for it, and its answer is the new session, at
   * whose home the page opens. A 401 has the session checked: one already where the move was to
   * take it has arrived; otherwise the person is told to try again.
   */
  async moveBy(how: () => Promise<WebMe>, what: (next: WebMe) => string, to?: { kolab: string; role?: string }, opts: { stay?: boolean } = {}): Promise<boolean> {
    if (!this.free()) return false;
    this.busy = true;
    try {
      return await this.act.run(async () => {
        let next: WebMe;
        try { next = await how(); } catch (e) {
          if (!(e instanceof ApiError && e.status === 401) || !to) throw e;
          if (!(await this.recheck())) return;
          const now = this.me;
          if (!(now && now.kolab === to.kolab && (!to.role || now.role === to.role))) throw new Error('That didn’t go through while Kolab reconnected: try it again.');
          next = now;
        }
        this.me = next;
        this.asked = undefined;
        if (!opts.stay) await goto(placeLink(''), { replace: false });
        this.say(what(next));
      }, '');
    } finally { this.busy = false; }
  }

  /** Moves the session to another kolab or role, asking first. */
  move = (kolab: string, role: string) => {
    const me = this.me;
    if (!me || this.busy) { this.free(); return Promise.resolve(false); }
    if (!confirmMove(kolab === me.kolab ? `Work as ${role}` : `Work in ${kolab}`)) return Promise.resolve(false);
    return this.moveBy(() => api<WebMe>('session/switch', { kolab, role }), (n) => `Working in ${n.kolab} as ${n.role}`, { kolab, role });
  };

  /**
   * Opens Kolab's live stream (GET /api/events, API8) while the session lives: each signal is only
   * that something changed, so what the page shows is read again. Kolab's `ended`, or a stream that
   * closes for good (refused, or Kolab away behind its proxy), has the session checked; a stream
   * that comes back after a break has it checked too, since another tab may have moved it. Returns
   * what closes it.
   */
  live(): () => void {
    if (typeof EventSource === 'undefined') return () => undefined;
    let gone = false;
    let source: EventSource | undefined;
    let opened = 0;
    let drops = 0;
    const open = () => {
      if (gone) return;
      const s = source = new EventSource('/api/events');
      s.onmessage = (m) => {
        let e: WebEvent;
        try { e = JSON.parse(m.data as string) as WebEvent; } catch { return; }
        if (e.type === 'ended') { s.close(); void this.recheck().then((on) => { if (on) open(); }); return; }
        if (e.type === 'ready') { drops = 0; if (opened++ > 0) void this.recheck(); return; }
        this.refresh(true);
      };
      s.onerror = () => {
        if (s.readyState !== EventSource.CLOSED || gone) return;
        void this.recheck().then(async (on) => { if (on) { await clock.wait(backoff(drops++)); open(); } });
      };
    };
    open();
    return () => { gone = true; source?.close(); };
  }

  /** Opens an invite's link: what it offers. Kolab keeps it for the sign-in, which offers to join. */
  openInvite(token: string) {
    this.invite = { token };
    api<InvitePreview>('session/invite', { token }).then(
      (preview) => { if (this.invite?.token === token) this.invite = { token, preview }; },
      (e: Error) => { if (this.invite?.token === token) this.invite = { token, error: e.message }; },
    );
  }

  /** Not now: Kolab forgets the invite this browser opened. */
  dropInvite() {
    this.invite = undefined;
    void api('session/invite', undefined, 'DELETE').catch(() => undefined);
  }

  /** The signed-in person joins the invite's kolab: Kolab grants its access and moves the session there. */
  joinInvite() {
    const token = this.invite?.token;
    if (!token) return;
    void this.moveBy(() => api<WebMe>('session/invite/accept', { token }), (n) => { this.invite = undefined; return `Joined ${n.kolab}: you work here as ${n.role}`; });
  }

  /** Makes a kolab of one's own, and moves the session there. */
  createKolab = (name: string, title: string) =>
    this.moveBy(() => api<WebMe>('session/kolab', { name, title }), () => `Created ${name}. Its spec is empty: start it.`);
}

export const app = new App();
