import { error } from '@sveltejs/kit';
import { files } from '#site-sources';
import { servedFile } from '#lib/content.ts';
import type { EntryGenerator, RequestHandler } from './$types';

// Each section's Open Graph image, og/<section>.jpg, under a name that doesn't change, so a shared
// link's preview keeps finding it.
export const prerender = true;
export const entries: EntryGenerator = () => Object.keys(files).filter((f) => f.startsWith('/og/')).map((f) => ({ name: f.slice('/og/'.length) }));

export const GET: RequestHandler = ({ params }) => {
  const f = servedFile(`/og/${params.name}`) ?? error(404, 'Not found');
  return new Response(f.body, { headers: { 'content-type': f.type } });
};
