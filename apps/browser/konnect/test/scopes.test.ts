import { describe, expect, it } from 'vitest';
import { SCOPES, SCOPE_ICONS, scopeChangedBy, scopeCovers, scopeName } from '../src/lib/config/scopes.ts';
import { guidanceSaid, instructionsSaid, memorySaid, profilesSaid } from '../src/lib/config/overview.ts';

describe('the four scopes an agent\'s settings are kept at', () => {
  it('are listed widest first, each with an icon', () => {
    expect(SCOPES).toStrictEqual(['team', 'you', 'profile', 'agent']);
    expect(SCOPES.map((s) => SCOPE_ICONS[s])).toStrictEqual(['team', 'person', 'profiles', 'agent']);
  });
  it('have one name each, an agent\'s saying whether one is meant', () => {
    expect(SCOPES.map((s) => scopeName(s))).toStrictEqual(['Team', 'You', 'Profile', 'One agent']);
    expect(scopeName('agent', { agent: '@ann/kj' })).toBe('This agent');
  });
  it('say which agents they cover, naming the profile or the agent where one is meant', () => {
    expect(SCOPES.map((s) => scopeCovers(s, { team: 'hub' }))).toStrictEqual(['Every agent in hub, whoever owns it', 'All your agents in hub', 'Your agents in hub that run with a given profile', 'A single agent of yours']);
    expect(scopeCovers('profile', { team: 'hub', profile: 'researcher' })).toBe('Your agents in hub that run with researcher');
    expect(scopeCovers('agent', { team: 'hub', agent: '@ann/kj' })).toBe('@ann/kj alone');
  });
  it('say who reads and changes what is kept there: the team\'s owner by name, the person as "you", or just its owner while that isn\'t known', () => {
    expect(scopeChangedBy('team', { team: 'hub', owner: true })).toBe('You own hub, so you write it, and everyone in hub reads it');
    expect(scopeChangedBy('team', { team: 'hub', owner: 'bo' })).toBe('bo writes it, and everyone in hub reads it');
    expect(scopeChangedBy('team', { team: 'hub' })).toBe('hub\'s owner writes it, and everyone in hub reads it');
    expect(scopeChangedBy('you', { team: 'hub' })).toBe('Only you and your own agents read or change it');
    expect(scopeChangedBy('profile', { team: 'hub', profile: 'researcher' })).toBe('Only you and your own agents read or change it');
    expect(scopeChangedBy('agent', { team: 'hub', agent: '@ann/kj' })).toBe('Only you set it');
  });
});

describe('how each thing an agent follows stands, at the end of its row on Agents', () => {
  const by = (actor: string) => (actor === 'ann' ? 'you' : actor);
  it('says nothing until it is read', () => {
    expect([guidanceSaid(undefined, by), instructionsSaid(undefined), memorySaid(undefined), profilesSaid(undefined)]).toStrictEqual([undefined, undefined, undefined, undefined]);
  });
  it('the team\'s guidance: who wrote it, or that there is none, or that it was cleared', () => {
    expect(guidanceSaid({ text: '', set_by: null }, by)).toBe('None yet');
    expect(guidanceSaid({ text: 'Be kind.', set_by: 'bo' }, by)).toBe('Written by bo');
    expect(guidanceSaid({ text: 'Be kind.', set_by: 'ann' }, by)).toBe('Written by you');
    expect(guidanceSaid({ text: '', set_by: 'bo' }, by)).toBe('Cleared');
    expect(guidanceSaid({ text: 'Be kind.', set_by: null }, by)).toBe('Written');
  });
  it('the person\'s instructions: their lines, blank ones aside, or that they aren\'t written, or were emptied', () => {
    expect(instructionsSaid({ text: '', version: 0 })).toBe('Not written yet');
    expect(instructionsSaid({ text: ' \n', version: 3 })).toBe('Empty');
    expect(instructionsSaid({ text: 'Be brief.', version: 1 })).toBe('1 line');
    expect(instructionsSaid({ text: 'Be brief.\n\nAsk first.\n', version: 2 })).toBe('2 lines');
  });
  it('the person\'s memory: their own notes, never a profile\'s', () => {
    expect(memorySaid([])).toBe('No notes yet');
    expect(memorySaid([{ profile: 'researcher' }])).toBe('No notes yet');
    expect(memorySaid([{ profile: '' }, { profile: 'researcher' }])).toBe('1 note');
    expect(memorySaid([{ profile: '' }, { profile: '' }])).toBe('2 notes');
  });
  it('the person\'s profiles: by name, two at most and then how many more', () => {
    expect(profilesSaid([])).toBe('None yet');
    expect(profilesSaid([{ name: 'researcher' }])).toBe('researcher');
    expect(profilesSaid([{ name: 'researcher' }, { name: 'reviewer' }])).toBe('researcher and reviewer');
    expect(profilesSaid([{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }])).toBe('a, b and 2 more');
  });
});
