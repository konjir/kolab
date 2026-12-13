/**
 * An MCP client of Kolab's /mcp from a browser, as konnect's Expo app made one (its
 * src/auth/mcp.ts) but over the browser's own fetch: every request carries
 * the team's access token, and one Kolab refuses with 401 is sent once more with a renewed token.
 * Sign-in (prototype item 8) decides where the token comes from; this takes any TokenSource.
 *
 * This is the one module of the library that loads the MCP SDK (`@konjir/kolab-client/mcp`), so an
 * app pays for it only where it connects.
 */
import { Client, StreamableHTTPClientTransport, type FetchLike } from '@modelcontextprotocol/client';
import { kolab, type KolabApi, type Me } from './api.ts';
import { SignedOut, present, sessionFetch, signInHref, signOut, type Fetch } from './session.ts';

export interface TokenSource {
  token(): Promise<string>;
  /** A token newer than the one Kolab refused. */
  renew(refused: string): Promise<string>;
}

const withBearer = (init: RequestInit | undefined, token: string): RequestInit => {
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${token}`);
  return { ...init, headers };
};

/** A fetch that sends the token, and on a 401 once more with a renewed one. */
export function authedFetch(tokens: TokenSource, send: typeof fetch = (i, init) => fetch(i, init)): FetchLike {
  return async (input, init) => {
    const token = await tokens.token();
    const res = await send(input, withBearer(init, token));
    if (res.status !== 401) return res;
    return send(input, withBearer(init, await tokens.renew(token)));
  };
}

/** A connected client of the Kolab at `url` (its /mcp), for one team's token. */
export async function teamClient(url: string, tokens: TokenSource, opts: { name?: string; fetch?: typeof fetch } = {}): Promise<Client> {
  // 'auto' negotiates the protocol version Kolab's subscriptions/listen needs, as konnect's CLI does.
  const client = new Client({ name: opts.name ?? 'konnect-pwa', version: '0.0.0' }, { versionNegotiation: { mode: 'auto' } });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: authedFetch(tokens, opts.fetch) }));
  return client;
}

/**
 * One shared connection per team, made when first asked for and made again after one fails, as
 * konnect-mobile's AuthProvider keeps them (`auth.client(team)`).
 */
export function teamConnections(url: string, tokensFor: (team: string) => TokenSource, opts: { name?: string; fetch?: typeof fetch } = {}) {
  const made = new Map<string, Promise<Client>>();
  return {
    client(team: string): Promise<Client> {
      let c = made.get(team);
      if (!c) {
        c = teamClient(url, tokensFor(team), opts);
        made.set(team, c);
        c.catch(() => { if (made.get(team) === c) made.delete(team); });
      }
      return c;
    },
    /** Forgets a team's connection (signed out of it), closing it. */
    async drop(team: string) {
      const c = made.get(team);
      made.delete(team);
      await c?.then((x) => x.close()).catch(() => undefined);
    },
  };
}
export type TeamConnections = ReturnType<typeof teamConnections>;

/**
 * Keeps a `subscriptions/listen` stream open on the person's own resources (whoami's `subscribe`,
 * the answers resource among them) for as long as it isn't stopped, as konnect-mobile's live.tsx
 * does: `onUpdate` on each `notifications/resources/updated`, and once each time a stream opens,
 * to catch up on what changed while there was none. A stream ends when its token does or Kolab
 * restarts; it is opened again with backoff, 1 s doubling to a minute. A browser's tab has no
 * push, so the stream stays open while the tab is hidden too. Returns what stops it.
 */
export function listen(connect: () => Promise<Client>, onUpdate: () => void, opts: { onState?: (open: boolean) => void } = {}): () => void {
  let stopped = false;
  let close: (() => Promise<void>) | undefined;
  let delay = 1_000;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const open = async () => {
    if (stopped || close) return;
    try {
      const client = await connect();
      if (stopped) return;
      const me = await kolab(client).whoami();
      if (stopped) return;
      client.setNotificationHandler('notifications/resources/updated', () => onUpdate());
      const sub = await client.listen({ resourceSubscriptions: me.subscribe });
      if (stopped) { void sub.close().catch(() => undefined); return; }
      close = () => sub.close().catch(() => undefined);
      delay = 1_000;
      opts.onState?.(true);
      onUpdate();
      void sub.closed.then(() => { close = undefined; opts.onState?.(false); schedule(); });
    } catch {
      close = undefined;
      schedule();
    }
  };
  const schedule = () => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => void open(), delay);
    delay = Math.min(delay * 2, 60_000);
  };
  void open();
  return () => { stopped = true; clearTimeout(timer); void close?.(); };
}

export interface KolabSession {
  /** Who is signed in, or null when nobody is (or the session has ended). */
  whoami(): Promise<Me | null>;
  /** Kolab's calls, over /mcp with the cookie. A call after the session ends throws SignedOut. */
  api(): Promise<KolabApi>;
  /** The connected MCP client itself, for what the typed calls don't cover (listen's stream). */
  client(): Promise<Client>;
  signInHref(back: string): string;
  signOut(): Promise<void>;
}

/**
 * The session with the Kolab at `origin`, over its cookie (session.ts). One MCP client, made on first use and made
 * again after Kolab says the session ended; `onSignedOut` hears each time it does.
 */
export function kolabSession(origin: string, opts: { onSignedOut?: () => void; fetch?: Fetch; name?: string } = {}): KolabSession {
  let client: Promise<Client> | undefined;
  let ended = false;
  const fetch = sessionFetch(() => { ended = true; client = undefined; opts.onSignedOut?.(); }, opts.fetch);
  const connect = () => (client ??= (async () => {
    ended = false;
    const c = new Client({ name: opts.name ?? 'kolab-browser', version: '0.0.0' }, { versionNegotiation: { mode: 'auto' } });
    await c.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), { fetch }));
    return c;
  })().catch((e: unknown) => { client = undefined; throw ended ? new SignedOut('signed out') : e; }));
  // A call Kolab answered 401 is the session ended, whatever error the client made of it.
  const guard = <T>(p: Promise<T>) => p.catch((e: unknown) => { throw ended ? new SignedOut('signed out') : e; });
  const api = async () => {
    const c = await connect();
    const raw = kolab(c);
    return Object.fromEntries(Object.entries(raw).map(([k, f]) => [k, (...a: unknown[]) => guard((f as (...x: unknown[]) => Promise<unknown>)(...a))])) as KolabApi;
  };
  return {
    api,
    client: () => guard(connect()),
    async whoami() {
      if (!client && !await present(origin, opts.fetch)) return null;
      try { return await (await api()).whoami(); } catch (e) { if (e instanceof SignedOut) return null; throw e; }
    },
    signInHref: (back) => signInHref(origin, back),
    async signOut() {
      await signOut(origin, opts.fetch);
      const c = client;
      client = undefined;
      await c?.then((x) => x.close(), () => undefined);
    },
  };
}
