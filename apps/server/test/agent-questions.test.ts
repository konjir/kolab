// An agent's question to its owner, answered from another device, over MCP (migration 0063;
// docs/plans/konnect-feature-gaps.md, "Answering a question from elsewhere"): the five tools, who
// each one serves and who it refuses, as a tool error that says why; that what is kept is sealed
// text alone; and words that say konnect and "your team", never the server's name.
import { expect, test } from '@jest/globals';
import { closeAtEnd, openKonnect } from '@konjir/engine/testing';
import { startServer } from '../src/server.js';

const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const TOOLS = ['konjir_ask_question', 'konjir_list_questions', 'konjir_answer_question', 'konjir_read_answer', 'konjir_withdraw_question'];
const ref = (n: number) => n.toString(16).padStart(32, '0');
const sealed = (body = 'QUJD') => `k1.${'n'.repeat(16)}.${body}.${'t'.repeat(22)}`;
const refused = (why: string) => ({ error: expect.stringContaining(why) });

async function world() {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo']) await konnect.addActor(id);
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await konnect.addActor('ann-codex', { owner: 'ann' });
  await konnect.addActor('bo-claude', { owner: 'bo' });
  await konnect.addOrganization('acme');
  await konnect.addActor('acme-bot', { owner: 'acme' });
  await konnect.createTeam('hub', { owner: 'ann' });
  await konnect.grant('hub', 'bo', 'admin');
  for (const a of ['ann-claude', 'ann-codex', 'bo-claude']) await konnect.grant('hub', a, 'write');
  await konnect.createTeam('acme-hub', { owner: 'acme' });
  await konnect.grant('acme-hub', 'acme-bot', 'write');
  // Ann hosts `studio` in hub.
  await konnect.db.query(`insert into team_host(team_id, owner, name, instance, public_key, started_at, seen_at) values ('hub', 'ann', 'studio', $1, $2, now(), now())`, ['a'.repeat(16), 'A'.repeat(43)]);
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null });
  closeAtEnd(server);
  const rpc = async (token: string, method: string, params: Record<string, unknown>) => {
    const r = await fetch(server.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': method, ...(typeof params.name === 'string' ? { 'mcp-name': params.name } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
    });
    // A tool only a person can use refuses an agent before it runs (PersonOnly), with a 403.
    if (!r.ok) return { isError: true, content: [{ text: `${r.status} ${await r.text()}` }] } as { isError?: boolean; structuredContent?: unknown; content?: { text: string }[]; tools?: { name: string; description: string; inputSchema: unknown }[] };
    return (await r.json() as { result: { isError?: boolean; structuredContent?: unknown; content?: { text: string }[]; tools?: { name: string; description: string; inputSchema: unknown }[] } }).result;
  };
  const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
    const r = await rpc(token, 'tools/call', { name, arguments: args });
    return r.isError ? { error: r.content?.map((c) => c.text).join('\n') ?? '' } : r.structuredContent as Record<string, unknown>;
  };
  const open = (who: string, team = 'hub') => konnect.openSession(who, { team: team });
  return { konnect, rpc, call, ann: await open('ann'), bo: await open('bo'), agent: await open('ann-claude'), codex: await open('ann-codex'), boAgent: await open('bo-claude'), orgAgent: await open('acme-bot', 'acme-hub') };
}

test('the tools are listed, and say konnect and your team, never kolab', async () => {
  const { rpc, ann } = await world();
  const tools = (await rpc(ann, 'tools/list', {})).tools!;
  const ours = tools.filter((t) => TOOLS.includes(t.name));
  expect(ours.map((t) => t.name).sort()).toStrictEqual([...TOOLS].sort());
  for (const t of ours) expect([t.name, /kolab/i.test(`${t.description} ${JSON.stringify(t.inputSchema)}`)]).toStrictEqual([t.name, false]);
});

test('an agent asks, its person lists and answers once, and the agent reads the answer once, over MCP', async () => {
  const { call, ann, agent } = await world();
  const asked = await call(agent, 'konjir_ask_question', { host: 'studio', ref: ref(1), sealed: sealed('UQ') });
  expect(asked).toStrictEqual({ asked_at: expect.any(String), expires_at: expect.any(String) });
  expect(await call(ann, 'konjir_list_questions')).toStrictEqual({ questions: [{ agent: 'ann-claude', host: 'studio', ref: ref(1), sealed: sealed('UQ'), ...asked }] });
  expect(await call(agent, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual({ state: 'open' });
  expect(await call(ann, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: sealed('QQ') })).toStrictEqual({ answered: true });
  expect(await call(ann, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: sealed('Qg') })).toStrictEqual(refused('that question was answered already: an answer is given once'));
  expect(await call(ann, 'konjir_list_questions')).toStrictEqual({ questions: [] });
  expect(await call(agent, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual({ state: 'answered', sealed: sealed('QQ') });
  expect(await call(agent, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual({ state: 'gone' });
  // Withdrawn, it leaves the list; again, it was gone.
  await call(agent, 'konjir_ask_question', { host: 'studio', ref: ref(2), sealed: sealed() });
  expect(await call(agent, 'konjir_withdraw_question', { ref: ref(2) })).toStrictEqual({ withdrawn: true });
  expect(await call(agent, 'konjir_withdraw_question', { ref: ref(2) })).toStrictEqual({ withdrawn: false });
  expect(await call(ann, 'konjir_list_questions')).toStrictEqual({ questions: [] });
  expect(await call(ann, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(2), sealed: sealed() })).toStrictEqual(refused('there is no such question waiting in your team'));
});

test('who each tool serves: a person asks nothing and an organization\'s agent has no one to ask; no agent lists or answers; another person, the team\'s Admin, and another agent reach nothing of it', async () => {
  const { call, ann, bo, agent, codex, boAgent, orgAgent } = await world();
  const q = { host: 'studio', ref: ref(1), sealed: sealed() };
  expect(await call(ann, 'konjir_ask_question', q)).toStrictEqual(refused('ann is a person: only an agent asks its owner a question'));
  expect(await call(orgAgent, 'konjir_ask_question', q)).toStrictEqual(refused('acme-bot is an organization\'s agent'));
  expect(await call(ann, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual(refused('ann is a person'));
  expect(await call(ann, 'konjir_withdraw_question', { ref: ref(1) })).toStrictEqual(refused('ann is a person'));
  expect(await call(orgAgent, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual(refused('an organization\'s agent'));
  expect(await call(orgAgent, 'konjir_withdraw_question', { ref: ref(1) })).toStrictEqual(refused('an organization\'s agent'));
  await call(agent, 'konjir_ask_question', q);
  for (const s of [agent, codex, boAgent, orgAgent]) {
    expect(await call(s, 'konjir_list_questions')).toStrictEqual(refused('insufficient_scope'));
    expect(await call(s, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: sealed() })).toStrictEqual(refused('insufficient_scope'));
  }
  expect(await call(bo, 'konjir_list_questions')).toStrictEqual({ questions: [] });
  expect(await call(bo, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: sealed() })).toStrictEqual(refused('there is no such question waiting in your team'));
  await call(ann, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: sealed('QQ') });
  for (const s of [codex, boAgent]) {
    expect(await call(s, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual({ state: 'gone' });
    expect(await call(s, 'konjir_withdraw_question', { ref: ref(1) })).toStrictEqual({ withdrawn: false });
  }
  expect(await call(agent, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual({ state: 'answered', sealed: sealed('QQ') });
  // What a refusal of these tools says of itself never names the server (the hint every access refusal carries is results.ts's, the same for every tool).
  for (const r of [await call(ann, 'konjir_ask_question', q), await call(agent, 'konjir_list_questions'), await call(bo, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: sealed() }), await call(agent, 'konjir_read_answer', { ref: 'x' })]) {
    expect((r as { error: string }).error.split(' Your access to this')[0]).not.toMatch(/kolab/i);
  }
});

test('only sealed text is taken, a ref and a host are held to their shapes, and an hour on a question is gone', async () => {
  const { konnect, call, ann, agent } = await world();
  expect(await call(agent, 'konjir_ask_question', { host: 'studio', ref: ref(1), sealed: 'Bash: rm -rf /' })).toStrictEqual(refused('the question is sealed text, as konnect seals it'));
  expect(await call(agent, 'konjir_ask_question', { host: 'studio', ref: 'one', sealed: sealed() })).toStrictEqual(refused('32 lowercase hex digits'));
  expect(await call(agent, 'konjir_ask_question', { host: 'My Mac', ref: ref(1), sealed: sealed() })).toStrictEqual(refused('is no host name'));
  expect(await call(agent, 'konjir_ask_question', { host: 'elsewhere', ref: ref(1), sealed: sealed() })).toStrictEqual(refused('ann hosts no machine named elsewhere in your team'));
  await call(agent, 'konjir_ask_question', { host: 'studio', ref: ref(1), sealed: sealed() });
  expect(await call(agent, 'konjir_ask_question', { host: 'studio', ref: ref(1), sealed: sealed() })).toStrictEqual(refused('with that ref already'));
  expect(await call(ann, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: 'allow' })).toStrictEqual(refused('the answer is sealed text'));
  await konnect.db.exec(`update agent_question set asked_at = asked_at - interval '61 minutes'`);
  expect(await call(ann, 'konjir_list_questions')).toStrictEqual({ questions: [] });
  expect(await call(ann, 'konjir_answer_question', { agent: 'ann-claude', ref: ref(1), sealed: sealed() })).toStrictEqual(refused('there is no such question waiting'));
  expect(await call(agent, 'konjir_read_answer', { ref: ref(1) })).toStrictEqual({ state: 'gone' });
  await call(agent, 'konjir_ask_question', { host: 'studio', ref: ref(2), sealed: sealed() });
  expect((await konnect.db.query(`select ref from agent_question`)).rows).toStrictEqual([{ ref: ref(2) }]);
});
