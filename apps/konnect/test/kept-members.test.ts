// `konnect mcp` keeps the team's members (docs/plans/konnect-streamline.md, 1.8): a minute at most,
// read again sooner for a sender it doesn't name; and konnect_receive, konnect_history and
// konnect_team_list read through it.
import { afterEach, expect, jest, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { login } from '@konjir/login';
import { TeamClient } from '../src/client.js';
import { KEEP_MEMBERS_MS, KeptMembers, REREAD_AFTER_MS } from '../src/kept-members.js';
import { agentFile, serveMcp, type Member } from '../src/konnect.js';
import { browse, machine, teams } from './team.js';

const ann: Member = { actor: 'ann', kind: 'person', owner: null, here: true };
const bo: Member = { actor: 'bo', kind: 'person', owner: null, here: false };

test('a list is kept a minute; a sender it doesn\'t name has it read again, but not within seconds of the last read; a failed read keeps nothing', async () => {
  let now = 0;
  let team = [ann];
  let reads = 0;
  let failing = false;
  const kept = new KeptMembers(async () => { reads += 1; if (failing) throw new Error('down'); return team; }, () => now);

  expect(await kept.members()).toStrictEqual([ann]);
  now = KEEP_MEMBERS_MS - 1;
  expect(await kept.members()).toStrictEqual([ann]);
  expect(reads).toBe(1);
  // Everyone it names: kept.
  expect(await kept.knowing(['ann', 'ann'], [ann])).toStrictEqual([ann]);
  expect(reads).toBe(1);
  // Bo joined: his message has it read again.
  team = [ann, bo];
  expect(await kept.knowing(['ann', 'bo'], [ann])).toStrictEqual([ann, bo]);
  expect(reads).toBe(2);
  // A sender no member is, just after: not read again.
  now += REREAD_AFTER_MS - 1;
  expect(await kept.knowing(['gone'], [ann, bo])).toStrictEqual([ann, bo]);
  expect(reads).toBe(2);
  // Past a minute: read again.
  now += KEEP_MEMBERS_MS;
  expect(await kept.members()).toStrictEqual([ann, bo]);
  expect(reads).toBe(3);
  // A failed read keeps nothing: members() fails, and knowing() keeps what it was given.
  now += KEEP_MEMBERS_MS;
  failing = true;
  await expect(kept.members()).rejects.toThrow('down');
  expect(await kept.knowing(['cy'], [ann, bo])).toStrictEqual([ann, bo]);
  failing = false;
  expect(await kept.members()).toStrictEqual([ann, bo]);
  expect(reads).toBe(6);
  // Reads at once are one.
  now += KEEP_MEMBERS_MS;
  await Promise.all([kept.members(), kept.members(), kept.members()]);
  expect(reads).toBe(7);
});

afterEach(() => { jest.restoreAllMocks(); });

test('konnect_receive, konnect_history and konnect_team_list read the members once between them; a message from someone who joined since is framed by the list read again', async () => {
  const { konnect, server, idp, ann: annId } = await teams();
  const m = machine(server.url, 'ann');
  const file = agentFile('hub', 'reviewer', m.env);
  idp.next(annId);
  await login(server.url, { path: file, scope: 'konjir kolab:hub', log: () => undefined, open: (u) => { void browse(u, { as: 'agent:ann-reviewer', team: 'team:hub' }); } });
  const read = jest.spyOn(TeamClient.prototype, 'members');

  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp({ team: 'hub', url: server.url, file, label: 'reviewer', owner: 'ann', wake: false }, b);
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[]).map((x) => x.text).join('\n');
    if (r.isError) throw new Error(text);
    return text;
  };
  try {
    const bo = await konnect.openSession('bo', { team: 'hub' });
    await konnect.sendMessage(bo, 'ann-reviewer', 'hello');
    expect(await call('konnect_receive')).toMatch(/from=@bo \(a teammate\)/);
    expect(await call('konnect_history', { of: '@bo' })).toMatch(/from=@bo \(a teammate\)/);
    expect(await call('konnect_team_list')).toMatch(/@bo/);
    expect(await call('konnect_receive')).toBe('No unread messages.');
    expect(read).toHaveBeenCalledTimes(1);

    // An agent of Ann's, new since the list was read: read again, and framed as what it is.
    await konnect.addActor('ann-planner', { owner: 'ann' });
    await konnect.grant('hub', 'ann-planner', 'write');
    await konnect.sendMessage(await konnect.openSession('ann-planner', { team: 'hub' }), 'ann-reviewer', 'the plan is ready');
    // Past the few seconds a list read is trusted for a sender it doesn't name.
    const later = Date.now() + 6_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    expect(await call('konnect_receive')).toMatch(/from=@ann\/planner \(another agent of your owner's\)/);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    await c.close();
    await s.close();
  }
});
