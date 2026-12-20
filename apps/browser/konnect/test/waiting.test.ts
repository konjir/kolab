// What a conversation says of the agents it waits on (src/lib/waiting.ts).
import { expect, test } from 'vitest';
import type { Member } from '@konjir/types';
import { MAX_NOTES, WAITS_MS, agentNotes, noteWords } from '../src/lib/waiting.ts';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const person = (actor: string): Member => ({ actor, kind: 'person', owner: null, login: null, github_id: null, here: true });
const agent = (actor: string, owner: string, state: Member['state']): Member => ({ actor, kind: 'agent', owner, label: actor.slice(owner.length + 1), login: null, github_id: null, here: true, state });
const dm = (state: Member['state'], messages: { from: string; pending?: 'sending' | 'failed' }[], me = 'ann') =>
  agentNotes({ kind: 'dm', name: 'bo-builder', messages: messages.map((m, i) => ({ ...m, sent_at: at(10 - i) })), members: [person('ann'), person('bo'), agent('bo-builder', 'bo', state)], me, now: NOW });

test('a DM with an agent says it is working, waiting or failed whenever that is so', () => {
  for (const state of ['working', 'blocked', 'failed'] as const) {
    expect(dm(state, [])).toStrictEqual({ notes: [{ actor: 'bo-builder', what: state, yours: false }], watch: true });
    expect(dm(state, [{ from: 'ann' }, { from: 'bo-builder' }]).notes[0]!.what).toBe(state);
  }
});

test('a DM says an agent isn\'t running only once a message waits for it; of an idle one, nothing, but it asks again while an answer is awaited', () => {
  expect(dm(null, [])).toStrictEqual({ notes: [], watch: false });
  expect(dm(null, [{ from: 'ann' }, { from: 'bo-builder' }])).toStrictEqual({ notes: [], watch: false });
  expect(dm(null, [{ from: 'bo-builder' }, { from: 'ann' }])).toStrictEqual({ notes: [{ actor: 'bo-builder', what: 'stopped', yours: false }], watch: true });
  // One being sent waits already; one that failed to send doesn't.
  expect(dm(null, [{ from: 'ann', pending: 'sending' }]).notes).toHaveLength(1);
  expect(dm(null, [{ from: 'bo-builder' }, { from: 'ann', pending: 'failed' }]).notes).toHaveLength(0);
  for (const state of ['idle', 'running'] as const) {
    expect(dm(state, [{ from: 'ann' }])).toStrictEqual({ notes: [], watch: true });
    expect(dm(state, [{ from: 'ann' }, { from: 'bo-builder' }])).toStrictEqual({ notes: [], watch: false });
  }
});

test('a DM with a person, or with someone no longer a member, says nothing', () => {
  expect(agentNotes({ kind: 'dm', name: 'bo', messages: [{ from: 'ann', sent_at: at(1) }], members: [person('ann'), person('bo')], me: 'ann', now: NOW })).toStrictEqual({ notes: [], watch: false });
  expect(agentNotes({ kind: 'dm', name: 'bo-builder', messages: [{ from: 'ann', sent_at: at(1) }], members: [person('ann')], me: 'ann', now: NOW })).toStrictEqual({ notes: [], watch: false });
  expect(agentNotes({ kind: 'dm', name: 'bo-builder', messages: [], members: undefined, me: 'ann', now: NOW })).toStrictEqual({ notes: [], watch: false });
});

const members = [person('ann'), person('bo'), agent('ann-kj', 'ann', 'working'), agent('bo-builder', 'bo', null), agent('bo-reviewer', 'bo', 'idle')];
const channel = (messages: Parameters<typeof agentNotes>[0]['messages'], m = members) => agentNotes({ kind: 'channel', name: 'general', messages, members: m, me: 'ann', now: NOW });

test('a channel speaks of an agent a message mentions, until it writes there', () => {
  // A working agent nobody here mentioned is not this channel's business.
  expect(channel([{ from: 'bo', sent_at: at(5) }])).toStrictEqual({ notes: [], watch: false });
  expect(channel([{ from: 'ann', sent_at: at(5), mentions: ['ann-kj', 'bo-builder', 'bo-reviewer'] }, { from: 'bo', sent_at: at(4) }])).toStrictEqual({
    notes: [{ actor: 'ann-kj', what: 'working', yours: true }, { actor: 'bo-builder', what: 'stopped', yours: false }],
    watch: true,
  });
  // It answered: nothing more is awaited of it, though another still is.
  expect(channel([{ from: 'ann', sent_at: at(5), mentions: ['ann-kj', 'bo-builder'] }, { from: 'ann-kj', sent_at: at(4) }]).notes).toStrictEqual([{ actor: 'bo-builder', what: 'stopped', yours: false }]);
  // Mentioned again after its answer.
  expect(channel([{ from: 'ann-kj', sent_at: at(6) }, { from: 'bo', sent_at: at(5), mentions: ['ann-kj'] }]).notes).toStrictEqual([{ actor: 'ann-kj', what: 'working', yours: true }]);
});

test('a mention past the reply cap wakes no one, one that failed to send was never made, and an old one is no longer spoken of', () => {
  expect(channel([{ from: 'bo-reviewer', sent_at: at(5), mentions: ['bo-builder'], capped: true }]).notes).toStrictEqual([]);
  expect(channel([{ from: 'ann', sent_at: at(5), mentions: ['bo-builder'], pending: 'failed' }]).notes).toStrictEqual([]);
  expect(channel([{ from: 'ann', sent_at: new Date(NOW - WAITS_MS - 1000).toISOString(), mentions: ['bo-builder'] }])).toStrictEqual({ notes: [], watch: false });
  expect(channel([{ from: 'ann', sent_at: new Date(NOW - WAITS_MS + 1000).toISOString(), mentions: ['bo-builder'] }]).notes).toHaveLength(1);
});

test('at most MAX_NOTES agents are spoken of, and never the reader', () => {
  const many = [person('ann'), ...Array.from({ length: MAX_NOTES + 2 }, (_, i) => agent(`bo-a${i}`, 'bo', 'working'))];
  const said = channel([{ from: 'ann', sent_at: at(1), mentions: many.slice(1).map((m) => m.actor) }], many);
  expect(said.notes).toHaveLength(MAX_NOTES);
  expect(said.watch).toBe(true);
});

test('each note in words: whose agent waits on whom, and what waits for one not running', () => {
  expect(noteWords({ actor: 'a', what: 'working', yours: false }, 'dm')).toBe('is working');
  expect(noteWords({ actor: 'a', what: 'blocked', yours: true }, 'dm')).toBe('is waiting on you');
  expect(noteWords({ actor: 'a', what: 'blocked', yours: false }, 'channel')).toBe('is waiting on its owner');
  expect(noteWords({ actor: 'a', what: 'failed', yours: false }, 'dm')).toBe('failed its last turn');
  expect(noteWords({ actor: 'a', what: 'stopped', yours: false }, 'dm')).toContain('your message waits');
  expect(noteWords({ actor: 'a', what: 'stopped', yours: false }, 'channel')).toContain('the mention waits');
});
