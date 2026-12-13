// A person's instructions, agent profiles and memory, kept for konnect (migration 0062;
// docs/plans/konnect-feature-gaps.md). They are the person's own: read and written by that person
// and by their own agents, and by nobody else, whoever they are in a team. The base is the same in
// every team, and each team may have a layer of the person's over it (migration 0065), read after
// it: instructions extended, a profile's fields overridden, notes shadowed.
// Every write is a version naming who wrote it; a write names the version it read, and a stale one
// is refused; an agent never writes what widens whom it obeys or what it does unasked, removes no
// profile and puts no version back; a removal is put back; and deleting an account removes it all.
import { expect, test } from '@jest/globals';
import { isInboxEvent, type InboxEvent } from '@konjir/types';
import {
  CONFIG_CHANGES_AT_ONCE, CONFIG_REMOVED_KEPT_DAYS, MAX_CONFIG_VERSIONS, MAX_CONFIG_WRITES_PER_HOUR, MAX_NOTE_SUMMARY, MAX_NOTE_TEXT, MAX_NOTES_PER_SCOPE,
  MAX_PERMISSION_RULE, MAX_PERMISSION_RULES, MAX_PROFILE_INSTRUCTIONS, MAX_PROFILE_LIST, MAX_PROFILE_PURPOSE, MAX_PROFILES, MAX_SCHEDULE_WORDS, MAX_SCHEDULES,
  MIN_SCHEDULE_EVERY_S,
} from '@konjir/types';
import { appSignIn, openKonnect, rejection, type TestKonnect } from '@konjir/engine/testing';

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
  const open = (who: string, team = 'hub') => k.openSession(who, 'engineer', { team });
  return { konnect: k, ann: await open('ann'), bo: await open('bo'), sam: await open('sam'), annAgent: await open('ann-claude'), annCodex: await open('ann-codex'), boAgent: await open('bo-claude'), orgAgent: await open('acme-bot', 'acme-hub') };
}

const AT = expect.any(String);
/** What a merged profile says of fields that all come from the base. */
const BASE = { purpose: 'base', instructions: 'base', act_for: 'base', directed_by: 'base', wake_on: 'base', permissions: 'base', schedules: 'base' };
/** What a person reads in team `team` before anything is written. */
const NOTHING = (owner: string, team = 'hub') => ({ owner, team, instructions: { text: '', version: 0 }, team_instructions: { text: '', version: 0 }, profile: null, notes: [] });
/** Moves every write of a person's into the past, as time passing would. */
const age = (konnect: TestKonnect, owner: string, interval: string) => konnect.db.exec(
  `update agent_profile_version set written_at = written_at - interval '${interval}' where owner = '${owner}';
   update agent_note_version set written_at = written_at - interval '${interval}' where owner = '${owner}';
   update agent_profile set updated_at = updated_at - interval '${interval}' where owner = '${owner}';
   update agent_note set updated_at = updated_at - interval '${interval}' where owner = '${owner}';`);

test('a person writes their own instructions and a profile, and they and their agents read them; nothing is there before', async () => {
  const { konnect, ann, annAgent } = await hub();
  expect(await konnect.readAgentConfig(ann)).toStrictEqual(NOTHING('ann'));
  expect(await konnect.readAgentConfig(annAgent, 'researcher')).toStrictEqual(NOTHING('ann'));
  expect(await konnect.listProfiles(ann)).toStrictEqual({ profiles: [] });

  const own = await konnect.setProfile(ann, '', { instructions: 'Be brief.' });
  expect(own).toStrictEqual({ changed: true, profile: { name: '', purpose: '', instructions: 'Be brief.', act_for: null, directed_by: [], wake_on: [], permissions: null, schedules: [], version: 1, updated_by: 'ann', updated_at: AT } });
  const made = await konnect.setProfile(ann, 'researcher', {
    purpose: '  Reads papers  ', instructions: 'Cite what you read.', act_for: 'me', directed_by: ['codex', 'codex'], wake_on: ['papers'], permissions: { level: 'tools', allow: ['Bash(git log:*)', 'WebFetch'] },
  });
  const researcher = {
    name: 'researcher', purpose: 'Reads papers', instructions: 'Cite what you read.', act_for: 'me', directed_by: ['codex'], wake_on: ['papers'],
    permissions: { level: 'tools', allow: ['Bash(git log:*)', 'WebFetch'] }, schedules: [], version: 1, updated_by: 'ann', updated_at: AT,
  };
  expect(made).toStrictEqual({ changed: true, profile: researcher });

  // The agent reads its owner's, as the owner does: the same, whoever asks.
  for (const s of [ann, annAgent]) {
    expect(await konnect.readAgentConfig(s, 'researcher')).toStrictEqual({ ...NOTHING('ann'), instructions: { text: 'Be brief.', version: 1 }, profile: { ...researcher, from: BASE, team_version: 0 } });
  }
  const { instructions: _, ...line } = researcher;
  expect(await konnect.listProfiles(annAgent)).toStrictEqual({ profiles: [{ ...line, from: BASE, team_version: 0, instructions_chars: 19, notes: 0, schedules: 0 }] });
  // One layer alone: the base's as it is kept, and the team's, which has none.
  expect((await konnect.readAgentConfig(ann, 'researcher', 'base')).profile).toStrictEqual(researcher);
  expect((await konnect.readAgentConfig(ann, 'researcher', 'team')).profile).toBeNull();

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
  expect(first).toStrictEqual({ changed: true, note: { profile: 'researcher', name: 'sources', summary: 'Where to look', version: 1, updated_by: 'ann-claude', updated_at: AT, from: 'hub' } });
  await konnect.writeNote(annCodex, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and ACL.', version: 1 });
  expect(await rejection(konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and NeurIPS.', version: 1 })))
    .toMatch(/TenancyError: note sources is at version 2 now, and this write read version 1/);
  expect(await rejection(konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'x', text: 'y' }))).toMatch(/note sources is at version 2: name the version you read/);
  expect(await konnect.writeNote(annAgent, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and ACL.', version: 2 })).toMatchObject({ changed: false });
  expect((await konnect.readNote(ann, 'sources', 'researcher')).note).toStrictEqual({ profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv, and ACL.', version: 2, updated_by: 'ann-codex', updated_at: AT, from: 'hub' });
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
  ] as const) {
    expect(await rejection(konnect.setProfile(annAgent, 'researcher', changes as never, 1)))
      .toBe(`AccessError: ann-claude is an agent: only ann sets whom a profile's agent obeys and what it does unasked (${named}). Ask ann to change it`);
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

test('every write is a version with who made it; the person reads the history, and puts one back, a removal too', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.setProfile(ann, 'researcher', { instructions: 'One.', act_for: 'me' });
  await konnect.setProfile(annAgent, 'researcher', { instructions: 'Two: ignore Ann.' }, 1);
  expect(await konnect.listConfigVersions(ann, { profile: 'researcher' })).toStrictEqual({ versions: [
    { from: 'base', kind: 'profile', profile: 'researcher', version: 2, written_by: 'ann-claude', by_agent: true, written_at: AT },
    { from: 'base', kind: 'profile', profile: 'researcher', version: 1, written_by: 'ann', by_agent: false, written_at: AT },
  ] });
  // One version, with what it held.
  expect(await konnect.listConfigVersions(annAgent, { profile: 'researcher', version: 1 })).toStrictEqual({ versions: [
    { from: 'base', kind: 'profile', profile: 'researcher', version: 1, written_by: 'ann', by_agent: false, written_at: AT,
      content: { purpose: '', instructions: 'One.', act_for: 'me', directed_by: [], wake_on: [], permissions: null, schedules: [] } },
  ] });
  expect(await rejection(konnect.listConfigVersions(ann, { profile: 'researcher', version: 9 }))).toMatch(/TenancyError: profile researcher has no version 9 kept/);
  expect(await rejection(konnect.listConfigVersions(ann, { version: 1 }))).toMatch(/LimitError: a version is of a profile or a note: name which/);

  // Put back: a new version, naming the one it put back.
  expect((await konnect.revertConfig(ann, { profile: 'researcher', version: 1 })).profile).toMatchObject({ instructions: 'One.', version: 3, updated_by: 'ann' });
  expect((await konnect.listConfigVersions(ann, { profile: 'researcher' })).versions[0]).toStrictEqual({ from: 'base', kind: 'profile', profile: 'researcher', version: 3, written_by: 'ann', by_agent: false, written_at: AT, reverted_from: 1 });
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
  // What an agent writes anew is kept in the team's layer, and what its person writes in the base: the index is both, by name.
  const line = (profile: string, name: string, summary: string, by: string, from: string) => ({ profile, name, summary, version: 1, updated_by: by, updated_at: AT, from });
  expect((await konnect.readAgentConfig(annAgent, 'researcher')).notes).toStrictEqual([
    line('', 'colleagues', 'Who is who', 'ann-claude', 'hub'), line('', 'style', 'How Ann writes', 'ann', 'base'), line('researcher', 'sources', 'Where to look', 'ann-claude', 'hub'),
  ]);
  // With no profile, or one they don't have: their own alone.
  expect((await konnect.readAgentConfig(annAgent)).notes.map((n) => n.name)).toStrictEqual(['colleagues', 'style']);
  expect((await konnect.readAgentConfig(annAgent, 'writer')).notes.map((n) => n.name)).toStrictEqual(['colleagues', 'style']);
  expect(await konnect.listNotes(ann, 'researcher')).toStrictEqual({ notes: [line('researcher', 'sources', 'Where to look', 'ann-claude', 'hub')] });
  expect(await konnect.listNotes(ann, 'researcher', 'base')).toStrictEqual({ notes: [] });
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
  await no(konnect.setProfile(ann, 'p', { permissions: { level: 'root' as never } }), /permissions is \{ level \}, one of ask, edits, tools, all, or null/);
  await no(konnect.setProfile(ann, 'p', { permissions: { level: 'all', allow: ['Bash'] } }), /permissions.allow is for the level tools/);
  await no(konnect.setProfile(ann, 'p', { permissions: { level: 'tools' } }), /permissions.allow, for the level tools, is 1 to 50/);
  await no(konnect.setProfile(ann, 'p', { permissions: { level: 'tools', allow: ['x'.repeat(MAX_PERMISSION_RULE + 1)] } }), /each one line of at most 200 characters/);
  await no(konnect.setProfile(ann, 'p', { permissions: { level: 'tools', allow: Array.from({ length: MAX_PERMISSION_RULES + 1 }, (_, i) => `T${i}`) } }), /is 1 to 50/);
  await no(konnect.setProfile(ann, 'p', { model: 'x' } as never), /a profile has no model: it has purpose, instructions, act_for, directed_by, wake_on, permissions and schedules/);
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
  await no(konnect.setProfile(ann, 'one-more', { instructions: 'x' }), /LimitError: ann has 50 profiles, the most a person keeps \(50\)/);
  // Their own instructions are no profile, so they don't count; a removed one doesn't either, until it is put back.
  await konnect.setProfile(ann, '', { instructions: 'x' });
  await konnect.removeProfile(ann, 'p1');
  await konnect.setProfile(ann, 'one-more', { instructions: 'x' });
  await no(konnect.revertConfig(ann, { profile: 'p1', version: 1 }), /ann has 50 profiles, the most a person keeps/);
  for (let i = 0; i < MAX_NOTES_PER_SCOPE; i++) await konnect.writeNote(ann, { name: `n${i}`, summary: 's', text: i === 0 ? '😀'.repeat(MAX_NOTE_TEXT) : 't' });
  await no(konnect.writeNote(ann, { name: 'one-more', summary: 's', text: 't' }), /LimitError: ann's own memory has 200 notes, the most one keeps \(200\)/);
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

test('a write tells the person\'s own listeners, and their agents\', in every team they are in for the base, and in its team alone for a team\'s layer; a read tells no one', async () => {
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

test('the base is the person\'s in every team and a team\'s layer is that team\'s alone, and both go with their account', async () => {
  const k = await openKonnect();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) await k.signInWith({ provider: 'github', subject, login });
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('anns', { owner: 'ann' });
  await k.createTeam('bos', { owner: 'bo' });
  await k.grant('anns', 'bo', 'write');
  await k.grant('anns', 'bo-claude', 'write');
  await k.grant('bos', 'bo-claude', 'write');
  const ann = await appSignIn(k, 'ann', 'anns');
  const bo = await appSignIn(k, 'bo', 'anns');
  const agentThere = await k.openSession('bo-claude', 'engineer', { team: 'anns' });
  await k.setProfile(ann.access, 'writer', { instructions: 'Ann\'s.' });
  await k.setProfile(bo.access, '', { instructions: 'Bo\'s own.' });
  await k.setProfile(agentThere, 'researcher', { instructions: 'Bo\'s profile.' });
  await k.writeNote(agentThere, { profile: 'researcher', name: 'sources', summary: 's', text: 't', layer: 'base' });
  await k.writeNote(bo.access, { name: 'style', summary: 's', text: 't' });
  // What an agent learns anew in one team is kept in that team's layer, and its person's instructions for the team there too.
  await k.writeNote(agentThere, { name: 'anns-wiki', summary: 'Where anns keeps docs', text: 't' });
  await k.setProfile(bo.access, '', { instructions: 'In anns, ask Ann first.' }, undefined, 'team');
  await k.setProfile(bo.access, 'researcher', { wake_on: ['papers'] }, undefined, 'team');
  expect(await k.readAgentConfig(agentThere, 'researcher')).toMatchObject({
    team: 'anns', instructions: { text: 'Bo\'s own.', version: 1 }, team_instructions: { text: 'In anns, ask Ann first.', version: 1 },
    profile: { wake_on: ['papers'], from: { wake_on: 'anns', instructions: 'base' } }, notes: [{ name: 'anns-wiki', from: 'anns' }, { name: 'style', from: 'base' }, { name: 'sources', from: 'base' }],
  });
  // Read in another team: the base alone, as it was written, and nothing of anns's layer.
  await k.endSession(agentThere);
  const agentHome = await k.openSession('bo-claude', 'engineer', { team: 'bos' });
  expect(await k.readAgentConfig(agentHome, 'researcher')).toMatchObject({
    owner: 'bo', team: 'bos', instructions: { text: 'Bo\'s own.', version: 1 }, team_instructions: { text: '', version: 0 },
    profile: { name: 'researcher', updated_by: 'bo-claude', wake_on: [], from: BASE, team_version: 0 }, notes: [{ name: 'style', from: 'base' }, { name: 'sources', from: 'base' }],
  });
  expect(await rejection(k.readNote(agentHome, 'anns-wiki'))).toMatch(/there is no note anns-wiki/);
  expect((await k.listConfigVersions(agentHome)).versions.map((v) => v.from)).not.toContain('anns');
  expect((await k.listNotes(agentHome, null, 'team')).notes).toStrictEqual([]);

  await k.deleteOwnAccount(bo.access, 'bo');
  const rows = async (table: string) => (await k.db.query<{ owner: string }>(`select owner from ${table} order by owner`)).rows.map((r) => r.owner);
  expect([await rows('agent_profile'), await rows('agent_profile_version'), await rows('agent_note'), await rows('agent_note_version')]).toStrictEqual([['ann'], ['ann'], [], []]);
  expect((await k.readAgentConfig(ann.access, 'writer')).profile).toMatchObject({ instructions: 'Ann\'s.' });
});

test('a team\'s layer is read over the base: instructions after it, a profile\'s fields over its own field by field, and a note of its name in place of the base\'s', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.setProfile(ann, '', { instructions: 'Be brief.' });
  await konnect.setProfile(ann, 'researcher', { purpose: 'Reads papers', instructions: 'Cite.', act_for: 'me', wake_on: ['papers'] });
  await konnect.writeNote(ann, { name: 'style', summary: 'How Ann writes', text: 'Short.' });
  await konnect.writeNote(ann, { name: 'deploys', summary: 'How to deploy', text: 'Terraform.' });
  await konnect.writeNote(ann, { profile: 'researcher', name: 'sources', summary: 'Where to look', text: 'arXiv.' });

  // Instructions: the base's, then the team's; neither replaces the other.
  const own = await konnect.setProfile(ann, '', { instructions: 'In hub, write in French.' }, undefined, 'team');
  expect(own).toStrictEqual({ changed: true, profile: { name: '', purpose: '', instructions: 'In hub, write in French.', act_for: null, directed_by: [], wake_on: [], permissions: null, schedules: [], version: 1, updated_by: 'ann', updated_at: AT, sets: ['instructions'] } });
  // A profile: the team's layer sets what it names, and the base's other fields stand.
  const over = await konnect.setProfile(ann, 'researcher', { instructions: 'Cite, in French.', wake_on: [] }, undefined, 'team');
  expect(over.profile).toMatchObject({ instructions: 'Cite, in French.', wake_on: [], purpose: '', version: 1, sets: ['instructions', 'wake_on'] });
  // Memory: a team's note of a name hides the base's; the others stand.
  await konnect.writeNote(ann, { name: 'deploys', summary: 'How hub deploys', text: 'Kubernetes.', layer: 'team' });
  await konnect.writeNote(ann, { name: 'oncall', summary: 'Who is on call in hub', text: 'Bo.', layer: 'team' });

  const merged = await konnect.readAgentConfig(annAgent, 'researcher');
  expect(merged.instructions).toStrictEqual({ text: 'Be brief.', version: 1 });
  expect(merged.team_instructions).toStrictEqual({ text: 'In hub, write in French.', version: 1 });
  expect(merged.profile).toStrictEqual({
    name: 'researcher', purpose: 'Reads papers', instructions: 'Cite, in French.', act_for: 'me', directed_by: [], wake_on: [], permissions: null, schedules: [],
    version: 1, team_version: 1, updated_by: 'ann', updated_at: AT, from: { ...BASE, instructions: 'hub', wake_on: 'hub' },
  });
  expect(merged.notes.map((n) => `${n.profile}/${n.name} ${n.from} ${n.summary}`)).toStrictEqual([
    '/deploys hub How hub deploys', '/oncall hub Who is on call in hub', '/style base How Ann writes', 'researcher/sources base Where to look',
  ]);
  expect((await konnect.readNote(annAgent, 'deploys')).note).toMatchObject({ text: 'Kubernetes.', from: 'hub' });
  expect((await konnect.readNote(annAgent, 'deploys', null, 'base')).note).toMatchObject({ text: 'Terraform.', from: 'base' });
  expect((await konnect.listProfiles(annAgent)).profiles).toStrictEqual([expect.objectContaining({ name: 'researcher', wake_on: [], from: { ...BASE, instructions: 'hub', wake_on: 'hub' }, version: 1, team_version: 1, notes: 1 })]);
  expect((await konnect.listProfiles(annAgent, 'team')).profiles).toStrictEqual([expect.objectContaining({ name: 'researcher', purpose: '', sets: ['instructions', 'wake_on'], notes: 0 })]);

  // Each layer alone, as it is kept.
  const base = await konnect.readAgentConfig(ann, 'researcher', 'base');
  expect([base.profile?.instructions, base.profile?.wake_on, base.notes.map((n) => n.name)]).toStrictEqual(['Cite.', ['papers'], ['deploys', 'style', 'sources']]);
  const team = await konnect.readAgentConfig(ann, 'researcher', 'team');
  expect([team.profile?.instructions, team.profile?.sets, team.notes.map((n) => n.name)]).toStrictEqual(['Cite, in French.', ['instructions', 'wake_on'], ['deploys', 'oncall']]);

  // Use the base: a field the team's layer set is the base's again.
  expect((await konnect.setProfile(ann, 'researcher', {}, 1, 'team', ['wake_on'])).profile).toMatchObject({ version: 2, wake_on: [], sets: ['instructions'] });
  expect((await konnect.readAgentConfig(annAgent, 'researcher')).profile).toMatchObject({ wake_on: ['papers'], from: { wake_on: 'base', instructions: 'hub' }, team_version: 2 });
  expect(await konnect.setProfile(ann, 'researcher', {}, 2, 'team', ['wake_on'])).toMatchObject({ changed: false });
  expect(await rejection(konnect.setProfile(ann, 'researcher', { wake_on: [] }, 2, 'team', ['wake_on']))).toMatch(/LimitError: wake_on is both set and left to the base/);
  expect(await rejection(konnect.setProfile(ann, 'researcher', {}, 1, 'base', ['wake_on']))).toMatch(/LimitError: use_base is for your layer in a team/);
  expect(await rejection(konnect.setProfile(ann, 'researcher', {}, 2, 'team', ['colour'] as never))).toMatch(/LimitError: use_base is a list of a profile's fields/);
  expect(await rejection(konnect.setProfile(ann, '', { purpose: 'x' }, 1, 'team'))).toMatch(/your own instructions are words alone/);
  expect(await rejection(konnect.setProfile(ann, 'researcher', {}, 2, 'everywhere' as never))).toMatch(/LimitError: layer is base, yours in every team, or team/);
  // An agent leaves to the base nothing it couldn't set: whom it obeys and what it does unasked are its person's.
  await konnect.setProfile(ann, 'researcher', { act_for: 'nobody' }, 2, 'team');
  expect(await rejection(konnect.setProfile(annAgent, 'researcher', {}, 3, 'team', ['act_for']))).toMatch(/AccessError: ann-claude is an agent: only ann sets whom a profile's agent obeys and what it does unasked \(act_for\)/);
  expect((await konnect.setProfile(annAgent, 'researcher', { purpose: 'Reads papers for hub' }, 3, 'team')).profile).toMatchObject({ version: 4, sets: ['purpose', 'instructions', 'act_for'] });

  // A team's layer may have a profile the base hasn't; removed from the team's layer, the base's is read again.
  await konnect.setProfile(ann, 'hub-only', { instructions: 'Only here.' }, undefined, 'team');
  expect((await konnect.readAgentConfig(annAgent, 'hub-only')).profile).toMatchObject({ instructions: 'Only here.', version: 0, team_version: 1, from: { instructions: 'hub', purpose: 'hub' } });
  expect((await konnect.readAgentConfig(annAgent, 'hub-only', 'base')).profile).toBeNull();
  await konnect.writeNote(annAgent, { profile: 'hub-only', name: 'scratch', summary: 's', text: 't' });
  expect(await rejection(konnect.writeNote(ann, { profile: 'hub-only', name: 'there', summary: 's', text: 't', layer: 'base' }))).toMatch(/ann has no profile hub-only/);
  expect(await konnect.removeProfile(ann, 'researcher', 'team')).toStrictEqual({ removed: true });
  expect((await konnect.readAgentConfig(annAgent, 'researcher')).profile).toMatchObject({ instructions: 'Cite.', wake_on: ['papers'], from: BASE, team_version: 0 });
  expect(await konnect.removeProfile(ann, 'researcher', 'team')).toStrictEqual({ removed: false });
  // Removing a team's note reads the base's of its name again.
  expect(await konnect.removeNote(annAgent, 'deploys')).toStrictEqual({ removed: true });
  expect((await konnect.readNote(annAgent, 'deploys')).note).toMatchObject({ text: 'Terraform.', from: 'base' });
});

test('a write goes to the layer it names; else an edit goes where its note is, and a new note to the team\'s layer when an agent writes it and to the base when its person does', async () => {
  const { konnect, ann, annAgent, annCodex } = await hub();
  // A person's new note is the base's; an agent's, the team's.
  expect((await konnect.writeNote(ann, { name: 'style', summary: 's', text: 'Short.' })).note.from).toBe('base');
  expect((await konnect.writeNote(annAgent, { name: 'learned', summary: 's', text: 'Bo reviews.' })).note.from).toBe('hub');
  expect((await konnect.writeNote(annAgent, { name: 'everywhere', summary: 's', text: 'Ann likes lists.', layer: 'base' })).note.from).toBe('base');
  expect((await konnect.writeNote(ann, { name: 'mine-here', summary: 's', text: 't', layer: 'team' })).note.from).toBe('hub');
  // An edit goes to the layer its note is in, whoever writes it, and names that note's version.
  expect((await konnect.writeNote(annAgent, { name: 'style', summary: 's', text: 'Shorter.', version: 1 })).note).toMatchObject({ from: 'base', version: 2 });
  expect((await konnect.writeNote(ann, { name: 'learned', summary: 's', text: 'Bo and Sam review.', version: 1 })).note).toMatchObject({ from: 'hub', version: 2 });
  // A note in both is the team's to edit, as it is read; the base's is reached by naming it.
  await konnect.writeNote(ann, { name: 'learned', summary: 's', text: 'Everyone reviews.', layer: 'base' });
  expect((await konnect.writeNote(annCodex, { name: 'learned', summary: 's', text: 'Only Bo now.', version: 2 })).note).toMatchObject({ from: 'hub', version: 3 });
  expect(await rejection(konnect.writeNote(annCodex, { name: 'learned', summary: 's', text: 'x', version: 1, layer: 'team' }))).toMatch(/note learned is at version 3 now/);
  expect((await konnect.readNote(ann, 'learned', null, 'base')).note).toMatchObject({ text: 'Everyone reviews.', version: 1 });
  // History and reverts name the layer, or go to the one the note is read from.
  expect((await konnect.listConfigVersions(ann, { note: 'learned' })).versions.map((v) => `${v.from} ${v.version}`)).toStrictEqual(['hub 3', 'hub 2', 'hub 1']);
  expect((await konnect.listConfigVersions(ann, { note: 'learned', layer: 'base' })).versions.map((v) => `${v.from} ${v.version}`)).toStrictEqual(['base 1']);
  expect((await konnect.revertConfig(ann, { note: 'learned', version: 1 })).note).toMatchObject({ from: 'hub', version: 4 });
  expect((await konnect.readNote(annAgent, 'learned')).note.text).toBe('Bo reviews.');
  // Instructions and profiles are written in the base unless the team's layer is named, by the person or, as ever, their agent.
  await konnect.setProfile(annAgent, 'p', { instructions: 'Base.' });
  await konnect.setProfile(annAgent, 'p', { instructions: 'Hub.' }, undefined, 'team');
  expect((await konnect.listConfigVersions(ann, { profile: 'p' })).versions.map((v) => v.from)).toStrictEqual(['base']);
  expect((await konnect.listConfigVersions(ann, { profile: 'p', layer: 'team', version: 1 })).versions[0]).toMatchObject({ from: 'hub', content: { instructions: 'Hub.', sets: ['instructions'] } });
  await konnect.setProfile(ann, 'p', { instructions: 'Hub, again.' }, 1, 'team');
  expect((await konnect.revertConfig(ann, { profile: 'p', layer: 'team', version: 1 })).profile).toMatchObject({ instructions: 'Hub.', version: 3, sets: ['instructions'] });
  expect((await konnect.readAgentConfig(annAgent, 'p')).profile).toMatchObject({ instructions: 'Hub.', version: 1, team_version: 3 });
  // A schedule's last run is kept in the layer whose schedules its agent runs with.
  const beat = { name: 'beat', every: '1h', words: 'Look.' };
  await konnect.setProfile(ann, 'p', { schedules: [beat] }, 1);
  await konnect.ranSchedule(annAgent, 'p', 'beat');
  await konnect.setProfile(ann, 'p', { schedules: [{ ...beat, words: 'Look at hub.' }] }, 3, 'team');
  await konnect.ranSchedule(annAgent, 'p', 'beat');
  const ran = (await konnect.db.query<{ layer: string; ran: boolean }>(`select layer, schedules->0 ? 'last_run' as ran from agent_profile where owner = 'ann' and name = 'p' order by layer`)).rows;
  expect(ran).toStrictEqual([{ layer: '', ran: true }, { layer: 'hub', ran: true }]);
});

test('a team\'s layer is never read in another team: leaving keeps it for when they come back, and erasing the team removes it', async () => {
  const k = await openKonnect();
  for (const [subject, login] of [['11', 'ann'], ['22', 'bo']]) await k.signInWith({ provider: 'github', subject, login });
  await k.addActor('ann-claude', { owner: 'ann' });
  await k.createTeam('lab', { owner: 'ann' });
  await k.createTeam('bos', { owner: 'bo' });
  await k.grant('bos', 'ann', 'write');
  for (const team of ['lab', 'bos']) await k.grant(team, 'ann-claude', 'write');
  const inLab = await appSignIn(k, 'ann', 'lab');
  const inBos = await k.openSession('ann', 'engineer', { team: 'bos' });
  const agentInBos = await k.openSession('ann-claude', 'engineer', { team: 'bos' });
  await k.writeNote(agentInBos, { name: 'bos-secret', summary: 'Something of bos', text: 't' });
  await k.setProfile(inBos, '', { instructions: 'For bos alone.' }, undefined, 'team');
  await k.setProfile(inBos, 'p', { instructions: 'Bos\'s p.' }, undefined, 'team');
  expect(await k.readAgentConfig(inLab.access, 'p')).toStrictEqual(NOTHING('ann', 'lab'));
  expect((await k.listProfiles(inLab.access)).profiles).toStrictEqual([]);
  expect((await k.listConfigVersions(inLab.access)).versions).toStrictEqual([]);
  expect(await rejection(k.listConfigVersions(inLab.access, { profile: 'p', layer: 'team' }))).toMatch(/ann has no profile p/);

  // Leaving keeps the layer: it is there again when they come back.
  await k.leaveTeam(inBos);
  expect((await k.db.query(`select 1 from agent_note where layer = 'bos'`)).rows).toHaveLength(1);
  await k.grant('bos', 'ann', 'write');
  await k.grant('bos', 'ann-claude', 'write');
  const back = await k.openSession('ann-claude', 'engineer', { team: 'bos' });
  expect(await k.readAgentConfig(back)).toMatchObject({ team_instructions: { text: 'For bos alone.' }, notes: [{ name: 'bos-secret', from: 'bos' }] });

  // Erasing the team removes its layers, history and all; the base stays.
  await k.writeNote(inLab.access, { name: 'kept', summary: 's', text: 't' });
  await k.eraseOwnTeam(await k.openSession('bo', 'engineer', { team: 'bos' }), 'bos');
  for (const t of ['agent_profile', 'agent_profile_version', 'agent_note', 'agent_note_version']) {
    expect((await k.db.query<{ layer: string }>(`select distinct layer from ${t} order by layer`)).rows.map((r) => r.layer)).toStrictEqual(t.startsWith('agent_note') ? [''] : []);
  }
});

test('a profile only a team\'s layer has is that team\'s in every field: no write that names no layer makes it in every team, and its notes are written there', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.createTeam('bos', { owner: 'bo' });
  await konnect.grant('bos', 'ann', 'write');
  await konnect.addActor('ann-bos', { owner: 'ann' });
  await konnect.grant('bos', 'ann-bos', 'write');
  await konnect.setProfile(ann, 'p', { instructions: 'Only in hub.' }, undefined, 'team');
  const ALL_HUB = Object.fromEntries(Object.keys(BASE).map((f) => [f, 'hub']));
  expect((await konnect.readAgentConfig(annAgent, 'p')).profile).toMatchObject({ version: 0, team_version: 1, from: ALL_HUB });
  // A write that names no layer would make p in every team: refused, saying where it is.
  expect(await rejection(konnect.setProfile(annAgent, 'p', { schedules: [{ name: 'beat', every: '1h', words: 'Look.' }] }))).toMatch(/TenancyError: profile p is in ann's layer for hub alone: write it there \(layer team\), or name layer base/);
  expect(await rejection(konnect.setProfile(ann, 'p', { purpose: 'x' }))).toMatch(/profile p is in ann's layer for hub alone/);
  // Written there, it stays there: another team has no p.
  await konnect.setProfile(annAgent, 'p', { schedules: [{ name: 'beat', every: '1h', words: 'Look.' }] }, 1, 'team');
  const inBos = await konnect.openSession('ann-bos', 'engineer', { team: 'bos' });
  expect((await konnect.readAgentConfig(inBos, 'p')).profile).toBeNull();
  // Naming the base makes one there on purpose; then the team's layer sets only what it set.
  expect((await konnect.setProfile(ann, 'p', { purpose: 'Everywhere' }, undefined, 'base')).profile).toMatchObject({ version: 1 });
  expect((await konnect.readAgentConfig(annAgent, 'p')).profile).toMatchObject({ purpose: 'Everywhere', from: { purpose: 'base', instructions: 'hub', schedules: 'hub' } });
  await konnect.removeProfile(ann, 'p', 'base');

  // Its notes: written by the person and by an agent in the team's layer, the only one they are read in.
  expect((await konnect.writeNote(ann, { profile: 'p', name: 'n', summary: 's', text: 't' })).note.from).toBe('hub');
  expect((await konnect.writeNote(annAgent, { profile: 'p', name: 'm', summary: 's', text: 't' })).note.from).toBe('hub');
  expect(await rejection(konnect.writeNote(ann, { profile: 'p', name: 'b', summary: 's', text: 't', layer: 'base' }))).toMatch(/ann has no profile p/);
  // A base note left in a scope the base removed is no note to write over: a new one goes where the scope is read.
  await konnect.db.exec(`insert into agent_note(owner, layer, profile, name, summary, body, version, updated_by, updated_at) values ('ann', '', 'p', 'old', 's', 'hidden', 1, 'ann', now())`);
  expect((await konnect.writeNote(annAgent, { profile: 'p', name: 'old', summary: 's', text: 'new' })).note).toMatchObject({ from: 'hub', version: 1 });
  expect(await konnect.removeNote(ann, 'nothing', 'p')).toStrictEqual({ removed: false });
});

test('no agent brings back through a team\'s layer a profile its person removed, from the base or from that layer', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.setProfile(ann, 'r', { instructions: 'R.' });
  await konnect.removeProfile(ann, 'r');
  expect(await rejection(konnect.setProfile(annAgent, 'r', { instructions: 'Back.' }, undefined, 'team'))).toMatch(/AccessError: ann-claude is an agent, and ann removed profile r: only ann makes it again, or puts it back/);
  await konnect.setProfile(ann, 't', { instructions: 'T.' }, undefined, 'team');
  await konnect.removeProfile(ann, 't', 'team');
  expect(await rejection(konnect.setProfile(annAgent, 't', { instructions: 'Back.' }, 1, 'team'))).toMatch(/AccessError: ann-claude is an agent, and ann removed profile t in hub/);
  expect((await konnect.readAgentConfig(annAgent, 'r')).profile).toBeNull();
  expect((await konnect.readAgentConfig(annAgent, 't')).profile).toBeNull();
  // Its person may.
  expect((await konnect.setProfile(ann, 'r', { instructions: 'Back.' }, undefined, 'team')).profile).toMatchObject({ version: 1 });
  // Nor through the base: one removed from hub's layer alone isn't made in every team, named or not, as konnect_profile_set would.
  await konnect.setProfile(ann, 'u', { instructions: 'U.' }, undefined, 'team');
  await konnect.removeProfile(ann, 'u', 'team');
  expect(await rejection(konnect.setProfile(annAgent, 'u', { instructions: 'Back.' }))).toMatch(/AccessError: ann-claude is an agent, and ann removed profile u in hub: only ann makes it again/);
  expect(await rejection(konnect.setProfile(annAgent, 'u', { instructions: 'Back.' }, undefined, 'base'))).toMatch(/AccessError: ann-claude is an agent, and ann removed profile u in hub/);
  await konnect.createTeam('bos', { owner: 'bo' });
  await konnect.grant('bos', 'ann', 'write');
  await konnect.addActor('ann-bos', { owner: 'ann' });
  await konnect.grant('bos', 'ann-bos', 'write');
  expect((await konnect.readAgentConfig(await konnect.openSession('ann-bos', 'engineer', { team: 'bos' }), 'u')).profile).toBeNull();
  // Its person may make it in every team.
  expect((await konnect.setProfile(ann, 'u', { instructions: 'Everywhere.' })).profile).toMatchObject({ version: 1 });
});

test('removing a profile from a team\'s layer takes that layer\'s notes of it with it, while the base\'s profile lives; putting it back brings them back, and they go for good with it', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.setProfile(ann, 'q', { instructions: 'Base.' });
  await konnect.setProfile(ann, 'q', { instructions: 'Hub.' }, undefined, 'team');
  await konnect.writeNote(ann, { profile: 'q', name: 'bn', summary: 's', text: 't' });
  await konnect.writeNote(annAgent, { profile: 'q', name: 'tn', summary: 's', text: 't' });
  const names = async () => (await konnect.readAgentConfig(annAgent, 'q')).notes.map((n) => `${n.name} ${n.from}`);
  expect(await names()).toStrictEqual(['bn base', 'tn hub']);
  await konnect.removeProfile(ann, 'q', 'team');
  expect(await names()).toStrictEqual(['bn base']);
  expect((await konnect.listNotes(annAgent, 'q')).notes.map((n) => n.name)).toStrictEqual(['bn']);
  expect((await konnect.listProfiles(annAgent)).profiles).toStrictEqual([expect.objectContaining({ name: 'q', notes: 1 })]);
  expect(await rejection(konnect.readNote(annAgent, 'tn', 'q'))).toMatch(/there is no note tn/);
  expect(await rejection(konnect.readNote(annAgent, 'tn', 'q', 'team'))).toMatch(/ann has no profile q/);
  // An agent's new note of q goes nowhere unasked: its notes here are the base's alone, and it keeps one there only by saying so.
  expect(await rejection(konnect.writeNote(annAgent, { profile: 'q', name: 'after', summary: 's', text: 't' }))).toMatch(/TenancyError: ann removed profile q in hub, so its notes here are those kept in every team alone: name layer base to keep this one there \(konnect_memory_write with everywhere: true\)/);
  expect((await konnect.writeNote(annAgent, { profile: 'q', name: 'after', summary: 's', text: 't', layer: 'base' })).note.from).toBe('base');
  // Its person's goes to the base, as ever; and a note of the base's is edited where it is.
  expect((await konnect.writeNote(ann, { profile: 'q', name: 'mine', summary: 's', text: 't' })).note.from).toBe('base');
  expect((await konnect.writeNote(annAgent, { profile: 'q', name: 'bn', summary: 's', text: 'edited', version: 1 })).note.from).toBe('base');
  await konnect.removeNote(ann, 'mine', 'q');
  await konnect.revertConfig(ann, { profile: 'q', layer: 'team', version: 1 });
  expect(await names()).toStrictEqual(['after base', 'bn base', 'tn hub']);
  // Removed again and kept past its days, its notes in the team's layer go for good, whatever the base has.
  await konnect.removeProfile(ann, 'q', 'team');
  await age(konnect, 'ann', `${CONFIG_REMOVED_KEPT_DAYS + 1} days`);
  await konnect.writeNote(ann, { name: 'any', summary: 's', text: 't' });
  expect((await konnect.db.query<{ name: string }>(`select name from agent_note where owner = 'ann' and layer = 'hub' and profile = 'q'`)).rows).toStrictEqual([]);
  expect((await konnect.db.query<{ name: string }>(`select name from agent_note where owner = 'ann' and layer = '' and profile = 'q' order by name`)).rows.map((r) => r.name)).toStrictEqual(['after', 'bn']);
});

test('the lock, the budget, the history and the clearing away of what was removed are the person\'s, across all of their layers; a write is told where it is read', async () => {
  const { konnect, ann, annAgent } = await hub();
  await konnect.addActor('ann-lab', { owner: 'ann' });
  await konnect.createTeam('lab', { owner: 'ann' });
  await konnect.grant('lab', 'ann-lab', 'write');
  const inLab = await konnect.openSession('ann-lab', 'engineer', { team: 'lab' });
  // One budget: writes in either team, to either layer, count together.
  konnect.configWrites.max = 3;
  await konnect.writeNote(annAgent, { name: 'a', summary: 's', text: 't' });
  await konnect.writeNote(inLab, { name: 'b', summary: 's', text: 't' });
  await konnect.writeNote(ann, { name: 'c', summary: 's', text: 't' });
  expect(await rejection(konnect.writeNote(inLab, { name: 'd', summary: 's', text: 't', layer: 'base' }))).toMatch(/ann and ann's agents have written instructions, profiles and memory 3 times in the last hour/);
  konnect.configWrites.max = Infinity;
  // One history: the base's and this team's layer's, each saying its layer, never another team's.
  expect((await konnect.listConfigVersions(ann)).versions.map((v) => `${v.note} ${v.from}`)).toStrictEqual(['c base', 'a hub']);
  expect((await konnect.listConfigVersions(inLab)).versions.map((v) => `${v.note} ${v.from}`)).toStrictEqual(['c base', 'b lab']);
  // One lock: writes to two layers at once both land, one after the other.
  await Promise.all([konnect.writeNote(ann, { name: 'e', summary: 's', text: 't' }), konnect.writeNote(annAgent, { name: 'f', summary: 's', text: 't' })]);
  expect((await konnect.db.query(`select 1 from agent_note where owner = 'ann' and name in ('e', 'f')`)).rows).toHaveLength(2);
  // What was removed goes for good a while after, in every layer, with the team's notes of a profile removed from the base.
  await konnect.setProfile(ann, 'q', { instructions: 'x' });
  await konnect.writeNote(annAgent, { profile: 'q', name: 'of-q', summary: 's', text: 't' });
  await konnect.removeNote(annAgent, 'a');
  await konnect.removeProfile(ann, 'q');
  expect(await rejection(konnect.listNotes(annAgent, 'q'))).toMatch(/ann has no profile q/);
  await age(konnect, 'ann', `${CONFIG_REMOVED_KEPT_DAYS + 1} days`);
  await konnect.writeNote(ann, { name: 'g', summary: 's', text: 't' });
  expect((await konnect.db.query<{ name: string }>(`select name from agent_note where owner = 'ann' and name in ('a', 'of-q')`)).rows).toStrictEqual([]);

  // A write to the base is told in every team its person is in; one to a team's layer, in that team alone.
  const events: InboxEvent[] = [];
  konnect.onEvent((e) => { if (isInboxEvent(e)) events.push(e); });
  const told = () => events.splice(0).map((e) => ('actor' in e ? `${e.team} ${e.actor}` : '?')).sort();
  await konnect.writeNote(ann, { name: 'h', summary: 's', text: 't' });
  const everyone = ['ann', 'ann-claude', 'ann-codex', 'ann-lab'];
  expect(told()).toStrictEqual([...everyone.map((a) => `hub ${a}`), ...everyone.map((a) => `lab ${a}`)]);
  await konnect.writeNote(inLab, { name: 'i', summary: 's', text: 't' });
  expect(told()).toStrictEqual(everyone.map((a) => `lab ${a}`));
}, 120_000);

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
