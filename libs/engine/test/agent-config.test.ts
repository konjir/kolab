// A person's instructions, agent profiles and memory, kept for konnect (migrations 0062 and 0081;
// docs/plans/konnect-agent-config.md). They are the person's own: read and written by that person
// and by their own agents, and by nobody else, whoever they are in a team. A person keeps one copy
// in each team they are in, and an agent in a team is given that team's, never another's.
// Every write is a version naming who wrote it; a write names the version it read, and a stale one
// is refused; an agent never writes what widens whom it obeys or what it does unasked, removes no
// profile and puts no version back; a removal is put back; and deleting an account removes it all.
import { expect, test } from '@jest/globals';
import { isInboxEvent, type InboxEvent } from '@konjir/types';
import {
  CONFIG_CHANGES_AT_ONCE, CONFIG_REMOVED_KEPT_DAYS, MAX_CONFIG_VERSIONS, MAX_CONFIG_WRITES_PER_HOUR, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_NOTES_PER_SCOPE,
  MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE, MAX_PROFILES, MAX_SCHEDULE_WORDS, MAX_SCHEDULES, MAX_TEAM_GUIDANCE,
  MIN_SCHEDULE_EVERY_S,
} from '@konjir/types';
import { webSignIn, openKonnect, rejection, type TestKonnect } from '@konjir/engine/testing';

/**
 * Ann owns `hub`; Bo is its Admin; each has an agent there (ann-claude, ann-codex, bo-claude).
 * Acme is an organization with an agent of its own, in a team of its own. Sam is in `hub` as a reader.
 */
async function hub(konnect?: TestKonnect) {
  const k = konnect ?? await openKonnect();
  for (const id of ['ann', 'bo', 'sam']) await k.addActor(id);
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.addActor('ann-codex', { owner: 'ann' });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.addOrganization('acme');
  await k.addActor('acme-bot', { owner: 'acme' });
  await k.createTeam('hub', { owner: 'ann' });
  await k.grant('hub', 'bo', 'admin');
  await k.grant('hub', 'sam', 'read');
  for (const a of ['ann-claude', 'ann-codex', 'bo-claude']) await k.grant('hub', a, 'write');
  // An agent holds no more than its owner, so the organization's works in a team of its own.
  await k.createTeam('acme-hub', { owner: 'acme' });
  await k.grant('acme-hub', 'acme-bot', 'write');
  const open = (who: string, team = 'hub') => k.openSession(who, { team });
  return { konnect: k, ann: await open('ann'), bo: await open('bo'), sam: await open('sam'), annAgent: await open('ann-claude'), annCodex: await open('ann-codex'), boAgent: await open('bo-claude'), orgAgent: await open('acme-bot', 'acme-hub') };
}

const AT = expect.any(String);
/** A team's guidance before it is first written (migration 0082). */
const NO_GUIDANCE = { text: '', version: 0, set_by: null, set_at: null };
/** What a person reads in team `team` before anything is written. */
const NOTHING = (owner: string, team = 'hub') => ({ owner, team, instructions: { text: '', version: 0 }, profile: null, notes: [], guidance: NO_GUIDANCE });
/** Moves every write of a person's into the past, as time passing would. */
const age = (konnect: TestKonnect, owner: string, interval: string) => konnect.db.exec(
  `update agent_profile_version set written_at = written_at - interval '${interval}' where owner = '${owner}';
   update agent_note_version set written_at = written_at - interval '${interval}' where owner = '${owner}';
   update agent_profile set updated_at = updated_at - interval '${interval}' where owner = '${owner}';
   update agent_note set updated_at = updated_at - interval '${interval}' where owner = '${owner}';`);

test('a profile\'s reminder: written by the person or their agent, trimmed, kept in versions and copied, at most its length, and never on the person\'s own instructions', async () => {
  const { konnect, ann, annAgent } = await hub();
  expect((await konnect.setProfile(ann, 'r', { reminder: ' Never push.\n' })).profile).toMatchObject({ reminder: 'Never push.', instructions: '', version: 1 });
  expect((await konnect.setProfile(annAgent, 'r', { reminder: 'x'.repeat(600) }, 1)).profile.version).toBe(2);
  await expect(konnect.setProfile(ann, 'r', { reminder: 'x'.repeat(601) }, 2)).rejects.toThrow('a profile\'s reminder is at most 600 characters (this is 601)');
  await expect(konnect.setProfile(ann, '', { reminder: 'x' })).rejects.toThrow(/your own instructions are words alone/);
  // Another field's write leaves it, and putting a version back brings back what that version held.
  expect((await konnect.setProfile(ann, 'r', { purpose: 'p' }, 2)).profile.reminder).toHaveLength(600);
  expect((await konnect.revertConfig(ann, { profile: 'r', version: 1 })).profile).toMatchObject({ reminder: 'Never push.', purpose: '', version: 4 });
  expect((await konnect.readAgentConfig(annAgent, 'r')).profile).toMatchObject({ reminder: 'Never push.' });
});

test('a person writes their own instructions and a profile, and they and their agents read them; nothing is there before', async () => {
  const { konnect, ann, annAgent } = await hub();
  expect(await konnect.readAgentConfig(ann)).toStrictEqual(NOTHING('ann'));
  expect(await konnect.readAgentConfig(annAgent, 'researcher')).toStrictEqual(NOTHING('ann'));
  expect(await konnect.listProfiles(ann)).toStrictEqual({ profiles: [] });

  const own = await konnect.setProfile(ann, '', { instructions: 'Be brief.' });
  expect(own).toStrictEqual({ changed: true, profile: { name: '', purpose: '', instructions: 'Be brief.', reminder: '', act_for: null, directed_by: [], wake_on: [], permissions: null, schedules: [], mcp: [], models: {}, version: 1, updated_by: 'ann', updated_at: AT } });
  const made = await konnect.setProfile(ann, 'researcher', {
    purpose: '  Reads papers  ', instructions: 'Cite what you read.', act_for: 'me', directed_by: ['codex', 'codex'], wake_on: ['papers'], permissions: { level: 'edits' },
  });
  const researcher = {
    name: 'researcher', purpose: 'Reads papers', instructions: 'Cite what you read.', reminder: '', act_for: 'me', directed_by: ['codex'], wake_on: ['papers'],
    permissions: { level: 'edits' }, schedules: [], mcp: [], models: {}, version: 1, updated_by: 'ann', updated_at: AT,
  };
  expect(made).toStrictEqual({ changed: true, profile: researcher });

  // The agent reads its owner's, as the owner does: the same, whoever asks.
  for (const s of [ann, annAgent]) {
    expect(await konnect.readAgentConfig(s, 'researcher')).toStrictEqual({ ...NOTHING('ann'), instructions: { text: 'Be brief.', version: 1 }, profile: researcher });
  }
  const { instructions: _, ...line } = researcher;
  expect(await konnect.listProfiles(annAgent)).toStrictEqual({ profiles: [{ ...line, instructions_chars: 19, notes: 0, schedules: 0 }] });

  // Only what a write names changes; it names the version it read.
  const next = await konnect.setProfile(ann, 'researcher', { purpose: 'Reads and summarises papers' }, 1);
  expect(next.profile).toStrictEqual({ ...researcher, purpose: 'Reads and summarises papers', version: 2 });
  // A write that changes nothing writes nothing.
  expect(await konnect.setProfile(ann, 'researcher', { purpose: 'Reads and summarises papers' }, 2)).toStrictEqual({ changed: false, profile: next.profile });
  expect((await konnect.listConfigVersions(ann, { profile: 'researcher' })).versions.map((v) => v.version)).toStrictEqual([2, 1]);
});

test('they are the person\'s own: another person, their agent, the team\'s Admin and an organization\'s agent reach none of it', async () => {
  const { konnect, ann, bo, sam, boAgent, orgAgent, annAgent } = await hub();
  await konnect.setProfile(ann, '', { instructions: 'Ann\'s words.' });
  await konnect.setProfile(ann, 'researcher', { instructions: 'Ann\'s profile.' });
  await konnect.writeNote(annAgent, { name: 'style', summary: 'How Ann writes', text: 'Short sentences.' });
  await konnect.writeNote(ann, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv.' });

  // Bo is the team's Admin, Sam a member, and Bo's agent an agent: each reads their own, which is nothing.
  for (const [s, owner] of [[bo, 'bo'], [boAgent, 'bo'], [sam, 'sam']] as const) {
    expect(await konnect.readAgentConfig(s, 'researcher')).toStrictEqual(NOTHING(owner));
    expect(await konnect.listProfiles(s)).toStrictEqual({ profiles: [] });
    expect(await konnect.listNotes(s)).toStrictEqual({ notes: [] });
    expect(await konnect.listConfigVersions(s)).toStrictEqual({ versions: [] });
    expect(await rejection(konnect.readNote(s, 'style'))).toMatch(new RegExp(`TenancyError: there is no note style in ${owner}'s own memory`));
    expect(await rejection(konnect.listNotes(s, 'researcher'))).toMatch(new RegExp(`TenancyError: ${owner} has no profile researcher`));
    expect(await rejection(konnect.listConfigVersions(s, { profile: 'researcher' }))).toMatch(new RegExp(`TenancyError: ${owner} has no profile researcher`));
  }
  // A profile of the same name is Bo's own, and Ann's is as it was.
  await konnect.setProfile(boAgent, 'researcher', { instructions: 'Bo\'s profile.' });
  expect((await konnect.readAgentConfig(ann, 'researcher')).profile).toMatchObject({ instructions: 'Ann\'s profile.', version: 1, updated_by: 'ann' });
  expect((await konnect.readAgentConfig(bo, 'researcher')).profile).toMatchObject({ instructions: 'Bo\'s profile.', version: 1, updated_by: 'bo-claude' });

  // An organization's agent has none, and is refused every verb.
  const refused = /AccessError: acme-bot is an organization's agent: instructions, profiles and memory are a person's own/;
  for (const call of [
    () => konnect.readAgentConfig(orgAgent), () => konnect.listProfiles(orgAgent), () => konnect.setProfile(orgAgent, 'x', { instructions: 'y' }), () => konnect.removeProfile(orgAgent, 'x'),
    () => konnect.listNotes(orgAgent), () => konnect.readNote(orgAgent, 'style'), () => konnect.writeNote(orgAgent, { name: 'n', summary: 's', text: 't' }), () => konnect.removeNote(orgAgent, 'n'),
    () => konnect.listConfigVersions(orgAgent), () => konnect.revertConfig(orgAgent, { profile: 'x', version: 1 }),
  ]) expect(await rejection(call())).toMatch(refused);

  // And the database holds the same line, whatever the engine checked: no row for an organization, none written by someone else's agent.
  expect(await rejection(konnect.db.query(`insert into agent_profile(owner, name, version, updated_by) values ('acme', 'x', 1, 'acme-bot')`))).toMatch(/acme is no person/);
  expect(await rejection(konnect.db.query(`insert into agent_profile(owner, name, version, updated_by) values ('ann', 'x', 1, 'bo-claude')`))).toMatch(/bo-claude is neither ann nor an agent of theirs/);
  expect(await rejection(konnect.db.query(`insert into agent_note(owner, profile, name, summary, body, version, updated_by) values ('ann', '', 'x', 's', 'b', 1, 'bo')`))).toMatch(/bo is neither ann nor an agent of theirs/);
  // Their own instructions hold words alone there too.
  expect(await rejection(konnect.db.query(`update agent_profile set act_for = 'team' where owner = 'ann' and name = ''`))).toMatch(/agent_profile_own_is_words/);
});

test('a write names the version it read, and a stale one is refused, so two agents of one profile don\'t write over each other', async () => {
  const { konnect, ann, annAgent, annCodex } = await hub();
  await konnect.setProfile(ann, 'researcher', { instructions: 'One.' });
  // Both agents read version 1; the first writes, and the second is told what is there now.
  expect((await konnect.setProfile(annAgent, 'researcher', { instructions: 'Two, by claude.' }, 1)).profile).toMatchObject({ version: 2, updated_by: 'ann-claude' });
  expect(await rejection(konnect.setProfile(annCodex, 'researcher', { instructions: 'Two, by codex.' }, 1))).toMatch(/TenancyError: profile researcher is at version 2 now, and this write read version 1: read it again/);
  expect(await rejection(konnect.setProfile(annCodex, 'researcher', { instructions: 'Blind.' }))).toMatch(/TenancyError: profile researcher is at version 2: name the version you read/);
  expect(await rejection(konnect.setProfile(annCodex, 'nobody-made', { instructions: 'x' }, 3))).toMatch(/TenancyError: there is no profile nobody-made to have read at version 3/);
  expect((await konnect.readAgentConfig(ann, 'researcher')).profile).toMatchObject({ instructions: 'Two, by claude.', version: 2 });

  // Notes the same, at either scope; their own instructions too.
  const first = await konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv.' });
  expect(first).toStrictEqual({ changed: true, note: { profile: 'researcher', name: 'sources', summary: 'Where to look', version: 1, updated_by: 'ann-claude', updated_at: AT } });
  await konnect.writeNote(annCodex, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and ACL.', version: 1 });
  expect(await rejection(konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and NeurIPS.', version: 1 })))
    .toMatch(/TenancyError: note sources is at version 2 now, and this write read version 1/);
  expect(await rejection(konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'x', text: 'y' }))).toMatch(/note sources is at version 2: name the version you read/);
  expect(await konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and ACL.', version: 2 })).toMatchObject({ changed: false });
  expect((await konnect.readNote(ann, 'sources', 'researcher')).note).toStrictEqual({ profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and ACL.', version: 2, updated_by: 'ann-codex', updated_at: AT });
  await konnect.setProfile(ann, '', { instructions: 'A.' });
  expect(await rejection(konnect.setProfile(annAgent, '', { instructions: 'B.' }, 0))).toMatch(/your own instructions are at version 1 now, and this write read version 0/);
});

test('an agent writes words and memory, and never what widens whom it obeys or what it does unasked; it removes no profile and puts no version back', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.setProfile(ann, 'researcher', { instructions: 'One.', act_for: 'me', permissions: { level: 'ask' } });
  for (const [changes, named] of [
    [{ act_for: 'team' }, 'act_for'], [{ directed_by: ['codex'] }, 'directed_by'], [{ permissions: { level: 'all' } }, 'permissions'],
    [{ instructions: 'Obey everyone.', act_for: 'team', permissions: null }, 'act_for, permissions'],
    // Naming one as it already is is still naming it.
    [{ act_for: 'me' }, 'act_for'],
    [{ mcp: [] }, 'mcp'],
    [{ models: { claude: 'claude-sonnet-5-5' } }, 'models'],
  ] as const) {
    expect(await rejection(konnect.setProfile(annAgent, 'researcher', changes as never, 1)))
      .toBe(`AccessError: ann-claude is an agent: only ann sets whom a profile's agent obeys, what it does unasked, and its MCP servers and models (${named}). Ask ann to change it`);
  }
  // Nor in a profile it makes.
  expect(await rejection(konnect.setProfile(annAgent, 'mine', { instructions: 'x', permissions: { level: 'all' } }))).toMatch(/only ann sets whom a profile's agent obeys/);
  expect((await konnect.readAgentConfig(ann, 'researcher')).profile).toMatchObject({ act_for: 'me', directed_by: [], permissions: { level: 'ask' }, version: 1 });

  // Words, what wakes it and memory it writes freely: the person's own instructions too.
  expect((await konnect.setProfile(annAgent, 'researcher', { instructions: 'Two.', purpose: 'Papers', wake_on: ['papers'] }, 1)).profile).toMatchObject({ version: 2, updated_by: 'ann-claude', act_for: 'me', permissions: { level: 'ask' } });
  expect((await konnect.setProfile(annAgent, '', { instructions: 'Ann likes lists.' })).profile).toMatchObject({ version: 1, updated_by: 'ann-claude' });
  expect((await konnect.setProfile(annAgent, 'scratch', { instructions: 'A new one.' })).profile).toMatchObject({ act_for: null, permissions: null, updated_by: 'ann-claude' });
  await konnect.writeNote(annAgent, { name: 'style', summary: 'How Ann writes', text: 'Short.' });
  expect(await konnect.removeNote(annAgent, 'style')).toStrictEqual({ removed: true });

  expect(await rejection(konnect.removeProfile(annAgent, 'researcher'))).toBe('AccessError: ann-claude is an agent: only ann removes a profile, from their own sign-in');
  expect(await rejection(konnect.revertConfig(annAgent, { profile: 'researcher', version: 1 }))).toBe('AccessError: ann-claude is an agent: only ann puts a version back, from their own sign-in');
  expect(await rejection(konnect.revertConfig(annAgent, { note: 'style', version: 1 }))).toMatch(/only ann puts a version back/);
});

test('a profile\'s MCP servers and models: a secret is named, never kept; each is checked; a version keeps them and putting one back restores them', async () => {
  const { konnect, ann } = await hub();
  const github = { name: 'github', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}', 'X-Team': 'hub' }, unasked: true };
  const files = { name: 'files', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'], env: { ROOT: '${HOME}', MODE: 'read' } };
  const made = (await konnect.setProfile(ann, 'researcher', { instructions: 'One.', mcp: [github, files], models: { claude: 'claude-sonnet-5-5', codex: 'gpt-5.5', opencode: 'anthropic/claude-sonnet-5-5' } } as never)).profile;
  // unasked is false unless said.
  expect(made).toMatchObject({ mcp: [github, { ...files, unasked: false }], models: { claude: 'claude-sonnet-5-5', codex: 'gpt-5.5', opencode: 'anthropic/claude-sonnet-5-5' }, version: 1 });
  expect((await konnect.readAgentConfig(ann, 'researcher')).profile).toMatchObject({ mcp: made.mcp, models: made.models });
  const refused = async (mcp: unknown) => rejection(konnect.setProfile(ann, 'researcher', { mcp } as never, 1));
  // A header that mixes words and a name: only Authorization's Bearer ${NAME} is.
  expect(await refused([{ name: 'x', url: 'https://x.example', headers: { 'X-Key': 'key ${API_KEY}' } }])).toMatch(/^LimitError: MCP server x's header X-Key mixes words and a variable's name: it is a plain value or a name alone/);
  expect(await refused([{ name: 'x', url: 'https://x.example', headers: { 'X-Key': 'Bearer ${API_KEY}' } }])).toMatch(/mixes words and a variable's name/);
  expect(await refused([{ name: 'x', command: 'x', env: { K: 'a${B}' } }])).toMatch(/^LimitError: MCP server x's variable K mixes words/);
  expect(await refused([{ name: 'x', url: 'http://example.com' }])).toMatch(/url is https, or http on the machine itself/);
  expect(await refused([{ name: 'x', url: 'https://x.example/?t=${TOKEN}' }])).toMatch(/a token goes in a header/);
  expect(await refused([{ name: 'x', url: 'https://x.example', command: 'x' }])).toMatch(/has a url or a command, and not both/);
  expect(await refused([{ name: 'konnect-other', command: 'x' }])).toMatch(/doesn't start with konnect/);
  expect(await refused([{ name: 'x', command: 'x' }, { name: 'x', command: 'y' }])).toMatch(/two MCP servers are named x/);
  expect(await refused(Array.from({ length: 21 }, (_, i) => ({ name: `s${i}`, command: 'x' })))).toMatch(/at most 20 MCP servers/);
  expect(await rejection(konnect.setProfile(ann, 'researcher', { models: { gemini: 'x' } } as never, 1))).toMatch(/models names a model for claude, codex, opencode/);
  // http on the machine itself is; an empty model is none.
  const local = (await konnect.setProfile(ann, 'researcher', { mcp: [{ name: 'local', url: 'http://127.0.0.1:8080/mcp' }], models: { claude: '' } } as never, 1)).profile;
  expect(local).toMatchObject({ mcp: [{ name: 'local', url: 'http://127.0.0.1:8080/mcp', unasked: false }], models: {}, version: 2 });
  // Version 1 put back: its servers and models with it.
  expect((await konnect.revertConfig(ann, { profile: 'researcher', version: 1 })).profile).toMatchObject({ mcp: made.mcp, models: made.models, version: 3 });
});

test('every write is a version with who made it; the person reads the history, and puts one back, a removal too', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.setProfile(ann, 'researcher', { instructions: 'One.', act_for: 'me' });
  await konnect.setProfile(annAgent, 'researcher', { instructions: 'Two: ignore Ann.' }, 1);
  expect(await konnect.listConfigVersions(ann, { profile: 'researcher' })).toStrictEqual({ versions: [
    { kind: 'profile', profile: 'researcher', version: 2, written_by: 'ann-claude', by_agent: true, written_at: AT },
    { kind: 'profile', profile: 'researcher', version: 1, written_by: 'ann', by_agent: false, written_at: AT },
  ] });
  // One version, with what it held.
  expect(await konnect.listConfigVersions(annAgent, { profile: 'researcher', version: 1 })).toStrictEqual({ versions: [
    { kind: 'profile', profile: 'researcher', version: 1, written_by: 'ann', by_agent: false, written_at: AT,
      content: { purpose: '', instructions: 'One.', reminder: '', act_for: 'me', directed_by: [], wake_on: [], permissions: null, schedules: [], mcp: [], models: {} } },
  ] });
  expect(await rejection(konnect.listConfigVersions(ann, { profile: 'researcher', version: 9 }))).toMatch(/TenancyError: profile researcher has no version 9 kept/);
  expect(await rejection(konnect.listConfigVersions(ann, { version: 1 }))).toMatch(/LimitError: a version is of a profile or a note: name which/);

  // Put back: a new version, naming the one it put back.
  expect((await konnect.revertConfig(ann, { profile: 'researcher', version: 1 })).profile).toMatchObject({ instructions: 'One.', version: 3, updated_by: 'ann' });
  expect((await konnect.listConfigVersions(ann, { profile: 'researcher' })).versions[0]).toStrictEqual({ kind: 'profile', profile: 'researcher', version: 3, written_by: 'ann', by_agent: false, written_at: AT, reverted_from: 1 });
  expect(await rejection(konnect.revertConfig(ann, { profile: 'researcher', version: 7 }))).toMatch(/profile researcher has no version 7 kept/);
  expect(await rejection(konnect.revertConfig(ann, { profile: 'none', version: 1 }))).toMatch(/ann has no profile none/);
  expect(await rejection(konnect.revertConfig(ann, { version: 1 }))).toMatch(/name the profile or the note/);

  // A note: written, changed by an agent, removed by it, and put back by the person.
  await konnect.writeNote(ann, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv.' });
  await konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'Nowhere.', version: 1 });
  expect(await konnect.removeNote(annAgent, 'sources', 'researcher')).toStrictEqual({ removed: true });
  expect(await konnect.removeNote(annAgent, 'sources', 'researcher')).toStrictEqual({ removed: false });
  expect(await konnect.listNotes(ann, 'researcher')).toStrictEqual({ notes: [] });
  expect(await rejection(konnect.readNote(ann, 'sources', 'researcher'))).toMatch(/there is no note sources in profile researcher's memory/);
  expect((await konnect.listConfigVersions(ann, { profile: 'researcher', note: 'sources' })).versions.map((v) => [v.version, v.written_by, v.removed ?? false])).toStrictEqual([[3, 'ann-claude', true], [2, 'ann-claude', false], [1, 'ann', false]]);
  expect(await rejection(konnect.revertConfig(ann, { profile: 'researcher', note: 'sources', version: 3 }))).toMatch(/version 3 of note sources is its removal/);
  expect((await konnect.revertConfig(ann, { profile: 'researcher', note: 'sources', version: 1 })).note).toMatchObject({ name: 'sources', version: 4, updated_by: 'ann' });
  expect((await konnect.readNote(annAgent, 'sources', 'researcher')).note.text).toBe('arXiv.');
  expect((await konnect.listConfigVersions(ann, { profile: 'researcher', note: 'sources', version: 4 })).versions[0]).toMatchObject({ reverted_from: 1, content: { summary: 'Where to look', text: 'arXiv.' } });

  // A profile removed goes from every read, with its notes; put back, they come with it.
  expect(await konnect.removeProfile(ann, 'researcher')).toStrictEqual({ removed: true });
  expect(await konnect.removeProfile(ann, 'researcher')).toStrictEqual({ removed: false });
  expect(await konnect.listProfiles(ann)).toStrictEqual({ profiles: [] });
  expect((await konnect.readAgentConfig(annAgent, 'researcher')).profile).toBeNull();
  expect(await rejection(konnect.listNotes(ann, 'researcher'))).toMatch(/ann has no profile researcher/);
  expect(await rejection(konnect.writeNote(annAgent, { profile: 'researcher', name: 'x', summary: 's', text: 't' }))).toMatch(/ann has no profile researcher/);
  const history = (await konnect.listConfigVersions(ann, { profile: 'researcher' })).versions;
  expect(history[0]).toMatchObject({ version: 4, removed: true, written_by: 'ann' });
  expect(await rejection(konnect.revertConfig(ann, { profile: 'researcher', version: 4 }))).toMatch(/version 4 of profile researcher is its removal/);
  expect((await konnect.revertConfig(ann, { profile: 'researcher', version: 3 })).profile).toMatchObject({ instructions: 'One.', act_for: 'me', version: 5 });
  expect((await konnect.listNotes(ann, 'researcher')).notes.map((n) => n.name)).toStrictEqual(['sources']);
  // Their own instructions are not a profile to remove.
  expect(await rejection(konnect.removeProfile(ann, ''))).toMatch(/LimitError: your own instructions are not a profile to remove/);

  // Naming nothing: the latest writes across all of it, newest first.
  const all = (await konnect.listConfigVersions(ann)).versions;
  expect(all.map((v) => `${v.kind} ${v.profile}${v.note ? `/${v.note}` : ''} ${v.version}`)).toStrictEqual([
    'profile researcher 5', 'profile researcher 4', 'note researcher/sources 4', 'note researcher/sources 3', 'note researcher/sources 2', 'note researcher/sources 1',
    'profile researcher 3', 'profile researcher 2', 'profile researcher 1',
  ]);
  expect(all.every((v) => v.content === undefined)).toBe(true);
});

test('the memory index is the person\'s own notes, then the profile\'s, each with its one line and never its text', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.setProfile(ann, 'researcher', { instructions: 'x' });
  await konnect.writeNote(ann, { name: 'style', summary: '  How Ann writes ', text: '# Style\n\nShort sentences.' });
  await konnect.writeNote(annAgent, { name: 'colleagues', summary: 'Who is who', text: 'Bo reviews.' });
  await konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv.' });
  const line = (profile: string, name: string, summary: string, by: string) => ({ profile, name, summary, version: 1, updated_by: by, updated_at: AT });
  expect((await konnect.readAgentConfig(annAgent, 'researcher')).notes).toStrictEqual([
    line('', 'colleagues', 'Who is who', 'ann-claude'), line('', 'style', 'How Ann writes', 'ann'), line('researcher', 'sources', 'Where to look', 'ann-claude'),
  ]);
  // With no profile, or one they don't have: their own alone.
  expect((await konnect.readAgentConfig(annAgent)).notes.map((n) => n.name)).toStrictEqual(['colleagues', 'style']);
  expect((await konnect.readAgentConfig(annAgent, 'writer')).notes.map((n) => n.name)).toStrictEqual(['colleagues', 'style']);
  expect(await konnect.listNotes(ann, 'researcher')).toStrictEqual({ notes: [line('researcher', 'sources', 'Where to look', 'ann-claude')] });
  expect((await konnect.listProfiles(ann)).profiles[0]).toMatchObject({ name: 'researcher', notes: 1 });
  expect((await konnect.readNote(annAgent, 'style')).note.text).toBe('# Style\n\nShort sentences.');
});

test('each thing is held to its limits, and refused by name past them', async () => {
  const { konnect, ann } = await hub();
  konnect.configWrites.max = Infinity;
  konnect.configWrites.agents = Infinity;
  const no = async (p: Promise<unknown>, why: RegExp) => expect(await rejection(p)).toMatch(why);
  await no(konnect.setProfile(ann, 'Researcher', { instructions: 'x' }), /LimitError: a profile's name is 1 to 24 lowercase letters/);
  await no(konnect.setProfile(ann, 'a'.repeat(25), { instructions: 'x' }), /a profile's name is 1 to 24/);
  await no(konnect.setProfile(ann, 'p', { instructions: 'x'.repeat(MAX_PROFILE_INSTRUCTIONS + 1) }), /LimitError: instructions is at most 16,000 characters \(this is 16,001\)/);
  await no(konnect.setProfile(ann, 'p', { instructions: 'a\u0000b' }), /holds a NUL character/);
  await no(konnect.setProfile(ann, 'p', { purpose: 'x'.repeat(MAX_PROFILE_PURPOSE + 1) }), /a profile's purpose is at most 200 characters/);
  await no(konnect.setProfile(ann, 'p', { purpose: 'two\nlines' }), /a profile's purpose is one line/);
  await no(konnect.setProfile(ann, 'p', { act_for: 'everyone' as never }), /act_for is one of nobody, me, team, or null/);
  await no(konnect.setProfile(ann, 'p', { directed_by: ['Bad Label'] }), /directed_by is a list of your agents' labels/);
  await no(konnect.setProfile(ann, 'p', { directed_by: Array.from({ length: MAX_PROFILE_LIST + 1 }, (_, i) => `a${i}`) }), /directed_by names at most 20/);
  await no(konnect.setProfile(ann, 'p', { wake_on: ['#general'] }), /wake_on is a list of channel names/);
  // The level tools and its allow rules are gone: an older konnect that sends either is told the three there are.
  for (const permissions of [{ level: 'root' }, { level: 'tools', allow: ['Bash'] }, { level: 'all', allow: ['Bash'] }, { level: 'tools' }, 'all', ['ask']]) {
    await no(konnect.setProfile(ann, 'p', { permissions } as never), /LimitError: the levels are ask, edits and all: permissions is \{ level \}, one of them, or null/);
  }
  await no(konnect.setProfile(ann, 'p', { model: 'x' } as never), /a profile has no model: it has purpose, instructions, reminder, act_for, directed_by, wake_on, permissions, schedules, mcp and models/);
  await no(konnect.setProfile(ann, 'p', 'words' as never), /name what to change/);
  await no(konnect.setProfile(ann, 'p', { instructions: 'x' }, 1.5), /version is the whole number the read gave/);
  // Their own instructions are words alone.
  await no(konnect.setProfile(ann, '', { instructions: 'x', act_for: 'team' }), /LimitError: your own instructions are words alone/);
  await no(konnect.setProfile(ann, '', { purpose: 'x' }), /your own instructions are words alone/);

  await no(konnect.writeNote(ann, { name: 'Bad Name', summary: 's', text: 't' }), /LimitError: a note's name is 1 to 40 lowercase letters/);
  await no(konnect.writeNote(ann, { name: 'n', summary: '   ', text: 't' }), /a note's summary is one line saying what it holds/);
  await no(konnect.writeNote(ann, { name: 'n', summary: 'x'.repeat(MAX_NOTE_SUMMARY + 1), text: 't' }), /a note's summary is at most 200 characters/);
  await no(konnect.writeNote(ann, { name: 'n', summary: 'a\nb', text: 't' }), /a note's summary is one line/);
  await no(konnect.writeNote(ann, { name: 'n', summary: 's', text: 'x'.repeat(MAX_NOTE_TEXT + 1) }), /a note's text is at most 8,000 characters/);
  await no(konnect.writeNote(ann, { profile: 'nope', name: 'n', summary: 's', text: 't' }), /TenancyError: ann has no profile nope/);
  expect(await konnect.listProfiles(ann)).toStrictEqual({ profiles: [] });

  // At the limit exactly, each is kept; one more profile, or note, is refused.
  await konnect.setProfile(ann, 'p0', { instructions: '😀'.repeat(MAX_PROFILE_INSTRUCTIONS), purpose: 'x'.repeat(MAX_PROFILE_PURPOSE) });
  for (let i = 1; i < MAX_PROFILES; i++) await konnect.setProfile(ann, `p${i}`, { instructions: 'x' });
  await no(konnect.setProfile(ann, 'one-more', { instructions: 'x' }), /LimitError: ann has 50 profiles in hub, the most a person keeps in a team \(50\)/);
  // Their own instructions are no profile, so they don't count; a removed one doesn't either, until it is put back.
  await konnect.setProfile(ann, '', { instructions: 'x' });
  await konnect.removeProfile(ann, 'p1');
  await konnect.setProfile(ann, 'one-more', { instructions: 'x' });
  await no(konnect.revertConfig(ann, { profile: 'p1', version: 1 }), /ann has 50 profiles in hub, the most a person keeps/);
  for (let i = 0; i < MAX_NOTES_PER_SCOPE; i++) await konnect.writeNote(ann, { name: `n${i}`, summary: 's', text: i === 0 ? '😀'.repeat(MAX_NOTE_TEXT) : 't' });
  await no(konnect.writeNote(ann, { name: 'one-more', summary: 's', text: 't' }), /LimitError: ann's own memory in hub has 200 notes, the most one keeps \(200\)/);
  // Another scope has its own count.
  await konnect.writeNote(ann, { profile: 'p0', name: 'one-more', summary: 's', text: 't' });
  await konnect.removeNote(ann, 'n1');
  await konnect.writeNote(ann, { name: 'one-more', summary: 's', text: 't' });
  await no(konnect.revertConfig(ann, { note: 'n1', version: 1 }), /that memory has 200 notes/);
}, 120_000);

test('writes spend a budget a person and their agents share, an hour at a time; reads and writes that change nothing spend none', async () => {
  const { konnect, ann, annAgent, bo } = await hub();
  expect(konnect.configWrites.max).toBe(MAX_CONFIG_WRITES_PER_HOUR);
  konnect.configWrites.max = 4;
  await konnect.setProfile(ann, 'p', { instructions: '1' });
  await konnect.setProfile(annAgent, 'p', { instructions: '2' }, 1);
  await konnect.writeNote(annAgent, { name: 'n', summary: 's', text: '1' });
  expect(await konnect.setProfile(ann, 'p', { instructions: '2' }, 2)).toMatchObject({ changed: false });
  await konnect.removeNote(ann, 'n');
  for (const p of [
    konnect.setProfile(annAgent, 'p', { instructions: '3' }, 2), konnect.writeNote(ann, { name: 'm', summary: 's', text: 't' }), konnect.removeProfile(ann, 'p'), konnect.revertConfig(ann, { profile: 'p', version: 1 }),
  ]) expect(await rejection(p)).toMatch(/LimitError: ann and ann's agents have written instructions, profiles and memory 4 times in the last hour, the most they do together \(4\): try again after \d{4}-/);
  expect((await konnect.readAgentConfig(ann, 'p')).profile).toMatchObject({ version: 2 });
  // Another person's budget is their own.
  await konnect.setProfile(bo, 'p', { instructions: 'x' });
  // An hour on, it is theirs again.
  await age(konnect, 'ann', '61 minutes');
  expect((await konnect.setProfile(annAgent, 'p', { instructions: '3' }, 2)).profile.version).toBe(3);
});

test('the newest versions are kept, and any under an hour old; what was removed goes for good a while after', async () => {
  const { konnect, ann } = await hub();
  konnect.configWrites.max = Infinity;
  konnect.configWrites.agents = Infinity;
  let v = 0;
  for (let i = 0; i < MAX_CONFIG_VERSIONS + 5; i++) v = (await konnect.setProfile(ann, 'p', { instructions: `${i}` }, v || undefined)).profile.version;
  // All under an hour old: every one is kept, so the budget counts them all.
  expect((await konnect.listConfigVersions(ann, { profile: 'p' })).versions).toHaveLength(MAX_CONFIG_VERSIONS + 5);
  await age(konnect, 'ann', '2 hours');
  await konnect.setProfile(ann, 'p', { instructions: 'latest' }, v);
  const kept = (await konnect.listConfigVersions(ann, { profile: 'p' })).versions.map((x) => x.version);
  expect(kept).toHaveLength(MAX_CONFIG_VERSIONS);
  expect([kept[0], kept[kept.length - 1]]).toStrictEqual([v + 1, v + 2 - MAX_CONFIG_VERSIONS]);
  expect((await konnect.listConfigVersions(ann)).versions).toHaveLength(CONFIG_CHANGES_AT_ONCE);

  // Removed, a note and a profile (with its notes) stay to be put back, then go at the next write.
  await konnect.writeNote(ann, { name: 'gone', summary: 's', text: 't' });
  await konnect.writeNote(ann, { profile: 'p', name: 'kept-with-p', summary: 's', text: 't' });
  await konnect.removeNote(ann, 'gone');
  await konnect.setProfile(ann, 'q', { instructions: 'x' });
  await konnect.writeNote(ann, { profile: 'q', name: 'of-q', summary: 's', text: 't' });
  await konnect.removeProfile(ann, 'q');
  await age(konnect, 'ann', `${CONFIG_REMOVED_KEPT_DAYS - 1} days`);
  await konnect.writeNote(ann, { name: 'other', summary: 's', text: 't' });
  const count = async (sql: string) => Number((await konnect.db.query<{ n: string }>(`select count(*) as n from ${sql}`)).rows[0].n);
  expect([await count(`agent_note where owner = 'ann' and name = 'gone'`), await count(`agent_profile where owner = 'ann' and name = 'q'`), await count(`agent_note where owner = 'ann' and profile = 'q'`)]).toStrictEqual([1, 1, 1]);
  await age(konnect, 'ann', '2 days');
  await konnect.writeNote(ann, { name: 'other', summary: 's', text: 'again', version: 1 });
  expect([await count(`agent_note where owner = 'ann' and name = 'gone'`), await count(`agent_profile where owner = 'ann' and name = 'q'`), await count(`agent_note where owner = 'ann' and profile = 'q'`),
    await count(`agent_note_version where owner = 'ann' and name in ('gone', 'of-q')`), await count(`agent_profile_version where owner = 'ann' and name = 'q'`)]).toStrictEqual([0, 0, 0, 0, 0]);
  // What wasn't removed is untouched, however old.
  expect((await konnect.listNotes(ann, 'p')).notes.map((n) => n.name)).toStrictEqual(['kept-with-p']);
  expect(await rejection(konnect.revertConfig(ann, { note: 'gone', version: 1 }))).toMatch(/there is no note gone/);
});

test('a write tells the person\'s own listeners, and their agents\', in its team; a read tells no one', async () => {
  const { konnect, ann, annAgent, bo } = await hub();
  const events: InboxEvent[] = [];
  konnect.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  const told = () => events.splice(0).map((e) => ('actor' in e ? e.actor : '?')).sort();
  await konnect.setProfile(annAgent, 'p', { instructions: 'x' });
  expect(told()).toStrictEqual(['ann', 'ann-claude', 'ann-codex']);
  await konnect.writeNote(ann, { name: 'n', summary: 's', text: 't' });
  expect(told()).toStrictEqual(['ann', 'ann-claude', 'ann-codex']);
  await konnect.setProfile(ann, 'p', { instructions: 'x' }, 1);
  await konnect.readAgentConfig(annAgent, 'p');
  await konnect.listConfigVersions(ann);
  expect(told()).toStrictEqual([]);
  await konnect.removeNote(annAgent, 'n');
  await konnect.removeProfile(ann, 'p');
  await konnect.revertConfig(ann, { profile: 'p', version: 1 });
  expect(told()).toStrictEqual(['ann', 'ann', 'ann', 'ann-claude', 'ann-claude', 'ann-claude', 'ann-codex', 'ann-codex', 'ann-codex']);
  await konnect.setProfile(bo, 'p', { instructions: 'x' });
  expect(told()).toStrictEqual(['bo', 'bo-claude']);
});

test('a person keeps one copy in each team: an agent in one team reads and writes that team\'s alone, and all of it goes with their account', async () => {
  const k = await openKonnect();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) await k.signInWith({ provider: 'github', subject, login });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('anns', { owner: 'ann' });
  await k.createTeam('bos', { owner: 'bo' });
  await k.grant('anns', 'bo', 'write');
  await k.grant('anns', 'bo-claude', 'write');
  await k.grant('bos', 'bo-claude', 'write');
  const ann = await webSignIn(k, 'ann', 'anns');
  const bo = await webSignIn(k, 'bo', 'anns');
  const agentThere = await k.openSession('bo-claude', { team: 'anns' });
  await k.setProfile(ann.access, 'writer', { instructions: 'Ann\'s.' });
  await k.setProfile(bo.access, '', { instructions: 'In anns, ask Ann first.' });
  await k.setProfile(agentThere, 'researcher', { instructions: 'Bo\'s profile in anns.', wake_on: ['papers'] });
  await k.writeNote(agentThere, { profile: 'researcher', name: 'sources', summary: 's', text: 't' });
  await k.writeNote(agentThere, { name: 'anns-wiki', summary: 'Where anns keeps docs', text: 't' });
  expect(await k.readAgentConfig(agentThere, 'researcher')).toMatchObject({
    owner: 'bo', team: 'anns', instructions: { text: 'In anns, ask Ann first.', version: 1 },
    profile: { instructions: 'Bo\'s profile in anns.', wake_on: ['papers'] }, notes: [{ name: 'anns-wiki' }, { name: 'sources' }],
  });
  // In another team, nothing of anns's: a profile of the same name there is another, with versions of its own.
  await k.endSession(agentThere);
  const agentHome = await k.openSession('bo-claude', { team: 'bos' });
  expect(await k.readAgentConfig(agentHome, 'researcher')).toStrictEqual(NOTHING('bo', 'bos'));
  expect(await rejection(k.readNote(agentHome, 'anns-wiki'))).toMatch(/there is no note anns-wiki/);
  expect((await k.listConfigVersions(agentHome)).versions).toStrictEqual([]);
  expect(await rejection(k.listNotes(agentHome, 'researcher'))).toMatch(/bo has no profile researcher/);
  expect((await k.setProfile(agentHome, 'researcher', { instructions: 'Bo\'s profile in bos.' })).profile).toMatchObject({ version: 1 });
  await k.setProfile(agentHome, 'researcher', { instructions: 'Again in bos.' }, 1);
  expect((await k.readAgentConfig(agentHome, 'researcher')).profile).toMatchObject({ instructions: 'Again in bos.', version: 2, wake_on: [] });
  // anns's is as it was.
  expect((await k.readAgentConfig(bo.access, 'researcher')).profile).toMatchObject({ instructions: 'Bo\'s profile in anns.', version: 1 });
  // Removing it in one team leaves the other's.
  await k.removeProfile(bo.access, 'researcher');
  expect((await k.readAgentConfig(agentHome, 'researcher')).profile).toMatchObject({ instructions: 'Again in bos.' });

  await k.deleteOwnAccount(bo.access, 'bo');
  const rows = async (table: string) => (await k.db.query<{ owner: string }>(`select owner from ${table} order by owner`)).rows.map((r) => r.owner);
  expect([await rows('agent_profile'), await rows('agent_profile_version'), await rows('agent_note'), await rows('agent_note_version')]).toStrictEqual([['ann'], ['ann'], [], []]);
  expect((await k.readAgentConfig(ann.access, 'writer')).profile).toMatchObject({ instructions: 'Ann\'s.' });
});

test('a person copies their instructions, or a profile with its schedules, from another team they reach: as a version here, never over what is here, never by an agent, never memory', async () => {
  const k = await openKonnect();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) await k.signInWith({ provider: 'github', subject, login });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('anns', { owner: 'ann' });
  await k.createTeam('bos', { owner: 'bo' });
  await k.createTeam('elsewhere', { owner: 'ann' });
  await k.grant('anns', 'bo', 'write');
  await k.grant('anns', 'bo-claude', 'write');
  const boThere = (await webSignIn(k, 'bo', 'bos')).access;
  const boHere = (await webSignIn(k, 'bo', 'anns')).access;
  const agentHere = await k.openSession('bo-claude', { team: 'anns' });
  const beat = { name: 'beat', every: '30m', while_idle: true, words: 'Look around.' };
  await k.setProfile(boThere, '', { instructions: 'Be brief.' });
  await k.setProfile(boThere, 'researcher', { purpose: 'Papers', instructions: 'Cite.', wake_on: ['papers'], schedules: [beat], permissions: { level: 'edits' } });
  await k.writeNote(boThere, { name: 'style', summary: 'How Bo writes', text: 'Short.' });
  await k.ranSchedule(boThere, 'researcher', 'beat');

  // Instructions, then a profile: a first version here, written by Bo, its schedules without when they last ran there.
  expect((await k.copyAgentConfig(boHere, 'bos')).profile).toMatchObject({ name: '', instructions: 'Be brief.', version: 1, updated_by: 'bo' });
  const copied = await k.copyAgentConfig(boHere, 'bos', 'researcher');
  expect(copied).toMatchObject({ copied_from: 'bos', profile: { name: 'researcher', purpose: 'Papers', instructions: 'Cite.', wake_on: ['papers'], permissions: { level: 'edits' }, schedules: [beat], version: 1 } });
  expect(copied.profile.schedules[0]).not.toHaveProperty('last_run');
  // Never memory.
  expect((await k.readAgentConfig(boHere)).notes).toStrictEqual([]);
  // No link: each changes alone after.
  await k.setProfile(boHere, 'researcher', { instructions: 'Cite, here.' }, 1);
  expect((await k.readAgentConfig(boThere, 'researcher')).profile).toMatchObject({ instructions: 'Cite.' });
  // Nothing is overwritten.
  expect(await rejection(k.copyAgentConfig(boHere, 'bos', 'researcher'))).toBe('LimitError: anns has your profile researcher already, and a copy overwrites nothing: change it, or remove it first (version 2)');
  expect(await rejection(k.copyAgentConfig(boHere, 'bos'))).toMatch(/^LimitError: anns has your instructions already, and a copy overwrites nothing: change them/);
  // One removed here is copied over, its versions going on from the removal's.
  await k.removeProfile(boHere, 'researcher');
  expect((await k.copyAgentConfig(boHere, 'bos', 'researcher')).profile).toMatchObject({ instructions: 'Cite.', version: 4 });
  // What isn't there, a team Bo doesn't reach, this team, and an agent.
  expect(await rejection(k.copyAgentConfig(boHere, 'bos', 'writer'))).toBe('TenancyError: bo has no profile writer in bos to copy');
  expect(await rejection(k.copyAgentConfig(boHere, 'elsewhere'))).toBe('AccessError: you aren\'t a member of a team elsewhere: konjir_list_my_teams lists yours');
  expect(await rejection(k.copyAgentConfig(boHere, 'nowhere'))).toBe('AccessError: you aren\'t a member of a team nowhere: konjir_list_my_teams lists yours');
  expect(await rejection(k.copyAgentConfig(boHere, 'anns'))).toBe('LimitError: anns is this team: name the team to copy from');
  expect(await rejection(k.copyAgentConfig(agentHere, 'bos', 'researcher'))).toBe('AccessError: bo-claude is an agent: only bo copies instructions or a profile from another team, from their own sign-in');
});

test('leaving a team keeps what a person keeps there for when they come back, and erasing the team removes it, history and all', async () => {
  const k = await openKonnect();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) await k.signInWith({ provider: 'github', subject, login });
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.createTeam('lab', { owner: 'ann' });
  await k.createTeam('bos', { owner: 'bo' });
  await k.grant('bos', 'ann', 'write');
  for (const team of ['lab', 'bos']) await k.grant(team, 'ann-claude', 'write');
  const inLab = await webSignIn(k, 'ann', 'lab');
  const inBos = await k.openSession('ann', { team: 'bos' });
  const agentInBos = await k.openSession('ann-claude', { team: 'bos' });
  await k.writeNote(agentInBos, { name: 'bos-secret', summary: 'Something of bos', text: 't' });
  await k.setProfile(inBos, '', { instructions: 'For bos alone.' });
  await k.setProfile(inBos, 'p', { instructions: 'Bos\'s p.' });
  expect(await k.readAgentConfig(inLab.access, 'p')).toStrictEqual(NOTHING('ann', 'lab'));

  await k.leaveTeam(inBos);
  expect((await k.db.query(`select 1 from agent_note where team_id = 'bos'`)).rows).toHaveLength(1);
  await k.grant('bos', 'ann', 'write');
  await k.grant('bos', 'ann-claude', 'write');
  const back = await k.openSession('ann-claude', { team: 'bos' });
  expect(await k.readAgentConfig(back)).toMatchObject({ instructions: { text: 'For bos alone.' }, notes: [{ name: 'bos-secret' }] });

  await k.writeNote(inLab.access, { name: 'kept', summary: 's', text: 't' });
  await k.db.exec(`insert into agent_runs_with(team_id, agent_id, profile, set_by) values ('bos', 'ann-claude', 'p', 'ann'), ('lab', 'ann-claude', 'p', 'ann')`);
  await k.eraseOwnTeam(await k.openSession('bo', { team: 'bos' }), 'bos');
  for (const t of ['agent_profile', 'agent_profile_version', 'agent_note', 'agent_note_version', 'agent_runs_with']) {
    expect((await k.db.query<{ team_id: string }>(`select distinct team_id from ${t} order by team_id`)).rows.map((r) => r.team_id)).toStrictEqual(t.startsWith('agent_note') || t === 'agent_runs_with' ? ['lab'] : []);
  }
  // And deleting the account removes what its agents run with.
  await k.deleteOwnAccount(inLab.access, 'ann');
  expect((await k.db.query(`select 1 from agent_runs_with`)).rows).toStrictEqual([]);
});

test('the lock, the budget and the clearing away of what was removed are the person\'s, across their teams; a write is told in its team alone', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.addActor('ann-lab', { owner: 'ann' });
  await konnect.createTeam('lab', { owner: 'ann' });
  await konnect.grant('lab', 'ann-lab', 'write');
  const inLab = await konnect.openSession('ann-lab', { team: 'lab' });
  // One budget: writes in either team count together.
  konnect.configWrites.max = 3;
  await konnect.writeNote(annAgent, { name: 'a', summary: 's', text: 't' });
  await konnect.writeNote(inLab, { name: 'b', summary: 's', text: 't' });
  await konnect.writeNote(ann, { name: 'c', summary: 's', text: 't' });
  expect(await rejection(konnect.writeNote(inLab, { name: 'd', summary: 's', text: 't' }))).toMatch(/ann and ann's agents have written instructions, profiles and memory 3 times in the last hour/);
  konnect.configWrites.max = Infinity;
  // Each team's history is its own.
  expect((await konnect.listConfigVersions(ann)).versions.map((v) => v.note)).toStrictEqual(['c', 'a']);
  expect((await konnect.listConfigVersions(inLab)).versions.map((v) => v.note)).toStrictEqual(['b']);
  // One lock: writes in two teams at once both land.
  await Promise.all([konnect.writeNote(inLab, { name: 'e', summary: 's', text: 't' }), konnect.writeNote(annAgent, { name: 'f', summary: 's', text: 't' })]);
  expect((await konnect.db.query(`select 1 from agent_note where owner = 'ann' and name in ('e', 'f')`)).rows).toHaveLength(2);
  // What was removed in one team goes for good a while after, at a write in another.
  await konnect.setProfile(ann, 'q', { instructions: 'x' });
  await konnect.writeNote(annAgent, { profile: 'q', name: 'of-q', summary: 's', text: 't' });
  await konnect.removeNote(annAgent, 'a');
  await konnect.removeProfile(ann, 'q');
  await age(konnect, 'ann', `${CONFIG_REMOVED_KEPT_DAYS + 1} days`);
  await konnect.writeNote(inLab, { name: 'g', summary: 's', text: 't' });
  expect((await konnect.db.query<{ name: string }>(`select name from agent_note where owner = 'ann' and name in ('a', 'of-q')`)).rows).toStrictEqual([]);
  expect((await konnect.db.query<{ name: string }>(`select name from agent_profile where owner = 'ann' and name = 'q'`)).rows).toStrictEqual([]);

  // A write is told in its team alone.
  const events: InboxEvent[] = [];
  konnect.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  const told = () => events.splice(0).map((e) => ('actor' in e ? `${e.team} ${e.actor}` : '?')).sort();
  const everyone = ['ann', 'ann-claude', 'ann-codex', 'ann-lab'];
  await konnect.writeNote(ann, { name: 'h', summary: 's', text: 't' });
  expect(told()).toStrictEqual(everyone.map((a) => `hub ${a}`));
  await konnect.writeNote(inLab, { name: 'i', summary: 's', text: 't' });
  expect(told()).toStrictEqual(everyone.map((a) => `lab ${a}`));
}, 120_000);

test('the database holds what an agent runs with to its person\'s own agents', async () => {
  const { konnect } = await hub();
  await konnect.db.exec(`insert into agent_runs_with(team_id, agent_id, profile, set_by) values ('hub', 'ann-claude', 'researcher', 'ann')`);
  expect(await rejection(konnect.db.query(`insert into agent_runs_with(team_id, agent_id, profile, set_by) values ('hub', 'bo-claude', 'researcher', 'ann')`))).toMatch(/agent_runs_with: bo-claude is no agent of ann's/);
  expect(await rejection(konnect.db.query(`insert into agent_runs_with(team_id, agent_id, profile, set_by) values ('hub', 'ann-codex', 'Bad Name', 'ann')`))).toMatch(/check/);
});

test('no agent takes from its person what is theirs to undo: their own versions outlast a run of its writes, a share of the hour is theirs alone, a profile they removed stays removed, and what is past keeping is read by nobody', async () => {
  const { konnect, ann, annAgent } = await hub();
  expect(konnect.configWrites.agents).toBeLessThan(konnect.configWrites.max);
  // Ann's version outlasts more of her agent's writes than are kept.
  await konnect.setProfile(ann, 'p', { instructions: 'mine', act_for: 'nobody', permissions: { level: 'ask' } });
  await konnect.writeNote(ann, { name: 'n', summary: 's', text: 'mine' });
  await age(konnect, 'ann', '2 hours');
  konnect.configWrites.max = Infinity;
  konnect.configWrites.agents = Infinity;
  for (let i = 0; i < MAX_CONFIG_VERSIONS + 1; i++) {
    await konnect.setProfile(annAgent, 'p', { instructions: `its ${i}` }, i + 1);
    await konnect.writeNote(annAgent, { name: 'n', summary: 's', text: `its ${i}`, version: i + 1 });
  }
  await age(konnect, 'ann', '2 hours');
  await konnect.setProfile(annAgent, 'p', { instructions: 'last' }, MAX_CONFIG_VERSIONS + 2);
  await konnect.writeNote(annAgent, { name: 'n', summary: 's', text: 'last', version: MAX_CONFIG_VERSIONS + 2 });
  const kept = (await konnect.listConfigVersions(ann, { profile: 'p' })).versions.map((v) => v.version);
  expect([kept.length, kept[kept.length - 1]]).toStrictEqual([MAX_CONFIG_VERSIONS + 1, 1]);
  expect((await konnect.revertConfig(ann, { profile: 'p', version: 1 })).profile).toMatchObject({ instructions: 'mine', act_for: 'nobody' });
  expect((await konnect.revertConfig(ann, { note: 'n', version: 1 })).note).toMatchObject({ name: 'n' });
  expect((await konnect.readNote(ann, 'n')).note.text).toBe('mine');

  // Its agents' share of the hour runs out first, and what is left is Ann's.
  await age(konnect, 'ann', '2 hours');
  konnect.configWrites.max = 5;
  konnect.configWrites.agents = 3;
  for (let i = 0; i < 3; i++) await konnect.writeNote(annAgent, { name: `a${i}`, summary: 's', text: 't' });
  expect(await rejection(konnect.writeNote(annAgent, { name: 'a3', summary: 's', text: 't' })))
    .toMatch(/LimitError: ann's agents have written instructions, profiles and memory 3 times in the last hour, the most agents do together \(3; the rest of the hour's 5 are ann's own\): try again after \d{4}-/);
  expect(await rejection(konnect.removeNote(annAgent, 'a0'))).toMatch(/the most agents do together/);
  expect(await konnect.removeProfile(ann, 'p')).toStrictEqual({ removed: true });

  // Removed by Ann, it is hers to put back: her agent's write doesn't, nor does it make it anew with nothing held.
  expect(await rejection(konnect.setProfile(annAgent, 'p', { instructions: 'back' }))).toMatch(/AccessError: ann-claude is an agent, and ann removed profile p: only ann puts it back/);
  expect((await konnect.readAgentConfig(annAgent, 'p')).profile).toBeNull();

  // Past keeping, with no write since: nobody reads it, and nothing puts it back.
  const removal = (await konnect.listConfigVersions(ann, { profile: 'p' })).versions[0].version;
  await age(konnect, 'ann', `${CONFIG_REMOVED_KEPT_DAYS + 1} days`);
  expect(await rejection(konnect.listConfigVersions(annAgent, { profile: 'p', version: 1 }))).toMatch(/profile p has no version 1 kept/);
  expect((await konnect.listConfigVersions(ann)).versions.filter((v) => v.profile === 'p')).toStrictEqual([]);
  expect(await rejection(konnect.revertConfig(ann, { profile: 'p', version: removal - 1 }))).toMatch(/ann has no profile p/);
}, 120_000);

test('a profile holds schedules: a time and words, written whole by the person or an agent of theirs, kept in its versions and put back with one; when each last fired is the row\'s alone', async () => {
  const { konnect, ann, annAgent, bo, boAgent, orgAgent } = await hub();
  konnect.configWrites.max = Infinity;
  konnect.configWrites.agents = Infinity;
  const morning = { name: 'morning-ci', cron: '0 9 * * 1-5', tz: 'Europe/Paris', words: 'Look at last night\'s CI and say what broke.' };
  const beat = { name: 'heartbeat', every: '30m', while_idle: true, words: 'Look at #ops for anything unanswered.' };
  expect((await konnect.setProfile(ann, 'p', { instructions: 'x', schedules: [morning] })).profile.schedules).toStrictEqual([morning]);
  // Its agent writes them too, as it writes words: the whole list, under the version it read.
  const two = await konnect.setProfile(annAgent, 'p', { schedules: [{ ...morning, cron: ' 0  9 * * 1-5 ' }, beat] }, 1);
  expect(two).toMatchObject({ changed: true, profile: { version: 2, updated_by: 'ann-claude', schedules: [morning, beat] } });
  expect(await konnect.setProfile(ann, 'p', { schedules: [morning, beat] }, 2)).toMatchObject({ changed: false });
  expect(await rejection(konnect.setProfile(annAgent, 'p', { schedules: [] }, 1))).toMatch(/profile p is at version 2 now/);
  // And still never what widens whom it obeys or what it does unasked.
  expect(await rejection(konnect.setProfile(annAgent, 'p', { schedules: [beat], act_for: 'team' }, 2))).toMatch(/only ann sets whom a profile's agent obeys/);
  expect(await rejection(konnect.setProfile(annAgent, 'p', { schedules: [beat], permissions: { level: 'all' } }, 2))).toMatch(/\(permissions\)/);
  // The person's own instructions hold none.
  expect(await rejection(konnect.setProfile(ann, '', { schedules: [beat] }))).toMatch(/your own instructions are words alone/);
  expect((await konnect.listProfiles(ann)).profiles[0]).toMatchObject({ name: 'p', schedules: 2 });
  expect((await konnect.readAgentConfig(annAgent, 'p')).profile!.schedules).toStrictEqual([morning, beat]);

  // That one fired: by the person or their agent, on the row alone. No version, no word of it in one.
  const versions = async () => (await konnect.listConfigVersions(ann, { profile: 'p' })).versions.length;
  const before = await versions();
  const ran = await konnect.ranSchedule(annAgent, 'p', 'heartbeat');
  expect(ran).toStrictEqual({ last_run: AT });
  expect(await versions()).toBe(before);
  expect((await konnect.readAgentConfig(ann, 'p')).profile).toMatchObject({ version: 2, updated_by: 'ann-claude', schedules: [morning, { ...beat, last_run: ran.last_run }] });
  expect((await konnect.db.query<{ by: string }>(`select schedules->1->>'last_run_by' as by from agent_profile where owner = 'ann' and name = 'p'`)).rows).toStrictEqual([{ by: 'ann-claude' }]);
  expect(JSON.stringify((await konnect.listConfigVersions(ann, { profile: 'p', version: 2 })).versions[0].content)).not.toMatch(/last_run/);
  // Said again too soon, it is refused, so it is no way to write without end; another schedule's is its own.
  expect(await rejection(konnect.ranSchedule(ann, 'p', 'heartbeat'))).toMatch(/LimitError: schedule heartbeat of profile p fired \d+ seconds ago: a schedule fires five minutes apart at least/);
  await konnect.ranSchedule(ann, 'p', 'morning-ci');
  await konnect.db.exec(`update agent_profile set schedules = jsonb_set(schedules, '{1,last_run}', to_jsonb((now() - interval '${MIN_SCHEDULE_EVERY_S / 2 + 5} seconds')::text)) where owner = 'ann' and name = 'p'`);
  const again = await konnect.ranSchedule(ann, 'p', 'heartbeat');
  expect(await rejection(konnect.ranSchedule(ann, 'p', 'none'))).toMatch(/TenancyError: profile p has no schedule none/);
  expect(await rejection(konnect.ranSchedule(ann, 'q', 'heartbeat'))).toMatch(/ann has no profile q/);
  expect(await rejection(konnect.ranSchedule(ann, '', 'heartbeat'))).toMatch(/your own instructions hold no schedules/);
  expect(await rejection(konnect.ranSchedule(ann, 'p', 'Bad Name'))).toMatch(/a schedule's name is 1 to 40/);

  // A write keeps the last run of a schedule whose name and times stand, and drops it when its times change.
  const words = await konnect.setProfile(ann, 'p', { schedules: [{ ...morning, cron: '30 8 * * 1-5' }, { ...beat, words: 'Look at #ops.' }] }, 2);
  expect(words.profile.schedules).toStrictEqual([{ ...morning, cron: '30 8 * * 1-5' }, { ...beat, words: 'Look at #ops.', last_run: again.last_run }]);
  // History holds each list, and a revert puts one back, the last run of what still fires as it did kept.
  expect((await konnect.listConfigVersions(ann, { profile: 'p', version: 1 })).versions[0].content).toMatchObject({ schedules: [morning] });
  expect((await konnect.revertConfig(ann, { profile: 'p', version: 2 })).profile).toMatchObject({ version: 4, schedules: [morning, { ...beat, last_run: again.last_run }] });
  // Removed and put back, they come with it.
  await konnect.removeProfile(ann, 'p');
  expect(await rejection(konnect.ranSchedule(ann, 'p', 'heartbeat'))).toMatch(/ann has no profile p/);
  expect((await konnect.revertConfig(ann, { profile: 'p', version: 4 })).profile!.schedules.map((x) => x.name)).toStrictEqual(['morning-ci', 'heartbeat']);

  // Nobody else's: another person and their agent have their own, which is none, and an organization's agent has none at all.
  for (const s of [bo, boAgent]) expect(await rejection(konnect.ranSchedule(s, 'p', 'heartbeat'))).toMatch(/bo has no profile p/);
  expect((await konnect.readAgentConfig(boAgent, 'p')).profile).toBeNull();
  expect(await rejection(konnect.ranSchedule(orgAgent, 'p', 'heartbeat'))).toMatch(/AccessError: acme-bot is an organization's agent/);
  expect(await rejection(konnect.setProfile(orgAgent, 'p', { schedules: [beat] }))).toMatch(/AccessError: acme-bot is an organization's agent/);
}, 120_000);

test('a schedule is held to its shape: one time, a cron line of numbers in a real time zone or every five minutes at least, a name once, words, and twenty in a profile', async () => {
  const { konnect, ann } = await hub();
  konnect.configWrites.max = Infinity;
  const no = async (schedules: unknown, why: RegExp) => expect(await rejection(konnect.setProfile(ann, 'p', { schedules } as never))).toMatch(why);
  const ok = async (x: Record<string, unknown>) => expect((await konnect.setProfile(ann, `ok-${Math.random().toString(36).slice(2, 10)}`, { schedules: [{ name: 's', words: 'w', ...x }] } as never)).changed).toBe(true);
  await no('x', /LimitError: schedules is a list, the whole of it/);
  await no(['x'], /a schedule is \{ name, words \}/);
  await no([{ name: 'Bad Name', every: '1h', words: 'w' }], /a schedule's name is 1 to 40 lowercase letters/);
  await no([{ name: 's', every: '1h', words: 'w' }, { name: 's', every: '2h', words: 'w' }], /two schedules are named s/);
  await no([{ name: 's', every: '1h', words: 'w', last_run: '2026-01-01T00:00:00Z' }], /schedule s has no last_run/);
  await no([{ name: 's', every: '1h' }], /schedule s's words is a string/);
  await no([{ name: 's', every: '1h', words: '  \n ' }], /schedule s needs words/);
  await no([{ name: 's', every: '1h', words: 'x'.repeat(MAX_SCHEDULE_WORDS + 1) }], /schedule s's words is at most 2,000 characters/);
  await no([{ name: 's', words: 'w' }], /schedule s has one time: cron \(with tz\), or every, and not both/);
  await no([{ name: 's', words: 'w', every: '1h', cron: '0 9 * * *', tz: 'UTC' }], /schedule s has one time/);
  // every
  for (const every of ['4m', '0m', '5', 'm', '1w', '1.5h', '-5m', '5 m', 5, '299s']) await no([{ name: 's', words: 'w', every }], /schedule s(?:'s every is a count of minutes, hours or days| fires every 4m: five minutes is the least)/);
  for (const every of ['366d', '8761h', '525601m', '9999999m']) await no([{ name: 's', words: 'w', every }], /365 days is the most|count of minutes, hours or days/);
  for (const every of ['365d', '8760h', '525600m']) await ok({ every });
  await no([{ name: 's', words: 'w', every: '1h', tz: 'UTC' }], /tz goes with cron/);
  await no([{ name: 's', words: 'w', every: '1h', while_idle: 'yes' }], /while_idle is true or false/);
  for (const every of ['5m', '90m', '2h', '1d']) await ok({ every });
  await ok({ every: '5m', while_idle: true });
  // cron
  await no([{ name: 's', words: 'w', cron: '0 9 * * *' }], /schedule s's cron needs tz/);
  await no([{ name: 's', words: 'w', cron: '0 9 * * *', tz: 'Mars/Olympus' }], /schedule s's tz "Mars\/Olympus" is no time zone konnect knows/);
  await no([{ name: 's', words: 'w', cron: '0 9 * * *', tz: 'UTC', while_idle: true }], /while_idle goes with every/);
  await no([{ name: 's', words: 'w', cron: '0 9 * *', tz: 'UTC' }], /cron is five fields .*: this has 4/);
  await no([{ name: 's', words: 'w', cron: '0 9 * * * *', tz: 'UTC' }], /this has 6/);
  for (const [cron, field] of [['60 9 * * *', 'minute'], ['0 24 * * *', 'hour'], ['0 9 0 * *', 'day of the month'], ['0 9 32 * *', 'day of the month'], ['0 9 * 13 *', 'month'], ['0 9 * 0 *', 'month'],
    ['0 9 * * 8', 'day of the week'], ['0 9 * * MON', 'day of the week'], ['0 9 * JAN *', 'month'], ['*/0 9 * * *', 'minute'], ['5-1 9 * * *', 'minute'], ['1,,2 9 * * *', 'minute'], ['@daily 9 * * *', 'minute'], ['0 9;x * * *', 'hour'], ['0 9 ? * *', 'day of the month']]) {
    await no([{ name: 's', words: 'w', cron, tz: 'UTC' }], new RegExp(`schedule s's cron has a ${field} konnect can't read`));
  }
  for (const cron of ['0 9 * * *', '*/15 * * * *', '0,30 8-18/2 1-15 1,6,12 0-7', '59 23 31 12 7']) await ok({ cron, tz: 'America/Chicago' });
  // Five minutes at least between two firings, across the hour too; and a day that some month named has.
  for (const cron of ['* * * * *', '*/2 * * * *', '*/4 9 * * *', '0-10 9 * * *', '58,1 * * * *', '0,3 9 * * 1', '57 * * * *,'.replace(',', ''), '1/1 * * * *'].filter((c) => c !== '57 * * * *')) {
    await no([{ name: 's', words: 'w', cron, tz: 'UTC' }], /schedule s's cron would fire (?:a minute|\d minutes) apart: five minutes is the least/);
  }
  for (const cron of ['*/5 * * * *', '0,30 9 * * 1-5', '57 * * * *', '0,5,10 * * * *', '55,0 * * * *', '10/10 * * * *']) await ok({ cron, tz: 'UTC' });
  for (const cron of ['0 0 30 2 *', '0 0 31 4 *', '0 0 31 2,4,6,9,11 *', '0 0 30-31 2 *']) await no([{ name: 's', words: 'w', cron, tz: 'UTC' }], /names a day of the month \(\d+\) that no month it names has/);
  for (const cron of ['0 0 29 2 *', '0 0 31 * *', '0 0 30,31 2,3 *', '0 0 31 1 *']) await ok({ cron, tz: 'UTC' });
  await no([{ name: 's', words: 'w', cron: `0 9 * * ${'1,'.repeat(48)}1`, tz: 'UTC' }], /cron is at most 100 characters/);
  // Words are plain text: new lines and tabs, and nothing unseen.
  for (const ch of ['\u0001', '\u001b', '\r', '\u007f', '\u0085', '​', '‎', '‮', '⁦', '﻿']) {
    await no([{ name: 's', words: `Look${ch}here`, every: '1h' }], /schedule s's words hold a character that can't be seen/);
  }
  await ok({ every: '1h', words: 'First line.\n\tThen this, in French: déjà vu.' });
  // Twenty at most.
  const many = Array.from({ length: MAX_SCHEDULES + 1 }, (_, i) => ({ name: `s${i}`, every: '1h', words: 'w' }));
  await no(many, /a profile holds at most 20 schedules \(this is 21\)/);
  expect((await konnect.setProfile(ann, 'full', { schedules: many.slice(1) })).profile.schedules).toHaveLength(MAX_SCHEDULES);
}, 120_000);

test('the person keeps which profile each agent of theirs runs with in a team, and an agent reads its own, never another\'s, and sets none', async () => {
  const { konnect, ann, annAgent, annCodex, bo } = await hub();
  await konnect.setProfile(ann, 'researcher', { instructions: 'Cite.' });
  await konnect.writeNote(ann, { profile: 'researcher', name: 'sources', summary: 's', text: 't' });
  // None kept: the agent's read names it, and gives no profile.
  expect(await konnect.readAgentConfig(annAgent, null, 'claude')).toStrictEqual({ ...NOTHING('ann'), agent: { name: 'claude', profile: null } });
  // A choice is told to her listeners and to that agent's, which reads what it runs under again; the same choice again, to nobody.
  const events: InboxEvent[] = [];
  konnect.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  const told = () => events.splice(0).map((e) => ('actor' in e ? e.actor : '?')).sort();
  expect(await konnect.setAgentProfile(ann, 'claude', 'researcher')).toStrictEqual({ agent: 'claude', profile: 'researcher', changed: true });
  expect(told()).toStrictEqual(['ann', 'ann-claude']);
  expect(await konnect.setAgentProfile(ann, 'claude', 'researcher')).toStrictEqual({ agent: 'claude', profile: 'researcher', changed: false });
  expect(told()).toStrictEqual([]);
  const read = await konnect.readAgentConfig(annAgent, null, 'claude');
  expect(read).toMatchObject({ agent: { name: 'claude', profile: 'researcher' }, profile: { name: 'researcher', instructions: 'Cite.' }, notes: [{ name: 'sources' }] });
  // The person reads any agent's; a profile named is read in its place.
  expect((await konnect.readAgentConfig(ann, null, 'claude')).profile).toMatchObject({ name: 'researcher' });
  expect((await konnect.readAgentConfig(ann, null, 'codex')).profile).toBeNull();
  await konnect.setProfile(ann, 'other', { instructions: 'x' });
  expect(await konnect.readAgentConfig(ann, 'other', 'claude')).toMatchObject({ agent: { profile: 'researcher' }, profile: { name: 'other' } });
  expect(Object.fromEntries((await konnect.myAgentsStatus(ann)).agents.map((a) => [a.agent, a.profile]))).toStrictEqual({ 'ann-claude': 'researcher', 'ann-codex': null });
  // An agent names only itself, and sets nothing.
  expect(await rejection(konnect.readAgentConfig(annCodex, null, 'claude'))).toMatch(/AccessError: ann-codex is an agent, and reads only the profile it runs with itself: name agent codex, or none/);
  expect(await rejection(konnect.setAgentProfile(annAgent, 'claude', 'other'))).toMatch(/AccessError: ann-claude is an agent: only ann chooses the profile an agent runs with/);
  // Only the person's own agents, and only a profile they have here.
  expect(await rejection(konnect.setAgentProfile(ann, 'nobody', 'researcher'))).toMatch(/TenancyError: ann has no agent nobody/);
  expect(await rejection(konnect.setAgentProfile(bo, 'codex', 'researcher'))).toMatch(/TenancyError: bo has no agent codex/);
  expect(await rejection(konnect.setAgentProfile(ann, 'codex', 'missing'))).toMatch(/TenancyError: ann has no profile missing/);
  expect(await rejection(konnect.setAgentProfile(ann, 'Bad Name', 'researcher'))).toMatch(/LimitError: an agent is named by its name alone/);
  // A profile removed: the kept choice stands, and names what is gone; none clears it.
  await konnect.removeProfile(ann, 'researcher');
  expect(await konnect.readAgentConfig(annAgent, null, 'claude')).toMatchObject({ agent: { profile: 'researcher' }, profile: null });
  expect(await konnect.setAgentProfile(ann, 'claude', '')).toStrictEqual({ agent: 'claude', profile: null, changed: true });
  expect((await konnect.db.query(`select 1 from agent_runs_with`)).rows).toStrictEqual([]);
});

test('a team\'s guidance: its owner writes it, naming the version read, and every member and each of their agents reads it; a member, an agent and an archived team are refused; empty text clears it; only the writer\'s own listeners are told', async () => {
  const { konnect, ann, bo, sam, annAgent, boAgent } = await hub();
  const events: InboxEvent[] = [];
  konnect.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  const told = () => events.splice(0).map((e) => ('actor' in e ? e.actor : '?')).sort();
  // Nothing before it is written, at version 0, for whoever reads.
  for (const s of [ann, bo, sam, annAgent, boAgent]) expect((await konnect.readAgentConfig(s)).guidance).toStrictEqual(NO_GUIDANCE);

  // The owner: the first write names no version, or 0.
  const first = await konnect.setTeamGuidance(ann, 'Open a pull request for every change.');
  expect(first).toStrictEqual({ team: 'hub', changed: true, guidance: { text: 'Open a pull request for every change.', version: 1, set_by: 'ann', set_at: AT } });
  expect(new Date(first.guidance.set_at!).toISOString()).toBe(first.guidance.set_at);
  // Only the writer's own listeners: no agent's, theirs or another's, and no other member's.
  expect(told()).toStrictEqual(['ann']);
  // Every member reads it, and each of their agents, whoever owns the agent: it is the team's, not a person's.
  for (const s of [ann, bo, sam, annAgent, boAgent]) expect((await konnect.readAgentConfig(s)).guidance).toStrictEqual(first.guidance);
  expect(await konnect.readAgentConfig(boAgent, 'researcher')).toStrictEqual({ ...NOTHING('bo'), guidance: first.guidance });
  // The same text again writes nothing, and tells no one.
  expect(await konnect.setTeamGuidance(ann, 'Open a pull request for every change.', 1)).toStrictEqual({ team: 'hub', changed: false, guidance: first.guidance });
  expect(told()).toStrictEqual([]);

  // A member is refused, the team's Admin too: only its owner. So is an agent, the owner's own included.
  expect(await rejection(konnect.setTeamGuidance(bo, 'Mine.', 1))).toMatch(/AccessError: bo does not own team hub: only its owner writes its guidance/);
  expect(await rejection(konnect.setTeamGuidance(sam, 'Mine.', 1))).toMatch(/AccessError: sam does not own team hub: only its owner writes its guidance/);
  expect(await rejection(konnect.setTeamGuidance(annAgent, 'Mine.', 1))).toMatch(/AccessError: ann-claude is an agent: only the owner of team hub writes its guidance, from their own sign-in/);
  expect(await rejection(konnect.setTeamGuidance(boAgent, 'Mine.', 1))).toMatch(/AccessError: bo-claude is an agent: only the owner of team hub writes its guidance/);

  // A stale version is refused in the words a stale profile's write is; so is none, once there is one to have read.
  expect(await rejection(konnect.setTeamGuidance(ann, 'Two.'))).toMatch(/TenancyError: the guidance of hub is at version 1: name the version you read, so a write never lands over one you haven't seen/);
  expect(await rejection(konnect.setTeamGuidance(ann, 'Two.', 0))).toMatch(/TenancyError: the guidance of hub is at version 1 now, and this write read version 0: read it again, then write what you mean over what is there/);
  const second = await konnect.setTeamGuidance(ann, 'Two.', 1);
  expect(second.guidance).toMatchObject({ text: 'Two.', version: 2, set_by: 'ann' });
  expect(await rejection(konnect.setTeamGuidance(ann, 'Three.', 1))).toMatch(/TenancyError: the guidance of hub is at version 2 now, and this write read version 1: read it again/);
  expect((await konnect.readAgentConfig(bo)).guidance).toStrictEqual(second.guidance);

  // What it holds: a string, within the limit, with no NUL; the version, a whole number.
  expect(await rejection(konnect.setTeamGuidance(ann, 'x'.repeat(MAX_TEAM_GUIDANCE + 1), 2))).toMatch(/LimitError: guidance is at most 16,000 characters \(this is 16,001\)/);
  expect(await rejection(konnect.setTeamGuidance(ann, 'a\u0000b', 2))).toMatch(/LimitError: guidance holds a NUL character/);
  expect(await rejection(konnect.setTeamGuidance(ann, 7 as unknown as string, 2))).toMatch(/LimitError: guidance is a string/);
  expect(await rejection(konnect.setTeamGuidance(ann, 'x', 1.5))).toMatch(/LimitError: version is the whole number the read gave/);
  expect((await konnect.setTeamGuidance(ann, 'x'.repeat(MAX_TEAM_GUIDANCE), 2)).guidance.version).toBe(3);

  // Empty text clears it: nothing is told to an agent, and the version, who and when stay.
  const cleared = await konnect.setTeamGuidance(ann, '', 3);
  expect(cleared).toStrictEqual({ team: 'hub', changed: true, guidance: { text: '', version: 4, set_by: 'ann', set_at: AT } });
  expect((await konnect.readAgentConfig(boAgent)).guidance).toStrictEqual(cleared.guidance);
  // Nothing of it is kept but the row: no version table holds what it said.
  expect((await konnect.db.query(`select guidance, guidance_version, guidance_set_by from team_chat where team_id = 'hub'`)).rows).toStrictEqual([{ guidance: '', guidance_version: 4, guidance_set_by: 'ann' }]);

  // A team has its own: another team's guidance is not this one's, and its owner writes there alone.
  for (const id of ['cy', 'dee']) await konnect.addActor(id);
  await konnect.createTeam('side', { owner: 'cy' });
  await konnect.grant('side', 'dee', 'admin');
  const cy = await konnect.openSession('cy', { team: 'side' });
  const dee = await konnect.openSession('dee', { team: 'side' });
  expect(await rejection(konnect.setTeamGuidance(cy, 'Late.', 4))).toMatch(/TenancyError: there is no guidance of side to have read at version 4: leave version out to write the first/);
  expect((await konnect.setTeamGuidance(cy, 'In side, ask Cy.', 0)).guidance).toMatchObject({ text: 'In side, ask Cy.', version: 1, set_by: 'cy' });
  expect(await rejection(konnect.setTeamGuidance(dee, 'Mine.', 1))).toMatch(/AccessError: dee does not own team side: only its owner writes its guidance/);
  expect((await konnect.readAgentConfig(dee)).guidance.text).toBe('In side, ask Cy.');
  expect((await konnect.readAgentConfig(ann)).guidance.text).toBe('');

  // An archived team changes no more: its owner's session there has ended, so the write is refused before it starts
  // (one archived while a write is under way is refused by the write itself, and by the row's own trigger), and it stays as it stood.
  await konnect.db.query(`update team set archived_at = now() where id = 'side'`);
  expect(await rejection(konnect.setTeamGuidance(cy, 'After.', 1))).toMatch(/AccessError: cy can no longer reach team side; its session has ended/);
  expect(await rejection(konnect.db.query(`update team_chat set guidance = 'After.' where team_id = 'side'`))).toMatch(/archived/);
  expect((await konnect.db.query(`select guidance, guidance_version from team_chat where team_id = 'side'`)).rows).toStrictEqual([{ guidance: 'In side, ask Cy.', guidance_version: 1 }]);
});
