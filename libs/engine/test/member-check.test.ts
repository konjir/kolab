// A member's check reads one row (docs/plans/konnect-streamline.md, 1.3): a read (requireMember)
// refuses whom a send (channelMembers, which reads every member) refuses, in the same words, and lets
// through whom it lets through; and readersAmong asks once for every agent and owner it is given.
import { expect, test } from '@jest/globals';
import { openKonnect, rejection, statements } from '@konjir/engine/testing';

/** What a read (requireMember) and a send (channelMembers) each come to for `token`: 'ok', or the refusal. */
async function both(konnect: Awaited<ReturnType<typeof openKonnect>>, token: string) {
  const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e: Error) => `${e.name}: ${e.message}`);
  return { read: await outcome(konnect.channelMessagesPage(token, 'general')), send: await outcome(konnect.sendChannelMessage(token, 'general', 'hi')) };
}

test('requireMember refuses whom channelMembers refused, in the same words: a reader of a public team, an agent whose owner left; and lets through a member by a grant and by an organization\'s team', async () => {
  const konnect = await openKonnect();
  await konnect.addOrganization('acme');
  for (const id of ['olga', 'ben', 'sam', 'dan']) await konnect.addActor(id);
  await konnect.addMember('acme', 'olga', 'owner');
  await konnect.addMember('acme', 'ben');
  await konnect.createTeam('shop', { owner: 'acme', visibility: 'public' });
  await konnect.addOrgTeam('acme', 'eng');
  await konnect.addOrgTeamMember('acme/eng', 'ben');
  await konnect.grant('shop', 'acme/eng', 'write');
  await konnect.grant('shop', 'dan', 'write');
  for (const a of ['dan-kj', 'dan-ci']) {
    await konnect.addActor(a, { owner: 'dan' });
    await konnect.grant('shop', a, 'write');
  }

  // By a grant, and by an organization's team: both let through.
  expect(await both(konnect, await konnect.openSession('dan', { team: 'shop' }))).toStrictEqual({ read: 'ok', send: 'ok' });
  expect(await both(konnect, await konnect.openSession('ben', { team: 'shop' }))).toStrictEqual({ read: 'ok', send: 'ok' });
  // A reader of a public team: refused alike.
  const sam = await both(konnect, await konnect.openSession('sam', { team: 'shop' }));
  expect(sam.read).toMatch(/AccessError: sam is not a member of kolab shop/);
  expect(sam.read).toBe(sam.send);
  // Agents whose owner left: refused alike, one read and one sent.
  const agentRead = await konnect.openSession('dan-kj', { team: 'shop' });
  const agentSend = await konnect.openSession('dan-ci', { team: 'shop' });
  await konnect.revoke('shop', 'dan');
  const read = await both(konnect, agentRead);
  const send = await both(konnect, agentSend);
  expect(read.read).not.toBe('ok');
  expect(read.read.replace('dan-kj', 'dan-ci')).toBe(send.send);
  // With its access back, through a grant to its owner, it's a member again, to each.
  await konnect.grant('shop', 'dan', 'write');
  const again = await both(konnect, await konnect.openSession('dan-kj', { team: 'shop' }));
  expect(again).toStrictEqual({ read: 'ok', send: 'ok' });
});

test('readersAmong asks once, however many agents and owners it is given', async () => {
  const konnect = await openKonnect();
  for (const id of ['ann', 'bo', 'cy', 'di']) await konnect.addActor(id);
  await konnect.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'di']) await konnect.grant('hub', id, 'write');
  const ann = await konnect.openSession('ann', { team: 'hub' });
  const send = async (owner: string) => {
    await konnect.addActor(`${owner}-kj`, { owner });
    await konnect.grant('hub', `${owner}-kj`, 'write');
    await konnect.sendMessage(await konnect.openSession(`${owner}-kj`, { team: 'hub' }), 'ann', `from ${owner}'s agent`);
  };
  // The messages to ann, from one agent, then from three, of three owners: their readers in one query either way.
  await send('bo');
  const one = await statements(() => konnect.messagesPage(ann));
  await send('cy');
  await send('di');
  const page = await konnect.messagesPage(ann);
  expect(page.items.map((m) => [m.from, m.readable_by])).toStrictEqual([['di-kj', ['di']], ['cy-kj', ['cy']], ['bo-kj', ['bo']]]);
  expect(await statements(() => konnect.messagesPage(ann))).toBe(one);
});
