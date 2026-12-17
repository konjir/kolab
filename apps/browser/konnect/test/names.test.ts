import { describe, expect, it } from 'vitest';
import { completing, enterPicks } from '../src/lib/names.ts';

describe('the word being completed', () => {
  it('an @ name: letters, digits, dashes and an agent\'s slash; a # word may have dots and underscores too, as file names do', () => {
    expect(completing('hi @bo/bui', 10)).toStrictEqual({ kind: '@', query: 'bo/bui', start: 3 });
    expect(completing('see #Report_v2.pdf', 18)).toStrictEqual({ kind: '#', query: 'report_v2.pdf', start: 4 });
    expect(completing('hi @bo.', 7)).toBeUndefined();
    expect(completing('see #a b', 8)).toBeUndefined();
    expect(completing('a#b', 3)).toBeUndefined();
  });
});

describe('what Enter takes from the # picker', () => {
  const file = { kind: 'upload', id: 'F' };
  const general = { kind: 'channel', id: 'general' };
  const base = { query: '1', moved: false, fresh: true, found: [file, general], active: 0, channels: ['general', '1on1'] };

  it('nothing unasked: "fixed in #1" and Enter sends, whatever is offered', () => {
    expect(enterPicks({ ...base, channels: [] })).toBeUndefined();
    expect(enterPicks({ ...base, query: '', found: [general] })).toBeUndefined();
  });

  it('the row the arrow keys marked, once the results are for what is typed now', () => {
    expect(enterPicks({ ...base, moved: true, active: 1 })).toStrictEqual({ item: general });
    expect(enterPicks({ ...base, moved: true, fresh: false, channels: [] })).toBeUndefined();
  });

  it('a channel whose name starts with what is typed: the first result, or, while the results are older, the team\'s', () => {
    expect(enterPicks({ ...base, query: 'gen', found: [general, file] })).toStrictEqual({ item: general });
    expect(enterPicks({ ...base, query: 'gen', found: [file, general] })).toBeUndefined();
    expect(enterPicks({ ...base, query: 'gen', fresh: false, found: [file] })).toStrictEqual({ channel: 'general' });
    expect(enterPicks({ ...base, fresh: false })).toStrictEqual({ channel: '1on1' });
  });
});
