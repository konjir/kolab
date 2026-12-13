/**
 * The /mcp client over fetch (mcp.ts), against a fetch standing in for konnect: each request as
 * konnect's transport takes a 2026-07-28 client's, answers as JSON or as server-sent events, errors
 * of both kinds, and the live stream's acknowledgement, updates and ends. live.test.ts runs the
 * same against a real konnect.
 */
import { describe, expect, test } from 'vitest';
import { konnectApi, KonnectRefused } from '../src/api.ts';
import { McpError, McpHttpError, PROTOCOL, events, mcpClient } from '../src/mcp.ts';

type Sent = { url: string; headers: Record<string, string>; body: { jsonrpc: string; id: string | number; method: string; params: Record<string, unknown> } };

/** A fetch that records each request and answers it with `answer`'s Response. */
function konnectStub(answer: (s: Sent, init: RequestInit) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const send = async (i: RequestInfo | URL, init?: RequestInit) => {
    const s: Sent = { url: String(i), headers: Object.fromEntries(new Headers(init?.headers).entries()), body: JSON.parse(String(init?.body)) };
    sent.push(s);
    return answer(s, init!);
  };
  return { sent, send };
}

const sse = (...messages: unknown[]) => new Response(messages.map((m) => `event: message\ndata: ${JSON.stringify(m)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });

/** A stream of server-sent events a test writes to as it goes, as a listen stream arrives. */
function liveStream() {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { ctrl = c; } });
  const enc = new TextEncoder();
  return {
    response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    say: (m: unknown) => ctrl.enqueue(enc.encode(`data: ${JSON.stringify(m)}\r\n\r\n`)),
    end: () => ctrl.close(),
  };
}

describe('requests', () => {
  test('a tool call carries the protocol in its _meta and headers, and its result is read from JSON', async () => {
    const k = konnectStub((s) => Response.json({ jsonrpc: '2.0', id: s.body.id, result: { structuredContent: { actor: 'ann', team: 'hub', role: 'owner', subscribe: [] } } }));
    const c = mcpClient('https://konnect.konjir.com/mcp', { name: 'konnect-pwa', fetch: k.send, headers: () => ({ 'x-extra': '1' }) });
    expect((await konnectApi(c).whoami()).actor).toBe('ann');
    expect(k.sent).toStrictEqual([{
      url: 'https://konnect.konjir.com/mcp',
      headers: {
        'x-extra': '1', 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_whoami',
      },
      body: {
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
          name: 'konjir_whoami', arguments: {},
          _meta: { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-pwa', version: '0.0.0' }, 'io.modelcontextprotocol/clientCapabilities': {} },
        },
      },
    }]);
  });

  test('an answer as server-sent events is read up to the response for this request; a refusal throws KonnectRefused', async () => {
    const k = konnectStub((s) => sse(
      { jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'x' } },
      { jsonrpc: '2.0', id: s.body.id, result: { isError: true, content: [{ type: 'text', text: 'no channel named nope' }] } },
    ));
    await expect(konnectApi(mcpClient('https://k/mcp', { fetch: k.send })).channelMessages('nope')).rejects.toThrow(new KonnectRefused('no channel named nope'));
  });

  test('a JSON-RPC error throws McpError; an HTTP error throws McpHttpError with what konnect said', async () => {
    const rpc = konnectStub((s) => Response.json({ jsonrpc: '2.0', id: s.body.id, error: { code: -32602, message: 'unknown tool' } }));
    await expect(mcpClient('https://k/mcp', { fetch: rpc.send }).callTool({ name: 'nope' })).rejects.toThrow(new McpError(-32602, 'unknown tool'));
    const http = konnectStub(() => Response.json({ error: 'forbidden', message: 'you aren\'t a member of a team ops' }, { status: 403 }));
    const e = await mcpClient('https://k/mcp', { fetch: http.send }).request('tools/list').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(McpHttpError);
    expect([(e as McpHttpError).status, (e as McpHttpError).message]).toStrictEqual([403, 'konnect answered tools/list with 403: you aren\'t a member of a team ops']);
  });

  test('server-sent events split anywhere, with CRLFs, several data lines and comments, come out whole', async () => {
    const text = ': hello\r\n\r\ndata: {"jsonrpc":"2.0",\r\ndata: "id":1}\r\n\r\ndata: not json\n\ndata: {"jsonrpc":"2.0","id":2}\n\n';
    const enc = new TextEncoder().encode(text);
    const body = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < enc.length; i += 7) c.enqueue(enc.slice(i, i + 7)); c.close(); } });
    const got = [];
    for await (const m of events(body)) got.push(m);
    expect(got).toStrictEqual([{ jsonrpc: '2.0', id: 1 }, { jsonrpc: '2.0', id: 2 }]);
  });
});

describe('the live stream', () => {
  test('opens on konnect\'s acknowledgement, hears each update, and ends gracefully on the listen request\'s result', async () => {
    const live = liveStream();
    const k = konnectStub(() => live.response);
    const c = mcpClient('https://k/mcp', { fetch: k.send });
    const heard: string[] = [];
    const opening = c.listen(['konjir://answers/hub/ann'], (uri) => heard.push(uri));
    await expect.poll(() => k.sent.length).toBe(1);
    expect(k.sent[0]!.headers['mcp-method']).toBe('subscriptions/listen');
    expect(k.sent[0]!.body).toMatchObject({ id: 'listen:1', method: 'subscriptions/listen', params: { notifications: { resourceSubscriptions: ['konjir://answers/hub/ann'] } } });
    // Another subscription's acknowledgement isn't this one's.
    live.say({ jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged', params: { _meta: { 'io.modelcontextprotocol/subscriptionId': 'listen:9' }, notifications: {} } });
    live.say({ jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged', params: { _meta: { 'io.modelcontextprotocol/subscriptionId': 'listen:1' }, notifications: {} } });
    const sub = await opening;
    live.say({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: 'konjir://answers/hub/ann' } });
    await expect.poll(() => heard).toStrictEqual(['konjir://answers/hub/ann']);
    live.say({ jsonrpc: '2.0', id: 'listen:1', result: {} });
    expect(await sub.closed).toBe('graceful');
  });

  test('a stream that ends is lost (remote); one closed here aborts its request (local)', async () => {
    const ack = { jsonrpc: '2.0', method: 'notifications/subscriptions/acknowledged', params: { _meta: { 'io.modelcontextprotocol/subscriptionId': 'listen:1' } } };
    const lost = liveStream();
    const sub = mcpClient('https://k/mcp', { fetch: konnectStub(() => lost.response).send }).listen([], () => undefined);
    lost.say(ack);
    const s = await sub;
    lost.end();
    expect(await s.closed).toBe('remote');

    const kept = liveStream();
    let signal: AbortSignal | undefined;
    const c = mcpClient('https://k/mcp', { fetch: konnectStub((_s, init) => { signal = init.signal ?? undefined; return kept.response; }).send });
    const opening = c.listen([], () => undefined);
    kept.say(ack);
    const s2 = await opening;
    await c.close();
    expect([await s2.closed, signal?.aborted]).toStrictEqual(['local', true]);
  });

  test('refused before it opens: an HTTP error, or no acknowledgement in time', async () => {
    const c = mcpClient('https://k/mcp', { fetch: konnectStub(() => new Response(null, { status: 401 })).send });
    await expect(c.listen([], () => undefined)).rejects.toThrow(/401/);
    const silent = liveStream();
    const c2 = mcpClient('https://k/mcp', { fetch: konnectStub(() => silent.response).send });
    await expect(c2.listen([], () => undefined, { ackTimeoutMs: 50 })).rejects.toThrow(/in time/);
  });
});
