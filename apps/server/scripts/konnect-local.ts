/**
 * A local server for konnect (docs/plans/konnect-pwa-self-hosting.md part 0): what its Playwright
 * e2e runs against, and what to try it with by hand (an iPhone simulator, say). konnect's app and
 * the server at http://localhost:PORT (7462), bound to 127.0.0.1, its database in memory.
 *
 * - Sign-in is the server's own, with the stub identity in place of GitHub: whoever opens it is Ann,
 *   as konnect-server with KONJIR_STUB_IDENTITY does, but signing in to Ann's existing person (her
 *   identity linked), not a new one, so she is in the seeded team.
 * - The team `hub`, owned by Ann, with Bo, Cy and Di, and KONJIR_SEED_MESSAGES (300) messages in
 *   #general from the three in turn, of lengths that vary from a line to a paragraph; Ann's agent
 *   ann-kj and Bo's bo-builder and bo-reviewer, with no conversations (the tests'; by hand, kj
 *   has some, below), and a DM from Bo to Ann.
 *   bo-reviewer is signed in (a session of its own), for a test to write and say its state as it.
 * - The team `ops`, owned by Ed (in no other team), with Ann in it, and a few messages in its #general; and `lab`,
 *   Cy's, which Ann isn't in: one sign-in covers hub and ops, and lab is refused.
 * - Web push on, with a VAPID key pair made in the database, previews on, and subscriptions taken
 *   at http on this machine too (a test's mock push service).
 * - The team `den`, owned by Fay (in no other team), for an invitation to Ann that she accepts.
 * - Jo, a Konjir admin, with a team of her own, `jos`; Ida, who owns `nook` with Cy in it; and Uma,
 *   alone in her own `umas`. Each has the stub's account linked (`stub-jo`, `stub-ida`, `stub-uma`),
 *   so a test's next sign-in can be theirs: Jo makes a team in the app, Ida deletes her account once
 *   Cy is out of nook, and Uma deletes hers with the answer lost on its way.
 * - GitHub's stand-in finds the accounts `ann`, `eve` and `gus` by username, so an owner invites them
 *   (konjir_invite): Ann is a person of konnect's, Eve and Gus only accounts at the provider, until
 *   a test signs them in.
 * - For tests only: while KONJIR_E2E_SEED_FILE is given, a file beside it, `<seed file>.next`,
 *   holding { subject, login }, makes the next sign-in that account's instead of Ann's, once (the
 *   file is deleted as it is read): signInAs in the e2e's hosts.ts writes it.
 * - KONJIR_E2E_SEED_FILE, if given: JSON { team, tokens, ids } written before it listens, each
 *   person's hand-issued session token (for a test's own calls, as Bo, say: a browser signs in) and
 *   the messages' ids, oldest first, and the DM's (dmIds); `agents`, bo-reviewer's token;
 *   `ops`'s, { tokens, ids }, alike; and `den`'s, { tokens }.
 * - By hand (without KONJIR_E2E_SEED_FILE, so the tests' counts of #general are as they were): a
 *   table artifact, "Launch checklist", that Bo posts in hub's #general for anyone there to edit
 *   (docs/plans/konnect-artifacts.md, "Tables").
 * - For tests only: GET /__test/statements says how many SQL statements the server has run since it
 *   started, as { statements }, for the statement budgets' Playwright tests
 *   (docs/plans/konnect-streamline.md, 1.9): a test reads it before and after what it counts.
 *
 *   PORT=7462 tsx --conditions=@konjir/source apps/server/scripts/konnect-local.ts
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Konnect } from '@konjir/engine';
import { ADMIN_DOER } from '@konjir/types';
import { StubIdentity } from '../src/oauth/identity.js';
import { startServer } from '../src/server.js';

const port = Number(process.env.PORT ?? 7462);
const messages = Number(process.env.KONJIR_SEED_MESSAGES ?? 300);
const by = { by: ADMIN_DOER };

let statements = 0;
const konnect = await Konnect.open({ onStatement: () => { statements += 1; } });
// Ann is the stub identity's person, added as an admin adds anyone (konnect is by invitation):
// signing in with it signs her in. She is a Konjir admin, so she makes teams.
const ann = { provider: 'stub', subject: 'stub-ann', login: 'ann', name: 'Ann' };
await konnect.addActor('ann', { name: 'Ann', ...by });
await konnect.linkIdentity('ann', ann, by);
await konnect.makeAdmin('ann', by);
const others = ['bo', 'cy', 'di'];
for (const p of others) await konnect.addActor(p, { name: p[0]!.toUpperCase() + p.slice(1), ...by });
await konnect.createTeam('hub', { owner: 'ann', title: 'Hub', ...by });
for (const p of others) await konnect.grant('hub', p, 'write', by);
const tokens: Record<string, string> = {};
for (const p of ['ann', ...others]) tokens[p] = await konnect.openSession(p, { team: 'hub', ...by });

/** Message `i`'s words: one line to a paragraph, by turns (as konnect-client's seedTeam writes them). */
function text(i: number): string {
  const words = 'the release notes say the preview build is green and the composer reads well on a phone so we ship it after review'.split(' ');
  const length = [4, 12, 30, 7, 60, 18, 3, 90][i % 8]!;
  const body = Array.from({ length }, (_, k) => words[(i + k) % words.length]).join(' ');
  return `Message ${i}: ${body}${i % 5 === 0 ? '\n\nA second paragraph, so this one is taller.' : ''}`;
}
const ids: string[] = [];
for (let i = 1; i <= messages; i++) ids.push((await konnect.sendChannelMessage(tokens[others[(i - 1) % others.length]!]!, 'general', text(i))).id);

// Agents, owned by people in hub, for konnect's DM list, which groups each person's agents under
// them: Ann's kj, Bo's builder and reviewer. None has a conversation yet; Bo has one with Ann.
for (const [agent, owner] of [['ann-kj', 'ann'], ['bo-builder', 'bo'], ['bo-reviewer', 'bo']] as const) {
  await konnect.addActor(agent, { owner, ...by });
  await konnect.grant('hub', agent, 'write', by);
}
const dmIds = [(await konnect.sendMessage(tokens.bo!, 'ann', 'Hi Ann: the preview build is green, can you look before the review?')).id];
// One of them signed in, for the tests that have an agent write and say what it is doing: Bo's reviewer.
const agentTokens = { 'bo-reviewer': await konnect.openSession('bo-reviewer', { team: 'hub', ...by }) };

// A second team of Ann's, and one she isn't in.
// (A person holds one hand-issued session at a time, so ops's own member, Ed, sends there.)
await konnect.addActor('ed', { name: 'Ed', ...by });
await konnect.createTeam('ops', { owner: 'ed', title: 'Ops', ...by });
await konnect.grant('ops', 'ann', 'write', by);
const opsTokens = { ed: await konnect.openSession('ed', { team: 'ops', ...by }) };
const opsIds: string[] = [];
for (let i = 1; i <= 3; i++) opsIds.push((await konnect.sendChannelMessage(opsTokens.ed, 'general', `Ops message ${i}: the deploy window is at noon.`)).id);
await konnect.createTeam('lab', { owner: 'cy', title: 'Lab', ...by });
// Fay's team, which invites Ann.
await konnect.addActor('fay', { name: 'Fay', ...by });
await konnect.createTeam('den', { owner: 'fay', title: 'Den', ...by });
const denTokens = { fay: await konnect.openSession('fay', { team: 'den', ...by }) };
// Three more who sign in with the stub (a test's next sign-in, below), for the app's New team and
// Delete account: Jo, a Konjir admin, so she makes teams, with a team of her own; Ida, who makes
// none, and owns nook with Cy in it, which keeps her account from being deleted until he is
// removed; and Uma, alone in her own team, whom nothing keeps.
for (const [id, name] of [['jo', 'Jo'], ['ida', 'Ida'], ['uma', 'Uma']] as const) {
  await konnect.addActor(id, { name, ...by });
  await konnect.linkIdentity(id, { provider: 'stub', subject: `stub-${id}`, login: id, name }, by);
}
await konnect.makeAdmin('jo', by);
await konnect.createTeam('jos', { owner: 'jo', title: 'Jo\'s', ...by });
await konnect.createTeam('nook', { owner: 'ida', title: 'Nook', ...by });
await konnect.grant('nook', 'cy', 'write', by);
await konnect.createTeam('umas', { owner: 'uma', title: 'Uma\'s', ...by });

const stub = new StubIdentity();
stub.as = { subject: ann.subject, login: ann.login, name: ann.name };
// The accounts an invitation names, as GitHub's lookup would find them.
stub.account({ subject: ann.subject, login: ann.login });
stub.account({ subject: 'stub-eve', login: 'eve' });
stub.account({ subject: 'stub-gus', login: 'gus' });
// A test's next sign-in as someone other than Ann (the header's `.next` file).
const nextFile = process.env.KONJIR_E2E_SEED_FILE ? `${process.env.KONJIR_E2E_SEED_FILE}.next` : undefined;
const toProvider = stub.authorizationUrl.bind(stub);
stub.authorizationUrl = (p) => {
  if (nextFile && existsSync(nextFile)) {
    const who = JSON.parse(readFileSync(nextFile, 'utf8')) as { subject: string; login: string };
    rmSync(nextFile);
    stub.next({ subject: who.subject, login: who.login, name: who.login });
  }
  return toProvider(p);
};
if (process.env.KONJIR_E2E_SEED_FILE) writeFileSync(process.env.KONJIR_E2E_SEED_FILE, JSON.stringify({ team: 'hub', tokens, agents: agentTokens, ids, dmIds, ops: { tokens: opsTokens, ids: opsIds }, den: { tokens: denTokens } }), { mode: 0o600 });

const server = await startServer({
  konnect, port, host: '127.0.0.1', adminToken: null, identity: stub,
  routes: (app) => app.use('/__test/statements', (_req: unknown, res: { json(b: unknown): void }) => res.json({ statements })),
  push: { preview: true, web: { vapid: null, subject: process.env.KONJIR_VAPID_SUBJECT ?? 'mailto:push-prototype@konjir.invalid', localEndpoints: true } },
});
konnect.startWorker();
// A table to try, by hand: posted as Bo does from the command line, over the server's own route.
if (!process.env.KONJIR_E2E_SEED_FILE) {
  const checklist = [
    'task,owner,status,due,notes',
    'Write the release notes,@bo,doing,2026-12-20,"Covers tables, pins and search"',
    'Check the phone layout,@cy,todo,2026-12-21,',
    'Load test the edit route,@di,todo,2026-12-22,"10,000 rows, 100 columns"',
    'Tell the team,@ann,todo,2026-12-23,"Post in #general once it ships"',
  ].join('\r\n') + '\r\n';
  const res = await fetch(`http://127.0.0.1:${port}/api/teams/hub/artifacts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokens.bo}`, 'content-type': 'application/octet-stream', 'konnect-to': encodeURIComponent('#general'), 'konnect-title': encodeURIComponent('Launch checklist'), 'konnect-kind': 'table', 'konnect-edit': 'members', 'konnect-message': encodeURIComponent('Our launch checklist: edit it as you go') },
    body: checklist,
  });
  if (!res.ok) console.warn(`the sample table wasn't made: ${res.status} ${await res.text()}`);
}
// Agents' configuration to try, by hand (docs/plans/konnect-agent-config.md): Ann's profiles in hub,
// one with MCP servers and a model for each harness; kj kept on researcher, and running, saying what
// it started with (an older version, so its page says the profile moved on); and in ops her
// instructions and a profile, for Copy from… (hub's instructions are left empty, where it is offered).
if (!process.env.KONJIR_E2E_SEED_FILE) {
  await konnect.setProfile(tokens.ann!, 'researcher', {
    purpose: 'Reads papers and sums them up', instructions: 'Cite every source.', act_for: 'me', wake_on: ['general'], permissions: { level: 'edits' },
    mcp: [
      { name: 'github', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' }, unasked: true },
      { name: 'files', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'], env: { ROOT: '${HOME}' }, unasked: false },
    ],
    models: { claude: 'claude-sonnet-5-5', opencode: 'anthropic/claude-sonnet-5-5' },
  });
  await konnect.setProfile(tokens.ann!, 'researcher', { instructions: 'Cite every source, with page numbers.' }, 1);
  await konnect.setProfile(tokens.ann!, 'writer', { purpose: 'Drafts release notes', instructions: 'Short sentences.' });
  await konnect.setAgentProfile(tokens.ann!, 'kj', 'researcher');
  // A person holds one hand-issued session at a time: Ann's hub one ends, for one in ops.
  await konnect.endSession(tokens.ann!, by);
  const annOps = await konnect.openSession('ann', { team: 'ops', ...by });
  await konnect.setProfile(annOps, '', { instructions: 'Be brief, and say what you changed.' });
  await konnect.setProfile(annOps, 'deployer', { purpose: 'Watches deploys', instructions: 'Say when a deploy fails, and why.', wake_on: ['deploys'], permissions: { level: 'ask' } });
  await konnect.endSession(annOps, by);
  const kj = await konnect.openSession('ann-kj', { team: 'hub', ...by });
  // What kj says and is told, for Ann to read on its page: its conversations with Bo, with Cy and
  // with Bo's builder, and what it posts in #general. And scout, an agent of hers that isn't
  // running, with a message from Di waiting for it.
  const builder = await konnect.openSession('bo-builder', { team: 'hub', ...by });
  await konnect.sendMessage(tokens.bo!, 'ann-kj', 'kj, can you sum up the paper Di sent round? Two paragraphs is plenty.');
  await konnect.sendMessage(kj, 'bo', 'Yes. It measures how long a review waits before anyone reads it, across 40 teams. The finding: a review read within the hour is merged the same day four times in five; one that waits a day takes a week.\n\nIts advice is to keep reviews small, and to say in the first line what to look at. Page 6 has the table.');
  await konnect.sendMessage(tokens.bo!, 'ann-kj', 'Good. Does it say anything about reviews by agents?');
  await konnect.sendMessage(kj, 'bo', 'Only in passing, on page 11: it counts them as reviews, and doesn\'t tell them apart.');
  await konnect.sendMessage(tokens.cy!, 'ann-kj', 'Which of the three sources for the release notes is the newest?');
  await konnect.sendMessage(kj, 'cy', 'The changelog in the repository: it was written to yesterday. The wiki page is a month old.');
  await konnect.sendMessage(builder, 'ann-kj', 'The preview build failed on the type check. Do you have the list of files that changed since Tuesday?');
  await konnect.sendMessage(kj, 'bo-builder', 'Seven files, all under libs/browser. I have put the list in #general.');
  await konnect.sendChannelMessage(kj, 'general', 'The seven files changed since Tuesday, for @bo/builder: all under libs/browser, the largest MessageList.svelte.', { mentions: ['bo-builder'] });
  await konnect.sendChannelMessage(tokens.di!, 'general', '@ann/kj thanks. Can you check whether any of them touch the composer?', { mentions: ['ann-kj'] });
  await konnect.addActor('ann-scout', { owner: 'ann', ...by });
  await konnect.grant('hub', 'ann-scout', 'write', by);
  await konnect.sendMessage(tokens.di!, 'ann-scout', 'scout, is the staging database still on the old plan?');
  const runs = { profile: 'researcher', profile_version: 1, harness: 'opencode', harness_version: '2.6.3', level: 'edits', machine: 'build-box', konnect: '0.13.0' };
  const protocol = '2026-07-28';
  const say = () => fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${kj}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': protocol, 'mcp-method': 'tools/call', 'mcp-name': 'konjir_say_state' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'konjir_say_state', arguments: { state: 'idle', runs }, _meta: { 'io.modelcontextprotocol/protocolVersion': protocol, 'io.modelcontextprotocol/clientInfo': { name: 'konnect-local', version: '0' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
  }).then((r) => r.text()).catch((e: unknown) => console.warn(`kj's state wasn't said: ${String(e)}`));
  await say();
  setInterval(() => { void say(); }, 30_000).unref();
}
console.log(`konnect: http://localhost:${port}/ (sign in: you are Ann)`);
console.log(`Bo's session (send Ann a DM with konjir_send_message at http://127.0.0.1:${port}/mcp): ${tokens.bo}`);
const stop = async () => { await server.close(); await konnect.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
