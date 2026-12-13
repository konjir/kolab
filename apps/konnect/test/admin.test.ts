// konnect admin: the service's admin verbs, for Konjir's admins and the break-glass token. With
// KONNECT_ADMIN_TOKEN it needs no login; as a person it signs in as them, and only an admin's
// own sign-in may call the verbs.
import { expect, test } from '@jest/globals';
import { adminArgs, adminTool } from '../src/cmd-admin.js';
import { exitOf, fails, machine, teams } from './team.js';

test('a verb as typed is its tool, and key=value words its arguments, JSON where they parse', () => {
  expect(adminTool('list_admins')).toBe('konjir_admin_list_admins');
  expect(adminTool('list-admins')).toBe('konjir_admin_list_admins');
  expect(adminTool('konjir_admin_outbox')).toBe('konjir_admin_outbox');
  expect(() => adminTool('rm -rf')).toThrow(/isn't a verb/);
  expect(adminArgs(['state=dead', 'limit=5', 'on=true', 'name=ann'])).toStrictEqual({ state: 'dead', limit: 5, on: true, name: 'ann' });
  expect(() => adminArgs(['oops'])).toThrow(/expected key=value/);
});

test('konnect admin lists and calls the verbs with the break-glass token, and refuses a person who isn\'t an admin', async () => {
  const { server, signIn, ann } = await teams();
  const ops = machine(server.url, 'ops');
  const token = { ...ops.env, KONNECT_ADMIN_TOKEN: 'konnect-admin' };
  const run = (argv: string[], env = token) => ops.run(argv, { env });

  const listed = await run(['admin']);
  expect(listed).toMatch(/^list_admins\n/m);
  expect(listed).toMatch(/^outbox \[/m);
  const admins = JSON.parse(await run(['admin', 'list_admins'])) as { break_glass?: unknown };
  expect(admins).toHaveProperty('break_glass');
  expect(JSON.parse(await run(['admin', 'make_admin', 'actor=ann']))).toBeTruthy();
  expect(await run(['admin', 'list_admins'])).toContain('ann');

  // A wrong token is refused, said plainly.
  expect(await exitOf(run(['admin', 'list_admins'], { ...ops.env, KONNECT_ADMIN_TOKEN: 'wrong' }))).not.toBe(0);

  // A person who isn't an admin: the verbs aren't theirs.
  const bo = machine(server.url, 'bo');
  await signIn(bo, { subject: '42', login: 'bo' }, 'hub');
  expect(await fails(bo.run(['admin', 'list_admins']))).toMatch(/admin verb|no admin verb/);
  // Ann, now an admin, calls them from her own sign-in.
  const a = machine(server.url, 'ann');
  await signIn(a, ann, 'hub');
  expect(await a.run(['admin', 'list_admins'])).toContain('ann');
});
