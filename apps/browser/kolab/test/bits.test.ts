import { render } from 'svelte/server';
import { expect, test } from 'vitest';
import type { WebOverview } from '@konjir/types';
import Diff from '#lib/components/Diff.svelte';
import ProgressPills from '#lib/components/ProgressPills.svelte';
import Summary from '#lib/components/Summary.svelte';
import { kolabStatus } from '#lib/kolabs.ts';

test('progress: one pill per binding, each with its word and glyph, at risk said in words', () => {
  const { body } = render(ProgressPills, { props: { progress: [
    { binding: 'pg', progress: 'done', at_risk: false },
    { binding: 'api', progress: 'in_progress', at_risk: true },
  ] as never } });
  expect(body).toContain('class="pill clean"');
  expect(body.replace(/<!--[^>]*-->/g, '')).toContain('pg: Done');
  expect(body).toContain('class="pill stale"');
  expect(body.replace(/<!--[^>]*-->/g, '')).toContain('api: In progress, at risk');
});

test('a diff marks the words removed and added', () => {
  const { body } = render(Diff, { props: { before: 'a link works once', after: 'a link works twice' } });
  expect(body).toContain('<del>once</del>');
  expect(body).toContain('<ins>twice</ins>');
});

test('an empty kolab\'s summary says where to start; the kolab card says what waits', () => {
  const counts = { stale: 0, waiting: 2, reviews: 1, open: 3, cases: 0 };
  const { body } = render(Summary, { props: { overview: { nodes: [], counts } as unknown as WebOverview } });
  expect(body).toContain('Nothing written yet. Start with the spec.');
  expect(body).toContain('open questions in total');
  expect(kolabStatus(counts)).toBe('1 review for you · 2 questions for your layer · 3 open questions in all');
});
