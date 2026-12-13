import { error } from '@sveltejs/kit';
import { pageContent, shellOf } from '#lib/content.ts';
import { PAGES } from '#lib/pages.ts';
import type { EntryGenerator, PageLoad } from './$types';

// Every page of the site, by its path (PAGES), each prerendered at <path>/index.html. Run only
// while prerendering: no page hydrates (csr = false), so none ships this or its sources.
export const entries: EntryGenerator = () => PAGES.map((p) => ({ path: p.path.slice(1, -1) }));

export const load: PageLoad = ({ params }) => {
  const path = params.path.replace(/^\/+|\/+$/g, '');
  const content = pageContent(path ? `/${path}/` : '/');
  if (!content) error(404, 'Not found');
  return { content, shell: shellOf(content) };
};
