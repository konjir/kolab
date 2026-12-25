import { describe, expect, test } from 'vitest';
import { fromBase64Url, isConversation, parsePush, pushHref, pushSupport } from '../src/lib/push.ts';

describe('a push opens', () => {
  test('a direct message or channel message at the message', () => {
    expect(pushHref({ team: 'hub', kind: 'dm', with: 'bo', message_id: 'm1' })).toBe('/hub/c/dm/bo?message=m1');
    expect(pushHref({ team: 'hub', kind: 'channel', channel: 'general', message_id: 'm2' })).toBe('/hub/c/channel/general?message=m2');
  });
  test('an agent\'s message at the message, as the agent in a DM; the agent\'s screen otherwise', () => {
    expect(pushHref({ team: 'hub', kind: 'agent', agent: 'ann-claude', reason: 'mention', message_id: 'm3', channel: 'ops' })).toBe('/hub/c/channel/ops?message=m3');
    expect(pushHref({ team: 'hub', kind: 'agent', agent: 'ann-claude', reason: 'message', message_id: 'm4', with: 'bo' })).toBe('/hub/agent/ann-claude/with/bo?message=m4');
    expect(pushHref({ team: 'hub', kind: 'agent', agent: 'ann-claude', reason: 'blocked' })).toBe('/hub/agent/ann-claude');
  });
});

test('a payload is konnect\'s only with a title and a team', () => {
  expect(parsePush('{"title":"bo","badge":1,"data":{"team":"hub","kind":"dm","with":"bo","message_id":"m"}}')?.title).toBe('bo');
  for (const bad of [undefined, '', 'nope', '{"title":"x"}', '{"data":{"team":"hub"}}']) expect(parsePush(bad)).toBeUndefined();
});

test('base64url to bytes', () => {
  expect([...fromBase64Url('AQID_-8')]).toStrictEqual([1, 2, 3, 255, 239]);
});

describe('push support', () => {
  const base = { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/150', maxTouchPoints: 0, standalone: false, hasPush: true, hasWorker: true, secure: true };
  test('ready in a desktop browser with web push', () => expect(pushSupport(base)).toStrictEqual({ kind: 'ready' }));
  test('an iPhone, or an iPad that says it is a Mac, needs the Home Screen first', () => {
    expect(pushSupport({ ...base, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)', hasPush: false })).toStrictEqual({ kind: 'install-first' });
    expect(pushSupport({ ...base, userAgent: 'Mozilla/5.0 (Macintosh) Safari', maxTouchPoints: 5 })).toStrictEqual({ kind: 'install-first' });
    expect(pushSupport({ ...base, userAgent: 'Mozilla/5.0 (iPhone)', standalone: true })).toStrictEqual({ kind: 'ready' });
  });
  test('not over https, or no push', () => {
    expect(pushSupport({ ...base, secure: false }).kind).toBe('unsupported');
    expect(pushSupport({ ...base, hasPush: false }).kind).toBe('unsupported');
  });
});

describe('a push for the conversation in front is held back', () => {
  test('a conversation of the person\'s own, and one of their agents\' where its owner reads it, are conversations a window can be on', () => {
    expect(isConversation('/hub/c/dm/bo?message=m1')).toBe(true);
    expect(isConversation('/hub/c/channel/general')).toBe(true);
    expect(isConversation('/hub/agent/ann-kj/with/bo?message=m4')).toBe(true);
    expect(isConversation('/hub/agent/ann-kj/with/bo')).toBe(true);
    // An agent's page, which a push that it is stuck opens, is none: that push always shows.
    expect(isConversation('/hub/agent/ann-kj')).toBe(false);
    expect(isConversation('/hub')).toBe(false);
  });
});
