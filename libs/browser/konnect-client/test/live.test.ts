/**
 * The client against a real konnect (this checkout's bin/konnect-server): teamClient connects with a
 * session's token, the calls page a conversation both ways from a message, and listen hears a
 * message another member sends.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { conversationPage, konnectApi, type ConversationPageOf } from '../src/api.ts';
import { listen, teamClient, teamConnections } from '../src/mcp.ts';
import { fixedToken, seedTeam, startKonnect, type LocalKonnect, type Seeded } from './local-konnect.ts';

let k: LocalKonnect;
let seeded: Seeded;
beforeAll(async () => {
  k = await startKonnect();
  seeded = await seedTeam(k.url, k.adminToken, { messages: 130 });
}, 120_000);
afterAll(async () => { await k?.stop(); });

describe('teamClient against a local konnect', () => {
  test('connects with a session\'s token and says who it is', async () => {
    const c = await teamClient(k.url, fixedToken(seeded.tokens.ann!));
    const me = await konnectApi(c).whoami();
    expect([me.actor, me.team]).toStrictEqual(['ann', 'hub']);
    expect(me.subscribe.some((u) => u.startsWith('konjir://answers/'))).toBe(true);
    await c.close();
  });

  test('a token konnect refuses fails the connection, once renewed', async () => {
    let renewed = 0;
    await expect(teamClient(k.url, { token: async () => 'kjs_nonsense', renew: async () => { renewed++; return 'kjs_nonsense2'; } })).rejects.toThrow();
    expect(renewed).toBe(1);
  });

  test('a conversation opened at a message pages both ways from it, and back to where it started', async () => {
    const api = konnectApi(await teamClient(k.url, fixedToken(seeded.tokens.ann!)));
    const mid = seeded.ids[64]!;
    const at = await conversationPage(api, 'channel', 'general', { around: mid });
    expect(at.opened).toBe('around');
    expect(at.messages.map((m) => m.id)).toContain(mid);
    expect(at.messages).toHaveLength(50);
    // Newest first within a page; older through next, newer through newer.
    const ids = (p: ConversationPageOf) => p.messages.map((m) => m.id);
    expect(ids(at)).toStrictEqual(ids(at).toSorted().toReversed());
    const older = await conversationPage(api, 'channel', 'general', { cursor: at.next! });
    const newer = await conversationPage(api, 'channel', 'general', { cursor: at.newer! });
    expect(older.messages[0]!.id < at.messages.at(-1)!.id).toBe(true);
    expect(newer.messages.at(-1)!.id > at.messages[0]!.id).toBe(true);
    // Every message, once, read both ways to each end.
    const all = new Set(ids(at));
    for (let p: ConversationPageOf | undefined = older; p; p = p.next ? await conversationPage(api, 'channel', 'general', { cursor: p.next }) : undefined) ids(p).forEach((id) => all.add(id));
    for (let p: ConversationPageOf | undefined = newer; p; p = p.newer ? await conversationPage(api, 'channel', 'general', { cursor: p.newer }) : undefined) ids(p).forEach((id) => all.add(id));
    for (const id of seeded.ids) expect(all.has(id)).toBe(true);
    // A message that isn't there: the newest, saying so.
    const missing = await conversationPage(api, 'channel', 'general', { around: '01ZZZZZZZZZZZZZZZZZZZZZZZZ' });
    expect(missing.opened).toBe('missing');
    expect(missing.messages[0]!.id).toBe(seeded.ids.at(-1));
  });

  test('listen hears a message another member sends', async () => {
    const ann = teamConnections(k.url, () => fixedToken(seeded.tokens.ann!));
    let updates = 0;
    let open = false;
    const stop = listen(() => ann.client('hub'), () => { updates++; }, { onState: (o) => { open = o; } });
    await expect.poll(() => open, { timeout: 10_000 }).toBe(true);
    const before = updates;
    const bo = konnectApi(await teamClient(k.url, fixedToken(seeded.tokens.bo!)));
    await bo.sendChannelMessage('general', 'live: are you there, ann?');
    await expect.poll(() => updates, { timeout: 10_000 }).toBeGreaterThan(before);
    stop();
    await ann.drop('hub');
  });
});
