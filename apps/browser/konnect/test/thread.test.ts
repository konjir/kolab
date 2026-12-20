// Whether a message is long enough to show folded (src/lib/thread.ts's isLong).
import { expect, test } from 'vitest';
import { LONG_LINES, isLong } from '../src/lib/thread.ts';

test('a message is long by its lines, as an 80-character column would wrap them', () => {
  expect(isLong('a short one')).toBe(false);
  expect(isLong(Array.from({ length: LONG_LINES }, (_, i) => `line ${i}`).join('\n'))).toBe(false);
  expect(isLong(Array.from({ length: LONG_LINES + 1 }, (_, i) => `line ${i}`).join('\n'))).toBe(true);
  // Blank lines take room too.
  expect(isLong('\n'.repeat(LONG_LINES + 1))).toBe(true);
  // One unbroken paragraph, wrapped.
  expect(isLong('word '.repeat(16 * LONG_LINES))).toBe(false);
  expect(isLong('word '.repeat(16 * LONG_LINES + 20))).toBe(true);
  // A few long lines among short ones: each of 170 characters is three lines.
  expect(isLong([...Array.from({ length: Math.ceil(LONG_LINES / 3) }, () => 'x'.repeat(170)), 'end'].join('\n'))).toBe(true);
  expect(isLong([...Array.from({ length: Math.floor(LONG_LINES / 3) - 1 }, () => 'x'.repeat(170)), 'end'].join('\n'))).toBe(false);
});
