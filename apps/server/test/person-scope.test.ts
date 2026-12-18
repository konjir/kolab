// An agent's tool list is an agent's (docs/plans/konnect-streamline.md, 1.7): a person's session has
// the `person` scope beside `agent`, and a tool only a person can use (PersonOnly: konnect refuses it
// every agent) is neither listed for an agent nor called by one; every description says what its
// tool does in at most 600 characters; and an agent's tools/list is under 40 kB.
import { expect, test } from '@jest/globals';
import { appSignIn, closeAtEnd, openKonnect, people } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

/** The tools konnect refuses every agent, which only a person's session lists. */
const PERSONS = [
  'accept_invitation', 'decline_invitation', 'agent_activity', 'answer_host', 'ask_host', 'end_host', 'list_hosts', 'read_host_request', 'serve_host',
  'archive_agent', 'create_agent', 'list_agents', 'remove_agent', 'archive_team', 'archive_kolab', 'erase_team', 'erase_kolab', 'break_lease',
  'clear_conversation', 'delete_channel', 'delete_my_account', 'end_session', 'list_sessions', 'get_notification_prefs', 'set_notification_prefs',
  'invite', 'list_invitations', 'withdraw_invitation', 'remove_member', 'leave_team', 'leave_kolab', 'list_agent_conversations', 'list_agent_messages',
  'list_my_agents_status', 'list_deleted_channels', 'purge_channel', 'restore_channel', 'list_my_teams', 'make_team', 'register_push_device',
  'unregister_push_device', 'register_web_push', 'unregister_web_push', 'set_agent_reply_cap', 'switch_team', 'list_questions', 'answer_question',
  'remove_profile', 'revert_config',
].map((t) => `konjir_${t}`);

interface Tool { name: string; description: string }

async function serve() {
  const konnect = await openKonnect();
  await people(konnect, ['ann']);
  await people(konnect, 'ann-kj', { owner: 'ann' });
  await konnect.makeAdmin('ann');
  const server = await startServer({ port: 0, adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  const rpc = async (token: string, method: string, params: Record<string, unknown> = {}) => {
    const res = await fetch(server.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
    });
    const text = await res.text();
    const body = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]!) as { result?: { tools?: Tool[]; isError?: boolean }; error?: unknown };
    return { bytes: Buffer.byteLength(text), body };
  };
  return {
    rpc,
    agent: await konnect.openSession('ann-kj'),
    person: (await appSignIn(konnect, 'ann', 'test')).access,
    handIssued: await konnect.openSession('ann'),
  };
}

test('an agent\'s tools/list has no tool a person alone can use, and calling one is refused; a person\'s lists them all', async () => {
  const { rpc, agent, person, handIssued } = await serve();
  const names = async (token: string) => (await rpc(token, 'tools/list')).body.result!.tools!.map((t) => t.name);
  const agents = await names(agent);
  expect(agents.filter((n) => PERSONS.includes(n))).toStrictEqual([]);
  expect(agents).toEqual(expect.arrayContaining(['konjir_whoami', 'konjir_send_message', 'konjir_say_state', 'konjir_set_profile']));
  for (const token of [person, handIssued]) expect(await names(token)).toEqual(expect.arrayContaining([...PERSONS, ...agents]));
  // Called anyway, by its name: refused before it runs.
  for (const name of ['konjir_create_agent', 'konjir_list_my_teams', 'konjir_delete_my_account']) {
    const { body } = await rpc(agent, 'tools/call', { name, arguments: {} });
    expect(body).toMatchObject({ error: 'insufficient_scope' });
  }
  // The person's own session still calls them.
  const mine = await rpc(handIssued, 'tools/call', { name: 'konjir_list_agents', arguments: {} });
  expect(mine.body.result?.isError).toBeFalsy();
});

test('every tool\'s description is at most 600 characters', async () => {
  const { rpc, person } = await serve();
  const tools = (await rpc(person, 'tools/list')).body.result!.tools!;
  expect(tools.length).toBeGreaterThan(100);
  // konjir_list_mentions goes with Mentions (docs/plans/konnect-streamline.md, 2.1).
  const over = tools.filter((t) => t.name !== 'konjir_list_mentions' && t.description.length > 600).map((t) => `${t.name}: ${t.description.length}`);
  expect(over).toStrictEqual([]);
});

test('an agent\'s tools/list is under 40 kB', async () => {
  const { rpc, agent } = await serve();
  const { bytes, body } = await rpc(agent, 'tools/list');
  expect(body.result!.tools!.length).toBeGreaterThan(40);
  expect(bytes).toBeLessThan(40_000);
});
