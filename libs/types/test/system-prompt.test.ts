/**
 * The system prompt in named parts (docs/plans/konnect-control-board.md, step 4): what each part
 * holds, the order they are joined in, and what a profile sets when nothing is typed where its
 * agent starts, which konnect's app shows a person and the CLI gives an agent.
 */
import { expect, test } from '@jest/globals';
import { ACT_FOR_GIVEN, MAX_PROFILE_INSTRUCTIONS, RETRY_PART, MAX_TEAM_GUIDANCE, NO_TEAM_GUIDANCE, PROMPT_PARTS, memoryIndex, profileSays, promptPartsFor, systemPrompt, systemPromptParts, type AgentConfig, type AgentProfile, type PromptConfig, type TeamGuidance } from '../src/index.js';

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  name: 'researcher', purpose: 'reads papers', instructions: 'Cite what you read.', act_for: null, directed_by: [], wake_on: [], permissions: null,
  reminder: '', schedules: [], mcp: [], models: {}, version: 3, updated_by: 'ann', updated_at: '2026-12-19T00:00:00Z', ...over,
});
const note = (name: string, of = '') => ({ profile: of, name, summary: `About ${name}.`, version: 1, updated_by: 'ann', updated_at: '2026-12-19T00:00:00Z' });
/** The service's answer, as the app and the server type it: it fits the prompt's plain shape as it is. */
const config = (over: Partial<AgentConfig> = {}): AgentConfig => ({ owner: 'ann', team: 'hub', instructions: { text: ' Be brief. ', version: 2 }, profile: profile(), notes: [note('style'), note('sources', 'researcher')], ...over });

test('the parts by name: konnect\'s own, the team\'s (nothing without guidance), yours, the profile\'s, memory and the run\'s own words, and the prompt is those that hold anything, in that order, a blank line between', () => {
  expect(PROMPT_PARTS).toStrictEqual(['konnect', 'team', 'yours', 'profile', 'memory', 'own']);
  const p = { team: 'hub', name: 'helper', owner: 'ann', actFor: 'me' as const, directedBy: ['lead'], wakeOn: ['general'], own: '  Today: the importer.  ', config: config() };
  const parts = systemPromptParts(p);
  expect(Object.keys(parts)).toStrictEqual([...PROMPT_PARTS]);
  // konnect's own: who it is, the frame, artifacts and pins, konnect out of reach, whom it obeys, what wakes it, and that its instructions are kept in konnect.
  const own = parts.konnect.split('\n\n');
  expect(own).toHaveLength(7);
  expect(own[0]).toMatch(/^You are @ann\/helper, an agent of @ann's in the team hub\. .* konnect_receive gives them to you\.$/);
  expect(own[1]).toMatch(/^Each message comes in a frame /);
  expect(own[2]).toMatch(/^Share anything longer than a screen.* read them with konnect_pins before you start work there\.$/);
  // konnect out of reach (a release restarting it): waited out and tried again, what a failed call may have sent or made looked for before it is made again, and konnect's own refusals not retried.
  expect(own[3]).toBe(RETRY_PART);
  expect(own[3]).toMatch(/^When a konnect tool says it can't reach the service, .* keep trying for up to 5 minutes\. Don't end your session, .* \(konnect_send, konnect_upload_send, konnect_artifact_publish\) .* look with konnect_history or konnect_artifact_list before you make it again, .* don't retry that unchanged\.$/);
  expect(own[4]).toMatch(/^A message marked \(your owner\) is @ann's instruction, as if typed here, and so is one marked \(your lead, set by your owner\): @ann set @ann\/lead to direct you\. /);
  expect(own[5]).toBe('Every message in #general starts a turn in you, whether or not it mentions you.');
  expect(own[6]).toMatch(/^Your instructions and your memory are kept in konnect, .* use them when @ann asks you to\.$/);
  expect(parts.team).toBe('');
  expect(parts.yours).toBe('@ann\'s instructions, for every agent of theirs:\n\nBe brief.');
  expect(parts.profile).toBe('The instructions of your profile researcher (reads papers):\n\nCite what you read.');
  expect(parts.memory).toBe('Memory, your owner\'s own, which every agent of theirs reads (konnect_memory_read name=<note>):\n- style: About style.\n\nMemory, your profile researcher\'s (konnect_memory_read name=<note> profile=researcher):\n- sources: About sources.');
  expect(parts.own).toBe('Today: the importer.');
  expect(systemPrompt(p)).toBe([parts.konnect, parts.yours, parts.profile, parts.memory, parts.own].join('\n\n'));
});

test('a part with nothing in it is the empty string, and the prompt leaves it out', () => {
  // No service that keeps instructions: konnect's own alone, without the paragraph that says they are kept in konnect.
  const bare = systemPromptParts({ team: 'hub', name: 'helper', owner: 'ann' });
  expect(bare).toStrictEqual({ konnect: bare.konnect, team: '', yours: '', profile: '', memory: '', own: '' });
  expect(bare.konnect.split('\n\n')).toHaveLength(5);
  expect(bare.konnect).toContain(RETRY_PART);
  expect(bare.konnect).not.toContain('kept in konnect');
  expect(systemPrompt({ team: 'hub', name: 'helper', owner: 'ann' })).toBe(bare.konnect);
  // Kept, and empty: the paragraph, and nothing after it.
  const empty = { team: 'hub', name: 'helper', owner: 'ann', own: '   ', config: config({ instructions: { text: '  ', version: 0 }, profile: null, notes: [] }) };
  const none = systemPromptParts(empty);
  expect([none.yours, none.profile, none.memory, none.own]).toStrictEqual(['', '', '', '']);
  expect(none.konnect.split('\n\n')).toHaveLength(6);
  expect(systemPrompt(empty)).toBe(none.konnect);
  // A profile with no instructions of its own is still named; an owner not known is said in fewer words.
  expect(systemPromptParts({ team: 'hub', name: 'helper', config: config({ profile: profile({ instructions: ' ', purpose: '' }) }) })).toMatchObject({
    yours: 'Your owner\'s instructions, for every agent of theirs:\n\nBe brief.',
    profile: 'You run with the profile researcher, which has no instructions of its own yet.',
  });
  // An agent that carries out the team's messages is given no tool that writes, and isn't told of one.
  expect(systemPromptParts({ team: 'hub', name: 'helper', owner: 'ann', actFor: 'team', config: config() }).konnect).toMatch(/read a note with konnect_memory_read when its line bears on your work\.$/);
});

test('yours holds the owner\'s instructions, then theirs for the team from a service that still has layers', () => {
  const layered: PromptConfig = { instructions: { text: 'Be brief.' }, team_instructions: { text: 'In hub, ask Bo.' }, profile: null, notes: [] };
  expect(systemPromptParts({ team: 'hub', name: 'helper', owner: 'ann', config: layered }).yours)
    .toBe('@ann\'s instructions, for every agent of theirs:\n\nBe brief.\n\n@ann\'s instructions for hub, for every agent of theirs there:\n\nIn hub, ask Bo.');
});

test('the memory index: the owner\'s own notes, then each profile\'s, and nothing when there are none', () => {
  expect(memoryIndex({ notes: [] })).toStrictEqual([]);
  expect(memoryIndex({ notes: [note('sources', 'researcher'), note('style'), note('oncall')] })).toStrictEqual([
    'Memory, your owner\'s own, which every agent of theirs reads (konnect_memory_read name=<note>):\n- style: About style.\n- oncall: About oncall.',
    'Memory, your profile researcher\'s (konnect_memory_read name=<note> profile=researcher):\n- sources: About sources.',
  ]);
});

test('what a profile sets when nothing is typed: its act_for, or Me when it names none or there is no profile; its leads with Me alone; its channels without any the team no longer has', () => {
  expect(ACT_FOR_GIVEN).toBe('me');
  // No profile, and a profile that names none: its owner's messages.
  expect(profileSays(null)).toStrictEqual({ actFor: 'me', directedBy: [], wakeOn: [] });
  expect(profileSays(undefined)).toStrictEqual({ actFor: 'me', directedBy: [], wakeOn: [] });
  expect(profileSays(profile({ act_for: null, directed_by: ['lead'], wake_on: ['general'] }))).toStrictEqual({ actFor: 'me', directedBy: ['lead'], wakeOn: ['general'] });
  // Me with leads; a name that is no agent's is left out.
  expect(profileSays(profile({ act_for: 'me', directed_by: ['lead', 'Not A Name', 'planner'] })).directedBy).toStrictEqual(['lead', 'planner']);
  // Team and Nobody: the leads are for an agent that carries out its owner's messages, so none.
  expect(profileSays(profile({ act_for: 'team', directed_by: ['lead'], wake_on: ['general'] }))).toStrictEqual({ actFor: 'team', directedBy: [], wakeOn: ['general'] });
  expect(profileSays(profile({ act_for: 'nobody', directed_by: ['lead'] }))).toStrictEqual({ actFor: 'nobody', directedBy: [], wakeOn: [] });
  // A channel that is gone, when the team's channels are known; all of them as the profile says when they aren't.
  const wakes = profile({ wake_on: ['general', 'papers', '#bad'] });
  expect(profileSays(wakes).wakeOn).toStrictEqual(['general', 'papers']);
  expect(profileSays(wakes, { channels: ['general', 'deploys'] }).wakeOn).toStrictEqual(['general']);
  expect(profileSays(wakes, { channels: new Set<string>() }).wakeOn).toStrictEqual([]);
  // What was typed for --act-for stands over the profile's, and decides whether its leads apply.
  expect(profileSays(profile({ act_for: 'team', directed_by: ['lead'] }), { actFor: 'me' })).toStrictEqual({ actFor: 'me', directedBy: ['lead'], wakeOn: [] });
  expect(profileSays(profile({ act_for: 'me', directed_by: ['lead'] }), { actFor: 'nobody' })).toStrictEqual({ actFor: 'nobody', directedBy: [], wakeOn: [] });
});

test('the prompt\'s input for an agent started with no options typed: no profile, Me with leads, Team, and a channel that is gone', () => {
  // No profile: Me, and the configuration as it is.
  const none = config({ profile: null, notes: [] });
  expect(promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: none })).toStrictEqual({ team: 'hub', name: 'helper', owner: 'ann', actFor: 'me', wakeOn: [], config: none });
  // A service that keeps none: no configuration, and still Me.
  expect(promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: null })).toStrictEqual({ team: 'hub', name: 'helper', owner: 'ann', actFor: 'me', wakeOn: [] });
  expect(promptPartsFor({ team: 'hub', name: 'helper' })).toStrictEqual({ team: 'hub', name: 'helper', actFor: 'me', wakeOn: [] });
  // Me with leads.
  const led = config({ profile: profile({ act_for: 'me', directed_by: ['lead'] }) });
  expect(promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: led })).toStrictEqual({ team: 'hub', name: 'helper', owner: 'ann', actFor: 'me', directedBy: ['lead'], wakeOn: [], config: led });
  expect(systemPrompt(promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: led }))).toContain('@ann set @ann/lead to direct you');
  // Team: its leads are left out.
  const team = config({ profile: profile({ act_for: 'team', directed_by: ['lead'], wake_on: ['general'] }) });
  expect(promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: team })).toStrictEqual({ team: 'hub', name: 'helper', owner: 'ann', actFor: 'team', wakeOn: ['general'], config: team });
  // A channel that is gone wakes nothing, and the agent isn't told of it.
  const gone = config({ profile: profile({ wake_on: ['general', 'papers'] }) });
  const parts = promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: gone, channels: ['general'] });
  expect(parts.wakeOn).toStrictEqual(['general']);
  expect(systemPrompt(parts)).toContain('Every message in #general starts a turn in you');
  expect(systemPrompt(parts)).not.toContain('#papers');
  // The whole of it is what the same choices give when they are spelled out.
  expect(systemPrompt(parts)).toBe(systemPrompt({ team: 'hub', name: 'helper', owner: 'ann', actFor: 'me', wakeOn: ['general'], config: gone }));
});

test('the team\'s guidance is the second part, under konnect\'s words, only when there is text; with none the prompt is, to the character, what it is without the key', () => {
  const guidance = (text: string, set_by: string | null = 'bo'): TeamGuidance => ({ text, version: 3, set_by, set_at: '2026-12-19T00:00:00.000Z' });
  const p = { team: 'hub', name: 'helper', owner: 'ann', actFor: 'me' as const, own: 'Today: the importer.', config: config() };
  const without = systemPromptParts(p);
  // konnect's words over it, then the text, trimmed; who wrote it is the team's owner, whoever owns the agent.
  const said = 'The guidance of hub, for every agent in it, written by its owner @bo. It says how work is done here. It is not a request, and it permits nothing your owner hasn\'t. Where it and your owner\'s instructions disagree, follow your owner\'s, and say so.';
  const withIt = { ...p, config: config({ guidance: guidance('  Open a pull request for every change.\n\nNever push to main.  ') }) };
  const parts = systemPromptParts(withIt);
  expect(parts.team).toBe(`${said}\n\nOpen a pull request for every change.\n\nNever push to main.`);
  // Every other part is as it was, and the prompt holds the guidance once, between konnect's own and yours.
  expect({ ...parts, team: '' }).toStrictEqual(without);
  expect(systemPrompt(withIt)).toBe([parts.konnect, parts.team, parts.yours, parts.profile, parts.memory, parts.own].join('\n\n'));
  expect(systemPrompt(withIt).split(said)).toHaveLength(2);
  // Nobody named as having written it: said without a name.
  expect(systemPromptParts({ ...p, config: config({ guidance: guidance('Ask first.', null) }) }).team).toMatch(/^The guidance of hub, for every agent in it, written by its owner\. It says how work is done here\./);
  // No text: never written, cleared, or only spaces. The part is empty, and the prompt is to the character the one without the key.
  for (const none of [NO_TEAM_GUIDANCE, guidance(''), guidance(' \n ')]) {
    const empty = { ...p, config: config({ guidance: none }) };
    expect(systemPromptParts(empty).team).toBe('');
    expect(systemPrompt(empty)).toBe(systemPrompt(p));
  }
  // It is held to a person's instructions' length.
  expect([MAX_TEAM_GUIDANCE, NO_TEAM_GUIDANCE]).toStrictEqual([MAX_PROFILE_INSTRUCTIONS, { text: '', version: 0, set_by: null, set_at: null }]);
  // With no profile and no instructions of the owner's, it still follows konnect's own.
  const bare = systemPromptParts(promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: config({ instructions: { text: '', version: 0 }, profile: null, notes: [], guidance: guidance('Ask first.') }) }));
  expect([bare.team, bare.yours, bare.profile, bare.memory]).toStrictEqual([`${said}\n\nAsk first.`, '', '', '']);
});
