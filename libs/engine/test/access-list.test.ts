// Who holds access to a team, for its Admins (W3.6, API8): each person and agent with what they
// hold and where it comes from (owning the team, owning its organization, the base permission, an
// internal team's members, a direct grant, an outside collaborator's grant, a team's grant, an
// agent capped by its owner), and changing or removing direct grants with no admin of Konjir's.
// The rules: only a person with Admin, checked under the access lock; never the last Admin; Admin
// given only by the team's owners; an agent never above its owner (D30, D56), and capped when its
// owner's grant goes; revoking Read marks links across teams access_lost in the same change (D53);
// sessions that can no longer reach the team end, agents' included; archived teams refuse (D52);
// access from teams and the organization is shown, never changed here.
import { expect, test } from '@jest/globals';
import { openKonnect, rejection, TestKonnect } from '@konjir/engine/testing';

/** Ann owns `anns`; Eli writes its technical layer, Fay administers it, and Eli's agent works there as an engineer. */
async function anns(konnect?: TestKonnect) {
  const k = konnect ?? await openKonnect();
  for (const id of ['ann', 'eli', 'fay']) await k.addActor(id);
  await k.addActor('eli-claude', { owner: 'eli' });
  await k.createTeam('anns', { owner: 'ann' });
  await k.grant('anns', 'eli', 'write', { layers: ['technical'] });
  await k.grant('anns', 'fay', 'admin');
  await k.grant('anns', 'eli-claude', 'write', { layers: ['technical'] });
  const ann = await k.openSession('ann', 'product', { team: 'anns' });
  const fay = await k.openSession('fay', 'product', { team: 'anns' });
  return { konnect: k, ann, fay };
}

test('an admin sees who holds access to a person\'s team and where it comes from; an agent is shown capped by its owner', async () => {
  const { konnect, ann, fay } = await anns();
  const view = await konnect.listAccess(ann);
  expect(view.team).toStrictEqual({ id: 'anns', owner: 'ann', owner_kind: 'user', visibility: 'private', base_permission: null });
  expect(view.teams).toStrictEqual([]);
  expect(view.holders).toStrictEqual([
    { actor: 'ann', kind: 'person', owner: null, access: { level: 'admin', layers: ['functional', 'technical'] },
      sources: [{ kind: 'owner', level: 'admin', layers: ['functional', 'technical'] }], grant: null, outside: false },
    { actor: 'fay', kind: 'person', owner: null, access: { level: 'admin', layers: ['functional', 'technical'] },
      sources: [{ kind: 'grant', level: 'admin', layers: ['functional', 'technical'] }], grant: { level: 'admin', layers: ['functional', 'technical'] }, outside: false },
    { actor: 'eli', kind: 'person', owner: null, access: { level: 'write', layers: ['technical'] },
      sources: [{ kind: 'grant', level: 'write', layers: ['technical'] }], grant: { level: 'write', layers: ['technical'] }, outside: false },
    { actor: 'eli-claude', kind: 'agent', owner: 'eli', access: { level: 'write', layers: ['technical'] },
      sources: [{ kind: 'grant', level: 'write', layers: ['technical'] }], grant: { level: 'write', layers: ['technical'] }, outside: false,
      cap: { level: 'write', layers: ['technical'] }, capped: false },
  ]);
  expect(await konnect.listAccess(fay)).toStrictEqual(view);

  // Eli drops to Read: his agent keeps its grant, but holds only what he lends it, and shows capped.
  await konnect.changeGrant(ann, 'eli', 'read');
  const agent = (await konnect.listAccess(ann)).holders.find((h) => h.actor === 'eli-claude')!;
  expect(agent).toMatchObject({ access: { level: 'read', layers: [] }, grant: { level: 'write', layers: ['technical'] }, cap: { level: 'read', layers: [] }, capped: true });
});

test('in an organization\'s team: its owners, the base permission, an internal team\'s members, nested teams, an outside collaborator and the organization\'s own agent', async () => {
  const konnect = await openKonnect();
  await konnect.addOrganization('acme');
  for (const id of ['olga', 'mia', 'ben', 'otto']) await konnect.addActor(id);
  await konnect.addMember('acme', 'olga', 'owner');
  await konnect.addMember('acme', 'mia');
  await konnect.addMember('acme', 'ben');
  await konnect.createTeam('shop', { owner: 'acme', visibility: 'internal', base: 'triage' });
  await konnect.addOrgTeam('acme', 'eng');
  await konnect.addOrgTeam('acme', 'backend', { parent: 'eng' });
  await konnect.addOrgTeamMember('acme/backend', 'ben');
  await konnect.grant('shop', 'acme/eng', 'write', { layers: ['technical'] });
  await konnect.grant('shop', 'otto', 'read');
  await konnect.addActor('acme-bot', { owner: 'acme' });
  await konnect.grant('shop', 'acme-bot', 'write');
  const olga = await konnect.openSession('olga', 'product', { team: 'shop' });

  const view = await konnect.listAccess(olga);
  expect(view.team).toStrictEqual({ id: 'shop', owner: 'acme', owner_kind: 'organization', visibility: 'internal', base_permission: 'triage' });
  expect(view.teams).toStrictEqual([{ team: 'acme/eng', level: 'write', layers: ['technical'], members: 1 }]);
  const by = Object.fromEntries(view.holders.map((h) => [h.actor, h]));
  expect(view.holders.map((h) => h.actor)).toStrictEqual(['olga', 'ben', 'acme-bot', 'mia', 'otto']);
  expect(by.olga.sources.map((s) => s.kind)).toStrictEqual(['org_owner', 'base', 'internal']);
  expect(by.ben).toMatchObject({ access: { level: 'write', layers: ['technical'] }, grant: null, outside: false });
  expect(by.ben.sources).toStrictEqual([
    { kind: 'base', level: 'triage', layers: [], org: 'acme' },
    { kind: 'internal', level: 'read', layers: [], org: 'acme' },
    { kind: 'team', level: 'write', layers: ['technical'], team: 'acme/eng' },
  ]);
  expect(by.mia).toMatchObject({ access: { level: 'triage', layers: [] }, grant: null });
  expect(by.otto).toMatchObject({ access: { level: 'read', layers: [] }, grant: { level: 'read', layers: [] }, outside: true, sources: [{ kind: 'grant', level: 'read', layers: [] }] });
  expect(by['acme-bot']).toMatchObject({ kind: 'agent', owner: 'acme', access: { level: 'write', layers: ['functional', 'technical'] }, cap: { level: 'admin', layers: ['functional', 'technical'] }, capped: false });


  // Access from a team, the base permission or owning the organization isn't changed here; and
  // someone unknown is refused exactly as someone known with no grant here, so nobody learns who signed up.
  const none = (who: string) => `TenancyError: ${who} holds no direct grant in team shop; access from owning it, its organization, the base permission or an org team is changed where those are kept`;
  expect(await rejection(konnect.removeGrant(olga, 'ben'))).toBe(none('ben'));
  expect(await rejection(konnect.changeGrant(olga, 'mia', 'write'))).toBe(none('mia'));
  expect(await rejection(konnect.removeGrant(olga, 'nobody'))).toBe(none('nobody'));
  expect(await rejection(konnect.changeGrant(olga, 'nobody', 'read'))).toBe(none('nobody'));
  expect(await rejection(konnect.removeGrant(olga, 'acme/eng'))).toMatch(/an org team's access is its grant to the team, kept with the organization's org teams, not changed here/);
  expect((await konnect.listAccess(olga)).holders).toStrictEqual(view.holders);
});

test('only a person with Admin lists or changes access: Maintain, Write and agents are refused', async () => {
  const { konnect, ann } = await anns();
  const eli = await konnect.openSession('eli', 'engineer', { team: 'anns' });
  const agent = await konnect.openSession('eli-claude', 'engineer', { team: 'anns' });
  expect(await rejection(konnect.listAccess(eli))).toMatch(/AccessError: who holds access to team anns is for those with Admin there; you hold Write on the technical layer/);
  expect(await rejection(konnect.removeGrant(eli, 'fay'))).toMatch(/for those with Admin there/);
  expect(await rejection(konnect.listAccess(agent))).toMatch(/eli-claude is an agent: only a person manages who holds access to a team/);
  await konnect.changeGrant(ann, 'eli', 'maintain');
  expect(await rejection(konnect.changeGrant(eli, 'eli', 'admin'))).toMatch(/for those with Admin there; you hold Maintain/);
});

test('an admin changes a person\'s direct grant; Admin is given, and a granted Admin lowered, only by the team\'s owners', async () => {
  const { konnect, ann, fay } = await anns();
  expect(await konnect.changeGrant(fay, 'eli', 'write', { layers: ['functional', 'technical'] })).toStrictEqual({ ended: 0 });
  expect(await konnect.access('eli', 'anns')).toStrictEqual({ level: 'write', layers: ['functional', 'technical'] });
  await konnect.changeGrant(fay, 'eli', 'maintain');
  expect(await konnect.access('eli', 'anns')).toStrictEqual({ level: 'maintain', layers: ['functional', 'technical'] });
  expect(await rejection(konnect.changeGrant(fay, 'eli', 'read', { layers: ['functional'] }))).toMatch(/only a Write grant names its layers/);
  expect(await rejection(konnect.changeGrant(fay, 'eli', 'write', { layers: [] }))).toMatch(/names the layers it covers/);
  expect(await rejection(konnect.changeGrant(fay, 'eli', 'owner' as never))).toMatch(/a level is one of read, triage, write, maintain, admin/);
  // Fay holds Admin by a grant, not by owning anns: she can't give Admin. Ann owns it, and can.
  expect(await rejection(konnect.changeGrant(fay, 'eli', 'admin'))).toMatch(/AccessError: Admin in team anns is given by its owners/);
  await konnect.changeGrant(ann, 'eli', 'admin');
  expect((await konnect.access('eli', 'anns')).level).toBe('admin');
  // Eli now holds Admin the owners gave: Fay can neither lower nor remove it, since she couldn't restore it. Ann can.
  expect(await rejection(konnect.changeGrant(fay, 'eli', 'write'))).toMatch(/AccessError: eli holds Admin in team anns by a grant its owners gave: only they lower or remove it/);
  expect(await rejection(konnect.removeGrant(fay, 'eli'))).toMatch(/only they lower or remove it/);
  expect((await konnect.access('eli', 'anns')).level).toBe('admin');
  await konnect.changeGrant(ann, 'eli', 'write', { layers: ['technical'] });
  expect(await konnect.access('eli', 'anns')).toStrictEqual({ level: 'write', layers: ['technical'] });
  // Anyone may step down from their own Admin, while someone else holds it.
  await konnect.changeGrant(fay, 'fay', 'maintain');
  expect((await konnect.access('fay', 'anns')).level).toBe('maintain');
});

test('an agent\'s grant is only lowered or removed here: raising one is its owner\'s, at most Write, even for the team\'s owner (D56)', async () => {
  const { konnect, ann, fay } = await anns();
  for (const [agent, owner] of [['fay-claude', 'fay'], ['ann-claude', 'ann']]) {
    await konnect.addActor(agent, { owner });
    await konnect.grant('anns', agent, 'read');
  }
  await konnect.changeGrant(ann, 'eli-claude', 'read');
  const refused = /AccessError: an agent's grant is only lowered or removed here: raising (\S+)'s is for its owner, who lends their own agents up to their access, at most Write \(D56\)/;
  // Fay, an Admin by grant, raising her own agent to Maintain.
  expect(await rejection(konnect.changeGrant(fay, 'fay-claude', 'maintain'))).toMatch(refused);
  // Ann, the team's owner, raising hers to Admin.
  expect(await rejection(konnect.changeGrant(ann, 'ann-claude', 'admin'))).toMatch(refused);
  // Fay raising Eli's agent, without Eli.
  expect(await rejection(konnect.changeGrant(fay, 'eli-claude', 'write', { layers: ['technical'] }))).toMatch(refused);
  for (const agent of ['fay-claude', 'ann-claude', 'eli-claude']) expect(await konnect.access(agent, 'anns')).toStrictEqual({ level: 'read', layers: [] });

  // Lowering is allowed: a level down, or a layer fewer at Write; and so is removing.
  await konnect.grant('anns', 'ann-claude', 'write');
  expect(await konnect.changeGrant(fay, 'ann-claude', 'write', { layers: ['functional'] })).toStrictEqual({ ended: 0 });
  expect(await rejection(konnect.changeGrant(fay, 'ann-claude', 'write', { layers: ['technical'] }))).toMatch(refused);
  await konnect.changeGrant(fay, 'ann-claude', 'triage');
  expect(await konnect.access('ann-claude', 'anns')).toStrictEqual({ level: 'triage', layers: [] });
  expect(await konnect.removeGrant(fay, 'ann-claude')).toStrictEqual({ ended: 0 });
});

test('after an Admin lowers an agent, its owner raises it again within their own agents\' rules; a capped agent lowers to any level under its grant', async () => {
  const { konnect, ann, fay } = await anns();
  const lendAgain = (person: string, agent: string) =>
    (konnect as unknown as { grantOwnAgent(p: string, a: string, k: string): Promise<void> }).grantOwnAgent(person, agent, 'anns');
  // Fay lowers Eli's agent to Read; Eli lends it his access again, as signing it in does: Write on the technical layer.
  await konnect.changeGrant(fay, 'eli-claude', 'read');
  await lendAgain('eli', 'eli-claude');
  expect(await konnect.access('eli-claude', 'anns')).toStrictEqual({ level: 'write', layers: ['technical'] });
  // At most Write, and never above its owner: Ann's agent is lent Write, not Admin.
  await konnect.addActor('ann-claude', { owner: 'ann' });
  await lendAgain('ann', 'ann-claude');
  expect(await konnect.access('ann-claude', 'anns')).toStrictEqual({ level: 'write', layers: ['functional', 'technical'] });
  // A grant above those rules, from Konjir's admin, stands: lending never lowers it.
  await konnect.grant('anns', 'ann-claude', 'admin');
  await lendAgain('ann', 'ann-claude');
  expect((await konnect.access('ann-claude', 'anns')).level).toBe('admin');
  // Only the team's owners lower an agent's Admin here, and the refusal says where it came from.
  expect(await rejection(konnect.changeGrant(fay, 'ann-claude', 'maintain')))
    .toMatch(/AccessError: ann-claude, an agent, holds Admin in team anns by a grant from Konjir's admin or the team's owners: only the team's owners lower or remove it here/);
  await konnect.changeGrant(ann, 'ann-claude', 'maintain');

  // Eli drops to Read: his agent, stored at Write, is capped at Read, and may be lowered to Triage, between the two.
  await konnect.changeGrant(ann, 'eli', 'read');
  expect(await konnect.changeGrant(fay, 'eli-claude', 'triage')).toStrictEqual({ ended: 0 });
  expect((await konnect.db.query(`select level from team_grant where team_id = 'anns' and agent_id = 'eli-claude'`)).rows).toStrictEqual([{ level: 'triage' }]);
  expect(await konnect.access('eli-claude', 'anns')).toStrictEqual({ level: 'read', layers: [] });
});

test('an archived person\'s or agent\'s grant isn\'t changed, only removed (D52)', async () => {
  const { konnect, ann } = await anns();
  await konnect.archive({ actor: 'eli' });
  expect(await rejection(konnect.changeGrant(ann, 'eli', 'maintain'))).toMatch(/TenancyError: eli is archived, so its grant isn't changed; remove it, or unarchive eli first/);
  expect(await rejection(konnect.changeGrant(ann, 'eli-claude', 'read'))).toMatch(/eli-claude is archived/);
  expect((await konnect.db.query(`select level from team_grant where team_id = 'anns' and user_id = 'eli'`)).rows).toStrictEqual([{ level: 'write' }]);
  expect(await konnect.removeGrant(ann, 'eli')).toStrictEqual({ ended: 0 });
  expect((await konnect.db.query(`select 1 from team_grant where team_id = 'anns' and user_id = 'eli'`)).rows).toHaveLength(0);
});

test('the caller\'s session is checked again under the lock: one that ended after the first check changes nothing', async () => {
  const { konnect, ann } = await anns();
  // Ann's session ends between the first check and the lock (a sign-out, a switch, a revoked token).
  const k = konnect as unknown as { requireLiveTeam(...a: unknown[]): Promise<unknown> };
  const live = k.requireLiveTeam.bind(konnect);
  k.requireLiveTeam = async (...a: unknown[]) => { await konnect.endSession(ann); return live(...a); };
  expect(await rejection(konnect.removeGrant(ann, 'eli'))).toMatch(/RoleError: no open session for that token/);
  k.requireLiveTeam = live;
  expect((await konnect.access('eli', 'anns')).level).toBe('write');
});

test('an admin can\'t remove or lower the last Admin; one may step down while someone else holds Admin', async () => {
  const konnect = await openKonnect();
  await konnect.addOrganization('acme');
  for (const id of ['olga', 'fay', 'gus']) await konnect.addActor(id);
  await konnect.createTeam('shop', { owner: 'acme' });
  // No owner of acme: Admin in shop comes only from grants.
  await konnect.grant('shop', 'fay', 'admin');
  await konnect.grant('shop', 'gus', 'admin');
  const fay = await konnect.openSession('fay', 'product', { team: 'shop' });
  const gus = await konnect.openSession('gus', 'product', { team: 'shop' });
  // Gus steps down to Write: his session narrows and stays open.
  expect(await konnect.changeGrant(gus, 'gus', 'write')).toStrictEqual({ ended: 0 });
  expect(await konnect.sessionOpen(gus)).toBe(true);
  expect((await konnect.sessionInfo(gus)).access.level).toBe('write');
  // Now Fay is the last Admin: neither lowering nor removing her own grant is allowed.
  expect(await rejection(konnect.changeGrant(fay, 'fay', 'maintain'))).toMatch(/AccessError: that would leave team shop with nobody holding Admin: give someone else Admin first/);
  expect(await rejection(konnect.removeGrant(fay, 'fay'))).toMatch(/nobody holding Admin/);
  expect((await konnect.access('fay', 'shop')).level).toBe('admin');
  // An agent with Admin doesn't count: only a person administers a team's access.
  await konnect.addActor('acme-bot', { owner: 'acme' });
  await konnect.grant('shop', 'acme-bot', 'admin');
  expect(await rejection(konnect.removeGrant(fay, 'fay'))).toMatch(/nobody holding Admin/);
  // With an owner of acme, who is Admin in all of its teams, Fay may step down, and her session then narrows.
  await konnect.addMember('acme', 'olga', 'owner');
  await konnect.changeGrant(fay, 'fay', 'read');
  expect((await konnect.sessionInfo(fay)).access.level).toBe('read');
  expect(await rejection(konnect.listAccess(fay))).toMatch(/you hold Read/);

  // In a person's team its owner is always Admin, so a granted Admin may go.
  const { konnect: k2, ann: ann2, fay: fay2 } = await anns();
  expect(await k2.removeGrant(ann2, 'fay')).toStrictEqual({ ended: 1 });
  expect(await k2.sessionOpen(fay2)).toBe(false);
});

test('removing a person\'s grant caps their agents and ends the sessions that can no longer reach the team, agents\' included', async () => {
  const { konnect, ann } = await anns();
  const eli = await konnect.openSession('eli', 'engineer', { team: 'anns' });
  const agent = await konnect.openSession('eli-claude', 'engineer', { team: 'anns' });
  const ended: string[] = [];
  konnect.onEvent((e) => { if ('session' in e && e.session === 'ended') ended.push(e.id); });
  expect(await konnect.removeGrant(ann, 'eli')).toStrictEqual({ ended: 2 });
  expect(await konnect.sessionOpen(eli)).toBe(false);
  expect(await konnect.sessionOpen(agent)).toBe(false);
  expect(ended).toHaveLength(2);
  // The agent's own grant stays, but gives nothing while its owner holds nothing; it is listed, to be
  // removed, without naming its owner, who holds nothing here now.
  expect(await konnect.access('eli-claude', 'anns')).toStrictEqual({ level: null, layers: [] });
  expect(await rejection(konnect.openSession('eli-claude', 'engineer', { team: 'anns' }))).toMatch(/no access|can't reach|holds nothing|no team/i);
  const view = await konnect.listAccess(ann);
  expect(view.holders.map((h) => h.actor)).toStrictEqual(['ann', 'fay', 'eli-claude']);
  expect(view.holders[2]).toMatchObject({ owner: null, access: { level: null, layers: [] }, cap: { level: null, layers: [] }, capped: true });
  expect(await konnect.removeGrant(ann, 'eli-claude')).toStrictEqual({ ended: 0 });
  expect((await konnect.listAccess(ann)).holders.map((h) => h.actor)).toStrictEqual(['ann', 'fay']);

  // Gone is gone: there is no grant left to remove.
  expect(await rejection(konnect.removeGrant(ann, 'eli'))).toMatch(/eli holds no direct grant/);
});

test('an archived team refuses every change, and its admins\' sessions are gone with it (D52)', async () => {
  const { konnect, ann } = await anns();
  await konnect.archive({ team: 'anns' });
  expect(await rejection(konnect.removeGrant(ann, 'eli'))).toMatch(/ended|no open session|archived/);
  expect(await rejection(konnect.listAccess(ann))).toMatch(/ended|no open session|archived/);
  expect((await konnect.db.query(`select user_id from team_grant where team_id = 'anns' and user_id = 'eli'`)).rows).toHaveLength(1);
  await konnect.unarchive({ team: 'anns' });
  const again = await konnect.openSession('ann', 'product', { team: 'anns' });
  expect(await konnect.removeGrant(again, 'eli')).toStrictEqual({ ended: 0 });
});

test('at once: an owner removing an Admin while that Admin changes a grant, and two Admins stepping down; the lock serializes them, and one Admin always remains', async () => {
  const konnect = await openKonnect();
  await konnect.addOrganization('acme');
  for (const id of ['olga', 'fay', 'gus', 'eli']) await konnect.addActor(id);
  await konnect.createTeam('shop', { owner: 'acme' });
  for (let round = 0; round < 3; round++) {
    // Olga, an owner of acme, removes Fay while Fay lowers Eli: Fay's change counts only if it ran first.
    await konnect.addMember('acme', 'olga', 'owner');
    await konnect.grant('shop', 'fay', 'admin');
    await konnect.grant('shop', 'eli', 'write');
    const olga = await konnect.openSession('olga', 'product', { team: 'shop' });
    const fay = await konnect.openSession('fay', 'product', { team: 'shop' });
    const [removed, lowered] = await Promise.allSettled([konnect.removeGrant(olga, 'fay'), konnect.changeGrant(fay, 'eli', 'read')]);
    expect(removed.status).toBe('fulfilled');
    expect((await konnect.access('fay', 'shop')).level).toBeNull();
    const eliLevel = (await konnect.access('eli', 'shop')).level;
    if (lowered.status === 'fulfilled') expect(eliLevel).toBe('read');
    else {
      expect(String(lowered.reason)).toMatch(/ended|needs Admin there|no open session|can no longer reach/);
      expect(eliLevel).toBe('write');
    }
    await konnect.endSession({ actor: 'olga' }).catch(() => undefined);
    await konnect.removeMember('acme', 'olga');

    // Fay and Gus step down at once, with no owner of acme: the second finds itself the last Admin.
    await konnect.grant('shop', 'fay', 'admin');
    await konnect.grant('shop', 'gus', 'admin');
    const f2 = await konnect.openSession('fay', 'product', { team: 'shop' });
    const g2 = await konnect.openSession('gus', 'product', { team: 'shop' });
    const stepped = await Promise.allSettled([konnect.changeGrant(f2, 'fay', 'write'), konnect.changeGrant(g2, 'gus', 'write')]);
    expect(stepped.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(String((stepped.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/nobody holding Admin/);
    expect((await Promise.all(['fay', 'gus'].map(async (a) => (await konnect.access(a, 'shop')).level))).sort()).toStrictEqual(['admin', 'write']);
    for (const a of ['fay', 'gus']) await konnect.endSession({ actor: a }).catch(() => undefined);
    await konnect.revoke('shop', 'gus');
  }
});

test('a grant removed while its grantee opens a session: the session never outlives the grant', async () => {
  const konnect = await openKonnect();
  const { ann } = await anns(konnect);
  for (let round = 0; round < 5; round++) {
    await konnect.grant('anns', 'eli', 'write', { layers: ['technical'] });
    const [removed, opened] = await Promise.allSettled([konnect.removeGrant(ann, 'eli'), konnect.openSession('eli', 'engineer', { team: 'anns' })]);
    expect(removed.status).toBe('fulfilled');
    if (opened.status === 'fulfilled') expect(await konnect.sessionOpen(opened.value)).toBe(false);
  }
});
