// konjir_say_state with blocked or failed, over MCP: as an agent begins to say so, the server asks
// konnect to push its owner that it is stuck (Konnect.agentSaidStuck), and never again at each repeat,
// twice a minute; another state between, and it begins again. Saying a state never fails for the push.
import { expect, test } from '@jest/globals';
import type { PushMessage } from '@konjir/engine';
import { closeAtEnd, openKonnect, webSignIn } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
/** Ann's browser's web push subscription, at a push service konnect takes. */
const BROWSER = 'https://fcm.googleapis.com/fcm/send/a';

async function world() {
  const konnect = await openKonnect();
  await konnect.addActor('ann');
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.grant('hub', 'ann-claude', 'write');
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null });
  closeAtEnd(server);
  const sent: PushMessage[] = [];
  konnect.push.send = async (messages) => { sent.push(...messages); return messages.map(() => ({ ok: true as const })); };
  await konnect.registerWebPush((await webSignIn(konnect, 'ann', 'hub')).access, { endpoint: BROWSER, keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } });
  const agent = await konnect.openSession('ann-claude', { team: 'hub' });
  const say = async (state: string, note?: string) => {
    const r = await fetch(server.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${agent}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_say_state' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_say_state', arguments: { state, ...(note ? { note } : {}) }, _meta: META } }),
    });
    return (await r.json() as { result: { isError?: boolean; structuredContent?: unknown } }).result;
  };
  const asked: string[] = [];
  const real = konnect.agentSaidStuck.bind(konnect);
  konnect.agentSaidStuck = async (s, state, note) => { asked.push(`${state}${note ? `: ${note}` : ''}`); return real(s, state, note); };
  const pushed = async () => { sent.length = 0; await konnect.drainOutbox(); return sent.map((m) => [m.to, m.title, m.body, m.data]); };
  return { konnect, say, asked, pushed };
}

test('an agent that begins to say blocked or failed has its owner pushed, once, with its line; said again, nothing more is asked; another state between, and it begins again', async () => {
  const { konnect, say, asked, pushed } = await world();
  expect((await say('working')).structuredContent).toStrictEqual({ state: 'working' });
  expect(asked).toStrictEqual([]);
  expect((await say('blocked', 'Claude needs your permission to use Bash')).structuredContent).toStrictEqual({ state: 'blocked' });
  expect(await pushed()).toStrictEqual([[BROWSER, 'ann/claude is stuck', 'Claude needs your permission to use Bash', { team: 'hub', kind: 'agent', agent: 'ann-claude', reason: 'blocked' }]]);
  // Twice a minute while it waits: asked once.
  await say('blocked', 'Claude needs your permission to use Bash');
  await say('blocked', 'Claude needs your permission to use Bash');
  expect(asked).toStrictEqual(['blocked: Claude needs your permission to use Bash']);
  // Failed after blocked is another state beginning: asked, and the hour holds it back.
  await say('failed', 'rate limit');
  expect(asked).toHaveLength(2);
  expect(await pushed()).toStrictEqual([]);
  // Answered, it works; blocked again an hour on is pushed again.
  await say('working');
  await konnect.db.query(`update notification_pref set agents_stuck_pushed = '{}'`);
  await say('blocked');
  expect(asked).toHaveLength(3);
  expect(await pushed()).toStrictEqual([[BROWSER, 'ann/claude is stuck', 'It waits for your answer, where it runs.', { team: 'hub', kind: 'agent', agent: 'ann-claude', reason: 'blocked' }]]);
});

test('saying a state never fails for its push: one that can\'t be queued is logged, the state is kept, and the next say of it asks again', async () => {
  const { konnect, say, pushed } = await world();
  const real = konnect.agentSaidStuck;
  konnect.agentSaidStuck = async () => { throw new Error('the database is away'); };
  const r = await say('failed', 'rate limit');
  expect([r.isError ?? false, r.structuredContent]).toStrictEqual([false, { state: 'failed' }]);
  expect(await pushed()).toStrictEqual([]);
  // It is owed: the same state said again, 30 seconds on, asks again, once.
  let asked = 0;
  konnect.agentSaidStuck = async (...a) => { asked++; return real(...a); };
  await say('failed', 'rate limit');
  await say('failed', 'rate limit');
  expect(asked).toBe(1);
  expect((await pushed()).map((m) => m[2])).toStrictEqual(['rate limit']);
});
