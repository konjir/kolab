/**
 * konnect's /mcp from a browser, over its own fetch, with no MCP SDK (Lee, 2026-12-12): exactly what
 * konnect's pages use, which is three things.
 *
 * - **Calls:** `tools/call` (and any other request, `server/discover` to connect) as konnect's
 *   transport takes a 2026-07-28 client's, each request standing alone: the protocol version, the
 *   client's name and its capabilities in the request's `_meta`, and the `mcp-protocol-version`,
 *   `mcp-method` and `mcp-name` headers beside it. konnect answers with JSON or, as it chooses, a
 *   stream of server-sent events holding the answer; both are read. A tool's result is typed by
 *   `konnectApi()` (api.ts), and a refusal (`isError`) throws KonnectRefused.
 * - **The live stream:** `subscriptions/listen` on the person's resources, a stream of server-sent
 *   events: konnect's acknowledgement first (`notifications/subscriptions/acknowledged`, naming the
 *   listen request), then `notifications/resources/updated` as things change, and, when konnect
 *   closes it gracefully, the listen request's result. Closing it from here aborts the request.
 * - **Tokens:** a TokenSource's bearer token (a test's, a hand-issued session's), or none, where
 *   the fetch carries konnect's session cookie instead (konnectSession, session.ts).
 *
 * The SDK it replaces was 309 kB minified, 82 kB gzipped, most of it zod's schemas for the whole
 * protocol; konnect is the only server this ever talks to, and its answers are checked where they
 * are used.
 */
import { konnectApi, type KonnectApi, type Me, type ToolCaller } from './api.ts';
import { SignedOut, present, sessionFetch, signInHref, signOut, type Fetch } from './session.ts';

/** The protocol revision konnect's transport speaks with a client that sends each request alone. */
export const PROTOCOL = '2026-07-28';

/** A JSON-RPC error konnect answered (an unknown tool, bad arguments: not a tool's own refusal, which is a result). */
export class McpError extends Error {
  override name = 'McpError';
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message); }
}

/** konnect answered a request with an HTTP error: refused (403), no session (401), or failing. */
export class McpHttpError extends Error {
  override name = 'McpHttpError';
  constructor(readonly status: number, message: string) { super(message); }
}

export interface ToolResult { isError?: boolean; content?: { type: string; text?: string }[]; structuredContent?: unknown }

/** An open `subscriptions/listen` stream. */
export interface Subscription {
  /** Settles when the stream ends: closed here (`local`), by konnect gracefully (`graceful`), or lost (`remote`). */
  closed: Promise<'local' | 'graceful' | 'remote'>;
  close(): Promise<void>;
}

export interface McpClient extends ToolCaller {
  callTool(req: { name: string; arguments?: Record<string, unknown> }): Promise<ToolResult>;
  /** Any request, its result as konnect sent it. */
  request<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** Opens a live stream on these resources, resolving once konnect acknowledges it; `onUpdate` hears each resource that changed. */
  listen(resourceSubscriptions: string[], onUpdate: (uri: string) => void, opts?: { ackTimeoutMs?: number }): Promise<Subscription>;
  /** Closes every live stream this client opened. */
  close(): Promise<void>;
}

interface Message { jsonrpc: '2.0'; id?: string | number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code: number; message: string; data?: unknown } }

/**
 * Each server-sent event's data, parsed, as it arrives on `body`, until it ends or `signal` aborts.
 * An event's `data:` lines are joined; one that isn't JSON is skipped.
 */
export async function* events(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<Message> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const onAbort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      // Lines end in LF, CRLF or CR: normalized to LF, but for a CR last, whose LF may be next.
      buffer += decoder.decode(value, { stream: true });
      const cr = buffer.endsWith('\r');
      buffer = (cr ? buffer.slice(0, -1) : buffer).replace(/\r\n?/g, '\n') + (cr ? '\r' : '');
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(l.startsWith('data: ') ? 6 : 5)).join('\n');
        if (!data) continue;
        try { yield JSON.parse(data) as Message; } catch { /* not JSON: not a message */ }
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

/** What konnect said in an HTTP error's body, if anything readable. */
async function httpError(res: Response, method: string): Promise<McpHttpError> {
  let said = '';
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text) as { message?: unknown; error?: { message?: unknown } | string };
      said = typeof j.message === 'string' ? j.message : typeof j.error === 'object' && typeof j.error?.message === 'string' ? j.error.message : '';
    } catch { said = text.slice(0, 200); }
  } catch { /* no body */ }
  return new McpHttpError(res.status, `konnect answered ${method} with ${res.status}${said ? `: ${said}` : ''}`);
}

/**
 * A client of the server /mcp at `url`, sending each request through `fetch` (which carries the
 * token or the cookie) with `headers` besides its own. It makes no request until asked.
 */
export function mcpClient(url: string, opts: { name?: string; version?: string; fetch?: Fetch; headers?: () => Record<string, string> } = {}): McpClient {
  const send: Fetch = opts.fetch ?? ((i, init) => fetch(i, init));
  const meta = {
    'io.modelcontextprotocol/protocolVersion': PROTOCOL,
    'io.modelcontextprotocol/clientInfo': { name: opts.name ?? 'team-browser', version: opts.version ?? '0.0.0' },
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  let next = 1;
  const listens = new Set<() => Promise<void>>();

  const post = (id: string | number, method: string, params: Record<string, unknown>, name: string | undefined, signal?: AbortSignal) => send(url, {
    method: 'POST',
    headers: {
      ...opts.headers?.(),
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL,
      'mcp-method': method,
      ...(name ? { 'mcp-name': name } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta: meta } }),
    signal,
  });

  async function request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = next++;
    const name = typeof params.name === 'string' ? params.name : typeof params.uri === 'string' ? params.uri : undefined;
    const res = await post(id, method, params, name);
    if (!res.ok) throw await httpError(res, method);
    let answer: Message | undefined;
    if (/^text\/event-stream/i.test(res.headers.get('content-type') ?? '')) {
      for await (const m of events(res.body!)) if (m.id === id && (m.result !== undefined || m.error)) { answer = m; break; }
    } else {
      answer = await res.json() as Message;
    }
    if (!answer) throw new McpHttpError(res.status, `konnect's answer to ${method} ended without one`);
    if (answer.error) throw new McpError(answer.error.code, answer.error.message, answer.error.data);
    return answer.result as T;
  }

  async function listen(resourceSubscriptions: string[], onUpdate: (uri: string) => void, o: { ackTimeoutMs?: number } = {}): Promise<Subscription> {
    const id = `listen:${next++}`;
    const abort = new AbortController();
    let settled: 'local' | 'graceful' | 'remote' | undefined;
    let resolveClosed!: (how: 'local' | 'graceful' | 'remote') => void;
    const closed = new Promise<'local' | 'graceful' | 'remote'>((r) => { resolveClosed = r; });
    const close = async () => { end('local'); };
    const end = (how: 'local' | 'graceful' | 'remote') => {
      if (settled) return;
      settled = how;
      listens.delete(close);
      abort.abort();
      resolveClosed(how);
    };
    listens.add(close);
    const timer = setTimeout(() => end('remote'), o.ackTimeoutMs ?? 30_000);
    try {
      const res = await post(id, 'subscriptions/listen', { notifications: { resourceSubscriptions } }, undefined, abort.signal);
      if (!res.ok) throw await httpError(res, 'subscriptions/listen');
      if (!/^text\/event-stream/i.test(res.headers.get('content-type') ?? '')) {
        const m = await res.json().catch(() => undefined) as Message | undefined;
        throw m?.error ? new McpError(m.error.code, m.error.message, m.error.data) : new McpHttpError(res.status, 'konnect closed the live stream before acknowledging it');
      }
      const stream = events(res.body!, abort.signal);
      // konnect's acknowledgement first; then what changed, until the stream ends.
      for (;;) {
        const { value: m, done } = await stream.next();
        if (done || settled) throw new McpHttpError(res.status, 'the live stream ended before konnect acknowledged it');
        if (m.method === 'notifications/subscriptions/acknowledged' && (m.params?._meta as Record<string, unknown> | undefined)?.['io.modelcontextprotocol/subscriptionId'] === id) break;
        if (m.id === id) throw m.error ? new McpError(m.error.code, m.error.message, m.error.data) : new McpHttpError(res.status, 'konnect closed the live stream before acknowledging it');
      }
      clearTimeout(timer);
      void (async () => {
        try {
          for await (const m of stream) {
            if (m.method === 'notifications/resources/updated' && typeof m.params?.uri === 'string') onUpdate(m.params.uri);
            else if (m.id === id) return end(m.error ? 'remote' : 'graceful');
          }
        } catch { /* lost, or aborted here */ }
        end('remote');
      })();
      return { closed, close };
    } catch (e) {
      clearTimeout(timer);
      const how = settled;
      end('remote');
      if (how === 'local') throw new McpHttpError(0, 'the live stream was closed before konnect acknowledged it');
      if (how === 'remote') throw new McpHttpError(0, 'konnect didn\'t acknowledge the live stream in time');
      throw e;
    }
  }

  return {
    request,
    callTool: (req) => request<ToolResult>('tools/call', { name: req.name, arguments: req.arguments ?? {} }),
    listen,
    async close() { await Promise.all([...listens].map((c) => c())); },
  };
}

export interface TokenSource {
  token(): Promise<string>;
  /** A token newer than the one server refused. */
  renew(refused: string): Promise<string>;
}

const withBearer = (init: RequestInit | undefined, token: string): RequestInit => {
  const headers = new Headers(init?.headers);
  headers.set('authorization', `Bearer ${token}`);
  return { ...init, headers };
};

/** A fetch that sends the token, and on a 401 once more with a renewed one. */
export function authedFetch(tokens: TokenSource, send: Fetch = (i, init) => fetch(i, init)): Fetch {
  return async (input, init) => {
    const token = await tokens.token();
    const res = await send(input, withBearer(init, token));
    if (res.status !== 401) return res;
    return send(input, withBearer(init, await tokens.renew(token)));
  };
}

/** A client of the server at `url` (its /mcp) for one team's token, connected: konnect has answered its `server/discover`. */
export async function teamClient(url: string, tokens: TokenSource, opts: { name?: string; fetch?: Fetch } = {}): Promise<McpClient> {
  const client = mcpClient(url, { name: opts.name ?? 'konnect-pwa', fetch: authedFetch(tokens, opts.fetch) });
  await client.request('server/discover');
  return client;
}

/**
 * One shared connection per team, made when first asked for and made again after one fails, as
 * konnect-mobile's AuthProvider kept them (`auth.client(team)`).
 */
export function teamConnections(url: string, tokensFor: (team: string) => TokenSource, opts: { name?: string; fetch?: Fetch } = {}) {
  const made = new Map<string, Promise<McpClient>>();
  return {
    client(team: string): Promise<McpClient> {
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
 * the answers resource among them, and `subscribe_agents`, their agents' resource) for as long as
 * it isn't stopped, as konnect-mobile's live.tsx did: `onUpdate` with the resource on each
 * `notifications/resources/updated`, and once with none each time a stream opens, to catch up on
 * what changed while there was none. A stream ends when its token does or konnect restarts; it is
 * opened again with backoff, 1 s doubling to a minute. Returns what stops it.
 */
export function listen(connect: () => Promise<McpClient>, onUpdate: (uri?: string) => void, opts: { onState?: (open: boolean) => void } = {}): () => void {
  let stopped = false;
  let close: (() => Promise<void>) | undefined;
  let delay = 1_000;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const open = async () => {
    if (stopped || close) return;
    try {
      const client = await connect();
      if (stopped) return;
      const me = await konnectApi(client).whoami();
      if (stopped) return;
      const sub = await client.listen([...me.subscribe, ...(me.subscribe_agents ?? [])], (uri) => onUpdate(uri));
      if (stopped) { void sub.close(); return; }
      close = () => sub.close();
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

/** The header naming the team a request with the person's web session works in (the server's TEAM_HEADER). */
export const TEAM_HEADER = 'konjir-team';

export interface KonnectSession {
  /** Who is signed in (in `team`, if named), or null when nobody is (or the session has ended). */
  whoami(team?: string): Promise<Me | null>;
  /**
   * konnect's calls, over /mcp with the cookie, in `team` (one of the person's teams, named on each
   * request), or without one in the team the person signed in to. A call after the session ends
   * throws SignedOut; one in a team the person isn't a member of, McpHttpError 403.
   */
  api(team?: string): Promise<KonnectApi>;
  /** The client itself, in `team`, for the live stream. */
  client(team?: string): Promise<McpClient>;
  signInHref(back: string): string;
  signOut(): Promise<void>;
}

/**
 * The session with the server at `origin`, over its cookie (session.ts): the person's, across all
 * their teams, each request naming the one it works in (TEAM_HEADER; Lee, 2026-12-12). Connected
 * once, on first use (its `server/discover` answered), and again after konnect says the session
 * ended; `onSignedOut` hears each time it does. One client for each team named, sharing the fetch.
 */
export function konnectSession(origin: string, opts: { onSignedOut?: () => void; fetch?: Fetch; name?: string } = {}): KonnectSession {
  const url = new URL('/mcp', origin).toString();
  let connected: Promise<void> | undefined;
  const clients = new Map<string, McpClient>();
  let ended = false;
  const forget = () => {
    connected = undefined;
    const all = [...clients.values()];
    clients.clear();
    return Promise.all(all.map((c) => c.close()));
  };
  const fetch = sessionFetch(() => { ended = true; void forget(); opts.onSignedOut?.(); }, opts.fetch);
  const clientOf = (team = '') => {
    let c = clients.get(team);
    if (!c) {
      c = mcpClient(url, { name: opts.name ?? 'team-browser', fetch, headers: team ? () => ({ [TEAM_HEADER]: team }) : undefined });
      clients.set(team, c);
    }
    return c;
  };
  const connect = async (team?: string) => {
    await (connected ??= (async () => {
      ended = false;
      await clientOf().request('server/discover');
    })().catch((e: unknown) => { connected = undefined; throw ended ? new SignedOut('signed out') : e; }));
    return clientOf(team);
  };
  // A call konnect answered 401 is the session ended, whatever error the client made of it.
  const guard = <T>(p: Promise<T>) => p.catch((e: unknown) => { throw ended ? new SignedOut('signed out') : e; });
  const api = async (team?: string) => {
    const raw = konnectApi(await connect(team));
    return Object.fromEntries(Object.entries(raw).map(([k, f]) => [k, (...a: unknown[]) => guard((f as (...x: unknown[]) => Promise<unknown>)(...a))])) as KonnectApi;
  };
  return {
    api,
    client: (team) => guard(connect(team)),
    async whoami(team) {
      if (!connected && !await present(origin, opts.fetch)) return null;
      try { return await (await api(team)).whoami(); } catch (e) { if (e instanceof SignedOut) return null; throw e; }
    },
    signInHref: (back) => signInHref(origin, back),
    async signOut() {
      await signOut(origin, opts.fetch);
      await forget();
    },
  };
}
