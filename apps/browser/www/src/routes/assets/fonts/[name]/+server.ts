import { error } from '@sveltejs/kit';
import { files } from '#site-sources';
import { servedFile } from '#lib/content.ts';
import type { EntryGenerator, RequestHandler } from './$types';

// Each font family's SIL Open Font License, served beside the fonts as before. With no font
// vendored there is none, and no entry: vite.config.ts lets the prerender pass this route by, then only.
export const prerender = true;
export const entries: EntryGenerator = () => Object.keys(files).filter((f) => f.startsWith('/assets/fonts/')).map((f) => ({ name: f.slice('/assets/fonts/'.length) }));

export const GET: RequestHandler = ({ params }) => {
  const f = servedFile(`/assets/fonts/${params.name}`) ?? error(404, 'Not found');
  return new Response(f.body, { headers: { 'content-type': f.type } });
};
