// The reply being written from Activity's grid (activity-reply.svelte.ts): each conversation's words
// kept apart, and what a send leaves behind when it goes, fails, or another reply is opened meanwhile.
import { describe, expect, it } from 'vitest';
import type { Msg } from '@konjir/konnect-client';
import { ActivityReplies, type ReplyTo } from '#lib/activity-reply.svelte.ts';

const m = (id: string): Msg => ({ id, from: 'bo', message: `m ${id}`, reply_to: null, sent_at: '2026-12-24T00:00:00.000Z' });
const deploy = (id: string): ReplyTo => ({ row: id, conversation: { kind: 'channel', name: 'deploy' }, m: m(id) });
const bo = (id: string): ReplyTo => ({ row: id, conversation: { kind: 'dm', with: 'bo' }, m: m(id) });
/** A post answered by hand. */
function held() {
  let ok!: (x: Msg) => void;
  let no!: (e: Error) => void;
  const nonces: string[] = [];
  const post = (_to: ReplyTo, _words: string, nonce: string) => { nonces.push(nonce); return new Promise<Msg>((a, b) => { ok = a; no = b; }); };
  return { post, nonces, ok: (x: Msg) => ok(x), no: (e: Error) => no(e) };
}

describe('the words written', () => {
  it('are their conversation\'s: kept for another message of it, never shown for another conversation', () => {
    const r = new ActivityReplies();
    r.open(deploy('a'));
    r.text = 'for the channel';
    r.open(bo('b'));
    expect(r.text).toBe('');
    r.text = 'for bo';
    r.open(deploy('c'));
    expect(r.text).toBe('for the channel');
    r.drop();
    expect(r.to).toBeUndefined();
    r.open(deploy('a'));
    expect(r.text).toBe('');
    r.open(bo('b'));
    expect(r.text).toBe('for bo');
  });
});

describe('a send', () => {
  it('closes the reply once konnect has it, and is under way till then, once', async () => {
    const r = new ActivityReplies();
    const h = held();
    r.open(deploy('a'));
    r.text = 'yes';
    const done = r.send('yes', h.post);
    expect(r.sending).toBe(true);
    expect(await r.send('yes', h.post)).toBeUndefined();
    h.ok(m('z'));
    expect(await done).toStrictEqual({ sent: m('z') });
    expect(r.sending).toBe(false);
    expect(r.to).toBeUndefined();
    expect(h.nonces).toHaveLength(1);
  });

  it('that fails gives its words back and says why; the same words go again under the same nonce, others under a new one', async () => {
    const r = new ActivityReplies();
    const h = held();
    r.open(deploy('a'));
    const fail = async (words: string) => { const done = r.send(words, h.post); h.no(new Error('offline')); return done; };
    expect(await fail('yes')).toStrictEqual({ problem: 'offline' });
    expect(r.text).toBe('yes');
    expect(r.problem).toBe('offline');
    await fail('yes');
    await fail('yes, after lunch');
    expect(h.nonces[1]).toBe(h.nonces[0]);
    expect(h.nonces[2]).not.toBe(h.nonces[0]);
  });

  it('leaves alone a reply opened while it was on its way, and loses neither one\'s words when it fails', async () => {
    const r = new ActivityReplies();
    const h = held();
    r.open(deploy('a'));
    const first = r.send('first', h.post);
    r.open(deploy('b'));
    expect(r.sending).toBe(false);
    r.text = 'second';
    h.no(new Error('offline'));
    await first;
    expect(r.to?.m.id).toBe('b');
    expect(r.problem).toBeUndefined();
    expect(r.text).toBe('first\n\nsecond');

    const again = r.send('second', h.post);
    r.open(bo('c'));
    h.ok(m('z'));
    await again;
    expect(r.to?.m.id).toBe('c');
  });

  it('is under way still when its message is opened again, after another, and closes it when it is sent', async () => {
    const r = new ActivityReplies();
    const h = held();
    r.open(deploy('a'));
    const first = r.send('first', h.post);
    r.open(deploy('b'));
    r.open(deploy('a'));
    expect(r.sending).toBe(true);
    expect(await r.send('again', h.post)).toBeUndefined();
    h.ok(m('z'));
    await first;
    expect(r.to).toBeUndefined();
  });

  it('that failed says so no more once its words were sent as the answer to another message, or dropped', async () => {
    for (const how of ['send', 'drop'] as const) {
      const r = new ActivityReplies();
      const h = held();
      r.open(deploy('a'));
      const first = r.send('yes', h.post);
      h.no(new Error('offline'));
      await first;
      r.open(deploy('b'));
      expect(r.text).toBe('yes');
      if (how === 'send') { const next = r.send('yes', h.post); h.ok(m('z')); await next; } else r.drop();
      r.open(deploy('a'));
      expect(r.problem).toBeUndefined();
      expect(r.text).toBe('');
    }
  });
});
