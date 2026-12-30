import { describe, expect, test } from 'vitest';
import { AccountDeletionBlocked, KonnectRefused, conversationPage, konnectApi, type ToolCaller } from '../src/index.ts';
import { authedFetch } from '../src/mcp.ts';

describe('calls', () => {
  test('a result is its structuredContent; a refusal throws konnect\'s words', async () => {
    const calls: unknown[] = [];
    const client: ToolCaller = {
      callTool: async (req) => {
        calls.push(req);
        return req.name === 'konjir_whoami'
          ? { structuredContent: { actor: 'ann', team: 'hub', subscribe: [] } }
          : { isError: true, content: [{ type: 'text', text: 'no channel named nope' }] };
      },
    };
    const k = konnectApi(client);
    expect((await k.whoami()).actor).toBe('ann');
    await expect(k.channelMessages('nope', { around: 'm1' })).rejects.toThrow(new KonnectRefused('no channel named nope'));
    expect(calls[1]).toStrictEqual({ name: 'konjir_list_channel_messages', arguments: { channel: 'nope', limit: 50, around: 'm1' } });
  });

  test('making a team names it; deleting an account names the account, and a refusal that says what blocks it carries each blocker, any other only konnect\'s words', async () => {
    const calls: unknown[] = [];
    const blocker = { name: 'hub', kind: 'team', reason: 'members', why: 'team hub is yours and has 3 other members' };
    const answers: Awaited<ReturnType<ToolCaller['callTool']>>[] = [
      { structuredContent: { team: 'annex' } },
      { isError: true, content: [{ type: 'text', text: 'your account can\'t be deleted yet' }], structuredContent: { blocked: [blocker] } },
      { isError: true, content: [{ type: 'text', text: 'name the account to delete' }] },
      { structuredContent: { deleted: 'ann', left: ['ops'], erased: ['annex'], agents: 1, revoked: 1, ended: 2, devices: 0 } },
    ];
    const k = konnectApi({ callTool: async (req) => { calls.push(req); return answers.shift()!; } });
    expect(await k.makeTeam('annex')).toStrictEqual({ team: 'annex' });
    const blocked = await k.deleteMyAccount('ann').then(() => undefined, (e: unknown) => e);
    expect(blocked).toBeInstanceOf(AccountDeletionBlocked);
    expect(blocked).toBeInstanceOf(KonnectRefused);
    expect((blocked as AccountDeletionBlocked).message).toBe('your account can\'t be deleted yet');
    expect((blocked as AccountDeletionBlocked).blockers).toStrictEqual([blocker]);
    const refused = await k.deleteMyAccount('an').then(() => undefined, (e: unknown) => e);
    expect(refused).toBeInstanceOf(KonnectRefused);
    expect(refused).not.toBeInstanceOf(AccountDeletionBlocked);
    expect((await k.deleteMyAccount('ann')).erased).toStrictEqual(['annex']);
    expect(calls).toStrictEqual([
      { name: 'konjir_make_team', arguments: { name: 'annex' } },
      { name: 'konjir_delete_my_account', arguments: { account: 'ann' } },
      { name: 'konjir_delete_my_account', arguments: { account: 'an' } },
      { name: 'konjir_delete_my_account', arguments: { account: 'ann' } },
    ]);
  });

  test('Activity asks for a page of rows with their windows, from a cursor', async () => {
    const calls: unknown[] = [];
    const k = konnectApi({ callTool: async (req) => { calls.push(req); return { structuredContent: { rows: [], next: null } }; } });
    await k.activity();
    await k.activity('c1', { newer: 1, older: 2 });
    expect(calls).toStrictEqual([
      { name: 'konjir_list_activity', arguments: { limit: 20, context: { newer: 6, older: 6 } } },
      { name: 'konjir_list_activity', arguments: { limit: 20, context: { newer: 1, older: 2 }, cursor: 'c1' } },
    ]);
  });

  test('a message\'s replies are read a page at a time, each as a conversation shows it, saying whether it has its own', async () => {
    const calls: unknown[] = [];
    const reply = { id: 'm2', channel: 'general', from: 'bo', message: 'yes', reply_to: 'm1', mentions: [], sent_at: '2026-12-24T00:00:00.000Z' };
    const k = konnectApi({ callTool: async (req) => { calls.push(req); return { structuredContent: { message: 'm1', replies: [{ ...reply, has_replies: true }], next: req.arguments?.cursor ? null : 'c1' } }; } });
    const shown = { id: 'm2', from: 'bo', message: 'yes', reply_to: 'm1', sent_at: reply.sent_at, has_replies: true };
    expect(await k.replies('m1')).toStrictEqual({ messages: [shown], next: 'c1' });
    expect(await k.replies('m1', { cursor: 'c1', cleared: true })).toStrictEqual({ messages: [shown], next: undefined });
    expect(calls).toStrictEqual([
      { name: 'konjir_list_replies', arguments: { message: 'm1', limit: 50 } },
      { name: 'konjir_list_replies', arguments: { message: 'm1', limit: 50, cursor: 'c1', cleared: true } },
    ]);
  });

  test('the team\'s guidance is written whole, naming the version read, and a stale write throws konnect\'s words', async () => {
    const calls: unknown[] = [];
    const guidance = { text: 'Open a pull request for every change.', version: 1, set_by: 'ann', set_at: '2026-12-19T00:00:00.000Z' };
    const k = konnectApi({
      callTool: async (req) => {
        calls.push(req);
        return req.arguments?.version === 0
          ? { structuredContent: { team: 'hub', guidance, changed: true } }
          : { isError: true, content: [{ type: 'text', text: 'TenancyError: the guidance of hub is at version 1 now, and this write read version 3: read it again, then write what you mean over what is there' }] };
      },
    });
    expect(await k.setTeamGuidance('Open a pull request for every change.', 0)).toStrictEqual({ team: 'hub', guidance, changed: true });
    await expect(k.setTeamGuidance('', 3)).rejects.toThrow(/the guidance of hub is at version 1 now, and this write read version 3/);
    expect(calls).toStrictEqual([
      { name: 'konjir_set_team_guidance', arguments: { text: 'Open a pull request for every change.', version: 0 } },
      { name: 'konjir_set_team_guidance', arguments: { text: '', version: 3 } },
    ]);
  });
});

describe('an agent\'s conversation', () => {
  test('agentMessages reads one of the person\'s agents\' DMs, paged both ways and around a message', async () => {
    const calls: unknown[] = [];
    const k = konnectApi({ callTool: async (req) => { calls.push(req); return { structuredContent: { agent: 'ann-kj', with: 'cy', messages: [], next: null } }; } });
    await k.agentMessages('ann-kj', 'cy');
    await k.agentMessages('ann-kj', 'cy', { around: 'm5' });
    await k.agentMessages('ann-kj', 'cy', { cursor: 'c1' });
    expect(calls).toStrictEqual([
      { name: 'konjir_list_agent_messages', arguments: { agent: 'ann-kj', with: 'cy', limit: 50 } },
      { name: 'konjir_list_agent_messages', arguments: { agent: 'ann-kj', with: 'cy', limit: 50, around: 'm5' } },
      { name: 'konjir_list_agent_messages', arguments: { agent: 'ann-kj', with: 'cy', limit: 50, cursor: 'c1' } },
    ]);
  });

  test('agentConversations lists one of the person\'s agents\' direct conversations', async () => {
    const calls: unknown[] = [];
    const conversations = [{ with: 'cy', last: { id: 'm9', from: 'cy', to: 'ann-kj', message: 'hi', reply_to: null, sent_at: '2026-12-18T00:00:00.000Z', read_at: null }, unread: 1, unread_more: false, last_at: '2026-12-18T00:00:00.000Z' }];
    const k = konnectApi({ callTool: async (req) => { calls.push(req); return { structuredContent: { agent: 'ann-kj', conversations, next: null } }; } });
    expect((await k.agentConversations('kj')).conversations).toStrictEqual(conversations);
    expect(calls).toStrictEqual([{ name: 'konjir_list_agent_conversations', arguments: { agent: 'kj', limit: 200 } }]);
  });

  test('setNotificationPrefs sends what the person is pushed of an agent of theirs, and nothing they left out', async () => {
    const calls: unknown[] = [];
    const k = konnectApi({ callTool: async (req) => { calls.push(req); return { structuredContent: { team: 'hub', level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: { 'ann-kj': 'all' } } }; } });
    expect((await k.setNotificationPrefs({ agents: { 'ann-kj': 'all' } })).agents).toStrictEqual({ 'ann-kj': 'all' });
    expect(calls).toStrictEqual([{ name: 'konjir_set_notification_prefs', arguments: { agents: { 'ann-kj': 'all' } } }]);
  });

  test('conversationPage with an agent reads that agent\'s conversation, and its newest when the message isn\'t there', async () => {
    const calls: { name: string; arguments?: Record<string, unknown> }[] = [];
    const msg = { id: 'm9', from: 'cy', to: 'ann-kj', message: 'hi', reply_to: null, sent_at: '2026-12-18T00:00:00.000Z', read_at: null };
    const k = konnectApi({
      callTool: async (req) => {
        calls.push(req);
        return req.arguments?.around ? { isError: true, content: [{ type: 'text', text: 'no message m1 here' }] } : { structuredContent: { agent: 'ann-kj', with: 'cy', messages: [msg], next: null } };
      },
    });
    const page = await conversationPage(k, 'dm', 'cy', { around: 'm1' }, 'ann-kj');
    expect(page.opened).toBe('missing');
    expect(page.messages.map((m) => m.id)).toStrictEqual(['m9']);
    expect(calls.map((c) => [c.name, c.arguments?.agent, c.arguments?.with])).toStrictEqual([
      ['konjir_list_agent_messages', 'ann-kj', 'cy'], ['konjir_list_agent_messages', 'ann-kj', 'cy'],
    ]);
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
    const res = await authedFetch({ token: async () => 'old', renew: async () => 'new' }, send)('https://konnect.localhost/mcp', { method: 'POST' });
    expect([res.status, seen]).toStrictEqual([200, ['Bearer old', 'Bearer new']]);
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
  const { askedTwice, present, sessionFetch, signInHref, signOut } = await import('../src/index.ts');
  const { konnectSession } = await import('../src/mcp.ts');

  test('every call carries konnect\'s cookie, and a 401 asked again and answered 401 once more says the session ended', async () => {
    const seen: (RequestCredentials | undefined)[] = [];
    let ended = 0;
    const send = (async (_i: RequestInfo | URL, init?: RequestInit) => { seen.push(init?.credentials); return new Response(null, { status: seen.length === 1 ? 200 : 401 }); }) as typeof fetch;
    const f = sessionFetch(() => { ended++; }, send);
    expect((await f('https://konnect.konjir.com/mcp', { method: 'POST' })).status).toBe(200);
    expect((await f('https://konnect.konjir.com/mcp', { method: 'POST', body: '{}' })).status).toBe(401);
    expect([seen, ended]).toStrictEqual([['include', 'include', 'include'], 1]);
  });

  test('one 401 is not the session ended: a call that met its token as it expired is asked once more, the same call, and goes on signed in', async () => {
    const bodies: (BodyInit | null | undefined)[] = [];
    let ended = 0;
    // The first answer refuses the call as its access token expired; asked again, konnect refreshes it from the refresh token's cookie.
    const send = (async (_i: RequestInfo | URL, init?: RequestInit) => { bodies.push(init?.body); return new Response(null, { status: bodies.length === 1 ? 401 : 200 }); }) as typeof fetch;
    const f = sessionFetch(() => { ended++; }, send);
    expect((await f('https://konnect.konjir.com/mcp', { method: 'POST', body: '{"jsonrpc":"2.0"}' })).status).toBe(200);
    expect([bodies, ended]).toStrictEqual([['{"jsonrpc":"2.0"}', '{"jsonrpc":"2.0"}'], 0]);
  });

  test('artifacts\' and uploads\' calls are asked once more after a 401 too, with the call\'s own credentials (a public artifact\'s read sends none)', async () => {
    const seen: (RequestCredentials | undefined)[] = [];
    const send = (async (_i: RequestInfo | URL, init?: RequestInit) => { seen.push(init?.credentials); return new Response(null, { status: seen.length === 1 ? 401 : 200 }); }) as typeof fetch;
    expect((await askedTwice(send)('https://konnect.konjir.com/api/teams/hub/artifacts', { credentials: 'omit' })).status).toBe(200);
    expect(seen).toStrictEqual(['omit', 'omit']);
  });

  test('a body read as it is sent (a stream) can\'t be sent again: its 401 is the session ended at once', async () => {
    let asked = 0;
    let ended = 0;
    const send = (async () => { asked++; return new Response(null, { status: 401 }); }) as typeof fetch;
    const f = sessionFetch(() => { ended++; }, send);
    const body = new ReadableStream({ start(c) { c.close(); } });
    expect((await f('https://konnect.konjir.com/api/teams/hub/uploads', { method: 'POST', body, duplex: 'half' } as RequestInit)).status).toBe(401);
    expect([asked, ended]).toStrictEqual([1, 1]);
  });

  test('only konnect\'s own answer says nobody is signed in: a proxy\'s 502 or a page that isn\'t its JSON is an error, and whoami doesn\'t take it for nobody', async () => {
    for (const answer of [new Response('', { status: 502 }), new Response('<html>offline</html>', { status: 200, headers: { 'content-type': 'text/html' } })]) {
      const send = (async () => answer.clone()) as typeof fetch;
      await expect(present('https://konnect.konjir.com', send)).rejects.toThrow(/couldn't be asked whether this browser is signed in/);
      await expect(konnectSession('https://konnect.konjir.com', { fetch: send }).whoami()).rejects.toThrow(/couldn't be asked/);
    }
    expect(await present('https://konnect.konjir.com', (async () => Response.json({ present: true })) as typeof fetch)).toBe(true);
  });

  test('signing in goes to konnect\'s own sign-in, coming back to the page; signing out ends the shared session', async () => {
    expect(signInHref('https://konnect.konjir.com', 'https://konnect.konjir.com/hub?x=1'))
      .toBe('https://konnect.konjir.com/api/session/oauth/start?return=https%3A%2F%2Fkonnect.konjir.com%2Fhub%3Fx%3D1');
    const seen: [string, RequestInit | undefined][] = [];
    const send = (async (i: RequestInfo | URL, init?: RequestInit) => { seen.push([String(i), init]); return new Response(null, { status: 204 }); }) as typeof fetch;
    await signOut('https://konnect.konjir.com', send);
    expect(seen).toStrictEqual([['https://konnect.konjir.com/api/session', { method: 'DELETE', credentials: 'include' }]]);
  });

  test('nobody signed in in this browser: whoami is null, and /mcp is never asked', async () => {
    const asked: string[] = [];
    const send = (async (i: RequestInfo | URL) => { asked.push(new URL(String(i)).pathname); return Response.json({ present: false }); }) as typeof fetch;
    expect(await present('https://konnect.konjir.com', send)).toBe(false);
    expect(await konnectSession('https://konnect.konjir.com', { fetch: send }).whoami()).toBeNull();
    expect(asked).toStrictEqual(['/api/session/present', '/api/session/present']);
  });

});
