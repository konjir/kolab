import { ORIGIN, PAGES } from '#lib/pages.ts';

export const prerender = true;

/** Every page, by its canonical URL. */
export function GET() {
  const urls = PAGES.map((p) => `<url><loc>${ORIGIN}${p.path}</loc></url>\n`).join('');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}</urlset>\n`, {
    headers: { 'content-type': 'application/xml' },
  });
}
