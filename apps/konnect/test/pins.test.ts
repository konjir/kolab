// konnect pins, pin and unpin, against a server started here; and the agent's pin tools, with
// konnect_receive saying once, per change, that a conversation's pins changed.
import { afterEach, expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { USAGE, serveMcp } from '../src/konnect.js';
import { browse, exitOf, fails, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

test('konnect pins, pin and unpin: pinned with a label or none, listed newest first, changed, unpinned; refusals; no end date', async () => {
  const { server, konnect, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');
  const ann_ = await konnect.openSession('ann', { team: 'hub' });
  const runbook = (await konnect.sendChannelMessage(ann_, 'general', 'ok here is the thing:\ndeploy with make ship')).id;
  const freeze = (await konnect.sendChannelMessage(ann_, 'general', 'freeze until Friday')).id;

  expect(await ann.run(['pins', '#general'])).toBe('Nothing is pinned in #general.');
  expect(await bo.run(['pin', runbook, '--label', 'Deploy runbook'])).toBe(`Pinned message ${runbook} in #general as "Deploy runbook".`);
  expect(await ann.run(['pin', freeze.toLowerCase()])).toBe(`Pinned message ${freeze} in #general.`);
  const listed = await bo.run(['pins', '#general']);
  expect(listed.split('\n')[0]).toMatch(/^#general: 2 pins$/);
  expect(listed).toContain(`📌 Deploy runbook  (pinned by @bo `);
  expect(listed).toContain(`  message ${runbook} from @ann `);
  expect(listed).toContain('    deploy with make ship');
  // Pinned already: with a label, its label changes; without, it is refused.
  expect(await ann.run(['pin', runbook, '--label', 'How we deploy'])).toBe(`Changed the pin of message ${runbook} in #general as "How we deploy".`);
  expect(await fails(ann.run(['pin', runbook]))).toMatch(/is pinned already in #general/);
  const json = JSON.parse(await bo.run(['pins', '#general', '--json'])) as { pins: { message_id: string; label: string | null }[] };
  expect(json.pins.find((p) => p.message_id === runbook)!.label).toBe('How we deploy');
  expect(await ann.run(['unpin', runbook])).toBe(`Unpinned message ${runbook} in #general.`);
  expect(await exitOf(ann.run(['unpin', runbook]))).toBe(4);

  // What is wrong on the command line is said before anything is asked.
  expect(await fails(ann.run(['pin']))).toBe('konnect pin <message-id>: name the message, by the id konnect history shows');
  expect(await fails(ann.run(['pin', 'hello']))).toBe('hello isn\'t a message\'s id: konnect history shows each message\'s');
  expect(await fails(ann.run(['pins']))).toBe('konnect pins \'#channel\'|@member: name one conversation');
  expect(await fails(ann.run(['unpin', runbook, '--label', 'x']))).toBe('konnect unpin takes no --label: only konnect pin does');
  // A pin has no end date: --until is no option, and neither the help nor the completions offer it.
  expect(await fails(ann.run(['pin', freeze, '--until', '1d']))).toMatch(/--until/);
  expect(listed).not.toMatch(/UTC\), until|, until /);
  expect(USAGE).toMatch(/konnect pin <message-id> {2,}pin a message/);
  expect(USAGE).not.toContain('--until');
  expect((await ann.run(['_complete', '--', 'pin', runbook, '-'])).split('\n')).toContain('--label');
  expect((await ann.run(['_complete', '--', 'pin', runbook, '-'])).split('\n')).not.toContain('--until');
});

test('the agent\'s pin tools: it pins and unpins, reads a conversation\'s pins framed, and konnect_receive says once per change that they changed', async () => {
  const { server, konnect, idp, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');
  await ann.run(['agent', 'add', 'helper'], { open: (u) => { idp.next(annId); void browse(u, pressing('decision=allow')); }, self: () => ({ command: 'node', args: ['k.mjs'] }) });

  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp({ team: 'hub', url: server.url, file: `${ann.env.KONNECT_CONFIG_DIR}/agents/hub/helper.json`, label: 'helper', wake: false }, b);
  const c = new Client({ name: 'harness-stand-in', version: '0' });
  await c.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await c.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0].text, data: r.structuredContent as Record<string, any>, error: !!r.isError };
  };
  const PINS_LINE = /📌/;
  const boS = await konnect.openSession('bo', { team: 'hub' });
  const inGeneral = async (words: string) => (await konnect.sendChannelMessage(boS, 'general', words)).id;
  try {
    // #general wakes nobody here: the agent reads it by name.
    const said = await inGeneral('main is red since 14:02');
    // The first time it reads #general's messages, it has no pins: nothing is said.
    expect((await call('konnect_receive', { from: '#general' })).text).not.toMatch(PINS_LINE);

    const pinned = await call('konnect_pin', { message: said, label: 'main is red' });
    expect(pinned.text).toBe(`Pinned message ${said} in #general as "main is red".`);
    expect(pinned.data.pin).toMatchObject({ message_id: said, pinned_by: 'ann-helper', label: 'main is red' });
    // Its own pin changed them: the next messages from #general say so, once.
    await inGeneral('looking into it');
    const first = await call('konnect_receive', { from: '#general' });
    expect(first.text).toContain('📌 #general\'s pins changed: read them with konnect_pins');
    expect(first.data.pins_changed).toStrictEqual(['#general']);
    await inGeneral('still red');
    expect((await call('konnect_receive', { from: '#general' })).text).not.toMatch(PINS_LINE);

    // konnect_pins: each pinned message framed as a received one is, with its label and who pinned it.
    const pins = await call('konnect_pins', { to: '#general' });
    expect(pins.text.split('\n')[0]).toBe('#general: 1 pin, newest first');
    expect(pins.text).toMatch(/📌 "main is red", pinned by @ann\/helper \S+ \S+ UTC\n----- message id=\S+ from=@bo \(a teammate\) at=\S+ -----\nmain is red since 14:02\n----- end id=\S+ -----/);

    // Someone else changes them: told once more.
    const other = await inGeneral('deploy runbook: make ship');
    await bo.run(['pin', other, '--label', 'Runbook']);
    expect((await call('konnect_receive', { from: '#general' })).text).toContain('📌 #general\'s pins changed');
    // Read with konnect_pins, then changed again: still once per change.
    await call('konnect_pins', { to: '#general' });
    await bo.run(['unpin', other]);
    await inGeneral('green again');
    expect((await call('konnect_receive', { from: '#general' })).text).toContain('📌 #general\'s pins changed');

    // A direct conversation with pins the agent hasn't read: said as it has pins.
    const dm = (await konnect.sendMessage(boS, 'ann-helper', 'the build log is in #ops')).id;
    await bo.run(['pin', dm, '--label', 'Build log']);
    const direct = await call('konnect_receive');
    expect(direct.text).toContain('📌 Your conversation with @bo has pins: read them with konnect_pins to=@bo');

    expect((await call('konnect_unpin', { message: said })).text).toBe(`Unpinned message ${said} in #general.`);
    expect(await call('konnect_unpin', { message: said })).toMatchObject({ error: true, text: expect.stringMatching(/isn't pinned in a conversation you can read\. konnect_pins lists/) });
    expect(await call('konnect_pin', { message: dm })).toMatchObject({ error: true, text: expect.stringMatching(/is pinned already in @bo.*konnect_pin with label changes/) });
    // Pinning it again with a label changes it.
    expect((await call('konnect_pin', { message: dm, label: 'Logs' })).text).toBe(`Changed the pin of message ${dm} in @bo as "Logs".`);
    expect((await konnect.db.query(`select count(*)::int as n from pin`)).rows).toStrictEqual([{ n: 1 }]);
  } finally { await c.close(); await s.close(); }
});
