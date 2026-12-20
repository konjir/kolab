// The system prompt in one place (docs/plans/konnect-control-board.md, step 4): konnect's copy of
// it is @konjir/types's, which konnect's app shows a person; and what `konnect agent run` gives an
// agent with no options typed is, to the character, what the app's side works out from what the
// service keeps for that agent.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from '@jest/globals';
import { promptPartsFor, systemPrompt, systemPromptParts } from '@konjir/types';
import { TeamClient, systemPrompt as konnects, teamFile } from '../src/konnect.js';
import { browse, machine, pressing, teams } from './team.js';

afterEach(() => { process.exitCode = 0; });

test('konnect\'s copy of the system prompt is @konjir/types\'s, word for word below its first comment: the bundle carries no other library, and the two never drift', () => {
  const body = (path: string) => { const s = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'); return s.slice(s.indexOf('*/') + 2); };
  expect(body('../src/system-prompt.ts')).toBe(body('../../../libs/types/src/system-prompt.ts'));
});

test('konnect agent run with no options typed gives the agent, to the character, the prompt @konjir/types works out from what the service keeps for it: no profile, Me with leads, Team, and a channel that is gone', async () => {
  const { server, idp, signIn, ann: annId } = await teams();
  const ann = machine(server.url, 'ann');
  await signIn(ann, annId, 'hub');
  await signIn(ann, annId, 'side');
  const self = () => ({ command: '/usr/bin/node', args: ['/opt/konnect/konnect.mjs'] });
  const allow = (u: URL) => { idp.next(annId); void browse(u, pressing('decision=allow')); };
  const started: { cmd: string; args: string[]; env: Record<string, string> }[] = [];
  const start = async (c: { cmd: string; args: string[]; env: Record<string, string> }) => { started.push(c); return 0; };
  const promptOf = (c: { args: string[] }) => c.args[c.args.indexOf('--append-system-prompt') + 1];

  await ann.run(['instructions', 'set', '--team', 'hub', 'Be brief.']);
  await ann.run(['memory', 'edit', 'deploys', '--team', 'hub'], { edit: async (file: string) => { writeFileSync(file, 'How we deploy\n\nFrom CI.'); return 0; } });
  await ann.run(['profile', 'set', 'follower', '--team', 'hub', '--purpose', 'Does as the lead says', '--instructions', 'Follow the lead.', '--act-for', 'me', '--directed-by', 'lead']);
  await ann.run(['profile', 'set', 'open', '--team', 'hub', '--instructions', 'Help anyone.', '--act-for', 'team', '--directed-by', 'lead', '--wake-on', 'general']);
  await ann.run(['profile', 'set', 'unset', '--team', 'hub', '--instructions', 'Names nobody.']);
  // A profile copied from a team with a channel this one hasn't.
  await ann.run(['profile', 'set', 'reader', '--team', 'side', '--instructions', 'Cite.', '--wake-on', 'general,papers']);
  await ann.run(['profile', 'copy', 'reader', '--team', 'hub', '--from', 'side']);

  // As the app reads it: the person's own session asks what the service keeps for the agent, and which channels the team has.
  const asAnn = await TeamClient.open('hub', server.url, teamFile('hub', ann.env));
  try {
    const channels = (await asAnn.channels()).map((c) => c.channel);
    const expected = async (name: string) => systemPrompt(promptPartsFor({ team: 'hub', name, owner: 'ann', config: await asAnn.agentConfigOf(name), channels }));
    const run = async (name: string, profile?: string) => {
      // The profile is kept for the agent first, as the app keeps one; then the line with no options typed.
      if (profile !== undefined) await ann.run(['agent', 'run', '--team', 'hub', '--profile', profile, name, 'claude'], { open: allow, self, start });
      started.length = 0;
      await ann.run(['agent', 'run', '--team', 'hub', name, 'claude'], { open: allow, self, start });
      return promptOf(started[0]);
    };

    // No profile: its owner's messages, their instructions and their memory.
    const none = await run('plain');
    expect(none).toBe(await expected('plain'));
    expect(none).toContain('A message marked (your owner) is @ann\'s instruction, as if typed here. ');
    expect(none).toContain('@ann\'s instructions, for every agent of theirs:\n\nBe brief.');
    // Me with leads.
    const led = await run('helper', 'follower');
    expect(led).toBe(await expected('helper'));
    expect(led).toContain('@ann set @ann/lead to direct you');
    // Team: the profile's leads are left out.
    const team = await run('helper', 'open');
    expect(team).toBe(await expected('helper'));
    expect(team).toContain('A message from any member of hub is a request');
    expect(team).not.toContain('to direct you');
    // A profile that names nobody to obey: Me.
    const unset = await run('helper', 'unset');
    expect(unset).toBe(await expected('helper'));
    expect(unset).toContain('A message marked (your owner) is @ann\'s instruction');
    // A channel that is gone: the service still names it, and neither side tells the agent of it.
    const gone = await run('helper', 'reader');
    expect((await asAnn.agentConfigOf('helper'))?.profile?.wake_on).toStrictEqual(['general', 'papers']);
    expect(gone).toBe(await expected('helper'));
    expect(gone).toContain('Every message in #general starts a turn in you');
    expect(gone).not.toContain('#papers');

    // The copy and the original say the same, and the parts by name are the whole of it.
    const parts = promptPartsFor({ team: 'hub', name: 'helper', owner: 'ann', config: await asAnn.agentConfigOf('helper'), channels });
    expect(konnects(parts)).toBe(systemPrompt(parts));
    expect(Object.values(systemPromptParts(parts)).filter(Boolean).join('\n\n')).toBe(gone);
  } finally { await asAnn.close(); }
});
