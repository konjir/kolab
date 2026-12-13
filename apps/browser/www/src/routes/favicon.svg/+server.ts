import { servedFile } from '#lib/content.ts';

// The favicon, brand/konjir-mark-tile.svg.
export const prerender = true;

export function GET() {
  const f = servedFile('/favicon.svg')!;
  return new Response(f.body, { headers: { 'content-type': f.type } });
}
