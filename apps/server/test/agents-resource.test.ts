// A person's agents' traffic has a resource of its own (docs/plans/konnect-streamline.md, 1.4):
// konjir://agents/<team>/<owner>, which konjir_whoami names for a person as subscribe_agents, beside
// subscribe; a session subscribes to its own and no one else's; a message between two agents
// signals it and not their owners' answers; read, it is konjir_list_my_agents_status's answer.
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect, people } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

async function serve() {
  const konnect = await openKonnect();
  await people(konnect, ['ann', 'bo']);
  await people(konnect, 'ann-kj', { owner: 'ann' });
  await people(konnect, 'bo-kj', { owner: 'bo' });
  const s: Record<string, string> = {};
  for (const id of ['ann', 'bo', 'ann-kj', 'bo-kj']) s[id] = await konnect.openSession(id);
  const server = await startServer({ port: 0, adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  return { konnect, s, mcp: server.url };
}

const headers = (token: string, method: string, name?: string) => ({
  authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
  'mcp-protocol-version': PROTOCOL, 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}),
});

async function rpc(mcp: string, token: string, method: string, params: Record<string, unknown>) {
  const res = await fetch(mcp, { method: 'POST', headers: headers(token, method, String(params.name ?? params.uri)), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }) });
  const text = await res.text();
  return JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]!) as { result?: { structuredContent?: Record<string, unknown>; contents?: { text: string }[] }; error?: { message: string } };
}

/** A listen stream on `uris`: the resources it is told changed, as they come; or konnect's refusal. */
async function listen(mcp: string, token: string, uris: string[]) {
  const abort = new AbortController();
  const res = await fetch(mcp, {
    method: 'POST', headers: headers(token, 'subscriptions/listen'), signal: abort.signal,
    body: JSON.stringify({ jsonrpc: '2.0', id: 'listen:1', method: 'subscriptions/listen', params: { _meta: META, notifications: { resourceSubscriptions: uris } } }),
  });
  if (!res.headers.get('content-type')?.startsWith('text/event-stream')) return { refused: (await res.json() as { error?: { message: string } }).error?.message, updated: [] as string[], close() {} };
  const updated: string[] = [];
  let acknowledged = false;
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      for (const line of buffer.split('\n').filter((l) => l.startsWith('data:'))) {
        const m = JSON.parse(line.slice(5)) as { method?: string; params?: { uri?: string } };
        if (m.method === 'notifications/subscriptions/acknowledged') acknowledged = true;
        if (m.method === 'notifications/resources/updated') updated.push(m.params!.uri!);
      }
      buffer = buffer.slice(buffer.lastIndexOf('\n') + 1);
    }
  })().catch(() => undefined);
  await until(() => acknowledged);
  return { refused: undefined, updated, close: () => abort.abort() };
}

async function until(check: () => boolean, ms = 5_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 200));

test('whoami names a person\'s agents\' resource as subscribe_agents, apart from subscribe; an agent\'s names none', async () => {
  const { s, mcp } = await serve();
  const ann = (await rpc(mcp, s.ann!, 'tools/call', { name: 'konjir_whoami', arguments: {} })).result!.structuredContent!;
  expect([ann.subscribe, ann.subscribe_agents]).toStrictEqual([['konjir://answers/test/ann'], ['konjir://agents/test/ann']]);
  const agent = (await rpc(mcp, s['ann-kj']!, 'tools/call', { name: 'konjir_whoami', arguments: {} })).result!.structuredContent!;
  expect([agent.subscribe, 'subscribe_agents' in agent]).toStrictEqual([['konjir://answers/test/ann-kj'], false]);
});

test('a message between two agents signals each owner\'s agents\' resource, not their answers; one to an owner, her answers; nobody subscribes to another\'s', async () => {
  const { s, mcp } = await serve();
  expect((await listen(mcp, s.ann!, ['konjir://agents/test/bo'])).refused).toBe('Listen stream refused');
  const ann = await listen(mcp, s.ann!, ['konjir://answers/test/ann', 'konjir://agents/test/ann']);
  const bo = await listen(mcp, s.bo!, ['konjir://answers/test/bo', 'konjir://agents/test/bo']);
  try {
    await rpc(mcp, s['ann-kj']!, 'tools/call', { name: 'konjir_send_message', arguments: { to: 'bo-kj', message: 'between agents' } });
    await until(() => ann.updated.length > 0 && bo.updated.length > 0);
    await settle();
    expect([ann.updated.splice(0), bo.updated.splice(0)]).toStrictEqual([['konjir://agents/test/ann'], ['konjir://agents/test/bo']]);
    await rpc(mcp, s['ann-kj']!, 'tools/call', { name: 'konjir_send_message', arguments: { to: 'ann', message: 'done' } });
    await until(() => ann.updated.length > 0);
    await settle();
    expect([ann.updated.splice(0), bo.updated.splice(0)]).toStrictEqual([['konjir://answers/test/ann'], []]);
  } finally {
    ann.close();
    bo.close();
  }
});

test('read, a person\'s agents\' resource is konjir_list_my_agents_status\'s answer; another\'s, or an agent\'s reading it, is refused', async () => {
  const { s, mcp } = await serve();
  await rpc(mcp, s['ann-kj']!, 'tools/call', { name: 'konjir_send_message', arguments: { to: 'bo-kj', message: 'hello' } });
  const read = await rpc(mcp, s.ann!, 'resources/read', { uri: 'konjir://agents/test/ann' });
  const status = (await rpc(mcp, s.ann!, 'tools/call', { name: 'konjir_list_my_agents_status', arguments: {} })).result!.structuredContent!;
  const body = JSON.parse(read.result!.contents![0]!.text) as { team: string; agents: { agent: string; last: { summary: string } | null }[] };
  expect(body).toStrictEqual(Object.fromEntries(Object.entries(status).filter(([k]) => k !== 'kolab')));
  expect(body.agents.map((a) => [a.agent, a.last?.summary])).toStrictEqual([['ann-kj', expect.stringContaining('hello')]]);
  expect((await rpc(mcp, s.ann!, 'resources/read', { uri: 'konjir://agents/test/bo' })).error?.message).toMatch(/only read your own agents/);
  expect((await rpc(mcp, s['ann-kj']!, 'resources/read', { uri: 'konjir://agents/test/ann-kj' })).error?.message).toBeTruthy();
});
