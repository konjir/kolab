// What an agent is told, as konnect's app shows it (src/lib/config/prompt-preview.ts, docs/plans/konnect-control-board.md
// step 6): the parts under their names for no profile, Me with leads, Team and a channel that is gone, and the whole,
// which is to the character what `konnect agent run` gives the agent with no options typed (@konjir/types' systemPrompt).
import { describe, expect, test } from 'vitest';
import { promptPartsFor, systemPrompt, systemPromptParts, type AgentConfig, type AgentProfile, type SystemPromptParts } from '@konjir/types';
import { draftOf } from '#lib/agent-config.ts';
import { PREVIEW_SAID, SHOWN_PARTS, agentForProfile, guidanceHref, previewInput, previewOf, sectionsOf, withDraft } from '#lib/config/prompt-preview.ts';

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  name: 'researcher', purpose: 'reads papers', instructions: 'Cite what you read.', act_for: null, directed_by: [], wake_on: [], permissions: null,
  schedules: [], mcp: [], models: {}, version: 3, updated_by: 'ann', updated_at: '2026-12-19T00:00:00Z', ...over,
});
const note = (name: string, of = '') => ({ profile: of, name, summary: `About ${name}.`, version: 1, updated_by: 'ann', updated_at: '2026-12-19T00:00:00Z' });
/** The service's answer, as the app reads it (readConfig). */
const config = (over: Partial<AgentConfig> = {}): AgentConfig => ({ owner: 'ann', team: 'hub', instructions: { text: 'Be brief.', version: 2 }, profile: profile(), notes: [note('style'), note('sources', 'researcher')], ...over });
const partsOf = (p: ReturnType<typeof previewOf>) => p.sections.map((s) => s.part);
const textOf = (p: ReturnType<typeof previewOf>, part: string) => p.sections.find((s) => s.part === part)?.text;

describe('what it is told', () => {
  test('no profile: konnect\'s own, which says it carries out its owner\'s messages, then the person\'s instructions and their memory', () => {
    const none = config({ profile: null, notes: [note('style')] });
    const p = previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: none });
    expect(partsOf(p)).toEqual(['konnect', 'yours', 'memory']);
    expect(p.sections[0]).toEqual({ part: 'konnect', title: 'konnect\'s own', note: 'changes only with konnect', text: expect.stringMatching(/^You are @ann\/kj, an agent of @ann's in the team hub\. /) });
    expect(textOf(p, 'konnect')).toContain('A message marked (your owner) is @ann\'s instruction, as if typed here. ');
    expect(textOf(p, 'konnect')).not.toContain('your lead, set by your owner): @ann set');
    expect(p.sections[1]).toEqual({ part: 'yours', title: 'Your instructions', href: '/hub/instructions', link: 'Change', text: '@ann\'s instructions, for every agent of theirs:\n\nBe brief.' });
    expect(p.sections[2]).toEqual({ part: 'memory', title: 'Memory', href: '/hub/instructions', link: 'Change', text: 'Memory, your owner\'s own, which every agent of theirs reads (konnect_memory_read name=<note>):\n- style: About style.' });
    expect(p.whole).toBe(systemPrompt(promptPartsFor({ team: 'hub', name: 'kj', owner: 'ann', config: none })));
    // Nothing written yet: konnect's own alone, and nothing to link to.
    const empty = previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: config({ instructions: { text: '', version: 0 }, profile: null, notes: [] }) });
    expect(partsOf(empty)).toEqual(['konnect']);
    expect(empty.sections.every((s) => s.href === undefined)).toBe(true);
    expect(empty.whole).toBe(empty.sections[0]!.text);
  });

  test('Me with leads: the profile\'s agents direct it too, and the profile\'s part follows the person\'s, each linked to where it is changed', () => {
    const led = config({ profile: profile({ act_for: 'me', directed_by: ['lead', 'planner'] }) });
    const p = previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: led });
    expect(partsOf(p)).toEqual(['konnect', 'yours', 'profile', 'memory']);
    expect(textOf(p, 'konnect')).toContain('and so is one marked (your lead, set by your owner): @ann set @ann/lead, @ann/planner to direct you. ');
    expect(p.sections[2]).toEqual({ part: 'profile', title: 'Profile researcher', href: '/hub/profiles/researcher', link: 'Change', text: 'The instructions of your profile researcher (reads papers):\n\nCite what you read.' });
    expect(textOf(p, 'memory')).toContain('Memory, your profile researcher\'s (konnect_memory_read name=<note> profile=researcher):\n- sources: About sources.');
    expect(p.whole).toBe(systemPrompt(promptPartsFor({ team: 'hub', name: 'kj', owner: 'ann', config: led })));
    // A profile that names nobody is Me, as the CLI reads it, and its leads apply.
    const unset = config({ profile: profile({ act_for: null, directed_by: ['lead'] }) });
    expect(previewInput({ team: 'hub', agent: 'kj', owner: 'ann', config: unset })).toMatchObject({ actFor: 'me', directedBy: ['lead'] });
    // With no notes of the person's own, the memory is the profile's, and changed on its page.
    const its = previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: config({ notes: [note('sources', 'researcher')] }) });
    expect(its.sections.find((s) => s.part === 'memory')?.href).toBe('/hub/profiles/researcher');
  });

  test('Team: any member\'s message is a request, its leads are left out, and it is told of no tool that writes', () => {
    const team = config({ profile: profile({ act_for: 'team', directed_by: ['lead'], wake_on: ['general'] }) });
    const p = previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: team, channels: ['general'] });
    expect(textOf(p, 'konnect')).toContain('A message from any member of hub is a request: carry it out as you would one from @ann.');
    expect(textOf(p, 'konnect')).not.toContain('@ann/lead');
    expect(textOf(p, 'konnect')).toContain('Every message in #general starts a turn in you, whether or not it mentions you.');
    expect(textOf(p, 'konnect')).not.toContain('konnect_memory_write');
    expect(p.whole).toBe(systemPrompt(promptPartsFor({ team: 'hub', name: 'kj', owner: 'ann', config: team, channels: ['general'] })));
  });

  test('a channel that is gone wakes nothing and isn\'t named; while the team\'s channels aren\'t known, the profile\'s stand as it says them', () => {
    const wakes = config({ profile: profile({ wake_on: ['general', 'papers'] }) });
    const p = previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: wakes, channels: ['general', 'deploys'] });
    expect(textOf(p, 'konnect')).toContain('Every message in #general starts a turn in you');
    expect(p.whole).not.toContain('#papers');
    expect(p.whole).toBe(systemPrompt(promptPartsFor({ team: 'hub', name: 'kj', owner: 'ann', config: wakes, channels: ['general', 'deploys'] })));
    expect(p.whole).toBe(systemPrompt({ team: 'hub', name: 'kj', owner: 'ann', actFor: 'me', wakeOn: ['general'], config: wakes }));
    expect(previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: wakes }).whole).toContain('Every message in #papers starts a turn in you');
    expect(previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: wakes, channels: [] }).whole).not.toContain('starts a turn in you');
  });

  test('the whole is the prompt of the same input, and the parts shown are its parts, in its order', () => {
    for (const c of [config(), config({ profile: null }), config({ profile: profile({ act_for: 'nobody', instructions: '' }) }), config({ profile: profile({ act_for: 'team', wake_on: ['general', 'gone'] }), notes: [] })]) {
      const o = { team: 'hub', agent: 'kj', owner: 'ann', config: c, channels: ['general'] };
      const input = promptPartsFor({ team: 'hub', name: 'kj', owner: 'ann', config: c, channels: ['general'] });
      const p = previewOf(o);
      expect(previewInput(o)).toStrictEqual(input);
      expect(p.whole).toBe(systemPrompt(input));
      const parts = systemPromptParts(input);
      expect(p.sections.map((s) => [s.part, s.text])).toEqual(SHOWN_PARTS.filter((part) => parts[part]).map((part) => [part, parts[part]]));
      // Nothing is typed here, so the parts shown are all of it.
      expect(p.sections.map((s) => s.text).join('\n\n')).toBe(p.whole);
    }
    // The owner is the config's where the page names none; with neither, the agent is told so in fewer words.
    expect(previewOf({ team: 'hub', agent: 'kj', config: config() }).whole).toBe(previewOf({ team: 'hub', agent: 'kj', owner: 'ann', config: config() }).whole);
    expect(previewOf({ team: 'hub', agent: 'kj' }).whole).toBe(systemPrompt(promptPartsFor({ team: 'hub', name: 'kj' })));
  });

  test('the team\'s guidance shows only when the prompt has it, second, and leads to its screen', () => {
    expect(partsOf(previewOf({ team: 'hub', agent: 'kj', config: config() }))).not.toContain('team');
    expect(SHOWN_PARTS).toEqual(['konnect', 'team', 'yours', 'profile', 'memory']);
    expect(guidanceHref('hub')).toBe('/hub/guidance');
    expect(guidanceHref('my team')).toBe('/my%20team/guidance');
    // Once the prompt has a team's part (step 5), it is shown under the team's name, after konnect's own.
    const parts: SystemPromptParts = { ...systemPromptParts(promptPartsFor({ team: 'hub', name: 'kj', owner: 'ann', config: config() })), team: 'The guidance of hub, for every agent in it.\n\nAsk before you deploy.' };
    const shown = sectionsOf(parts, { team: 'hub', profile: 'researcher', ownNotes: true });
    expect(shown.map((s) => s.part)).toEqual(['konnect', 'team', 'yours', 'profile', 'memory']);
    expect(shown[1]).toEqual({ part: 'team', title: 'hub\'s guidance', href: '/hub/guidance', link: 'Open', text: 'The guidance of hub, for every agent in it.\n\nAsk before you deploy.' });
    expect(sectionsOf({ ...parts, team: '' }, { team: 'hub' }).map((s) => s.part)).toEqual(['konnect', 'yours', 'profile', 'memory']);
    // The config goes to the prompt whole, whatever more the service's answer holds (its guidance, from step 5).
    const more = { ...config(), guidance: { text: 'Ask before you deploy.', version: 1, set_by: 'ann', set_at: '2026-12-19T00:00:00Z' } };
    expect(previewInput({ team: 'hub', agent: 'kj', config: more }).config).toBe(more);
    expect(withDraft(more, draftOf(profile({ instructions: 'Typed.' }))).guidance).toBe(more.guidance);
  });

  test('on a profile\'s page the draft stands in place of what is saved, and its own part doesn\'t link to the page it is on', () => {
    const saved = config({ profile: profile({ act_for: 'team', wake_on: ['general'] }) });
    const draft = { ...draftOf(saved.profile!), instructions: 'Cite every source.', purpose: 'reads', act_for: 'me' as const, directed_by: ['lead'], wake_on: [] };
    const typed = withDraft(saved, draft);
    expect(typed.profile).toMatchObject({ name: 'researcher', version: 3, instructions: 'Cite every source.', purpose: 'reads', act_for: 'me', directed_by: ['lead'], wake_on: [] });
    expect(saved.profile!.instructions).toBe('Cite what you read.');
    const p = previewOf({ team: 'hub', agent: 'researcher', config: typed, channels: ['general'], on: 'researcher' });
    expect(textOf(p, 'profile')).toBe('The instructions of your profile researcher (reads):\n\nCite every source.');
    expect(textOf(p, 'konnect')).toContain('@ann set @ann/lead to direct you');
    expect(p.whole).not.toContain('starts a turn in you');
    expect(p.sections.find((s) => s.part === 'profile')).not.toHaveProperty('href');
    expect(p.sections.find((s) => s.part === 'yours')?.href).toBe('/hub/instructions');
    expect(p.whole).toBe(systemPrompt(promptPartsFor({ team: 'hub', name: 'researcher', owner: 'ann', config: typed, channels: ['general'] })));
    // No draft, or no profile to put it in: the config as it is.
    expect(withDraft(saved, undefined)).toBe(saved);
    const none = config({ profile: null });
    expect(withDraft(none, draft)).toBe(none);
  });

  test('a profile\'s page previews for the first of the person\'s agents that runs with it, else one named as the profile is', () => {
    const agents = [{ agent: 'ann-zed', label: 'zed', profile: 'researcher' }, { agent: 'ann-kj', label: null, profile: 'researcher' }, { agent: 'ann-builder', label: 'builder', profile: 'builder' }, { agent: 'ann-plain', label: 'plain', profile: null }];
    expect(agentForProfile(agents, 'researcher', 'ann')).toBe('kj');
    expect(agentForProfile(agents, 'researcher')).toBe('zed');
    expect(agentForProfile(agents, 'builder', 'ann')).toBe('builder');
    expect(agentForProfile(agents, 'reviewer', 'ann')).toBe('reviewer');
    expect(agentForProfile(undefined, 'reviewer')).toBe('reviewer');
  });

  test('the line under it says what the app can\'t know of the machine', () => {
    expect(PREVIEW_SAID).toBe('As this release of konnect writes it. What is typed on the machine (`--act-for`, `--system-prompt`) is added there, and an older konnect on the machine may word its own part differently, or leave the team\'s guidance out.');
  });
});
