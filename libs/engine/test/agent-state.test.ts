// konjir_say_state's session check (agentStateSession): an agent's own session that is a member of
// its team, and still refused once ended or revoked.
// What it says is kept by the server (apps/server's AgentStates), never in the database.
import { expect, test } from '@jest/globals';
import { openKonnect, rejection } from '@konjir/engine/testing';

async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.createTeam('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'write');
  await k.grant('hub', 'ann-claude', 'write');
  const ann = await k.openSession('ann', 'engineer', { team: 'hub' });
  const agent = await k.openSession('ann-claude', 'engineer', { team: 'hub' });
  return { konnect: k, ann, agent };
}

test('an agent\'s own session is named by its key, actor and team; a person\'s is refused', async () => {
  const { konnect, ann, agent } = await hub();
  expect(await konnect.agentStateSession(agent)).toStrictEqual({ session: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), actor: 'ann-claude', team: 'hub' });
  expect(await rejection(konnect.agentStateSession(ann))).toBe('AccessError: ann is a person: only an agent\'s own session says what it is doing');
});

test('an ended or revoked session is refused', async () => {
  const { konnect, agent } = await hub();
  await konnect.revoke('hub', 'ann-claude');
  expect(await rejection(konnect.agentStateSession(agent))).toMatch(/no open session for that token|can no longer reach team hub/);
  await konnect.grant('hub', 'ann-claude', 'write');
  const again = await konnect.openSession('ann-claude', 'engineer', { team: 'hub' });
  await konnect.agentStateSession(again);
  await konnect.endSession(again, { signingOut: true });
  expect(await rejection(konnect.agentStateSession(again))).toMatch(/^RoleError: no open session for that token/);
});

test('the agents listening in a team, from listening sessions\' ids: only an agent\'s own open session of that team counts', async () => {
  const { konnect, agent } = await hub();
  await konnect.createTeam('side', { owner: 'ann' });
  const ids = (await konnect.db.query<{ id: string }>(`select id from session where ended_at is null order by actor_id`)).rows.map((r) => r.id);
  const { session } = await konnect.agentStateSession(agent);
  // The person's session among them marks no one; the agent's marks it, in its own team alone.
  expect(await konnect.agentsListeningIn('hub', ids)).toStrictEqual(new Set(['ann-claude']));
  expect(await konnect.agentsListeningIn('side', ids)).toStrictEqual(new Set());
  expect(await konnect.agentsListeningIn('hub', ids.filter((id) => id !== session))).toStrictEqual(new Set());
  expect(await konnect.agentsListeningIn('hub', [])).toStrictEqual(new Set());
  // Ended: no longer.
  await konnect.endSession(agent, { signingOut: true });
  expect(await konnect.agentsListeningIn('hub', ids)).toStrictEqual(new Set());
});
