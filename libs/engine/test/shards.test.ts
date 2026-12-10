// CI splits the suite over machines (ci.yml, jest.sequencer.js). A file dealt to none would never
// run, and nothing else would say so.
import { expect, test } from '@jest/globals';
// @ts-expect-error a plain JavaScript file, which Jest loads by itself
import { deal } from '../../../jest.sequencer.js';

test('every test file is dealt to exactly one machine, the long ones apart, whatever the times say', () => {
  const takes: Record<string, number> = { a: 100, b: 90, c: 80, d: 10, e: 10, f: 10, g: 5 };
  const files = Object.keys(takes);
  for (const count of [1, 2, 3, 6, 10]) {
    const lists = deal(files, count, (f: string) => takes[f]);
    expect(lists).toHaveLength(count);
    expect(lists.flat().sort()).toStrictEqual(files);
  }
  expect(deal(files, 3, (f: string) => takes[f]).map((l: string[]) => l[0])).toStrictEqual(['a', 'b', 'c']);
  // The same list in another order is dealt the same way, so two machines never disagree.
  expect(deal([...files].reverse(), 3, (f: string) => takes[f])).toStrictEqual(deal(files, 3, (f: string) => takes[f]));
  expect(deal(files, 3, () => 5).flat().sort()).toStrictEqual(files);
});
