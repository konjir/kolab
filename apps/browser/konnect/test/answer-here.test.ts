// Answering a message in its conversation's own composer from elsewhere (answer-here.svelte.ts): the
// page on screen takes it at once, one not yet there takes what was asked just before it opened,
// and nothing waits for a page opened later, or for another conversation's.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Msg } from '@konjir/konnect-client';
import { answerHere } from '#lib/answer-here.svelte.ts';

const m = (id: string): Msg => ({ id, from: 'bo', message: `m ${id}`, sent_at: '2026-12-25T00:00:00.000Z' });
afterEach(() => { vi.useRealTimers(); });

describe('a conversation on screen', () => {
  it('answers what is asked of it, by its name with or without the @, and nothing once it has gone', () => {
    const got: string[] = [];
    const gone = answerHere.offer('bo', (x) => got.push(x.id));
    expect(answerHere.has('@bo')).toBe(true);
    expect(answerHere.has('#general')).toBe(false);
    expect(answerHere.ask('@bo', m('a'))).toBe(true);
    expect(got).toStrictEqual(['a']);
    gone();
    expect(answerHere.has('bo')).toBe(false);
    expect(answerHere.ask('bo', m('b'))).toBe(false);
    expect(got).toStrictEqual(['a']);
    // What was asked and never taken is let go by the next page to open.
    answerHere.offer('cy', () => undefined)();
  });

  it('that another took the place of isn\'t withdrawn by the first one leaving', () => {
    const first = answerHere.offer('#general', () => undefined);
    const second = answerHere.offer('#deploy', () => undefined);
    first();
    expect(answerHere.has('#deploy')).toBe(true);
    second();
  });
});

describe('a conversation not yet on screen', () => {
  it('answers what was asked of it just before it opened, once', () => {
    const got: string[] = [];
    expect(answerHere.ask('#deploy', m('a'))).toBe(false);
    const gone = answerHere.offer('#deploy', (x) => got.push(x.id));
    expect(got).toStrictEqual(['a']);
    gone();
    answerHere.offer('#deploy', (x) => got.push(x.id))();
    expect(got).toStrictEqual(['a']);
  });

  it('answers nothing asked of another conversation, nor what was asked long before', () => {
    const got: string[] = [];
    answerHere.ask('#deploy', m('a'));
    answerHere.offer('#general', (x) => got.push(x.id))();
    answerHere.offer('#deploy', (x) => got.push(x.id))();
    expect(got).toStrictEqual([]);
    vi.useFakeTimers();
    answerHere.ask('#deploy', m('b'));
    vi.advanceTimersByTime(6000);
    answerHere.offer('#deploy', (x) => got.push(x.id))();
    expect(got).toStrictEqual([]);
  });
});
