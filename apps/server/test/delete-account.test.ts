// konjir_delete_my_account over HTTP (Lee's decision of 2026-11-23, "remove me, keep my words";
// migration 0060): only a person's own sign-in to konnect's app, konnect in a browser, deletes its
// account, naming it; an agent's token, the admin token, a hand-issued token and any other app's
// sign-in are refused. Refused while the person owns a team someone else is in, with
// each such team in the refusal's structuredContent for the app to list, and what works to do
// about it. Once deleted, the sign-in's tokens reach nothing, what they said is from an opaque id
// that says nothing of who they were, and the same identity signing in again is a new person.
import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from '@jest/globals';
import type { Konnect } from '@konjir/engine';
import { closeAtEnd, openKonnect, rejection, webSignIn, type TestKonnect } from '@konjir/engine/testing';
import { StubIdentity, startServer } from '../src/server.js';

const ANN = { subject: '11', login: 'ann' };
const BOB = { subject: '22', login: 'bob' };
const PROTOCOL = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': PROTOCOL, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-app', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} };

async function serve(konnect: Konnect) {
  const server = await startServer({ adminToken: 'admin-token', konnect, webRoot: null, identity: new StubIdentity() });
  closeAtEnd(server);
  return { mcp: server.url };
}

/** `person`'s sign-in through another client on their own computer, as konnect's CLI's is (loopback, `choose:team`): its access token. */
async function cliSignIn(konnect: Konnect, person: string, team: string) {
  const redirectUri = 'http://127.0.0.1:9/cb';
  const client = (await konnect.registerClient({ name: 'konnect CLI', redirectUris: [redirectUri] })).id;
  const verifier = randomBytes(32).toString('base64url');
  const { binding, state } = await konnect.beginAuthorization({ provider: 'stub', clientId: client, redirectUri, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), scope: 'konjir choose:team' });
  const { csrf } = await konnect.identifyAuthorization(binding, state, person);
  const { code } = await konnect.consentPerson(binding, csrf, { team });
  return (await konnect.exchangeCode({ code, clientId: client, redirectUri, codeVerifier: verifier })).accessToken;
}

/** A tool called over /mcp with `token`: its structured result, or its error's text and structuredContent; or the HTTP status, if not 200. */
async function tool(mcp: string, token: string, name: string, args: Record<string, unknown> = {}): Promise<{ ok?: Record<string, unknown>; error?: string; structured?: Record<string, unknown>; status?: number }> {
  const res = await fetch(mcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': PROTOCOL, 'mcp-method': 'tools/call', 'mcp-name': name },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: META } }),
  });
  if (res.status !== 200) return { status: res.status };
  const text = await res.text();
  const body = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)![1]) as { result?: { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> }; error?: { message: string } };
  if (body.error) return { error: body.error.message };
  const r = body.result!;
  return r.isError ? { error: r.content[0].text, structured: r.structuredContent } : { ok: r.structuredContent };
}

/** Ann owns `anns`, where Bob holds Read; Bob owns `bobs`, alone; Bob's agent works in anns with a token of its own. */
async function world(konnect: TestKonnect) {
  for (const who of [ANN, BOB]) await konnect.signInWith({ provider: 'stub', ...who });
  await konnect.makeOwnTeam('ann', 'anns', 'Ann\'s');
  await konnect.makeOwnTeam('bob', 'bobs', 'Bob\'s');
  await konnect.grant('anns', 'bob', 'read');
  await konnect.addActor('bob-claude', { owner: 'bob' });
  await konnect.grant('anns', 'bob-claude', 'read');
  return { agent: await konnect.openSession('bob-claude', { team: 'anns' }) };
}

test('only a person\'s own sign-in to konnect in a browser deletes its account, naming it: an agent\'s token, the admin token, a hand-issued token, another app\'s sign-in and another person\'s are refused, and nothing changes', async () => {
  const konnect = await openKonnect();
  const { mcp } = await serve(konnect);
  const { agent } = await world(konnect);
  const bob = await webSignIn(konnect, 'bob', 'anns');
  const ann = await webSignIn(konnect, 'ann', 'anns');

  // An agent's, and the break-glass token's, are refused before the tool runs (PersonOnly).
  expect(await tool(mcp, agent, 'konjir_delete_my_account', { account: 'bob' })).toStrictEqual({ status: 403 });
  expect(await tool(mcp, 'admin-token', 'konjir_delete_my_account', { account: 'bob' })).toStrictEqual({ status: 403 });
  // A token handed to Bob, and his sign-in through another app (konnect's CLI, on his own computer): neither is konnect's own app's.
  expect((await tool(mcp, await konnect.openSession('bob', { team: 'bobs' }), 'konjir_delete_my_account', { account: 'bob' })).error).toMatch(/^AccessError: this session is no sign-in through an app: deleting an account is for konnect's own app; sign in with konnect/);
  expect((await tool(mcp, await cliSignIn(konnect, 'bob', 'bobs'), 'konjir_delete_my_account', { account: 'bob' })).error).toMatch(/^AccessError: deleting an account is for konnect's own app only: sign in with konnect/);
  expect((await tool(mcp, ann.access, 'konjir_delete_my_account', { account: 'bob' })).error).toMatch(/^TenancyError: name the account to delete: type ann/);
  expect((await tool(mcp, bob.access, 'konjir_delete_my_account', {})).error).toMatch(/account/);
  // Ann owns a team Bob is in: refused, and the app is told which, to list.
  const refused = await tool(mcp, ann.access, 'konjir_delete_my_account', { account: 'ann' });
  expect(refused.error).toMatch(/^TenancyError: your account can't be deleted yet: team anns is yours and has 2 other members: archive it \(konjir_archive_team\), which you can do with them in it, or remove them \(konjir_remove_member\)\. Deal with it first/);
  expect(refused.structured).toStrictEqual({ blocked: [{ name: 'anns', kind: 'team', reason: 'members', why: expect.stringContaining('team anns is yours') }] });
  // Nothing changed: both still signed in, Bob still a member.
  expect((await tool(mcp, ann.access, 'konjir_whoami')).ok).toMatchObject({ actor: 'ann' });
  expect((await tool(mcp, bob.access, 'konjir_whoami')).ok).toMatchObject({ actor: 'bob' });
  expect((await konnect.db.query(`select 1 from identity where actor_id = 'bob'`)).rows).toHaveLength(1);
});

test('the person deletes their account in the app: its tokens reach nothing, its words stay as a deleted account\'s, and the same identity signing in again is a new person', async () => {
  const konnect = await openKonnect();
  const { mcp } = await serve(konnect);
  const { agent } = await world(konnect);
  const bob = await webSignIn(konnect, 'bob', 'anns');
  const ann = await webSignIn(konnect, 'ann', 'anns');
  // Bob is signed in to anns; he says something there first.
  expect((await tool(mcp, bob.access, 'konjir_whoami')).ok).toMatchObject({ actor: 'bob', team: 'anns' });
  expect((await tool(mcp, bob.access, 'konjir_send_channel_message', { channel: 'general', message: 'Bye all' })).ok).toBeDefined();

  const done = await tool(mcp, bob.access, 'konjir_delete_my_account', { account: '@bob' });
  expect(done.ok).toStrictEqual({ deleted: 'bob', left: ['anns'], erased: ['bobs'], agents: 1, revoked: 1, ended: 2, devices: 0 });
  // Its access token, its agent's and its refresh token reach nothing now.
  expect((await tool(mcp, bob.access, 'konjir_whoami')).status).toBe(401);
  expect((await tool(mcp, agent, 'konjir_whoami')).status).toBe(401);
  expect(await rejection(konnect.refreshGrant({ refreshToken: bob.refresh, clientId: bob.client }))).toMatch(/OAuthGrantError/);
  // In anns, Bob is no member, and his message is a deleted account's.
  const members = (await tool(mcp, ann.access, 'konjir_list_members')).ok as { members: { actor: string }[] };
  expect(members.members.map((m) => m.actor)).toStrictEqual(['ann']);
  const general = (await tool(mcp, ann.access, 'konjir_list_channel_messages', { channel: 'general' })).ok as { messages: { from: string; message: string; from_deleted?: boolean }[] };
  expect(general.messages).toStrictEqual([expect.objectContaining({ from: expect.stringMatching(/^deleted-[0-9a-f]{12}$/), message: 'Bye all', from_deleted: true })]);
  // What every client reads (the CLI, the agents' bridge, the web) names Bob nowhere.
  expect(JSON.stringify(general)).not.toMatch(/bob/);
  // The same GitHub account signs in again: a new person, who holds nothing of the old one's.
  const again = await konnect.signInWith({ provider: 'stub', ...BOB });
  expect(again).toStrictEqual({ actor: 'bob_2', created: true });
  expect(await konnect.reachable('bob_2')).toStrictEqual([]);
});
