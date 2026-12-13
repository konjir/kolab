/**
 * A local Kolab for konnect (PROTOTYPE, docs/plans/konnect-pwa-self-hosting.md part 0): what its
 * Playwright e2e runs against, and what to try it with by hand (an iPhone simulator, say). konnect
 * at KONJIR_KONNECT_HOST (konnect.konjir.localhost) and Kolab at its paired host (kolab.konjir.
 * localhost), one site, so Kolab's session cookie reaches konnect's calls (prototype item 8); on
 * PORT (7462), bound to 127.0.0.1, its database in memory.
 *
 * - Sign-in is Kolab's own, with the stub identity in place of GitHub: whoever opens it is Ann, as
 *   `kolab serve` with KONJIR_STUB_IDENTITY does, but signing in to Ann's existing person (her
 *   identity linked), not a new one, so she is in the seeded team.
 * - The team `hub`, owned by Ann, with Bo, Cy and Di, and KONJIR_SEED_MESSAGES (300) messages in
 *   #general from the three in turn, of lengths that vary from a line to a paragraph; Ann's agent
 *   ann-kj and Bo's bo-builder and bo-reviewer, with no conversations, and a DM from Bo to Ann.
 * - The team `ops`, owned by Ed (in no other team), with Ann in it, and a few messages in its #general; and `lab`,
 *   Cy's, which Ann isn't in: one sign-in covers hub and ops, and lab is refused.
 * - Web push on, with a VAPID key pair made in the database, previews on, and subscriptions taken
 *   at http on this machine too (a test's mock push service).
 * - KONJIR_E2E_SEED_FILE, if given: JSON { team, tokens, ids } written before it listens, each
 *   person's hand-issued session token (for a test's own calls, as Bo, say: a browser signs in) and
 *   the messages' ids, oldest first, and the DM's (dmIds); and `ops`'s, { tokens, ids }, alike.
 *
 *   PORT=7462 tsx --conditions=@konjir/source apps/server/scripts/konnect-local.ts
 */
import { writeFileSync } from 'node:fs';
import { Kolab } from '@konjir/engine';
import { ADMIN_DOER } from '@konjir/types';
import { StubIdentity } from '../src/oauth/identity.js';
import { startServer } from '../src/server.js';

const port = Number(process.env.PORT ?? 7462);
const konnectHost = process.env.KONJIR_KONNECT_HOST ?? 'konnect.konjir.localhost';
const messages = Number(process.env.KONJIR_SEED_MESSAGES ?? 300);
const by = { by: ADMIN_DOER };

const kolab = await Kolab.open({});
// Ann is the stub identity's person: signing in with it signs her in.
const ann = { provider: 'stub', subject: 'stub-ann', login: 'ann', name: 'Ann' };
await kolab.signInWith(ann);
const others = ['bo', 'cy', 'di'];
for (const p of others) await kolab.addActor(p, { name: p[0]!.toUpperCase() + p.slice(1), ...by });
await kolab.createKolab('hub', { owner: 'ann', title: 'Hub', ...by });
for (const p of others) await kolab.grant('hub', p, 'write', by);
const tokens: Record<string, string> = {};
for (const p of ['ann', ...others]) tokens[p] = await kolab.openSession(p, 'product', { kolab: 'hub', ...by });

/** Message `i`'s words: one line to a paragraph, by turns (as kolab-client's seedTeam writes them). */
function text(i: number): string {
  const words = 'the release notes say the preview build is green and the composer reads well on a phone so we ship it after review'.split(' ');
  const length = [4, 12, 30, 7, 60, 18, 3, 90][i % 8]!;
  const body = Array.from({ length }, (_, k) => words[(i + k) % words.length]).join(' ');
  return `Message ${i}: ${body}${i % 5 === 0 ? '\n\nA second paragraph, so this one is taller.' : ''}`;
}
const ids: string[] = [];
for (let i = 1; i <= messages; i++) ids.push((await kolab.sendChannelMessage(tokens[others[(i - 1) % others.length]!]!, 'general', text(i))).id);

// Agents, owned by people in hub, for konnect's DM list, which groups each person's agents under
// them: Ann's kj, Bo's builder and reviewer. None has a conversation yet; Bo has one with Ann.
for (const [agent, owner] of [['ann-kj', 'ann'], ['bo-builder', 'bo'], ['bo-reviewer', 'bo']] as const) {
  await kolab.addActor(agent, { owner, ...by });
  await kolab.grant('hub', agent, 'write', by);
}
const dmIds = [(await kolab.sendMessage(tokens.bo!, 'ann', 'Hi Ann: the preview build is green, can you look before the review?')).id];

// A second team of Ann's, and one she isn't in.
// (A person holds one hand-issued session at a time, so ops's own member, Ed, sends there.)
await kolab.addActor('ed', { name: 'Ed', ...by });
await kolab.createKolab('ops', { owner: 'ed', title: 'Ops', ...by });
await kolab.grant('ops', 'ann', 'write', by);
const opsTokens = { ed: await kolab.openSession('ed', 'product', { kolab: 'ops', ...by }) };
const opsIds: string[] = [];
for (let i = 1; i <= 3; i++) opsIds.push((await kolab.sendChannelMessage(opsTokens.ed, 'general', `Ops message ${i}: the deploy window is at noon.`)).id);
await kolab.createKolab('lab', { owner: 'cy', title: 'Lab', ...by });

const stub = new StubIdentity();
stub.as = { subject: ann.subject, login: ann.login, name: ann.name };
if (process.env.KONJIR_E2E_SEED_FILE) writeFileSync(process.env.KONJIR_E2E_SEED_FILE, JSON.stringify({ team: 'hub', tokens, ids, dmIds, ops: { tokens: opsTokens, ids: opsIds } }), { mode: 0o600 });

const server = await startServer({
  kolab, port, host: '127.0.0.1', adminToken: null, konnectHost, identity: stub,
  push: { accessToken: null, preview: true, web: { vapid: null, subject: process.env.KONJIR_VAPID_SUBJECT ?? 'mailto:push-prototype@konjir.invalid', localEndpoints: true } },
});
kolab.startWorker();
const kolabHost = konnectHost.replace(/^konnect\./, 'kolab.');
console.log(`konnect: http://${konnectHost}:${port}/ (sign in: you are Ann); Kolab: http://${kolabHost}:${port}/`);
console.log(`Bo's session (send Ann a DM with konjir_send_message at http://127.0.0.1:${port}/mcp): ${tokens.bo}`);
const stop = async () => { await server.close(); await kolab.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
