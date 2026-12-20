// A code block's colors (src/lib/highlight.ts): spans, never HTML; only for a language named and known.
import { expect, test } from 'vitest';
import { MAX_HIGHLIGHT, highlight, highlighted, type Lit } from '../src/lib/highlight.ts';

const textOf = (lit: Lit[]): string => lit.map((n) => (typeof n === 'string' ? n : textOf(n.children))).join('');
const classes = (lit: Lit[]): string[] => lit.flatMap((n) => (typeof n === 'string' ? [] : [n.cls, ...classes(n.children)]));

test('a known language is colored, by its name or its short one, and the text is the code\'s own', async () => {
  const code = 'const a: number = 1; // one\nif (a < 2) console.log("<b>");';
  expect(highlighted(code, 'ts')).toBeUndefined();
  const lit = (await highlight(code, 'ts'))!;
  expect(textOf(lit)).toBe(code);
  expect(classes(lit)).toEqual(expect.arrayContaining(['hljs-keyword', 'hljs-comment', 'hljs-string']));
  // Kept, and found without waiting, whatever the case of the name.
  expect(highlighted(code, 'TS')).toBe(lit);
  expect(textOf((await highlight('a: 1', 'yml'))!)).toBe('a: 1');
});

test('no language, one not known, and code too long stay plain', async () => {
  expect(await highlight('x', '')).toBeUndefined();
  expect(await highlight('x', 'no-such-language')).toBeUndefined();
  expect(await highlight('x'.repeat(MAX_HIGHLIGHT + 1), 'ts')).toBeUndefined();
});
