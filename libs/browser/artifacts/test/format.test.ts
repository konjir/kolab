// How a card puts an artifact in words: its kind, when, and the line under its title.
import { expect, test } from 'vitest';
import { agoShort, kindTitle, previewLine } from '../src/format.ts';

test('a card says when briefly', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');
  expect(agoShort('2026-12-17T11:59:50Z', now)).toBe('now');
  expect(agoShort('2026-12-17T11:57:00Z', now)).toBe('3m');
  expect(agoShort('2026-12-17T09:00:00Z', now)).toBe('3h');
  expect(agoShort('2026-12-15T12:00:00Z', now)).toBe('2d');
  expect(agoShort('2026-11-01T12:00:00Z', now)).toMatch(/Nov|1/);
});

test('a kind starts with a capital, and SVG and PDF stay as they are', () => {
  expect(kindTitle('markdown')).toBe('Document');
  expect(kindTitle('svg')).toBe('SVG');
  expect(kindTitle('pdf')).toBe('PDF');
});

test("a document's line under its title is the first that says something the title does not", () => {
  expect(previewLine('# Launch plan\n\nShip it on **Friday**.\n', 'Launch plan')).toBe('Ship it on Friday.');
  expect(previewLine('Launch plan\n\nThe rest', 'Launch plan')).toBe('The rest');
  expect(previewLine('```ts\nconst a = 1;\n```\n- first point', 'x')).toBe('first point');
  expect(previewLine('| Day | Owner |\n|---|---|\n| Fri | Bo |', 'x')).toBe('Day · Owner');
  expect(previewLine('---\n\n## Only headings', 'x')).toBe('');
  expect(previewLine('a'.repeat(200), 'x')).toHaveLength(120);
});
