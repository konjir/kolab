import { describe, expect, test } from 'vitest';
import { hiddenKey, livePins, newestId, pinTitle, stripHidden, untilOf } from '../src/words.ts';
import { pinsClosedHref, pinsHref, pinsOf, withPins } from '../src/links.ts';
import { pinsApi } from '../src/api.ts';

const message = (text: string) => ({ id: 'm', from: 'ann', message: text, reply_to: null, sent_at: '2026-12-01T00:00:00Z' });

describe("a pin's title", () => {
  test('its label, else its message\'s first line, read as words', () => {
    expect(pinTitle({ label: 'Deploy runbook', message: message('whatever') })).toBe('Deploy runbook');
    expect(pinTitle({ label: null, message: message('\n\n  ## The **plan**\nmore') })).toBe('The plan');
    expect(pinTitle({ label: null, message: message('- see [the doc](https://x.example/a) now') })).toBe('see the doc now');
    expect(pinTitle({ label: null, message: message('') })).toBe('');
  });
});

describe('end dates', () => {
  const now = Date.parse('2026-12-17T10:00:00Z');
  test('a pin ended is not live', () => {
    const pins = [{ id: 'a', until: null }, { id: 'b', until: '2026-12-17T09:59:59Z' }, { id: 'c', until: '2026-12-18T00:00:00Z' }];
    expect(livePins(pins, now).map((p) => p.id)).toStrictEqual(['a', 'c']);
  });
  test('what a choice sends: never, a length, or the end of a date in the person\'s time zone', () => {
    expect(untilOf('never', '', now)).toBeNull();
    expect(untilOf('1h', '', now)).toBe('1h');
    expect(untilOf('1w', '', now)).toBe('1w');
    expect(untilOf('date', '', now)).toBeUndefined();
    expect(untilOf('date', '2026-12-01', now)).toBeUndefined();
    const end = new Date(untilOf('date', '2026-12-24', now)!);
    expect([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours(), end.getMinutes()]).toStrictEqual([2026, 11, 24, 23, 59]);
  });
});

describe('hiding the strip', () => {
  test('stays hidden until something is pinned after it was hidden', () => {
    const pins = [{ id: '01B' }, { id: '01A' }];
    expect(stripHidden(pins, null)).toBe(false);
    expect(stripHidden(pins, newestId(pins))).toBe(true);
    // One unpinned: still hidden.
    expect(stripHidden([{ id: '01A' }], '01B')).toBe(true);
    // A new one: shown again.
    expect(stripHidden([{ id: '01C' }, ...pins], '01B')).toBe(false);
    expect(newestId([])).toBeUndefined();
    expect(hiddenKey('hub', '#general')).toBe('konnect.pins-hidden:hub:#general');
  });
});

describe("the panel's address", () => {
  const at = (s: string) => new URL(s, 'https://konnect.example');
  test('opens, closes, and keeps what else is in the address', () => {
    const u = at('/hub/c/channel/general?message=01ABC');
    const open = pinsHref(u, '#general');
    expect(open).toBe('/hub/c/channel/general?message=01ABC&pins=%23general');
    expect(pinsOf(at(open))).toBe('#general');
    expect(pinsClosedHref(at(open))).toBe('/hub/c/channel/general?message=01ABC');
    expect(pinsClosedHref(at('/hub/c/dm/bo?pins=bo'))).toBe('/hub/c/dm/bo');
    expect(withPins('/hub/c/dm/bo?message=01X', 'bo')).toBe('/hub/c/dm/bo?message=01X&pins=bo');
    expect(pinsOf(at('/x?pins=%3Cscript%3E'))).toBeUndefined();
  });
});

describe('the calls', () => {
  test('pass only what is given', async () => {
    const calls: unknown[] = [];
    const api = pinsApi(async <T>(tool: string, args: Record<string, unknown>) => { calls.push([tool, args]); return {} as T; });
    await api.pin('m1', { to: '#general', label: 'x' });
    await api.change('m1', { until: null });
    await api.unpin('m1');
    await api.list('@bo');
    expect(calls).toStrictEqual([
      ['konjir_pin_message', { message: 'm1', to: '#general', label: 'x' }],
      ['konjir_change_pin', { message: 'm1', until: null }],
      ['konjir_unpin_message', { message: 'm1' }],
      ['konjir_list_pins', { to: '@bo' }],
    ]);
  });
});
