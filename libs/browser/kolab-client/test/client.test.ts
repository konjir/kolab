import { describe, expect, test } from 'vitest';
import { KolabRefused, kolab, kolabOrigin, konnectOrigin, type ToolCaller } from '../src/index.ts';
import { authedFetch } from '../src/mcp.ts';

describe('calls', () => {
  test('a result is its structuredContent; a refusal throws Kolab\'s words', async () => {
    const calls: unknown[] = [];
    const client: ToolCaller = {
      callTool: async (req) => {
        calls.push(req);
        return req.name === 'konjir_whoami'
          ? { structuredContent: { actor: 'ann', kolab: 'hub', role: 'owner', subscribe: [] } }
          : { isError: true, content: [{ type: 'text', text: 'no channel named nope' }] };
      },
    };
    const k = kolab(client);
    expect((await k.whoami()).actor).toBe('ann');
    await expect(k.channelMessages('nope', { around: 'm1' })).rejects.toThrow(new KolabRefused('no channel named nope'));
    expect(calls[1]).toStrictEqual({ name: 'konjir_list_channel_messages', arguments: { channel: 'nope', limit: 50, around: 'm1' } });
  });
});

describe('authedFetch', () => {
  test('sends the token, and once more with a renewed one after a 401', async () => {
    const seen: string[] = [];
    const send = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get('authorization')!;
      seen.push(auth);
      return new Response(null, { status: auth === 'Bearer old' ? 401 : 200 });
    }) as typeof fetch;
    const res = await authedFetch({ token: async () => 'old', renew: async () => 'new' }, send)('https://kolab.localhost/mcp', { method: 'POST' });
    expect([res.status, seen]).toStrictEqual([200, ['Bearer old', 'Bearer new']]);
  });
});

describe('hosts', () => {
  test('each app finds the other by its first label, port and all', () => {
    expect(kolabOrigin('https://konnect.konjir.com')).toBe('https://kolab.konjir.com');
    expect(konnectOrigin('http://kolab.localhost:7420')).toBe('http://konnect.localhost:7420');
    expect(kolabOrigin('https://chat.example.com')).toBeUndefined();
    expect(konnectOrigin('http://localhost:7420')).toBeUndefined();
  });
});

describe('query', () => {
  test('a conversation pages older through next and newer through newer, and reads oldest first', async () => {
    const { conversationQuery, keys, liveKeys, oldestFirst } = await import('../src/query.ts');
    const q = conversationQuery(async () => { throw new Error('unused'); }, 'hub', 'channel', 'general', 'm5');
    expect(q.queryKey).toStrictEqual(['hub', 'channel', 'general', 'around', 'm5']);
    expect(keys.conversation('hub', 'dm', 'bo')).toStrictEqual(['hub', 'dm', 'bo']);
    expect(q.initialPageParam).toStrictEqual({ around: 'm5' });
    expect(q.getNextPageParam({ messages: [], next: 'o1' })).toStrictEqual({ cursor: 'o1' });
    expect(q.getPreviousPageParam({ messages: [], newer: 'n1' })).toStrictEqual({ cursor: 'n1' });
    expect(q.getNextPageParam({ messages: [] })).toBeUndefined();
    const m = (id: string) => ({ id, from: 'bo', message: id, sent_at: '2026-12-12T00:00:00Z' });
    // Pages newest first (a newer page fetched before the one opened at), each newest first.
    expect(oldestFirst({ pages: [{ messages: [m('9'), m('8')] }, { messages: [m('7'), m('6')] }, { messages: [m('5')] }] }).map((x) => x.id)).toStrictEqual(['5', '6', '7', '8', '9']);
    expect([liveKeys({ queryKey: ['hub', 'channel', 'general'] }), liveKeys({ queryKey: ['hub', 'search', 'x'] })]).toStrictEqual([true, false]);
  });
});

describe('the session (prototype item 8)', async () => {
  const { present, sessionFetch, signInHref, signOut, toldOrigin } = await import('../src/index.ts');
  const { kolabSession } = await import('../src/mcp.ts');

  test('every call carries Kolab\'s cookie, and a 401 says the session ended', async () => {
    const seen: (RequestCredentials | undefined)[] = [];
    let ended = 0;
    const send = (async (_i: RequestInfo | URL, init?: RequestInit) => { seen.push(init?.credentials); return new Response(null, { status: seen.length === 1 ? 200 : 401 }); }) as typeof fetch;
    const f = sessionFetch(() => { ended++; }, send);
    expect((await f('https://kolab.konjir.com/mcp', { method: 'POST' })).status).toBe(200);
    expect((await f('https://kolab.konjir.com/mcp', { method: 'POST' })).status).toBe(401);
    expect([seen, ended]).toStrictEqual([['include', 'include'], 1]);
  });

  test('signing in goes to Kolab\'s own sign-in, coming back to the page; signing out ends the shared session', async () => {
    expect(signInHref('https://kolab.konjir.com', 'https://konnect.konjir.com/hub?x=1'))
      .toBe('https://kolab.konjir.com/api/session/oauth/start?return=https%3A%2F%2Fkonnect.konjir.com%2Fhub%3Fx%3D1');
    const seen: [string, RequestInit | undefined][] = [];
    const send = (async (i: RequestInfo | URL, init?: RequestInit) => { seen.push([String(i), init]); return new Response(null, { status: 204 }); }) as typeof fetch;
    await signOut('https://kolab.konjir.com', send);
    expect(seen).toStrictEqual([['https://kolab.konjir.com/api/session', { method: 'DELETE', credentials: 'include' }]]);
  });

  test('nobody signed in in this browser: whoami is null, and /mcp is never asked', async () => {
    const asked: string[] = [];
    const send = (async (i: RequestInfo | URL) => { asked.push(new URL(String(i)).pathname); return Response.json({ present: false }); }) as typeof fetch;
    expect(await present('https://kolab.konjir.com', send)).toBe(false);
    expect(await kolabSession('https://kolab.konjir.com', { fetch: send }).whoami()).toBeNull();
    expect(asked).toStrictEqual(['/api/session/present', '/api/session/present']);
  });

  test('where Kolab is, as the server told the page: an http(s) origin, nothing else', () => {
    const doc = (content: string | null) => ({ querySelector: () => (content === null ? null : { getAttribute: () => content }) }) as unknown as Document;
    expect(toldOrigin('konjir-kolab', doc('https://kolab.example.org'))).toBe('https://kolab.example.org');
    expect(toldOrigin('konjir-kolab', doc('javascript:alert(1)'))).toBeUndefined();
    expect(toldOrigin('konjir-kolab', doc('https://kolab.example.org/path'))).toBeUndefined();
    expect(toldOrigin('konjir-kolab', doc(null))).toBeUndefined();
  });
});
