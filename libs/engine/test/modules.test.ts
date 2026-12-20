// What the engine gives modules beside it (artifacts, libs/artifacts): who a session is, which
// conversation a name means, what a session may read and send to there, and the installation's
// settings (migration 0073), which a module defines and an admin sets.
import { expect, test } from '@jest/globals';
import { openKonnect } from '@konjir/engine/testing';
import { Settings, SettingError } from '@konjir/engine';

async function hub() {
  const k = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.createTeam('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'write');
  await k.grant('hub', 'cy', 'write');
  await k.grant('hub', 'ann-claude', 'write');
  await k.makeAdmin('cy', { by: 'system' as never });
  const s = { ann: await k.openSession('ann', { team: 'hub' }), bo: await k.openSession('bo', { team: 'hub' }), cy: await k.openSession('cy', { team: 'hub' }), agent: await k.openSession('ann-claude', { team: 'hub' }) };
  return { k, s };
}

test('whoIs says who a session is: its actor, kind and owner, whether it owns the team, whether it is an admin', async () => {
  const { k, s } = await hub();
  expect(await k.whoIs(s.ann)).toStrictEqual({ team: 'hub', actor: 'ann', kind: 'person', owner: null, owns_team: true, admin: false });
  expect(await k.whoIs(s.agent)).toStrictEqual({ team: 'hub', actor: 'ann-claude', kind: 'agent', owner: 'ann', owns_team: false, admin: false });
  expect(await k.whoIs(s.cy)).toMatchObject({ owns_team: false, admin: true });
});

test('a conversation: a channel by name, or a member; who reads and sends there, and how each names it', async () => {
  const { k, s } = await hub();
  const general = await k.conversationTo(s.bo, '#general');
  expect(general).toMatchObject({ channel: 'general' });
  expect(await k.conversationAccess(s.cy, general, 'hub')).toStrictEqual({ read: true, send: true, label: '#general', to: '#general' });
  // Another team's view of it: nothing.
  expect(await k.conversationAccess(s.cy, general, 'other')).toStrictEqual({ read: false, send: false, label: '', to: null });
  await expect(k.conversationTo(s.bo, '#nope')).rejects.toThrow(/team hub has no channel #nope/);
  const dm = await k.conversationTo(s.agent, '@bo');
  expect(dm).toStrictEqual({ dm: ['ann-claude', 'bo'] });
  expect(await k.conversationAccess(s.bo, dm, 'hub')).toStrictEqual({ read: true, send: true, label: '@ann-claude', to: 'ann-claude' });
  // The agent's owner reads it and sends nothing there; anyone else, nothing.
  expect(await k.conversationAccess(s.ann, dm, 'hub')).toStrictEqual({ read: true, send: false, label: '@ann-claude and @bo', to: null });
  expect(await k.conversationAccess(s.cy, dm, 'hub')).toStrictEqual({ read: false, send: false, label: '', to: null });
  await expect(k.conversationTo(s.bo, 'zed')).rejects.toThrow(/zed is not a member of team hub/);
  await expect(k.conversationTo(s.bo, 'bo')).rejects.toThrow(/bo is you/);
  expect(await k.teamLive('hub')).toBe(true);
  expect(await k.teamLive('nope')).toBe(false);
});

test('settings: a module defines a key; unset it has its default; an admin sets it, checked, and null restores the default', async () => {
  const { k } = await hub();
  const settings = new Settings(k.db);
  const size = settings.define({ key: 'demo.size', about: 'A size', default: 5, check: (v) => { if (typeof v !== 'number' || v < 1) throw new Error('a number from 1'); return v; } });
  expect(settings.define({ ...size })).toBe(settings.define(size));
  expect(() => settings.define({ ...size, default: 6 })).toThrow(/defined twice, differently/);
  expect(() => settings.define({ key: 'Bad', about: '', default: 1, check: (v) => v })).toThrow(/dotted lowercase words/);
  expect(await settings.get(size)).toBe(5);
  await expect(settings.set('demo.size', 0)).rejects.toThrow(SettingError);
  await expect(settings.set('demo.nope', 1)).rejects.toThrow(/no setting demo.nope/);
  expect(await settings.set('demo.size', 9)).toStrictEqual({ key: 'demo.size', value: 9, was: 5 });
  // Another server reads it within its cache's time; this one at once.
  const other = new Settings(k.db);
  other.define({ ...size });
  expect(await other.get(size)).toBe(9);
  expect((await settings.list())[0]).toMatchObject({ key: 'demo.size', about: 'A size', value: 9, default: 5 });
  expect((await settings.set('demo.size', null)).value).toBe(5);
  expect((await settings.list())[0]).toMatchObject({ value: 5, set_at: null });
  // The engine's own registry is one per konnect.
  expect(k.settings).toBe(k.settings);
});
