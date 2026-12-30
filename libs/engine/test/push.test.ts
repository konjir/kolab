// Push notifications to konnect in a browser (S4, migrations 0058 and 0067): a person's browser
// subscribes to web push from their sign-in to konnect, and they choose what they are told of in each
// team; each message sent through this konnect queues, in the send's own transaction, one push job
// naming the message alone when someone it reaches has a live subscription; the job, in the outbox's
// push lane, reads the message again, decides who is pushed it under their prefs, and sends it through
// the sender the server gives (web push, mocked here), forgetting subscriptions their push service
// says are gone and retrying with its own backoff. (konnect's phone app and its devices went with
// migration 0083.)
import { expect, test } from '@jest/globals';
import { MAX_PUSH_DEVICES, PUSH_BATCH, UNREAD_COUNT_CEILING, type SentMessage } from '@konjir/types';
import { PUSH_MAX_AGE_S, wantsPush, type PushMessage, type PushTicket } from '@konjir/engine';
import { createHash, randomBytes } from 'node:crypto';
import { openKonnect, rejection, webSignIn, type TestKonnect } from '@konjir/engine/testing';

/** A browser's subscription's endpoint at a push service konnect knows, and keys of the shape a browser gives. */
const endpoint = (n: string | number) => `https://fcm.googleapis.com/fcm/send/${n}`;
const KEYS = { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) };
/** Subscribes the browser of sign-in `session` to push, at endpoint `n`. */
const subscribe = (k: TestKonnect, session: string, n: string | number) => k.registerWebPush(session, { endpoint: endpoint(n), keys: KEYS });

/**
 * Ann owns `hub`; Bo and Cy write there; Bo has an agent. Each person is signed in to konnect in a
 * browser, whose sign-in alone subscribes to push and sets prefs, and the agent has a hand-issued session.
 * `browser` signs a person in again, as another browser of theirs. Push is on, with a sender that records
 * what it is given and answers each with `answer` (ok by default).
 */
async function hub(opts: { answer?: (m: PushMessage) => PushTicket } = {}) {
  const k = await openKonnect();
  for (const id of ['ann', 'bo', 'cy']) await k.addActor(id);
  await k.addActor('bo-claude', { owner: 'bo' });
  await k.createTeam('hub', { owner: 'ann' });
  for (const id of ['bo', 'cy', 'bo-claude']) await k.grant('hub', id, 'write');
  const signIns = { ann: await webSignIn(k, 'ann', 'hub'), bo: await webSignIn(k, 'bo', 'hub'), cy: await webSignIn(k, 'cy', 'hub') };
  const s = {
    ann: signIns.ann.access, bo: signIns.bo.access, cy: signIns.cy.access,
    agent: await k.openSession('bo-claude', { team: 'hub' }),
  };
  const browser = async (actor: string, team = 'hub') => (await webSignIn(k, actor, team)).access;
  const batches: PushMessage[][] = [];
  k.push.send = async (messages) => { batches.push(messages); return messages.map(opts.answer ?? (() => ({ ok: true }))); };
  const sent: SentMessage[] = [];
  k.onMessageSent((m) => sent.push(m));
  /** Runs the push jobs the sends queued, with `listening` the sessions this process hears streams of: what was sent, flattened. */
  const pushed = async (listening: string[] = []) => {
    k.push.listening = () => listening;
    batches.length = 0;
    await k.drainOutbox();
    return { messages: batches.flat() };
  };
  /** A push job for message `id` run again, as if just queued: what it sends now. */
  const rerun = async (id: string, kind: 'dm' | 'channel' = 'dm') => {
    await k.db.query(`insert into outbox(id, kind, team_id, payload) values ($1, 'push', 'hub', $2)`, [`~push-${id}-${batches.length}-${Date.now()}`, JSON.stringify({ message: id, kind })]);
    return pushed();
  };
  return { konnect: k, ...s, signIns, browser, batches, sent, pushed, rerun };
}

const jobs = async (k: TestKonnect) => (await k.db.query<{ kind: string; payload: unknown; attempts: number }>(`select kind, payload, attempts from outbox order by id`)).rows;

test('the decision: a direct message under either level but none; a channel message with all, or with mentions_and_dms only when it mentions them; never muted', () => {
  const cases: [Parameters<typeof wantsPush>[0], boolean][] = [];
  for (const level of ['all', 'mentions_and_dms', 'none'] as const) {
    for (const kind of ['dm', 'channel'] as const) {
      for (const mentioned of [false, true]) {
        for (const muted of [false, true]) {
          const want = level !== 'none' && (kind === 'dm' || (!muted && (level === 'all' || mentioned)));
          cases.push([{ kind, level, mentioned, muted }, want]);
        }
      }
    }
  }
  expect(cases.length).toBe(24);
  for (const [input, want] of cases) expect([input, wantsPush(input)]).toStrictEqual([input, want]);
});

test('a person\'s browser subscribes, idempotently; a subscription moves to whoever registers it next; they unsubscribe it; an agent is refused every push verb; an endpoint or keys that aren\'t a browser\'s are refused', async () => {
  const { konnect, ann, bo, agent } = await hub();
  const first = await subscribe(konnect, bo, 'browser');
  expect(first).toStrictEqual({ subscription: { endpoint: endpoint('browser'), created_at: expect.any(String), last_seen_at: expect.any(String) } });
  const again = await subscribe(konnect, bo, 'browser');
  expect(again.subscription.created_at).toBe(first.subscription.created_at);
  expect(again.subscription.last_seen_at >= first.subscription.last_seen_at).toBe(true);
  expect((await konnect.db.query(`select actor_id, p256dh, auth from web_push_subscription`)).rows).toStrictEqual([{ actor_id: 'bo', ...KEYS }]);
  // The same browser, signed in as Ann: the subscription is hers now, with the keys it gave this time, and Bo's unsubscribe finds nothing.
  const hers = { p256dh: 'q'.repeat(87), auth: 'b'.repeat(22) };
  const moved = await konnect.registerWebPush(ann, { endpoint: endpoint('browser'), keys: hers });
  expect(moved.subscription.created_at > first.subscription.created_at).toBe(true);
  expect((await konnect.db.query(`select actor_id, p256dh, auth from web_push_subscription`)).rows).toStrictEqual([{ actor_id: 'ann', ...hers }]);
  expect(await konnect.unregisterWebPush(bo, endpoint('browser'))).toStrictEqual({ unregistered: false });
  expect(await konnect.unregisterWebPush(ann, endpoint('browser'))).toStrictEqual({ unregistered: true });
  expect(await konnect.unregisterWebPush(ann, endpoint('browser'))).toStrictEqual({ unregistered: false });
  // Unsubscribing leaves no row, so the audit log says so, by push service, never by endpoint.
  expect((await konnect.auditLog({ team: 'hub' })).filter((e) => e.action === 'web_push.unregistered').map((e) => [e.subject, e.by, e.detail]))
    .toStrictEqual([['ann', 'ann', { service: 'fcm.googleapis.com' }]]);

  // Agents: refused, and nothing written.
  const refusal = /AccessError: bo-claude is an agent: only a person/;
  expect(await rejection(subscribe(konnect, agent, 'bot'))).toMatch(refusal);
  expect(await rejection(konnect.unregisterWebPush(agent, endpoint('bot')))).toMatch(refusal);
  expect(await rejection(konnect.setNotificationPrefs(agent, { level: 'all' }))).toMatch(refusal);
  expect(await rejection(konnect.notificationPrefs(agent))).toMatch(refusal);
  // An endpoint that is no known push service's (konnect posts to none a caller chose), and keys that aren't a browser's.
  for (const bad of ['https://push.example/send/x', 'http://fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com:8443/fcm/send/x', 'https://fcm.googleapis.com.evil.example/x',
    'https://u:p@fcm.googleapis.com/fcm/send/x', 'https://fcm.googleapis.com/fcm/send/x#y', 'http://127.0.0.1:9/push/x', 'ExponentPushToken[x]', `https://fcm.googleapis.com/${'x'.repeat(2000)}`]) {
    expect([bad, await rejection(konnect.registerWebPush(bo, { endpoint: bad, keys: KEYS }))]).toStrictEqual([bad, expect.stringMatching(/LimitError: endpoint is the subscription's endpoint at a browser's push service/)]);
  }
  expect(await rejection(konnect.registerWebPush(bo, { endpoint: endpoint('x'), keys: { ...KEYS, p256dh: 'p'.repeat(86) } }))).toMatch(/LimitError: keys\.p256dh is the subscription's P-256 public key/);
  expect(await rejection(konnect.registerWebPush(bo, { endpoint: endpoint('x'), keys: { ...KEYS, auth: 'a'.repeat(23) } }))).toMatch(/LimitError: keys\.auth is the subscription's 16-byte secret/);
  expect((await konnect.db.query(`select 1 from web_push_subscription`)).rows).toStrictEqual([]);
  // The other push services' endpoints are taken.
  for (const ok of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) {
    expect((await konnect.registerWebPush(bo, { endpoint: ok, keys: KEYS })).subscription.endpoint).toBe(ok);
  }
});

test('a subscription is the person\'s: registered again from another team\'s sign-in, it is one subscription, and unsubscribing it from any team stops it everywhere', async () => {
  const { konnect, bo } = await hub();
  await subscribe(konnect, bo, 'browser');
  await konnect.createTeam('side', { owner: 'bo' });
  const boSide = (await webSignIn(konnect, 'bo', 'side')).access;
  const again = await subscribe(konnect, boSide, 'browser');
  expect(again.subscription).toMatchObject({ endpoint: endpoint('browser') });
  expect((await konnect.db.query(`select endpoint, actor_id from web_push_subscription`)).rows)
    .toStrictEqual([{ endpoint: endpoint('browser'), actor_id: 'bo' }]);
  expect(await konnect.unregisterWebPush(boSide, endpoint('browser'))).toStrictEqual({ unregistered: true });
  expect((await konnect.db.query(`select 1 from web_push_subscription`)).rows).toStrictEqual([]);
});

test('pushes cover every team the person is in: a browser subscribed from one team is pushed another team\'s messages, under that team\'s prefs, and a listen stream open in either holds none back', async () => {
  const { konnect, ann, bo, cy, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  // side is Cy's team; Bo is a member, with no session there. Bo's prefs: none in hub, all in side.
  await konnect.createTeam('side', { owner: 'cy' });
  await konnect.grant('side', 'bo', 'write');
  await konnect.endSession(cy);
  const cySide = await konnect.openSession('cy', { team: 'side' });
  await konnect.setNotificationPrefs(bo, { level: 'none' });

  await konnect.sendMessage(ann, 'bo', 'in hub, where bo hears nothing');
  expect((await pushed()).messages).toStrictEqual([]);
  const m = await konnect.sendChannelMessage(cySide, 'general', 'in side, no mention');
  // Side's prefs are the default there, mentions_and_dms: an unmentioned channel message pushes nothing.
  expect((await pushed()).messages).toStrictEqual([]);
  const d = await konnect.sendMessage(cySide, 'bo', 'a direct message in side');
  const [dm] = (await pushed()).messages;
  expect(dm).toMatchObject({ to: endpoint('b'), title: 'cy', data: { team: 'side', kind: 'dm', with: 'cy', message_id: d.id } });
  expect(m.id).toBeTruthy();

  // Bo's stream open in hub holds back neither hub's pushes nor side's: his browser's service worker decides what to show.
  await konnect.setNotificationPrefs(bo, { level: 'all' });
  const boHub = (await konnect.sessionInfo(bo)).session;
  await konnect.sendMessage(ann, 'bo', 'hub, while bo listens in hub');
  expect((await pushed([boHub])).messages).toMatchObject([{ data: { team: 'hub' } }]);
  await konnect.sendMessage(cySide, 'bo', 'side, while bo listens in hub');
  expect((await pushed([boHub])).messages).toMatchObject([{ data: { team: 'side' } }]);

  // A team Bo leaves pushes him nothing more; his browser still hears hub.
  await konnect.revoke('side', 'bo');
  await rejection(konnect.sendMessage(cySide, 'bo', 'no longer a member'));
  await konnect.sendMessage(ann, 'bo', 'hub still');
  expect((await pushed()).messages).toMatchObject([{ data: { team: 'hub' } }]);
});

test('konnect open in the team: a person listening there is pushed as anyone is, since their browser\'s service worker decides whether to show it; one with no browser subscribed, nothing', async () => {
  const { konnect, ann, bo, pushed, agent } = await hub();
  konnect.push.localEndpoints = true;
  const keys = { p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'), auth: randomBytes(16).toString('base64url') };
  const boHub = (await konnect.sessionInfo(bo)).session;
  const to = (r: { messages: PushMessage[] }) => r.messages.map((m) => [m.to, m.data.kind, m.web]);

  // No browser of Bo's subscribed: nothing, listening or not, and no job waits.
  await konnect.sendMessage(ann, 'bo', 'while bo listens, nothing subscribed');
  expect(await jobs(konnect)).toStrictEqual([]);
  expect(to(await pushed([boHub]))).toStrictEqual([]);

  // A browser of his subscribed (at this machine's mock push service, which a server takes only where it is set to): listening or not, it is pushed, with its keys.
  await konnect.registerWebPush(bo, { endpoint: 'http://127.0.0.1:9/push/bo', keys });
  await konnect.sendMessage(ann, 'bo', 'while bo listens, with a browser');
  expect(to(await pushed([boHub]))).toStrictEqual([['http://127.0.0.1:9/push/bo', 'dm', keys]]);
  await konnect.sendMessage(ann, 'bo', 'while bo looks away');
  expect(to(await pushed())).toStrictEqual([['http://127.0.0.1:9/push/bo', 'dm', keys]]);

  // An agent's push to its owner goes the same way: a message to Bo's agent, and its line that it is stuck.
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', agents: { 'bo-claude': 'all' } });
  await konnect.sendMessage(ann, 'bo-claude', 'to the agent, while bo listens');
  expect(to(await pushed([boHub]))).toStrictEqual([['http://127.0.0.1:9/push/bo', 'agent', keys]]);
  konnect.push.listening = () => [boHub];
  expect(await konnect.agentSaidStuck(agent, 'blocked', 'x')).toStrictEqual({ queued: true });
  expect(to(await pushed([boHub]))).toStrictEqual([['http://127.0.0.1:9/push/bo', 'agent', keys]]);
});

test('across teams, the decision is the message\'s team\'s alone: each level in the other team, against each level, mention and listening in this one', async () => {
  const { konnect, ann, bo, cy, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  await konnect.createTeam('side', { owner: 'cy' });
  await konnect.grant('side', 'bo', 'write');
  await konnect.endSession(cy);
  const cySide = await konnect.openSession('cy', { team: 'side' });
  const boHub = (await konnect.sessionInfo(bo)).session;
  const levels = ['all', 'mentions_and_dms', 'none'] as const;
  let cases = 0;
  for (const inHub of levels) {
    await konnect.setNotificationPrefs(bo, { level: inHub });
    for (const inSide of levels) {
      await konnect.db.query(
        `insert into notification_pref(team_id, actor_id, level) values ('side', 'bo', $1) on conflict (team_id, actor_id) do update set level = excluded.level`, [inSide]);
      for (const kind of ['dm', 'channel'] as const) {
        for (const mentioned of [false, true]) {
          for (const listeningInHub of [false, true]) {
            if (kind === 'dm') await konnect.sendMessage(cySide, 'bo', 'side');
            else await konnect.sendChannelMessage(cySide, 'general', 'side', { mentions: mentioned ? ['bo'] : [] });
            const got = (await pushed(listeningInHub ? [boHub] : [])).messages.length > 0;
            // Only side's level counts, and listening in hub holds back nothing of side's.
            const want = wantsPush({ kind, level: inSide, muted: false, mentioned: kind === 'channel' && mentioned });
            expect([inHub, inSide, kind, mentioned, listeningInHub, got]).toStrictEqual([inHub, inSide, kind, mentioned, listeningInHub, want]);
            cases++;
          }
        }
      }
    }
  }
  expect(cases).toBe(72);
  // And hub's own messages go by hub's level, whether or not Bo listens there.
  await konnect.setNotificationPrefs(bo, { level: 'all' });
  await konnect.sendMessage(ann, 'bo', 'hub');
  expect((await pushed([boHub])).messages.length).toBe(1);
  await konnect.sendMessage(ann, 'bo', 'hub');
  expect((await pushed()).messages.length).toBe(1);
});

test(`a person keeps at most ${MAX_PUSH_DEVICES} subscriptions, across their teams: one more forgets the least recently seen`, async () => {
  const { konnect, browser } = await hub();
  // One subscription for each sign-in, so a browser each.
  const browsers: string[] = [];
  for (let i = 0; i < MAX_PUSH_DEVICES; i++) {
    browsers.push(await browser('bo'));
    await subscribe(konnect, browsers[i], i);
  }
  // Subscription 0 seen again: 1 is now the stalest.
  await subscribe(konnect, browsers[0], 0);
  await subscribe(konnect, await browser('bo'), 'new');
  const kept = (await konnect.db.query<{ endpoint: string }>(`select endpoint from web_push_subscription where actor_id = 'bo'`)).rows.map((r) => r.endpoint);
  expect(kept.length).toBe(MAX_PUSH_DEVICES);
  expect(kept).toContain(endpoint(0));
  expect(kept).toContain(endpoint('new'));
  expect(kept).not.toContain(endpoint(1));
});

test('notification prefs: mentions_and_dms and nothing muted by default; a level and muted channels by name, which stay when left out; unknown channels and levels refused', async () => {
  const { konnect, bo } = await hub();
  expect(await konnect.notificationPrefs(bo)).toStrictEqual({ team: 'hub', level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: { 'bo-claude': 'stuck' } });
  await konnect.makeChannel(bo, 'deploys');
  await konnect.makeChannel(bo, 'alerts');
  expect(await konnect.setNotificationPrefs(bo, { level: 'all', muted_channels: ['#deploys', 'alerts', 'deploys'] }))
    .toStrictEqual({ team: 'hub', level: 'all', muted_channels: ['alerts', 'deploys'], hide_preview: false, agents: { 'bo-claude': 'stuck' } });
  expect(await konnect.setNotificationPrefs(bo, { level: 'none' })).toStrictEqual({ team: 'hub', level: 'none', muted_channels: ['alerts', 'deploys'], hide_preview: false, agents: { 'bo-claude': 'stuck' } });
  expect(await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: { 'bo-claude': 'stuck' } })).toStrictEqual({ team: 'hub', level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: { 'bo-claude': 'stuck' } });
  expect(await rejection(konnect.setNotificationPrefs(bo, { level: 'all', muted_channels: ['nope', 'general'] }))).toMatch(/LimitError: team hub has no channel #nope/);
  expect(await rejection(konnect.setNotificationPrefs(bo, { level: 'loud' }))).toMatch(/LimitError: level is one of all, mentions_and_dms, none/);
  expect(await rejection(konnect.setNotificationPrefs(bo, { level: 'all', muted_channels: Array.from({ length: 201 }, (_, i) => `c${i}`) }))).toMatch(/at most 200/);
  expect(await konnect.notificationPrefs(bo)).toStrictEqual({ team: 'hub', level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: { 'bo-claude': 'stuck' } });
});

test('a direct message to a person with a subscribed browser queues one push job, which sends the sender, the start of the message, what to open and their unread', async () => {
  const { konnect, ann, bo, cy, browser, batches, sent } = await hub();
  await subscribe(konnect, bo, 'b1');
  await subscribe(konnect, await browser('bo'), 'b2');
  await konnect.sendChannelMessage(cy, 'general', 'one unread in general');
  const long = 'x'.repeat(150);
  const m = await konnect.sendMessage(ann, 'bo', long);
  expect(sent[sent.length - 1]).toStrictEqual({ kind: 'dm', team: 'hub', id: m.id, from: 'ann', to: 'bo', message: long, recipients: ['bo'] });
  // Queued in the send's own transaction, naming the message alone: no words of it wait in the outbox.
  const queued = await jobs(konnect);
  expect(queued.filter((j) => (j.payload as { message: string }).message === m.id)).toStrictEqual([{ kind: 'push', attempts: 0, payload: { message: m.id, kind: 'dm' } }]);
  expect(JSON.stringify(queued)).not.toContain('xxxxxxxx');
  // The admin's list names the job by its team and message, never what it says.
  expect((await konnect.outboxJobs()).filter((j) => j.subject === `hub message ${m.id}`).map((j) => j.kind)).toStrictEqual(['push']);
  batches.length = 0;
  await konnect.drainOutbox();
  // Decided as it runs: the start of the message, read from the message itself, and the unread now.
  const dm = batches.flat().filter((x) => x.data.message_id === m.id);
  expect(dm.map((x) => [x.to, x.title, x.body, x.badge])).toStrictEqual([[endpoint('b1'), 'ann', 'x'.repeat(100), 2], [endpoint('b2'), 'ann', 'x'.repeat(100), 2]]);
  expect(dm[0].data).toStrictEqual({ team: 'hub', kind: 'dm', with: 'ann', message_id: m.id });
  expect(await jobs(konnect)).toStrictEqual([]);
});

test('the job sends one push per subscription, with its keys, and a channel message\'s title names the channel', async () => {
  const { konnect, ann, bo, browser, pushed } = await hub();
  await subscribe(konnect, bo, 'b1');
  await subscribe(konnect, await browser('bo'), 'b2');
  const m = await konnect.sendChannelMessage(ann, 'general', 'deploy is green, @bo', { mentions: ['bo'] });
  const r = await pushed();
  expect(r.messages).toStrictEqual([endpoint('b1'), endpoint('b2')].map((to) => ({
    to, web: KEYS, title: 'ann in #general', body: 'deploy is green, @bo', data: { team: 'hub', kind: 'channel', channel: 'general', message_id: m.id }, badge: 1,
  })));
});

test('who is pushed a channel message: each prefs level, a muted channel, a mention or not; never its sender, never an agent; someone listening as anyone', async () => {
  const { konnect, ann, bo, cy, agent, pushed } = await hub();
  for (const [s, t] of [[ann, 'a'], [bo, 'b'], [cy, 'c']] as const) await subscribe(konnect, s, t);
  const to = async () => [...new Set((await pushed()).messages.map((m) => m.to))].sort();

  // Default mentions_and_dms: only the mentioned; the sender never, though her browser is subscribed and she follows general.
  await konnect.sendChannelMessage(ann, 'general', 'hello all');
  expect(await to()).toStrictEqual([]);
  await konnect.sendChannelMessage(ann, 'general', 'hello bo', { mentions: ['bo', 'bo/claude'] });
  expect(await to()).toStrictEqual([endpoint('b')]);

  // all: every follower; none: nothing, not even a mention or a direct message.
  await konnect.setNotificationPrefs(cy, { level: 'all' });
  await konnect.setNotificationPrefs(bo, { level: 'none' });
  await konnect.sendChannelMessage(ann, 'general', 'to everyone', { mentions: ['bo'] });
  expect(await to()).toStrictEqual([endpoint('c')]);
  await konnect.sendMessage(ann, 'bo', 'direct');
  expect(await to()).toStrictEqual([]);

  // Muted: nothing from that channel, a mention included, under any level; direct messages still come.
  await konnect.setNotificationPrefs(cy, { level: 'all', muted_channels: ['general'] });
  await konnect.sendChannelMessage(ann, 'general', 'muted', { mentions: ['cy'] });
  expect(await to()).toStrictEqual([]);
  await konnect.sendMessage(ann, 'cy', 'still direct');
  expect(await to()).toStrictEqual([endpoint('c')]);

  // A channel Cy doesn't follow: with all, only a mention reaches her (she isn't among its recipients otherwise).
  await konnect.makeChannel(ann, 'deploys');
  await konnect.sendChannelMessage(ann, 'deploys', 'unfollowed');
  expect(await to()).toStrictEqual([]);
  await konnect.sendChannelMessage(ann, 'deploys', 'unfollowed, mentioned', { mentions: ['cy'] });
  expect(await to()).toStrictEqual([endpoint('c')]);

  // An agent is never pushed: it has no subscription, and can register none; a direct message to one queues nothing.
  await konnect.sendMessage(ann, 'bo-claude', 'to the agent');
  expect(await to()).toStrictEqual([]);
  expect(await jobs(konnect)).toStrictEqual([]);

  // Someone whose listen stream is open in the team is pushed all the same: their browser's service worker decides whether to show it.
  const cyKey = (await konnect.sessionInfo(cy)).session;
  await konnect.sendMessage(ann, 'cy', 'you are here');
  expect((await pushed([cyKey])).messages.map((m) => m.to)).toStrictEqual([endpoint('c')]);
  await konnect.sendMessage(agent, 'cy', 'from an agent, while not listening');
  expect(await to()).toStrictEqual([endpoint('c')]);
});

test('previews off: a push carries no words of its message', async () => {
  const { konnect, ann, bo, pushed } = await hub();
  konnect.push.preview = false;
  await subscribe(konnect, bo, 'b');
  await konnect.sendMessage(ann, 'bo', 'secret plans');
  const [m] = (await pushed()).messages;
  expect(m).toStrictEqual({ to: endpoint('b'), web: KEYS, title: 'ann', data: expect.objectContaining({ kind: 'dm', with: 'ann' }), badge: 1 });
  expect(JSON.stringify(m)).not.toContain('secret');
});

test('hide_preview, a person\'s own choice in a team, keeps the words out of their pushes alone; it stays when left out', async () => {
  const { konnect, ann, bo, cy, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  await subscribe(konnect, cy, 'c');
  expect(await konnect.setNotificationPrefs(bo, { level: 'all', hide_preview: true, agents: { 'bo-claude': 'stuck' } })).toStrictEqual({ team: 'hub', level: 'all', muted_channels: [], hide_preview: true, agents: { 'bo-claude': 'stuck' } });
  expect(await konnect.setNotificationPrefs(bo, { level: 'all' })).toMatchObject({ hide_preview: true });
  expect(await konnect.notificationPrefs(bo)).toMatchObject({ hide_preview: true });
  await konnect.sendChannelMessage(ann, 'general', 'the plan, @bo @cy', { mentions: ['bo', 'cy'] });
  const byTo = Object.fromEntries((await pushed()).messages.map((m) => [m.to, m]));
  expect(byTo[endpoint('b')]).not.toHaveProperty('body');
  expect(byTo[endpoint('b')]).toMatchObject({ title: 'ann in #general', data: { kind: 'channel', channel: 'general' } });
  expect(byTo[endpoint('c')]).toMatchObject({ body: 'the plan, @bo @cy' });
  expect(await konnect.setNotificationPrefs(bo, { level: 'all', hide_preview: false })).toMatchObject({ hide_preview: false });
  await konnect.sendMessage(ann, 'bo', 'words again');
  expect((await pushed()).messages[0]).toMatchObject({ body: 'words again' });
  expect(await rejection(konnect.setNotificationPrefs(bo, { level: 'all', hide_preview: 'yes' as unknown as boolean }))).toMatch(/hide_preview is true or false/);
});

test('push off: nothing is decided or queued, and a job queued before it went off is dropped', async () => {
  const { konnect, ann, bo, sent } = await hub();
  await subscribe(konnect, bo, 'b');
  await konnect.sendMessage(ann, 'bo', 'queued while on');
  expect((await jobs(konnect)).length).toBe(1);
  konnect.push.send = null;
  await konnect.sendMessage(ann, 'bo', 'sent while off');
  expect((await jobs(konnect)).length).toBe(1);
  // Push off on this process from the start: the job is dropped, and says so.
  await konnect.drainOutbox();
  expect(await jobs(konnect)).toStrictEqual([]);
  expect(sent.length).toBe(2);
});

test('a browser subscribed from a sign-in gets nothing once that sign-in is revoked, lapses, or has no open session', async () => {
  const { konnect, ann, bo, signIns, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  await konnect.sendMessage(ann, 'bo', 'while signed in');
  expect((await pushed()).messages.length).toBe(1);
  // The grant's session ended, the grant itself still live: nothing.
  const grant = (await konnect.db.query<{ grant_id: string }>(`select grant_id from web_push_subscription`)).rows[0].grant_id;
  await konnect.db.query(`update session set ended_at = now(), ended_by = 'bo' where grant_id = $1 and ended_at is null`, [grant]);
  await konnect.sendMessage(ann, 'bo', 'with no session');
  expect((await pushed()).messages).toStrictEqual([]);
  // Lapsed.
  await konnect.db.query(`update session set ended_at = null, ended_by = null where id = $1`, [signIns.bo.session]);
  await konnect.sendMessage(ann, 'bo', 'open again');
  expect((await pushed()).messages.length).toBe(1);
  await konnect.db.query(`update oauth_grant set expires_at = now() - interval '1 second' where id = $1`, [grant]);
  await konnect.sendMessage(ann, 'bo', 'after it lapsed');
  expect((await pushed()).messages).toStrictEqual([]);
  // Revoked, by signing out.
  await konnect.db.query(`update oauth_grant set expires_at = now() + interval '1 day' where id = $1`, [grant]);
  expect(await konnect.revokeToken(signIns.bo.refresh)).toBe(true);
  await konnect.sendMessage(ann, 'bo', 'after signing out');
  expect((await pushed()).messages).toStrictEqual([]);
  // A subscription with no sign-in at all is never pushed to.
  await konnect.db.query(`update web_push_subscription set grant_id = null`);
  await konnect.sendMessage(ann, 'bo', 'no sign-in');
  expect((await pushed()).messages).toStrictEqual([]);
});

test('only konnect\'s own sign-in subscribes a browser, unsubscribes one or sets prefs: a hosted client\'s, the CLI\'s and a hand-issued session are refused; a second subscription from the same sign-in evicts the first', async () => {
  const { konnect, ann, bo, browser, pushed } = await hub();
  // A hosted MCP client signed in as Bo himself, and his CLI on loopback, and a hand-issued session.
  const signedIn = async (redirectUri: string, scope?: string) => {
    const client = (await konnect.registerClient({ name: 'Some client', redirectUris: [redirectUri] })).id;
    const verifier = randomBytes(32).toString('base64url');
    const { binding, state } = await konnect.beginAuthorization({ provider: 'github', clientId: client, redirectUri, codeChallenge: createHash('sha256').update(verifier).digest('base64url'), ...(scope ? { scope } : {}) });
    const { csrf } = await konnect.identifyAuthorization(binding, state, 'bo');
    const { code } = scope
      ? await konnect.consentPerson(binding, csrf, { team: 'hub' })
      : await konnect.consent(binding, csrf, { as: { kind: 'self' }, team: 'hub' });
    return (await konnect.exchangeCode({ code, clientId: client, redirectUri, codeVerifier: verifier })).accessToken;
  };
  const hosted = await signedIn('https://app.example/cb');
  const cli = await signedIn('http://127.0.0.1:9/cb', 'konjir choose:kolab');
  await konnect.addActor('dee');
  await konnect.grant('hub', 'dee', 'write');
  const hand = await konnect.openSession('dee', { team: 'hub' });
  for (const [who, s, why] of [['hosted', hosted, /subscribing to push is for konnect's own app only/], ['cli', cli, /subscribing to push is for konnect's own app only/], ['hand', hand, /this session is no sign-in through an app/]] as const) {
    expect([who, await rejection(subscribe(konnect, s, who))]).toStrictEqual([who, expect.stringMatching(why)]);
    expect([who, await rejection(konnect.unregisterWebPush(s, endpoint(who)))]).toStrictEqual([who, expect.stringMatching(/is for konnect's own app|no sign-in through an app/)]);
    expect([who, await rejection(konnect.setNotificationPrefs(s, { level: 'all' }))]).toStrictEqual([who, expect.stringMatching(/is for konnect's own app|no sign-in through an app/)]);
    expect([who, await rejection(konnect.notificationPrefs(s))]).toStrictEqual([who, expect.stringMatching(/is for konnect's own app|no sign-in through an app/)]);
  }
  expect((await konnect.db.query(`select 1 from web_push_subscription`)).rows).toStrictEqual([]);

  // One subscription per sign-in: an intruder's endpoint named from Bo's grant is evicted when konnect registers its own again as it opens.
  await subscribe(konnect, bo, 'intruder');
  await subscribe(konnect, bo, 'real');
  expect((await konnect.db.query<{ endpoint: string }>(`select endpoint from web_push_subscription order by endpoint`)).rows.map((r) => r.endpoint)).toStrictEqual([endpoint('real')]);
  // Another browser of his, its own sign-in, keeps its own.
  await subscribe(konnect, await browser('bo'), 'tablet');
  await konnect.sendMessage(ann, 'bo', 'to both');
  expect((await pushed()).messages.map((m) => m.to).sort()).toStrictEqual([endpoint('real'), endpoint('tablet')]);
});

test('konnect in a browser reads and sets notification prefs (Lee, 2026-12-24): its own sign-in, the client konjir-web, on whatever host it is deployed; a level left out stays as it was', async () => {
  const { konnect } = await hub();
  // Bo's sign-in to konnect's own pages, as its callback leaves one: a grant of the server's built-in web client.
  const web = await webSignIn(konnect, 'bo', 'hub');
  expect((await konnect.db.query(`select g.client_id from oauth_grant g join session s on s.grant_id = g.id where s.id = $1`, [web.session])).rows).toStrictEqual([{ client_id: 'konjir-web' }]);
  expect(await konnect.notificationPrefs(web.access)).toStrictEqual({ team: 'hub', level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: { 'bo-claude': 'stuck' } });
  // What is left out stays as it was, the level too: nothing chosen yet, it is the default.
  expect(await konnect.setNotificationPrefs(web.access, { agents: { claude: 'all' } })).toStrictEqual({ team: 'hub', level: 'mentions_and_dms', muted_channels: [], hide_preview: false, agents: { 'bo-claude': 'all' } });
  expect(await konnect.setNotificationPrefs(web.access, { level: 'all' })).toMatchObject({ level: 'all', agents: { 'bo-claude': 'all' } });
  expect(await konnect.setNotificationPrefs(web.access, { hide_preview: true })).toMatchObject({ level: 'all', hide_preview: true });
  expect(await konnect.setNotificationPrefs(web.access, { muted_channels: ['general'], agents: { claude: 'never' } })).toStrictEqual({ team: 'hub', level: 'all', muted_channels: ['general'], hide_preview: true, agents: { 'bo-claude': 'never' } });
  expect(await konnect.setNotificationPrefs(web.access, { level: null })).toMatchObject({ level: 'all' });
  expect(await konnect.notificationPrefs(web.access)).toMatchObject({ level: 'all', muted_channels: ['general'], hide_preview: true });
  expect(await rejection(konnect.setNotificationPrefs(web.access, { level: 'loud' }))).toMatch(/LimitError: level is one of all, mentions_and_dms, none/);
});

test('a subscription its push service says is gone is forgotten; other refusals are logged and not retried', async () => {
  const { konnect, ann, bo, cy, browser, pushed } = await hub({
    answer: (m) => (m.to === endpoint('gone') ? { ok: false, unregistered: true, error: 'the push service answered 410' }
      : m.to === endpoint('big') ? { ok: false, unregistered: false, error: 'the push service answered 413' } : { ok: true }),
  });
  await subscribe(konnect, bo, 'gone');
  await subscribe(konnect, await browser('bo'), 'ok');
  await subscribe(konnect, cy, 'big');
  await konnect.setNotificationPrefs(cy, { level: 'all' });
  await konnect.sendChannelMessage(ann, 'general', 'hi', { mentions: ['bo'] });
  expect((await pushed()).messages.map((m) => m.to).sort()).toStrictEqual([endpoint('big'), endpoint('gone'), endpoint('ok')]);
  expect((await konnect.db.query(`select endpoint from web_push_subscription order by endpoint`)).rows).toStrictEqual([{ endpoint: endpoint('big') }, { endpoint: endpoint('ok') }]);
  expect(await jobs(konnect)).toStrictEqual([]);
});

test(`pushes go ${PUSH_BATCH} at a time; when the service fails, the job is retried through the outbox, and sends only what it hadn't`, async () => {
  const { konnect, ann, sent, batches } = await hub();
  // Twelve people with ten subscribed browsers each: 120 pushes, two batches.
  const people = Array.from({ length: 12 }, (_, i) => `p${i}`);
  for (const id of people) {
    await konnect.addActor(id);
    await konnect.grant('hub', id, 'read');
    // One subscription for each sign-in: a browser each.
    for (let d = 0; d < MAX_PUSH_DEVICES; d++) await subscribe(konnect, (await webSignIn(konnect, id, 'hub')).access, `${id}-${d}`);
  }
  let failNext = false;
  konnect.push.send = async (messages) => {
    batches.push(messages);
    if (failNext) { failNext = false; throw new Error('the push service answered 503'); }
    failNext = true;   // the second batch fails, once
    return messages.map(() => ({ ok: true as const }));
  };
  await konnect.sendChannelMessage(ann, 'general', 'everyone', { mentions: people });
  expect((await jobs(konnect)).length).toBe(1);
  batches.length = 0;
  await konnect.drainOutbox();
  expect(batches.map((b) => b.length)).toStrictEqual([PUSH_BATCH, 120 - PUSH_BATCH]);
  const [job] = await jobs(konnect);
  expect(job).toMatchObject({ kind: 'push', attempts: 1 });
  expect((job.payload as { sent: string[] }).sent.length).toBe(PUSH_BATCH);
  // Due again: only the second batch is sent.
  const first = new Set(batches[0].map((m) => m.to));
  batches.length = 0;
  await konnect.db.query(`update outbox set run_after = clock_timestamp()`);
  await konnect.drainOutbox();
  expect(batches.map((b) => b.length)).toStrictEqual([120 - PUSH_BATCH]);
  expect(batches[0].some((m) => first.has(m.to))).toBe(false);
  expect(await jobs(konnect)).toStrictEqual([]);
});

test('the badge is the person\'s unread across every team they are in: direct messages, followed channels\' unread and others\' mentions, summed, at most the ceiling', async () => {
  const { konnect, ann, bo, cy, sent, rerun } = await hub();
  await subscribe(konnect, bo, 'b');
  await konnect.makeChannel(cy, 'deploys');
  await konnect.sendChannelMessage(cy, 'deploys', 'not followed, no mention');
  await konnect.sendChannelMessage(cy, 'deploys', 'not followed, mentioned', { mentions: ['bo'] });
  await konnect.sendChannelMessage(cy, 'general', 'followed');
  await konnect.sendMessage(cy, 'bo', 'direct');
  await konnect.sendMessage(ann, 'bo', 'and this one');
  const last = sent[sent.length - 1];
  await konnect.db.query(`delete from outbox`);
  const badge = async () => (await rerun(last.id)).messages.map((m) => m.badge);
  expect(await badge()).toStrictEqual([4]);
  // Another team of Bo's adds its unread; an archived one, and one he isn't in, add nothing.
  await konnect.createTeam('side', { owner: 'cy' });
  await konnect.grant('side', 'bo', 'read');
  await konnect.createTeam('gone', { owner: 'cy' });
  await konnect.grant('gone', 'bo', 'read');
  await konnect.createTeam('elsewhere', { owner: 'cy' });
  await konnect.endSession(cy);
  for (const k of ['side', 'gone', 'elsewhere']) {
    const c = await konnect.openSession('cy', { team: k });
    await konnect.sendChannelMessage(c, 'general', `in ${k}`);
    await konnect.endSession(c);
  }
  await konnect.archive({ team: 'gone' });
  await konnect.db.query(`delete from outbox`);
  expect(await badge()).toStrictEqual([5]);
  await konnect.db.query(
    `insert into message(id, team_id, sent_by, sent_to, body)
     select '01J' || lpad(g::text, 23, '0'), 'hub', 'cy', 'bo', 'x' from generate_series(1, $1::int) g`, [UNREAD_COUNT_CEILING]);
  expect(await badge()).toStrictEqual([UNREAD_COUNT_CEILING]);
});

test('a refused send tells no listener', async () => {
  const { konnect, ann, sent } = await hub();
  await rejection(konnect.sendMessage(ann, 'nobody', 'refused'));
  await rejection(konnect.sendChannelMessage(ann, 'nope', 'refused'));
  expect(sent).toStrictEqual([]);
});

test('erasing a team removes its prefs and push jobs, and its members keep their subscriptions; an archived team takes no prefs, and its members\' subscriptions go on', async () => {
  const { konnect, ann, bo, sent } = await hub();
  await subscribe(konnect, bo, 'b');
  await subscribe(konnect, ann, 'a');
  await konnect.setNotificationPrefs(bo, { level: 'all' });
  await konnect.sendMessage(ann, 'bo', 'before the erase');
  expect((await jobs(konnect)).length).toBe(1);
  expect(sent.length).toBe(1);
  await konnect.eraseOwnTeam(ann, 'hub');
  for (const t of ['notification_pref', 'outbox']) expect((await konnect.db.query(`select 1 from ${t}`)).rows).toStrictEqual([]);
  expect((await konnect.db.query(`select actor_id from web_push_subscription order by actor_id`)).rows).toStrictEqual([{ actor_id: 'ann' }, { actor_id: 'bo' }]);

  const { konnect: k2, bo: bo2 } = await hub();
  await subscribe(k2, bo2, 'b');
  await k2.setNotificationPrefs(bo2, { level: 'all' });
  await k2.archive({ team: 'hub' });
  expect(await rejection(k2.db.query(`update notification_pref set level = 'none'`))).toMatch(/archived/);
  await k2.db.query(`update web_push_subscription set last_seen_at = now()`);
});

test('a slow push holds the push lane, never the worker: with another push due behind it, the worker\'s timer leaves push jobs to the lane and does not spin', async () => {
  const { konnect, ann, bo, batches } = await hub();
  await subscribe(konnect, bo, 'b');
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  konnect.push.send = async (messages) => { batches.push(messages); await gate; return messages.map(() => ({ ok: true as const })); };
  await konnect.sendMessage(ann, 'bo', 'first, sent slowly');
  await konnect.sendMessage(ann, 'bo', 'second, due behind it');
  const query = konnect.db.query.bind(konnect.db);
  let queries = 0;
  konnect.db.query = (async (sql: string, params?: unknown[]) => { queries++; return query(sql, params); }) as typeof konnect.db.query;
  konnect.startWorker();
  const until = async (done: () => Promise<boolean> | boolean) => { for (let i = 0; i < 200 && !(await done()); i++) await new Promise((r) => setTimeout(r, 25)); };
  await until(() => batches.length === 1);
  expect(batches.length).toBe(1);
  // The first push waits on the service; the second is due, and the lane takes it once the first is done.
  queries = 0;
  await new Promise((r) => setTimeout(r, 1000));
  // Before, the worker's timer fell to its 20 ms floor and read the outbox about 200 times a second.
  expect(queries).toBeLessThan(20);
  release();
  await until(async () => (await jobs(konnect)).length === 0);
  expect(batches.map((b) => b[0].body)).toStrictEqual(['first, sent slowly', 'second, due behind it']);
});

test('a push job decides as it runs: a direct message\'s recipient removed from the team since is pushed nothing, as a channel\'s member is not', async () => {
  const { konnect, ann, bo, cy, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  await konnect.setNotificationPrefs(bo, { level: 'all' });
  await konnect.sendMessage(ann, 'bo', 'before he left');
  await konnect.sendChannelMessage(cy, 'general', 'to everyone, before he left');
  expect((await jobs(konnect)).length).toBe(2);
  await konnect.revoke('hub', 'bo');
  expect((await pushed()).messages).toStrictEqual([]);
  expect(await jobs(konnect)).toStrictEqual([]);
});

test(`a push job older than ${PUSH_MAX_AGE_S / 60} minutes is dropped as stale: an archived team unarchived later pushes none of its old messages`, async () => {
  const { konnect, ann, bo, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  await konnect.sendMessage(ann, 'bo', 'sent before the archive');
  await konnect.archive({ team: 'hub' });
  // Its job waits while the team is archived.
  expect((await pushed()).messages).toStrictEqual([]);
  expect((await jobs(konnect)).length).toBe(1);
  await konnect.unarchive({ team: 'hub' });
  await konnect.db.query(`update outbox set created_at = clock_timestamp() - make_interval(secs => $1)`, [PUSH_MAX_AGE_S + 1]);
  expect((await pushed()).messages).toStrictEqual([]);
  expect(await jobs(konnect)).toStrictEqual([]);
});

test('a push job just short of the age limit still goes', async () => {
  const { konnect, ann, bo, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  await konnect.sendMessage(ann, 'bo', 'late, not stale');
  await konnect.db.query(`update outbox set created_at = clock_timestamp() - make_interval(secs => $1)`, [PUSH_MAX_AGE_S - 60]);
  expect((await pushed()).messages.map((m) => m.body)).toStrictEqual(['late, not stale']);
});

test('per-agent prefs: stuck by default, set by label for one\'s own agents only, the rest kept; never, stuck and all decide what the owner is pushed of an agent', async () => {
  const { konnect, ann, bo, cy, agent, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  expect((await konnect.notificationPrefs(bo)).agents).toStrictEqual({ 'bo-claude': 'stuck' });
  expect((await konnect.notificationPrefs(ann)).agents).toStrictEqual({});
  expect(await rejection(konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', agents: { claude: 'loud' } }))).toMatch(/LimitError: each agent's choice is one of never, stuck, all/);
  expect(await rejection(konnect.setNotificationPrefs(ann, { level: 'mentions_and_dms', agents: { 'bo/claude': 'all' } }))).toMatch(/LimitError: bo\/claude names no agent of yours in team hub/);
  const agentPushes = async () => (await pushed()).messages.filter((m) => m.data.kind === 'agent');

  // stuck, the default: nothing runs as it (no listen stream, no state), so a direct message to it says so, once an hour.
  const d1 = await konnect.sendMessage(ann, 'bo-claude', 'are you there?');
  expect((await agentPushes()).map((m) => [m.title, m.body, m.data])).toStrictEqual([[
    "bo/claude isn't running", 'A message waits for it, and nothing is running as it.', { team: 'hub', kind: 'agent', agent: 'bo-claude', reason: 'not_running', message_id: d1.id, with: 'ann' },
  ]]);
  await konnect.sendMessage(ann, 'bo-claude', 'still there?');
  expect(await agentPushes()).toStrictEqual([]);
  // An hour on, again.
  await konnect.db.query(`update notification_pref set agents_stuck_pushed = '{"bo-claude": "2000-01-01T00:00:00Z"}' where actor_id = 'bo'`);
  await konnect.sendMessage(cy, 'bo-claude', 'hello?');
  expect((await agentPushes()).map((m) => m.data)).toMatchObject([{ reason: 'not_running' }]);
  // Running: no stuck push. A message from Bo himself: none either.
  konnect.push.agentRunning = () => true;
  await konnect.db.query(`update notification_pref set agents_stuck_pushed = '{}'`);
  await konnect.sendMessage(ann, 'bo-claude', 'while it runs');
  expect(await agentPushes()).toStrictEqual([]);

  // all: each direct message to it, and each mention of it, from someone else; by label.
  expect((await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', agents: { claude: 'all' } })).agents).toStrictEqual({ 'bo-claude': 'all' });
  const d2 = await konnect.sendMessage(ann, 'bo-claude', 'the plan');
  expect((await agentPushes()).map((m) => [m.title, m.body, m.data])).toStrictEqual([['ann to bo/claude', 'the plan', { team: 'hub', kind: 'agent', agent: 'bo-claude', reason: 'message', message_id: d2.id, with: 'ann' }]]);
  const c1 = await konnect.sendChannelMessage(cy, 'general', 'over to you, @bo/claude', { mentions: ['bo/claude'] });
  expect((await agentPushes()).map((m) => [m.title, m.data])).toStrictEqual([['cy in #general, to bo/claude', { team: 'hub', kind: 'agent', agent: 'bo-claude', reason: 'mention', message_id: c1.id, channel: 'general' }]]);
  await konnect.sendMessage(bo, 'bo-claude', 'from Bo himself');
  expect(await agentPushes()).toStrictEqual([]);
  // Bo mentioned in the same message is told of it once, as himself.
  await konnect.sendChannelMessage(cy, 'general', '@bo and @bo/claude', { mentions: ['bo', 'bo/claude'] });
  expect((await pushed()).messages.map((m) => m.data.kind)).toStrictEqual(['channel']);

  // Capped: the agent's own message that reaches the cap says so, under all or stuck, once an hour.
  await konnect.setAgentReplyCap(ann, 2);
  await konnect.sendChannelMessage(agent, 'general', 'one');
  expect(await agentPushes()).toStrictEqual([]);
  const capped = await konnect.sendChannelMessage(agent, 'general', 'two');
  expect((await agentPushes()).map((m) => [m.title, m.data.kind === 'agent' && m.data.reason, m.data.message_id])).toStrictEqual([['bo/claude is stuck', 'capped', capped.id]]);
  await konnect.sendChannelMessage(agent, 'general', 'past it');
  expect(await agentPushes()).toStrictEqual([]);

  // never: nothing; the agents left out keep theirs.
  expect((await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', agents: { 'bo/claude': 'never' } })).agents).toStrictEqual({ 'bo-claude': 'never' });
  expect((await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms' })).agents).toStrictEqual({ 'bo-claude': 'never' });
  await konnect.sendMessage(ann, 'bo-claude', 'anything');
  await konnect.sendChannelMessage(agent, 'general', 'three');
  expect(await agentPushes()).toStrictEqual([]);
  // Level none: nothing, whatever the agent's choice.
  await konnect.setNotificationPrefs(bo, { level: 'none', agents: { claude: 'all' } });
  await konnect.sendMessage(ann, 'bo-claude', 'anything');
  expect(await agentPushes()).toStrictEqual([]);
});

test('an agent\'s pushes to its owner: a listening agent runs, a muted channel pushes nothing, and a stuck push whose send failed is sent on the retry', async () => {
  const { konnect, ann, bo, cy, batches, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  const agentPushes = async (listening: string[] = []) => (await pushed(listening)).messages.filter((m) => m.data.kind === 'agent');
  const agentSession = (await konnect.db.query<{ id: string }>(`select id from session where actor_id = 'bo-claude' and ended_at is null`)).rows[0].id;
  // A listen stream of the agent's session is open: it runs, though it said nothing.
  await konnect.sendMessage(ann, 'bo-claude', 'while it listens');
  expect(await agentPushes([agentSession])).toStrictEqual([]);
  // Muted: a mention of the agent in that channel pushes Bo nothing, under all.
  await konnect.makeChannel(bo, 'deploys');
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', muted_channels: ['deploys'], agents: { claude: 'all' } });
  await konnect.sendChannelMessage(cy, 'deploys', '@bo/claude', { mentions: ['bo/claude'] });
  expect(await agentPushes()).toStrictEqual([]);
  await konnect.sendChannelMessage(cy, 'general', '@bo/claude', { mentions: ['bo/claude'] });
  expect((await agentPushes()).map((m) => m.data.kind === 'agent' && m.data.reason)).toStrictEqual(['mention']);
  // Stuck, and the push service fails the send: the job keeps its claimed slot, and the retry sends it.
  await konnect.setNotificationPrefs(bo, { level: 'all', agents: { claude: 'stuck' } });
  let fail = true;
  konnect.push.send = async (messages) => {
    batches.push(messages);
    if (fail) { fail = false; throw new Error('the push service answered 503'); }
    return messages.map(() => ({ ok: true as const }));
  };
  const m = await konnect.sendMessage(ann, 'bo-claude', 'are you there?');
  batches.length = 0;
  await konnect.drainOutbox();
  expect(batches.flat().map((x) => x.data.kind === 'agent' && x.data.reason)).toStrictEqual(['not_running']);
  const [job] = (await konnect.db.query<{ payload: { stuck?: string[] } }>(`select payload from outbox`)).rows;
  expect(job.payload.stuck).toStrictEqual(['bo bo-claude']);
  batches.length = 0;
  await konnect.db.query(`update outbox set run_after = clock_timestamp()`);
  await konnect.drainOutbox();
  expect(batches.flat().map((x) => [x.data.kind === 'agent' && x.data.reason, x.data.message_id])).toStrictEqual([['not_running', m.id]]);
  expect((await konnect.db.query(`select 1 from outbox`)).rows).toStrictEqual([]);
});

test('an agent that says it is stuck, blocked or failed, pushes its owner alone, once an hour, the hour a message\'s stuck push shares, under their choice for it; an organization\'s agent pushes no one', async () => {
  const { konnect, ann, bo, cy, agent, pushed, browser } = await hub();
  await subscribe(konnect, bo, 'b');
  await subscribe(konnect, await browser('bo'), 'b2');
  await subscribe(konnect, ann, 'a');
  await subscribe(konnect, cy, 'c');
  const free = () => konnect.db.query(`update notification_pref set agents_stuck_pushed = '{}'`);

  // Blocked: Bo's browsers, and nobody else's, with the line it gave and its screen to open.
  expect(await konnect.agentSaidStuck(agent, 'blocked', 'Claude needs your permission to use Bash')).toStrictEqual({ queued: true });
  expect((await jobs(konnect)).map((j) => j.payload)).toStrictEqual([{ said: { agent: 'bo-claude', state: 'blocked', note: 'Claude needs your permission to use Bash' } }]);
  expect((await konnect.outboxJobs()).map((j) => j.subject)).toStrictEqual(['hub agent bo-claude']);
  expect((await pushed()).messages).toStrictEqual(['b', 'b2'].map((t) => ({
    to: endpoint(t), web: KEYS, title: 'bo/claude is stuck', body: 'Claude needs your permission to use Bash', badge: 0, data: { team: 'hub', kind: 'agent', agent: 'bo-claude', reason: 'blocked' },
  })));
  expect(await jobs(konnect)).toStrictEqual([]);
  // Within the hour: nothing is queued, for failed neither, and a message that finds it not running pushes nothing: one hour, shared.
  expect(await konnect.agentSaidStuck(agent, 'blocked', 'again')).toStrictEqual({ queued: false });
  expect(await konnect.agentSaidStuck(agent, 'failed')).toStrictEqual({ queued: false });
  await konnect.sendMessage(ann, 'bo-claude', 'are you there?');
  expect((await pushed()).messages.filter((m) => m.data.kind === 'agent')).toStrictEqual([]);
  // And the other way: a message's stuck push spends the hour a said one would take.
  await free();
  await konnect.sendMessage(ann, 'bo-claude', 'hello?');
  expect((await pushed()).messages.filter((m) => m.data.kind === 'agent').map((m) => m.data)).toMatchObject([{ reason: 'not_running' }, { reason: 'not_running' }]);
  expect(await konnect.agentSaidStuck(agent, 'failed', 'rate limit')).toStrictEqual({ queued: false });

  // An hour on, failed, with no line: konnect's own words. One job at a time for an agent.
  await free();
  expect(await konnect.agentSaidStuck(agent, 'failed')).toStrictEqual({ queued: true });
  expect(await konnect.agentSaidStuck(agent, 'blocked')).toStrictEqual({ queued: false });
  expect((await pushed()).messages.map((m) => [m.to, m.title, m.body, m.data])).toStrictEqual(['b', 'b2'].map((t) => [
    endpoint(t), 'bo/claude is stuck', 'Its last turn ended in an error, and it does nothing more until you look.', { team: 'hub', kind: 'agent', agent: 'bo-claude', reason: 'failed' },
  ]));

  // A line is one line, and no longer than a state's note.
  await free();
  await konnect.agentSaidStuck(agent, 'blocked', `  two\nlines ${'x'.repeat(400)}`);
  const [long] = (await pushed()).messages;
  expect([long.body!.startsWith('two lines xxx'), [...long.body!].length]).toStrictEqual([true, 200]);

  // Previews off, here or by Bo's own choice: none of the agent's words, konnect's instead.
  for (const off of ['server', 'bo'] as const) {
    await free();
    if (off === 'server') konnect.push.preview = false; else await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', hide_preview: true });
    await konnect.agentSaidStuck(agent, 'blocked', 'secret plans');
    const { messages } = await pushed();
    expect(messages.map((m) => m.body)).toStrictEqual(['It waits for your answer, where it runs.', 'It waits for your answer, where it runs.']);
    expect(JSON.stringify(messages)).not.toContain('secret');
    konnect.push.preview = true;
  }
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', hide_preview: false });

  // Bo's choice for the agent: never queues nothing, and one set after the job was queued sends nothing; so does level none. Bo listening is told as ever.
  await free();
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', agents: { claude: 'never' } });
  expect(await konnect.agentSaidStuck(agent, 'blocked')).toStrictEqual({ queued: false });
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', agents: { claude: 'stuck' } });
  expect(await konnect.agentSaidStuck(agent, 'blocked')).toStrictEqual({ queued: true });
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', agents: { claude: 'never' } });
  expect((await pushed()).messages).toStrictEqual([]);
  await konnect.setNotificationPrefs(bo, { level: 'none', agents: { claude: 'all' } });
  expect(await konnect.agentSaidStuck(agent, 'blocked')).toStrictEqual({ queued: false });
  await konnect.setNotificationPrefs(bo, { level: 'all' });
  expect(await konnect.agentSaidStuck(agent, 'blocked')).toStrictEqual({ queued: true });
  // Queued again: the hour wasn't spent by the push that wasn't sent.
  const boSession = (await konnect.db.query<{ id: string }>(`select id from session where actor_id = 'bo' and ended_at is null limit 1`)).rows[0].id;
  expect((await pushed([boSession])).messages).toHaveLength(2);
  konnect.push.listening = () => [];

  // A person's session is refused; any other state is none of this.
  expect(await rejection(konnect.agentSaidStuck(bo, 'blocked'))).toMatch(/AccessError: bo is a person/);
  expect(await rejection(konnect.agentSaidStuck(agent, 'idle' as 'blocked'))).toMatch(/LimitError: only blocked and failed are stuck/);

  // Bo without a live subscription: nothing queued. Push off: nothing queued.
  await free();
  await konnect.db.query(`delete from web_push_subscription where actor_id = 'bo'`);
  expect(await konnect.agentSaidStuck(agent, 'blocked')).toStrictEqual({ queued: false });
  await subscribe(konnect, bo, 'b');
  konnect.push.send = null;
  expect(await konnect.agentSaidStuck(agent, 'blocked')).toStrictEqual({ queued: false });
  expect(await jobs(konnect)).toStrictEqual([]);
});

test('an organization\'s agent that says it is stuck pushes no one: it has no person who owns it', async () => {
  const { konnect, ann, pushed } = await hub();
  await subscribe(konnect, ann, 'a');
  await konnect.addOrganization('acme');
  await konnect.addMember('acme', 'ann', 'owner');
  await konnect.addActor('acme-bot', { owner: 'acme' });
  await konnect.createTeam('acme-hub', { owner: 'acme' });
  await konnect.grant('acme-hub', 'acme-bot', 'write');
  const bot = await konnect.openSession('acme-bot', { team: 'acme-hub' });
  expect(await konnect.agentSaidStuck(bot, 'failed', 'out of credit')).toStrictEqual({ queued: false });
  expect(await jobs(konnect)).toStrictEqual([]);
  expect((await pushed()).messages).toStrictEqual([]);
});

test('no line of a stuck agent waits where no push would carry it, or outlives its team, itself or its owner; and what hides or reorders text is stripped', async () => {
  const { konnect, ann, bo, agent, signIns, pushed } = await hub();
  await subscribe(konnect, bo, 'b');
  const free = () => konnect.db.query(`update notification_pref set agents_stuck_pushed = '{}'; delete from outbox`);
  const payloads = async () => (await jobs(konnect)).map((j) => j.payload);

  // Previews off, here or by Bo's own choice: the job holds no line.
  konnect.push.preview = false;
  await konnect.agentSaidStuck(agent, 'blocked', 'secret plans');
  expect(await payloads()).toStrictEqual([{ said: { agent: 'bo-claude', state: 'blocked' } }]);
  konnect.push.preview = true;
  await free();
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', hide_preview: true });
  await konnect.agentSaidStuck(agent, 'failed', 'secret plans');
  expect(await payloads()).toStrictEqual([{ said: { agent: 'bo-claude', state: 'failed' } }]);
  await konnect.setNotificationPrefs(bo, { level: 'mentions_and_dms', hide_preview: false });

  // Zero-width and bidirectional controls never reach a push; other controls are spaces.
  await free();
  await konnect.agentSaidStuck(agent, 'blocked', 'pay\u202Eeod\u200B.\u2066exe\u2069\uFEFF now\u0085please');
  expect(await payloads()).toStrictEqual([{ said: { agent: 'bo-claude', state: 'blocked', note: 'payeod.exe now please' } }]);

  // The agent archived, the team archived, Bo's account deleted: the waiting job goes each time.
  await konnect.archive({ actor: 'bo-claude' });
  expect(await payloads()).toStrictEqual([]);
  await konnect.unarchive({ actor: 'bo-claude' });
  const again = await konnect.openSession('bo-claude', { team: 'hub' });
  await free();
  expect(await konnect.agentSaidStuck(again, 'blocked', 'waits')).toStrictEqual({ queued: true });
  await konnect.archive({ team: 'hub' });
  expect(await payloads()).toStrictEqual([]);
  await konnect.unarchive({ team: 'hub' });
  await free();
  const third = await konnect.openSession('bo-claude', { team: 'hub' });
  const boAgain = await webSignIn(konnect, 'bo', 'hub');
  await subscribe(konnect, boAgain.access, 'b');
  expect(await konnect.agentSaidStuck(third, 'blocked', 'waits')).toStrictEqual({ queued: true });
  expect(await payloads()).toHaveLength(1);
  await konnect.deleteOwnAccount(boAgain.access, 'bo');
  expect(await payloads()).toStrictEqual([]);
  expect((await pushed()).messages).toStrictEqual([]);
  void ann; void signIns;
});

test('@humans is a mention to push: under mentions_and_dms every person with a subscribed browser is pushed it but its sender; an agent\'s @humans pushes no one', async () => {
  const { konnect, ann, bo, cy, agent, pushed } = await hub();
  for (const [s, t] of [[ann, 'a'], [bo, 'b'], [cy, 'c']] as const) await subscribe(konnect, s, t);
  const to = async () => [...new Set((await pushed()).messages.map((m) => m.to))].sort();
  await konnect.sendChannelMessage(ann, 'general', 'lunch, @humans?');
  expect(await to()).toStrictEqual([endpoint('b'), endpoint('c')]);
  await konnect.sendChannelMessage(agent, 'general', 'lunch, @humans?');
  expect(await to()).toStrictEqual([]);
});
