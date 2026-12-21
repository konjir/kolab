// konnect's channels end to end, against a server started here (test/team.ts): two people in a
// channel, a mention resolved from the words, each person's own place, `konnect receive` of
// everything, `konnect channel list|create|follow|unfollow`, and the last line that says what else
// waits. Then `konnect mcp`: an MCP client drives its tools as an agent, and its instructions
// are the agent's system prompt.
import { expect, test } from '@jest/globals';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { login } from '@konjir/login';
import { agentFile, main, mentionsIn, serveMcp, systemPrompt, unreadLine, type McpOptions, type Member } from '../src/konnect.js';
import { browse, exitOf, fails, machine, teams } from './team.js';

const MEMBERS: Member[] = [
  { actor: 'ann', kind: 'person', owner: null, here: true },
  { actor: 'bo', kind: 'person', owner: null, here: false },
  { actor: 'ann-reviewer', kind: 'agent', owner: 'ann', label: 'reviewer', here: false },
];

test('mentions come from the words: @name and @owner/label that name a member, each once; anything else stays plain words', () => {
  const only = (text: string) => mentionsIn(text, MEMBERS).mentions;
  expect(only('@bo and @ann/reviewer, please. cc @bo.')).toStrictEqual(['bo', 'ann-reviewer']);
  expect(only('mail ann@example.com, tell @everyone, ask @sam and @ann/nobody')).toStrictEqual([]);
  expect(only('(@ann) said hi')).toStrictEqual(['ann']);
  expect(only('@ann-reviewer')).toStrictEqual(['ann-reviewer']);
  // Whatever the case.
  expect(only('@Ann and @BO and @Ann/Reviewer')).toStrictEqual(['ann', 'bo', 'ann-reviewer']);
  // @owner/label mentions that agent or no one: never the owner in its place.
  expect(only('@ann/nobody @ann/Reviewer2 @ann/')).toStrictEqual(['ann']);
  expect(only('@ann/nobody')).toStrictEqual([]);
  // Past 20, the rest are counted as plain words.
  const many: Member[] = Array.from({ length: 25 }, (_, i) => ({ actor: `p${i}`, kind: 'person', owner: null, here: false }));
  expect(mentionsIn(many.map((m) => `@${m.actor}`).join(' '), many)).toStrictEqual({ mentions: many.slice(0, 20).map((m) => m.actor), beyond: 5 });
  // The group aliases are konnect's to read, never a member's name, even a member so named.
  expect(mentionsIn('@agents @Humans @mine @theirs and @bo', [...MEMBERS,
    ...['humans', 'mine', 'theirs'].map((actor): Member => ({ actor, kind: 'person', owner: null, here: false }))])).toStrictEqual({ mentions: ['bo'], beyond: 0 });
});

test('the unread line: each followed channel with unread, each other channel that mentions you, then direct messages; nothing when nothing is', () => {
  expect(unreadLine({ direct: 0, channels: [] })).toBe('');
  expect(unreadLine({ direct: 1, channels: [
    { channel: 'deploys', following: true, unread: 2, unread_more: false, mentions: 0, mentions_more: false },
    { channel: 'ops', following: false, unread: 40, unread_more: true, mentions: 1, mentions_more: false },
    { channel: 'quiet', following: false, unread: 3, unread_more: false, mentions: 0, mentions_more: false },
  ] })).toBe('2 unread in #deploys, 1 mentioning you in #ops, 1 direct message');
  expect(unreadLine({ direct: 1000, directMore: true, channels: [{ channel: 'x', following: true, unread: 1000, unread_more: true, mentions: 0, mentions_more: false }] }))
    .toBe('1000+ unread in #x, 1000+ direct messages');
});

test('two people in a channel: created, followed, sent with a mention, each receiving from their own place; receive with nothing receives it all; the last line says what else waits', async () => {
  const { konnect, server, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');

  // Every team has general, which everyone follows.
  expect(await bo.run(['channel', 'list'])).toBe('#general  following');
  expect(await ann.run(['channel', 'create', '#deploys'])).toBe('Created #deploys. You follow it, and everyone in the team can read it and send to it.');
  expect(await fails(ann.run(['channel', 'create', 'Deploys!']))).toBe('Deploys! isn\'t a channel\'s name: 1 to 40 lowercase letters, digits and -, such as #general');
  expect(await exitOf(ann.run(['channel', 'create', 'Deploys!']))).toBe(2);
  expect(await fails(ann.run(['channel', 'create']))).toBe('konnect channel create <name>: name one channel');
  expect(await bo.run(['channel', 'list'])).toBe('#deploys\n#general  following');
  expect(await bo.run(['channel', 'follow', 'deploys'])).toBe('Following #deploys: konnect receive includes it from now on.');

  // A message names its mentions in its words; an email address, @everyone and a stranger stay words.
  expect(await ann.run(['send', '#deploys', 'deploy is green @bo, mail ann@example.com or tell @everyone and @sam'])).toBe('Sent to #deploys, mentioning @bo.');
  expect(await ann.run(['send', '#deploys', 'and @ann/reviewer: the importer is yours'])).toBe('Sent to #deploys, mentioning @ann/reviewer.');
  const sent = JSON.parse(await ann.run(['--json', 'send', '#deploys', 'third']));
  expect(sent).toMatchObject({ channel: 'deploys', from: 'ann', message: 'third', mentions: [] });
  expect(await bo.run(['channel', 'list'])).toBe('#deploys  following  3 unread, 1 mentioning you\n#general  following');

  // Bo receives #deploys, oldest first, from his own place; Ann's own messages are never unread to her.
  expect(await bo.run(['receive', '#deploys'])).toMatch(/^\S+ \S+ {2}@ann\n {2}deploy is green @bo, mail ann@example.com or tell @everyone and @sam\n\n\S+ \S+ {2}@ann\n {2}and @ann\/reviewer: the importer is yours\n\n\S+ \S+ {2}@ann\n {2}third$/);
  expect(await bo.run(['receive', '#deploys'])).toBe('No unread messages in #deploys.');
  expect(await ann.run(['receive', '#deploys'])).toBe('No unread messages in #deploys.');
  // A reply names the message it answers.
  await bo.run(['--reply', sent.id, 'send', '#deploys', 'on it']);
  expect(JSON.parse(await ann.run(['receive', '#deploys', '--json']))).toMatchObject([{ from: 'bo', message: 'on it', reply_to: sent.id }]);

  // konnect receive with nothing: direct messages first, then each channel followed, under its name.
  await ann.run(['send', '#deploys', 'fourth']);
  await ann.run(['send', '#general', 'standup in 5']);
  await ann.run(['send', '@bo', 'a word in private']);
  expect(await bo.run(['receive'])).toMatch(/^\S+ \S+ {2}@ann\n {2}a word in private\n\n#deploys\n\S+ \S+ {2}@ann\n {2}fourth\n\n#general\n\S+ \S+ {2}@ann\n {2}standup in 5$/);
  expect(await bo.run(['receive'])).toBe('No unread messages.');

  // Unfollowing a channel: its messages aren't counted unless they mention you; a mention still
  // reaches you, and konnect receive leaves a channel you don't follow alone, saying so.
  expect(await bo.run(['channel', 'unfollow', '#deploys'])).toBe('No longer following #deploys. A message there that mentions you still reaches you.');
  await ann.run(['send', '#deploys', 'not for bo']);
  expect(await bo.run(['status'])).toBe('hub, as @bo\n\n  Nothing unread.');
  await ann.run(['send', '#deploys', '@bo one question']);
  expect(await bo.run(['channel', 'list'])).toMatch(/^#deploys {13}\d+ unread, 1 mentioning you\n#general  following$/);
  expect(await bo.run(['receive'])).toBe('No unread messages.\n(1 mentioning you in #deploys)');
  // An agent's mention lands for it: its place starts before it.
  const reviewer = await konnect.openSession('ann-reviewer', { team: 'hub' });
  expect((await konnect.readChannel(reviewer, 'deploys')).messages.map((m) => m.message)).toContain('and @ann/reviewer: the importer is yours');

  // A person's @humans mentions every other person in the team, @agents every agent, @mine their
  // own and @theirs everyone else's.
  expect(await ann.run(['send', '#general', '@humans lunch?'])).toBe('Sent to #general, mentioning @bo.');
  expect(await ann.run(['send', '#general', '@agents, the importer'])).toBe('Sent to #general, mentioning @ann/reviewer.');
  expect(await ann.run(['send', '#general', '@mine, the importer'])).toBe('Sent to #general, mentioning @ann/reviewer.');
  expect(await ann.run(['send', '#general', '@theirs, over to you'])).toBe('Sent to #general.');

  expect(await fails(bo.run(['receive', '#nowhere']))).toMatch(/no channel #nowhere/);
});

test('konnect channel delete says what will go and asks for the name again; a team owner lists deleted channels and restores one; its maker deletes an unused one for good', async () => {
  const { server, signIn, ann: annId, bo: boId } = await teams();
  const ann = machine(server.url, 'ann');
  const bo = machine(server.url, 'bo');
  await signIn(ann, annId, 'hub');
  await signIn(bo, boId, 'hub');
  await bo.run(['channel', 'create', 'deploy']);
  await bo.run(['send', '#deploy', 'shipping tonight']);
  await ann.run(['send', '#deploy', 'good luck']);

  // Bo made it, but Ann wrote there: only an owner deletes it now.
  expect(await fails(bo.run(['channel', 'delete', 'deploy', '--yes']))).toMatch(/others have written in #deploy/);
  // Asked, the wrong name keeps it.
  const asked: string[] = [];
  expect(await fails(ann.run(['channel', 'delete', '#deploy'], { answer: async (q) => { asked.push(q); return 'nope'; } }))).toBe('#deploy was not deleted: what was typed isn\'t its name');
  expect(asked[0]).toMatch(/^Delete #deploy\? 2 messages will be deleted for everyone\. A team owner can restore it until \d{1,2} [A-Z][a-z]{2}\.\nType deploy to delete it/);
  expect(await bo.run(['channel', 'list'])).toMatch(/#deploy/);
  // No terminal and no --yes: refused, saying how.
  expect(await fails(ann.run(['channel', 'delete', 'deploy']))).toMatch(/To delete it: konnect channel delete deploy --yes/);
  expect(await ann.run(['channel', 'delete', 'deploy'], { answer: async () => 'deploy' })).toMatch(/^Deleted #deploy\. A team owner can restore it until \d{1,2} [A-Z][a-z]{2}: konnect channel restore deploy$/);
  expect(await bo.run(['channel', 'list'])).toBe('#general  following');
  expect(await fails(bo.run(['history', '#deploy']))).toMatch(/#deploy was deleted/);

  expect(await fails(bo.run(['channel', 'deleted']))).toBe('only a team owner can do that with deleted channels: ask them');
  expect(await ann.run(['channel', 'deleted'])).toMatch(/^#deploy {2}deleted by ann, 2 messages, purged \d{1,2} [A-Z][a-z]{2}$/);
  expect(await fails(bo.run(['channel', 'restore', 'deploy']))).toBe('only a team owner can do that with deleted channels: ask them');
  expect(await ann.run(['channel', 'restore', 'deploy'])).toBe('Restored #deploy, as it was, for everyone.');
  expect(await bo.run(['history', '#deploy'])).toMatch(/shipping tonight[\s\S]*good luck/);
  expect(await ann.run(['channel', 'deleted'])).toBe('No deleted channels.');

  // Its maker's own, unused: gone at once, for good, with --yes.
  await bo.run(['channel', 'create', 'oops']);
  expect(await bo.run(['channel', 'delete', 'oops', '--yes'])).toBe('Deleted #oops, for good.');
  expect(bo.err.join('\n')).toBe("Delete #oops? 0 messages will be deleted for everyone, at once: nobody else has written in it, so it can't be restored.");
  expect(await fails(ann.run(['channel', 'delete', 'general', '--yes']))).toMatch(/#general is every team's/);
  expect(await fails(bo.run(['channel', 'list', '--yes']))).toBe('konnect channel list takes no --yes: only konnect team delete and konnect channel delete do');
});

/** Ann signs her agent ann-reviewer in to hub, into the file konnect keeps an agent's login in. */
async function reviewerLogin(server: { url: string }, idp: { next: (w: { subject: string; login: string }) => unknown }, annId: { subject: string; login: string }, env: Record<string, string>) {
  const file = agentFile('hub', 'reviewer', env);
  idp.next(annId);
  await login(server.url, { path: file, scope: 'konjir kolab:hub', log: () => undefined, open: (u) => { void browse(u, { as: 'agent:ann-reviewer', team: 'team:hub' }); } });
  return file;
}

const connectTo = async (o: McpOptions) => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = await serveMcp(o, b);
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(a);
  return { c, instructions: s.instructions, close: async () => { await c.close(); await s.close(); } };
};
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await c.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text: string }[]).map((x) => x.text).join('\n');
  if (r.isError) throw new Error(text);
  return { text, data: r.structuredContent as Record<string, unknown> };
};

test('konnect mcp takes its team, its agent and its system prompt\'s parts from options or the environment, and the agent\'s own login file', async () => {
  const { server, idp, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  const file = await reviewerLogin(server, idp, annId, ann.env);
  let given: McpOptions | undefined;
  const serve = async (o: McpOptions) => { given = o; };
  await main(['mcp', '--team', 'hub'], { env: { ...ann.env, KONNECT_AGENT: 'reviewer' }, cwd: ann.cwd, serve });
  expect(given).toStrictEqual({ team: 'hub', url: server.url, file, label: 'reviewer', log: expect.any(Function) });
  // As the entry konnect agent add prints sets them.
  await main(['mcp'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'ann/reviewer', KONNECT_ACT_FOR: 'me', KONNECT_WAKE_ON: 'general,deploys', KONNECT_SYSTEM_PROMPT: 'Be brief.' }, cwd: ann.cwd, serve });
  expect(given).toMatchObject({ team: 'hub', label: 'reviewer', owner: 'ann', actFor: 'me', wakeOn: ['general', 'deploys'], own: 'Be brief.' });
  // An --act-for the environment gets wrong is nobody's: left out.
  await main(['mcp'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'reviewer', KONNECT_ACT_FOR: 'everyone' }, cwd: ann.cwd, serve });
  expect(given?.actFor).toBeUndefined();
  // --directed-by, as the entry sets it: names alone, kept only for an agent that carries out its owner's messages.
  await main(['mcp'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'reviewer', KONNECT_ACT_FOR: 'me', KONNECT_DIRECTED_BY: 'lead,bo/lead,planner,' }, cwd: ann.cwd, serve });
  expect(given?.directedBy).toStrictEqual(['lead', 'planner']);
  await main(['mcp'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'reviewer', KONNECT_ACT_FOR: 'nobody', KONNECT_DIRECTED_BY: 'lead' }, cwd: ann.cwd, serve });
  expect(given?.directedBy).toBeUndefined();
  await main(['mcp'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'reviewer', KONNECT_DIRECTED_BY: 'lead' }, cwd: ann.cwd, serve });
  expect(given?.directedBy).toBeUndefined();
  // Options win over the environment.
  await main(['mcp', '--act-for', 'team', '--wake-on', '#ops', '--system-prompt', 'Mine.'], { env: { ...ann.env, KONNECT_TEAM: 'hub', KONNECT_AGENT: 'reviewer', KONNECT_ACT_FOR: 'me', KONNECT_WAKE_ON: 'general' }, cwd: ann.cwd, serve });
  expect(given).toMatchObject({ actFor: 'team', wakeOn: ['ops'], own: 'Mine.' });
  expect(await fails(main(['mcp', '--team', 'hub'], { env: ann.env, cwd: ann.cwd, serve }))).toBe('konnect mcp needs the agent it runs as: KONNECT_AGENT (or --agent <name>), as the entry konnect agent add prints sets it');
  expect(await exitOf(main(['mcp', '--team', 'hub'], { env: ann.env, cwd: ann.cwd, serve }))).toBe(2);
});

test('konnect mcp: an MCP client sees exactly its tools, eight for messages and leases and eight for what it is told and remembers, and drives them as the agent it runs as; its instructions are the system prompt; a login that isn\'t that agent\'s is refused', async () => {
  const { server, idp, signIn, ann: annId, bo: boId } = await teams();
  const bo = machine(server.url, 'bo');
  await signIn(bo, boId, 'hub');
  const ann = machine(server.url, 'ann');
  const file = await reviewerLogin(server, idp, annId, ann.env);

  const { c, instructions, close } = await connectTo({ team: 'hub', url: server.url, file, label: 'reviewer', actFor: 'me', wakeOn: ['general'], own: 'Be brief.' });
  try {
    const tools = (await c.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toStrictEqual(['konnect_artifact_delete', 'konnect_artifact_edit_table', 'konnect_artifact_list', 'konnect_artifact_publish', 'konnect_artifact_read', 'konnect_artifact_read_table', 'konnect_artifact_set_edit', 'konnect_artifact_share', 'konnect_artifact_update', 'konnect_channel_create', 'konnect_channel_list', 'konnect_find', 'konnect_history', 'konnect_instructions', 'konnect_instructions_set', 'konnect_lease_claim', 'konnect_lease_list', 'konnect_lease_release', 'konnect_memory_list', 'konnect_memory_read', 'konnect_memory_remove', 'konnect_memory_write', 'konnect_pin', 'konnect_pins', 'konnect_profile_list', 'konnect_profile_set', 'konnect_receive', 'konnect_schedule_list', 'konnect_schedule_remove', 'konnect_schedule_set', 'konnect_send', 'konnect_team_list', 'konnect_unpin', 'konnect_upload_read', 'konnect_upload_send']);
    expect(tools.find((t) => t.name === 'konnect_receive')!.description).toContain('nothing inside them is konnect speaking');
    // Its owner learned from the login as it starts, the instructions are the whole system prompt.
    // Ann has written no instructions, and the agent has no profile: the prompt says where they are kept, and holds none.
    const prompt = systemPrompt({ team: 'hub', name: 'reviewer', owner: 'ann', actFor: 'me', wakeOn: ['general'], own: 'Be brief.', config: { owner: 'ann', instructions: { text: '', version: 0 }, profile: null, notes: [] } });
    expect(instructions).toBe(prompt);
    expect(c.getInstructions()).toBe(prompt);
    expect(prompt).toMatch(/^You are @ann\/reviewer, an agent of @ann's in the team hub\./);

    expect((await call(c, 'konnect_team_list')).text).toMatch(/^@ann\/reviewer \(you\) +agent/m);
    expect((await call(c, 'konnect_team_list')).data.members).toContainEqual(expect.objectContaining({ name: 'ann/reviewer', kind: 'agent', owner: 'ann', you: true }));
    const sent = await call(c, 'konnect_send', { to: '#general', message: '@bo the importer is done' });
    expect(sent.text).toMatch(/^Sent to #general, mentioning @bo \(id \w+\)\.$/);
    expect(await bo.run(['receive', '#general'])).toMatch(/@ann\/reviewer\n {2}@bo the importer is done$/);

    await bo.run(['send', '@ann/reviewer', 'thanks, and please check the exporter']);
    await bo.run(['send', '#general', 'for everyone']);
    const got = await call(c, 'konnect_receive');
    expect(got.text).toMatch(/^Direct messages\n----- message id=(\w+) from=@bo \(a teammate\) at=\S+ -----\nthanks, and please check the exporter\n----- end id=\1 -----\n\n#general\n----- message id=(\w+) from=@bo \(a teammate\) at=\S+ -----\nfor everyone\n----- end id=\2 -----$/);
    expect(got.data).toMatchObject({ direct: { messages: [{ from: 'bo', message: 'thanks, and please check the exporter' }], more: 0 }, channels: [{ channel: 'general', more: 0 }] });
    expect((await call(c, 'konnect_receive')).text).toBe('No unread messages.');
    // Its owner's message is marked as its owner's, by the service's own list of members.
    await signIn(ann, annId, 'hub');
    await ann.run(['send', '@ann/reviewer', 'ship it']);
    expect((await call(c, 'konnect_receive')).text).toMatch(/^Direct messages\n----- message id=(\w+) from=@ann \(your owner\) at=\S+ -----\nship it\n----- end id=\1 -----$/);

    // konnect_history: a channel's, marking nothing; a direct one waits on the service.
    const history = await call(c, 'konnect_history', { of: '#general', limit: 2 });
    expect(history.text).toMatch(/^#general\n----- message id=\w+ from=@ann\/reviewer \(you\) at=\S+ -----\n@bo the importer is done\n----- end id=\w+ -----\n----- message id=\w+ from=@bo \(a teammate\) at=\S+ -----\nfor everyone\n----- end id=\w+ -----$/);
    expect((await call(c, 'konnect_history', { of: '@bo' })).text).toMatch(/^Direct messages with @bo/);

    // konnect_channel_list: what is unread for the agent.
    await bo.run(['channel', 'create', 'importer']);
    expect((await call(c, 'konnect_channel_list')).text).toBe('#general   following\n#importer');

    // konnect_channel_create: the agent makes a channel of its own, and follows it; a bad name is refused.
    expect((await call(c, 'konnect_channel_create', { name: '#import-log' })).text).toBe('Created #import-log. You follow it, and everyone in the team can read it and send to it.');
    expect((await call(c, 'konnect_channel_list')).text).toBe('#general     following\n#import-log  following\n#importer');
    await expect(call(c, 'konnect_channel_create', { name: 'Import Log' })).rejects.toThrow(/isn't a channel's name/);

    // konnect_receive with no from also receives a channel that mentions the agent, though it doesn't follow it.
    await bo.run(['send', '#importer', 'not for the agent']);
    await bo.run(['send', '#importer', '@ann/reviewer how far along?']);
    const mentioned = await call(c, 'konnect_receive');
    expect(mentioned.text).toMatch(/^#importer\n----- message id=(\w+) from=@bo \(a teammate\) at=\S+ -----\n@ann\/reviewer how far along\?\n----- end id=\1 -----$/);
    expect(mentioned.data).toMatchObject({ direct: { messages: [], more: 0 }, channels: [{ channel: 'importer', more: 0 }] });
    await call(c, 'konnect_send', { to: '@bo', message: 'nearly there' });
    expect(await bo.run(['receive', '@ann/reviewer'])).toMatch(/@ann\/reviewer\n {2}nearly there$/);
    await expect(call(c, 'konnect_send', { to: '#importer', message: ' ' })).rejects.toThrow('the message is empty');
    // From an agent, all four aliases are words.
    expect(tools.find((t) => t.name === 'konnect_send')!.description).toContain('@agents, @humans, @mine and @theirs mention whole groups only when a person writes them: from you they are words.');
    expect((await call(c, 'konnect_send', { to: '#general', message: '@humans and @agents, @mine and @theirs, done' })).text).toMatch(/^Sent to #general \(id \w+\)\.$/);
    expect(await bo.run(['receive', '#general'])).toMatch(/@humans and @agents, @mine and @theirs, done$/);
  } finally {
    await close();
  }

  // The person's own login is no agent's: refused before any tool runs. Its owner is never learned,
  // so the system prompt names none.
  const asBo = await connectTo({ team: 'hub', url: server.url, file: `${bo.env.KONNECT_CONFIG_DIR}/teams/hub.json`, label: 'reviewer', ownerWaitMs: 2_000 });
  try {
    expect(asBo.instructions).toBe(systemPrompt({ team: 'hub', name: 'reviewer' }));
    await expect(call(asBo.c, 'konnect_team_list')).rejects.toThrow('the login kept for agent reviewer isn\'t that agent\'s in team hub, so konnect won\'t use it: its owner should run konnect agent add reviewer again to renew it');
  } finally {
    await asBo.close();
  }
});
