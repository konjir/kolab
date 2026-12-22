// Engine events across konnect processes (API5, W2.2; D9): each event is notified inside the
// transaction that commits its change, over Postgres LISTEN/NOTIFY, so it reaches every
// process on the database, once, and only if the change commits. Two servers on one database
// stand in for two processes here: each has its own pool and its own listener connection.
import { describe, expect, test } from '@jest/globals';
import { createServer, Socket as NetSocket, type Socket } from 'node:net';
import pg from 'pg';
import { fitNotices, listenerConnection, openDb, type Db } from '@konjir/db';
import { EVENT_CHANNEL, isKonnectEvent, maskTokens, sessionKey, type ListenerState } from '@konjir/engine';
import type { KonnectEvent } from '@konjir/types';
import { openKonnect, people, rejection, testStore, TestKonnect } from '@konjir/engine/testing';

const onPostgres = !!process.env.KONJIR_TEST_DATABASE_URL;

/** The engine's own transaction helper, which the verbs use; here to write and signal directly. */
type Internals = { inTransaction<T>(fn: (tx: Db, signal: (e: KonnectEvent) => Promise<void>) => Promise<T>): Promise<T> };
const internals = (k: TestKonnect) => k as unknown as Internals;

function heard(k: TestKonnect) {
  const events: KonnectEvent[] = [];
  k.onEvent((e) => events.push(e));
  return events;
}

async function until(cond: () => boolean | Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 300));

test('a rolled-back change signals no one; a committed one signals this server once, after it commits', async () => {
  const konnect = await openKonnect();
  await konnect.listen();
  expect(await konnect.listenerConnected()).toBe(onPostgres ? true : undefined);
  const events = heard(konnect);

  const failed = internals(konnect).inTransaction(async (tx, signal) => {
    await tx.query(`insert into account(id, kind, name, created_by) values ('zed', 'user', 'zed', 'admin')`);
    await tx.query(`insert into actor(id, name, kind, created_by) values ('zed', 'zed', 'person', 'admin')`);
    await signal({ inbox: 'actor', team: 'test', actor: 'zed' });
    throw new Error('the change fails after signalling');
  });
  expect(await rejection(failed)).toMatch(/fails after signalling/);
  expect((await konnect.listActors()).map((a) => a.id)).toStrictEqual([]);

  await internals(konnect).inTransaction(async (tx, signal) => {
    await tx.query(`insert into account(id, kind, name, created_by) values ('zed', 'user', 'zed', 'admin')`);
    await tx.query(`insert into actor(id, name, kind, created_by) values ('zed', 'zed', 'person', 'admin')`);
    await signal({ inbox: 'actor', team: 'test', actor: 'zed' });
    await signal({ inbox: 'actor', team: 'test', actor: 'zed' });   // a repeat in one transaction is one event
    expect(events).toStrictEqual([]);                 // nothing before the commit
  });
  expect(events).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'zed' }]);
  await settle();                                     // and its own NOTIFY, when heard, adds nothing
  expect(events).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'zed' }]);
});

/**
 * Two teams: the test team, where alice and bob work, and `other`, where dana and erin do,
 * each knowing nothing of the first.
 */
async function twoTeamsIn(konnect: TestKonnect) {
  await people(konnect, 'alice'); await people(konnect, 'bob');
  await konnect.createTeam('other', { owner: 'test-org' });
  for (const id of ['dana', 'erin']) {
    await konnect.addActor(id);
    await konnect.grant('other', id, 'write');
  }
  const sessions = {
    aliceS: await konnect.openSession('alice'), bobS: await konnect.openSession('bob'),
    dana: await konnect.openSession('dana', { team: 'other' }), erin: await konnect.openSession('erin', { team: 'other' }),
  };
  return sessions;
}

test('a change in one team signals that team\'s inboxes alone, by its name', async () => {
  const konnect = await openKonnect();
  const s = await twoTeamsIn(konnect);
  const events = heard(konnect);
  await konnect.sendMessage(s.bobS, 'alice', 'By whom?');
  await konnect.sendMessage(s.aliceS, 'bob', 'Office staff.');
  expect(events).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'alice' }, { inbox: 'actor', team: 'test', actor: 'bob' }]);
  events.length = 0;
  await konnect.sendMessage(s.erin, 'dana', 'By whom?');
  await konnect.sendMessage(s.dana, 'erin', 'Finance.');
  expect(events).toStrictEqual([{ inbox: 'actor', team: 'other', actor: 'dana' }, { inbox: 'actor', team: 'other', actor: 'erin' }]);
  // Never a token, a session or a row's id: only names a subscriber of that team already knows.
  expect(JSON.stringify(events)).not.toMatch(/kjs_|[0-9A-HJKMNP-TV-Z]{26}/);
});

test('a listener that can\'t LISTEN at boot rejects, and leaves nothing behind still reconnecting', async () => {
  // A "server" that hangs up on every connection, counting the attempts.
  let attempts = 0;
  const sockets = new Set<Socket>();
  const server = createServer((sock) => { attempts++; sockets.add(sock); sock.destroy(); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const db = openDb({ databaseUrl: `postgres://kolab:x@127.0.0.1:${port}/kolab` });
  const original = console.error;
  try {
    expect(await rejection(db.listen(EVENT_CHANNEL, () => undefined, { applicationName: 'team-listen-test' }))).toMatch(/Error/);
    const after = attempts;
    await new Promise((r) => setTimeout(r, 2500));   // past pg-listen's 500 ms retry and the listener's 1 s re-init
    expect(attempts).toBe(after);
  } finally {
    console.error = original;
    await db.close();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

/** The notices each transaction of `k` gathered (notifyAll), a list a transaction: on PGlite too, where NOTIFY does nothing. */
function gathered(k: TestKonnect) {
  const sent: string[][] = [];
  const transaction = k.db.transaction.bind(k.db);
  k.db.transaction = (<T>(fn: (tx: Db) => Promise<T>) => transaction((tx) => {
    const notifyAll = tx.notifyAll.bind(tx);
    tx.notifyAll = async (channel, payloads, oversized) => { if (payloads.length) sent.push(payloads.map((p) => JSON.parse(p).event?.actor ?? JSON.parse(p).event?.session)); return notifyAll(channel, payloads, oversized); };
    return fn(tx);
  })) as typeof k.db.transaction;
  return sent;
}

test('a transaction\'s notices are gathered and sent together as it ends: a send to twenty members is one notice of twenty; a rolled-back one sends none', async () => {
  const konnect = await openKonnect();
  const sent = gathered(konnect);
  const members = Array.from({ length: 20 }, (_, i) => `m${String(i).padStart(2, '0')}`);
  await internals(konnect).inTransaction(async (_tx, signal) => {
    for (const m of members) await signal({ inbox: 'actor', team: 'test', actor: m });
    // Repeated, it is sent once, as Postgres folds a repeat in one transaction.
    await signal({ inbox: 'actor', team: 'test', actor: 'm00' });
  });
  expect(sent).toStrictEqual([members]);
  sent.length = 0;
  expect(await rejection(internals(konnect).inTransaction(async (_tx, signal) => {
    await signal({ inbox: 'actor', team: 'test', actor: 'm00' });
    throw new Error('rolled back');
  }))).toMatch(/rolled back/);
  expect(sent).toStrictEqual([]);
  // A channel message to a team of twenty followers: one gathering, every follower in it.
  await people(konnect, members);
  const tokens = await Promise.all(members.map((m) => konnect.openSession(m)));
  sent.length = 0;
  await konnect.sendChannelMessage(tokens[0]!, 'general', 'hello, @humans');
  expect(sent).toHaveLength(1);
  expect([...sent[0]!].sort()).toStrictEqual(members.slice(1));
});

test('a notice too long for NOTIFY is gathered as its resync notice; one whose resync is too long too is refused', async () => {
  const resync = () => '{"resync":true}';
  const long = JSON.stringify({ actor: 'x'.repeat(9000) });
  expect(await fitNotices(EVENT_CHANNEL, ['{"a":1}', long, '{"b":2}'], resync)).toStrictEqual(['{"a":1}', '{"resync":true}', '{"b":2}']);
  expect(await rejection(fitNotices(EVENT_CHANNEL, [long], () => long))).toMatch(/too long for NOTIFY/);
});

test('isKonnectEvent accepts the events konnect sends, and nothing else', () => {
  expect([
    { inbox: 'actor', team: 'test', actor: 'alice-pm' },
    { session: 'ended', id: sessionKey('kjs_anything') },
  ].every(isKonnectEvent)).toBe(true);
  expect([
    undefined, null, 'null', 3, [], {},
    // A layer's inbox, which konnect signalled before migration 0071, is no event of konnect's now.
    { inbox: 'layer', team: 'test', layer: 'functional' }, { inbox: 'layer', team: 'test', layer: '<script>' }, { inbox: 'actor', team: 'test', actor: 7 },
    { inbox: 'actor', team: 'test', actor: '../x' }, { inbox: 'mailbox' }, { inbox: 'actor', team: 'test', actor: 'x', extra: 1 },
    { session: 'ended', id: 'kjs_a-raw-token' }, { session: 'open', id: sessionKey('kjs_x') },
    // An inbox event names its team, by a team's name (D50).
    { inbox: 'layer', layer: 'functional' }, { inbox: 'actor', actor: 'alice-pm' }, { inbox: 'layer', team: 'Not A konnect', layer: 'functional' },
    { inbox: 'actor', team: 7, actor: 'alice-pm' }, { inbox: 'layer', team: 'kjs_secret/../x', layer: 'functional' },
    { session: 'ended', team: 'test', id: sessionKey('kjs_x') },
  ].some(isKonnectEvent)).toBe(false);
});

test('the listening connection notices a silent drop: bounded checks, early keepalive, bounded connects', () => {
  expect(listenerConnection('postgres://team@db/team', 'team-listen-x')).toStrictEqual({
    connectionString: 'postgres://team@db/team',
    application_name: 'team-listen-x',
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    query_timeout: 5_000,
    connectionTimeoutMillis: 10_000,
    paranoidChecking: 10_000,
  });
});

test('with a password of its own, a listening connection asks for it as it opens, and the URL\'s is not used', () => {
  const password = async () => 'now';
  const c = listenerConnection('postgres://team:old@db:5433/konnect', 'team-listen-x', password) as Record<string, unknown>;
  expect(c).toMatchObject({ host: 'db', port: '5433', user: 'team', database: 'konnect', application_name: 'team-listen-x', paranoidChecking: 10_000 });
  expect(c.password).toBe(password);
  expect(c).not.toHaveProperty('connectionString');
});

test('maskTokens masks every session token in an error', () => {
  expect(maskTokens(new Error('no session kjs_AbC-1_x or kjs_z'))).toBe('no session kjs_*** or kjs_***');
  expect(maskTokens('kjs_q')).toBe('kjs_***');
});

/** A TCP proxy to Postgres that can go silent: it stops passing bytes either way, and closes nothing, as a dropped route would. */
async function silenceableProxy(databaseUrl: string) {
  const target = new URL(databaseUrl);
  let silent = false;
  const sockets = new Set<Socket>();
  const server = createServer((client) => {
    const upstream = new NetSocket();
    sockets.add(client); sockets.add(upstream);
    const born = silent;
    upstream.connect(Number(target.port || 5432), target.hostname);
    client.on('data', (d: Buffer) => { if (!silent && !born) upstream.write(d); });
    upstream.on('data', (d: Buffer) => { if (!silent && !born) client.write(d); });
    const drop = () => { if (!silent) { client.destroy(); upstream.destroy(); } };
    client.on('close', drop); upstream.on('close', drop);
    client.on('error', () => undefined); upstream.on('error', () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = new URL(databaseUrl);
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as { port: number }).port);
  return {
    url: url.toString(),
    silence: (on: boolean) => { silent = on; },
    close: async () => { for (const s of sockets) s.destroy(); await new Promise<void>((r) => server.close(() => r())); },
  };
}

// PGlite is one process, with no one else to tell: Konnect.listen does nothing there.
(onPostgres ? describe : describe.skip)('across processes, on Postgres', () => {
  async function twoTeams() {
    const store = await testStore();
    const a = await openKonnect(store);
    const b = await openKonnect(store);
    await a.listen();
    await b.listen();
    return { a, b, url: store.databaseUrl!, onA: heard(a), onB: heard(b) };
  }

  test('a change made through one server signals the other once, and a rolled-back one signals neither', async () => {
    const { b, onA, onB } = await twoTeams();
    await people(b, 'alice'); await people(b, 'bob');
    const aliceS = await b.openSession('alice');
    const bobS = await b.openSession('bob');

    await b.sendMessage(bobS, 'alice', 'By whom?');
    await until(() => onA.length > 0);
    await b.sendMessage(aliceS, 'bob', 'Office staff.');
    await until(() => onA.length >= 2);
    await settle();
    const expected = [
      { inbox: 'actor', team: 'test', actor: 'alice' },        // the question, for alice
      { inbox: 'actor', team: 'test', actor: 'bob' },          // and its answer, for bob
    ];
    expect(onA).toStrictEqual(expected);
    expect(onB).toStrictEqual(expected);         // b's own, once each

    onA.length = 0; onB.length = 0;
    const failed = internals(b).inTransaction(async (tx, signal) => {
      await tx.query(`update actor set name = 'nobody' where id = 'bob'`);
      await signal({ inbox: 'actor', team: 'test', actor: 'bob' });
      throw new Error('rolled back');
    });
    expect(await rejection(failed)).toMatch(/rolled back/);
    await settle();
    expect([onA, onB]).toStrictEqual([[], []]);
  });

  test('a send to twenty members notifies them in one statement, and the other server hears each', async () => {
    const store = await testStore();
    const notifies: string[] = [];
    const a = await openKonnect(store);
    const b = await openKonnect({ ...store, onStatement: (sql) => { if (/pg_notify/.test(sql)) notifies.push(sql); } });
    await a.listen();
    await b.listen();
    const onA = heard(a);
    const members = Array.from({ length: 20 }, (_, i) => `m${String(i).padStart(2, '0')}`);
    await people(b, members);
    const tokens = await Promise.all(members.map((m) => b.openSession(m)));
    await settle();
    onA.length = 0;
    notifies.length = 0;
    await b.sendChannelMessage(tokens[0]!, 'general', 'hello, @humans');
    expect(notifies).toStrictEqual(['select pg_notify($1, n) from unnest($2::text[]) n']);
    await until(() => onA.length >= 19);
    await settle();
    expect(onA.map((e) => ('actor' in e ? e.actor : '')).sort()).toStrictEqual(members.slice(1));
  });

  test('a session ended through one server reaches the other by its sessionKey, never its token', async () => {
    const { b, onA } = await twoTeams();
    await people(b, 'alice');
    const token = await b.openSession('alice');
    await b.endSession(token);
    await until(() => onA.length > 0);
    expect(onA).toStrictEqual([{ session: 'ended', id: sessionKey(token) }]);
    expect(JSON.stringify(onA)).not.toContain(token);
  });

  test('an event too long for NOTIFY reaches the other konnect as a signal to re-read every inbox', async () => {
    const { a, b, onA, onB } = await twoTeams();
    await people(a, 'alice'); await people(a, 'bob'); await people(a, 'carol');
    await a.openSession('alice'); await a.openSession('bob');
    const ended = await a.openSession('carol');
    await a.endSession(ended);
    await until(() => onB.some((e) => 'session' in e));   // a told itself at once; b hears it over NOTIFY
    onA.length = 0; onB.length = 0;
    const long = { inbox: 'actor', team: 'test', actor: 'x'.repeat(9000) } as const;
    await internals(b).inTransaction((_tx, signal) => signal(long));
    expect(onB).toStrictEqual([long]);
    await until(() => onA.length >= 2);
    // The answers of each actor with an open session: carol has none, so no one can be listening to hers.
    expect(onA).toStrictEqual([
      { inbox: 'actor', team: 'test', actor: 'alice' }, { inbox: 'actor', team: 'test', actor: 'bob' },
    ]);
  });

  test('a change in one team, made through one server, reaches the other as that team\'s alone', async () => {
    const { a, b, onA } = await twoTeams();
    const s = await twoTeamsIn(b);
    await settle();
    onA.length = 0;
    await b.sendMessage(s.erin, 'dana', 'By whom?');
    await until(() => onA.length > 0);
    await settle();
    expect(onA).toStrictEqual([{ inbox: 'actor', team: 'other', actor: 'dana' }]);
    expect(a.droppedNotifications).toBe(0);
  });

  test('a resync re-reads each team with an open session, its sessions\' answers', async () => {
    const { b, onA } = await twoTeams();
    await twoTeamsIn(b);
    await settle();
    onA.length = 0;
    const long = { inbox: 'actor', team: 'other', actor: 'x'.repeat(9000) } as const;
    await internals(b).inTransaction((_tx, signal) => signal(long));
    await until(() => onA.length >= 4);
    await settle();
    expect(onA).toStrictEqual([
      { inbox: 'actor', team: 'other', actor: 'dana' }, { inbox: 'actor', team: 'other', actor: 'erin' },
      { inbox: 'actor', team: 'test', actor: 'alice' }, { inbox: 'actor', team: 'test', actor: 'bob' },
    ]);
  });

  test('an older release\'s inbox events, which name no team, are heard as one resync during a rolling deploy', async () => {
    const { a, b, url, onA, onB } = await twoTeams();
    await twoTeamsIn(b);
    await settle();
    onA.length = 0; onB.length = 0;
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    try {
      // What a release before D50 notifies when bob's answers change, and then the functional inbox:
      // a burst like this costs one resync, not one each, and a layer's inbox (gone with 0071) none.
      await admin.query(`select pg_notify($1, $2)`, [EVENT_CHANNEL, '{"from":"old-release","event":{"inbox":"actor","actor":"bob"}}']);
      await admin.query(`select pg_notify($1, $2)`, [EVENT_CHANNEL, '{"from":"old-release","event":{"inbox":"layer","layer":"functional"}}']);
      await until(() => onA.length >= 4 && onB.length >= 4);
      await settle();
      // Not bob's answers in some team, nor in every team: everything, as after a reconnect, which says nothing of where it changed.
      for (const heardBy of [onA, onB]) {
        expect(heardBy).toHaveLength(4);
        expect(new Set(heardBy.map((e) => (e as { team: string }).team))).toStrictEqual(new Set(['test', 'other']));
      }
      expect([a.droppedNotifications, b.droppedNotifications]).toStrictEqual([0, 0]);
    } finally {
      await admin.end();
    }
  });

  test('a bad notification on the channel is dropped, and the server goes on hearing real events', async () => {
    const { a, b, url, onA } = await twoTeams();
    const errors: string[] = [];
    const originals = { error: console.error, warn: console.warn };
    console.error = console.warn = (m: unknown) => { errors.push(String(m)); };
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    try {
      await admin.query(`notify ${EVENT_CHANNEL}`);                                  // no payload
      for (const bad of ['null', '"str"', '7', '[]', '{}', '{"from":"x"}',
        '{"from":"x","team":"test","event":{"inbox":"actor","actor":"<script>"}}', '{"from":"x","team":"test","event":{"inbox":"actor","actor":"x","session":"kjs_secret"}, "resync": false}',
        // A team that isn't a team's name, and a team inside the event rather than on the notice.
        '{"from":"x","team":"No Such/../konnect","event":{"inbox":"actor","actor":"x"}}', '{"from":"x","team":"test","event":{"inbox":"actor","team":"test","actor":"x"}}']) {
        await admin.query(`select pg_notify($1, $2)`, [EVENT_CHANNEL, bad]);
      }
      await admin.query(`select pg_notify($1, $2)`, [EVENT_CHANNEL, '{"from":"x","team":"test","event":{"inbox":"actor","actor":"zed"}}']);
      await until(() => onA.length > 0);
      expect(onA).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'zed' }]);   // only the valid one
      expect(errors.filter((e) => e.includes('dropped a notification'))).toHaveLength(2 * 11);   // a and b each drop all eleven
      expect(errors.some((e) => e.includes('<script>') || e.includes('str') || e.includes('No Such'))).toBe(false);   // no payloads in the log
      expect([a.droppedNotifications, b.droppedNotifications]).toStrictEqual([11, 11]);
      // Each is one JSON line at warn level (P11, D68).
      expect(errors.filter((e) => e.includes('dropped a notification')).every((e) => JSON.parse(e).level === 'warn')).toBe(true);
    } finally {
      Object.assign(console, originals);
      await admin.end();
    }
  });

  test('a notification that isn\'t JSON is dropped without reconnecting, and the next real event arrives', async () => {
    const { a, b, url, onA } = await twoTeams();
    const logged: string[] = [];
    const originals = { error: console.error, warn: console.warn, log: console.log };
    console.error = console.warn = console.log = (...m: unknown[]) => { logged.push(m.map(String).join(' ')); };
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    try {
      const listeners = async () => (await admin.query<{ pid: number }>(
        `select pid from pg_stat_activity where datname = current_database() and application_name like 'team-listen-%' order by pid`,
      )).rows.map((r) => r.pid);
      const before = await listeners();
      expect(before).toHaveLength(2);

      await admin.query(`select pg_notify($1, $2)`, [EVENT_CHANNEL, '{bad-json-payload']);
      await admin.query(`select pg_notify($1, $2)`, [EVENT_CHANNEL, '{"from":"x","team":"test","event":{"inbox":"actor","actor":"after-bad"}}']);
      await until(() => onA.length > 0);
      expect(onA).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'after-bad' }]);
      // No reconnect: the same backends, still listening, and nothing was resynced.
      expect([await a.listenerConnected(), await b.listenerConnected()]).toStrictEqual([true, true]);
      expect(await listeners()).toStrictEqual(before);
      await settle();
      expect(onA).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'after-bad' }]);
      // Counted and logged, once by each server, never with the payload.
      expect([a.droppedNotifications, b.droppedNotifications]).toStrictEqual([1, 1]);
      expect(logged.filter((m) => m.includes('isn\'t JSON'))).toHaveLength(2);
      expect(logged.some((m) => m.includes('bad-json-payload'))).toBe(false);
    } finally {
      Object.assign(console, originals);
      await admin.end();
    }
  });

  test('a change committed while a server\'s listener is reconnecting reaches that server\'s listeners once it\'s back', async () => {
    const { a, b, url, onA } = await twoTeams();
    const states: ListenerState[] = [];
    a.onListenerState((s) => states.push(s));
    await people(b, 'alice'); await people(b, 'bob');
    await b.openSession('alice');
    const bobS = await b.openSession('bob');
    await settle();
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    const originals = { error: console.error, warn: console.warn };
    console.error = console.warn = () => undefined;   // the listener's own lines about the loss
    try {
      onA.length = 0;
      // Drop a's listening connection only, as a failover or a network blip would.
      const killed = await admin.query<{ ok: boolean }>(
        `select pg_terminate_backend(pid) as ok from pg_stat_activity where application_name = $1`, [`team-listen-${(a as unknown as { origin: string }).origin}`]);
      expect(killed.rows.map((r) => r.ok)).toStrictEqual([true]);
      await until(async () => (await a.listenerConnected()) === false);

      // While it's down, bob asks alice a question through b: a doesn't hear it...
      await b.sendMessage(bobS, 'alice', 'By whom?');
      expect(await a.listenerConnected()).toBe(false);   // committed during the outage
      expect(onA).toStrictEqual([]);

      // ...until its listener is back, when a resyncs: each open session's answers.
      await until(async () => (await a.listenerConnected()) === true, 20_000);
      await until(() => onA.length >= 2);
      await settle();
      expect(onA).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'alice' }, { inbox: 'actor', team: 'test', actor: 'bob' }]);
      expect(states).toStrictEqual([{ state: 'lost' }, { state: 'restored' }]);

      // And it hears what's committed from then on.
      onA.length = 0;
      await b.sendMessage(bobS, 'alice', 'And refunds?');
      await until(() => onA.length > 0);
      expect(onA).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'alice' }]);
    } finally {
      Object.assign(console, originals);
      await admin.end();
    }
  }, 40_000);

  test('a listener whose connection drops reconnects, and hears changes made after it', async () => {
    const { a, b, url, onA } = await twoTeams();
    expect(await a.listenerConnected()).toBe(true);
    await people(b, 'alice');
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    try {
      const listeners = async () => (await admin.query<{ pid: number }>(
        `select pid from pg_stat_activity where datname = current_database() and application_name like 'team-listen-%' order by pid`,
      )).rows.map((r) => r.pid);
      const before = await listeners();
      expect(before).toHaveLength(2);   // one per konnect, apart from their pools

      // Drop both listeners' connections, as a failover or a network blip would.
      const killed = await admin.query<{ ok: boolean }>(`select pg_terminate_backend(pid) as ok from unnest($1::int[]) pid`, [before]);
      expect(killed.rows.every((r) => r.ok)).toBe(true);

      // Each listener reconnects on its own. Keep changing things through b until a hears one.
      let n = 0;
      await until(async () => {
        await internals(b).inTransaction(async (tx, signal) => {
          await tx.query(`update actor set name = $1 where id = 'alice'`, [`Alice ${++n}`]);
          await signal({ inbox: 'actor', team: 'test', actor: `alice-${n}` });
        });
        return onA.length > 0;
      }, 20_000);
      await until(async () => (await listeners()).length === 2);
      const after = await listeners();
      expect(after.filter((p) => before.includes(p))).toStrictEqual([]);
      // a hears every change from then on, without gaps.
      const from = n;
      onA.length = 0;
      for (let i = 1; i <= 3; i++) {
        await internals(b).inTransaction((_tx, signal) => signal({ inbox: 'actor', team: 'test', actor: `after-${from}-${i}` }));
      }
      await until(() => onA.length >= 3);
      expect(onA.map((e) => (e as { actor: string }).actor)).toStrictEqual([1, 2, 3].map((i) => `after-${from}-${i}`));
      expect(await a.listenerConnected()).toBe(true);
    } finally {
      await admin.end();
    }
  }, 40_000);

  test('a resync that fails after a reconnect signals nothing, and is retried until everything is signalled', async () => {
    const { a, b, url, onA } = await twoTeams();
    await people(b, 'alice'); await people(b, 'bob');
    const aliceS = await b.openSession('alice');
    await b.openSession('bob');
    await settle();
    const states: ListenerState[] = [];
    let atFailure: KonnectEvent[] | undefined;
    a.onListenerState((s) => { states.push(s); if (s.state === 'resync_failed') atFailure = [...onA]; });
    // The resync's session query fails once, as the pool's first query after a failover might.
    const query = a.db.query.bind(a.db);
    let failed = 0;
    a.db.query = (async (text: string, params?: unknown[]) => {
      if (/from session where ended_at is null/.test(text) && failed++ === 0) throw new Error('connection terminated unexpectedly');
      return query(text, params);
    }) as Db['query'];
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    const originals = { error: console.error, warn: console.warn };
    console.error = console.warn = () => undefined;
    try {
      onA.length = 0;
      await admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1`,
        [`team-listen-${(a as unknown as { origin: string }).origin}`]);
      await until(async () => (await a.listenerConnected()) === false);
      await b.sendMessage(aliceS, 'bob', 'Office staff.');   // bob's answers change while a can't hear it

      await until(() => states.some((s) => s.state === 'restored'), 20_000);
      expect(states).toStrictEqual([
        { state: 'lost' },
        { state: 'resync_failed', retryInMs: 1000, error: 'connection terminated unexpectedly' },
        { state: 'restored' },
      ]);
      expect(atFailure).toStrictEqual([]);   // the failed attempt signalled nothing
      expect(onA).toStrictEqual([{ inbox: 'actor', team: 'test', actor: 'alice' }, { inbox: 'actor', team: 'test', actor: 'bob' }]);
    } finally {
      Object.assign(console, originals);
      a.db.query = query;
      await admin.end();
    }
  }, 40_000);

  test('a listening connection that goes silent, with no FIN or RST, is noticed, reconnected and resynced', async () => {
    const store = await testStore();
    const proxy = await silenceableProxy(store.databaseUrl!);
    const b = await openKonnect(store);
    const db = openDb({ databaseUrl: proxy.url });
    const heard: unknown[] = [];
    const listening: boolean[] = [];
    let lost = 0;
    const originals = { error: console.error, warn: console.warn };
    console.error = console.warn = () => undefined;
    let l: Awaited<ReturnType<Db['listen']>>;
    try {
      l = await db.listen(EVENT_CHANNEL, (p) => heard.push(p), {
        applicationName: 'team-listen-silent', onListening: ({ reconnected }) => listening.push(reconnected), onConnectionLost: () => { lost++; },
      });
      expect(l!.connected()).toBe(true);
      proxy.silence(true);
      const t0 = Date.now();
      await until(() => !l!.connected(), 30_000);
      expect(Date.now() - t0).toBeLessThan(25_000);   // the 10 s check, unanswered for 5 s
      expect(lost).toBe(1);
      proxy.silence(false);
      await until(() => l!.connected(), 40_000);
      expect(listening).toStrictEqual([false, true]);
      await internals(b).inTransaction((_tx, signal) => signal({ inbox: 'actor', team: 'test', actor: 'after-silence' }));
      await until(() => heard.length > 0);
      // On the wire, the team rides on the notice beside an event a release before D50 reads.
      expect(heard).toStrictEqual([{ from: (b as unknown as { origin: string }).origin, team: 'test', event: { inbox: 'actor', actor: 'after-silence' } }]);
    } finally {
      Object.assign(console, originals);
      await l!?.close();
      await db.close();
      await proxy.close();
    }
  }, 90_000);
});
