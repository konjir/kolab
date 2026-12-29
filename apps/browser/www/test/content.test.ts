import { describe, expect, test } from 'vitest';
import { decode, pageContent, servedFile } from '#lib/content.ts';
import { render } from '#lib/markdown.ts';
import { PAGES, PRODUCTS } from '#lib/pages.ts';

describe('the pages', () => {
  test('every page has its content, title, description and canonical URL, and none is the native app\'s', () => {
    for (const p of PAGES) {
      const c = pageContent(p.path)!;
      expect(c.main).toMatch(/^<main>[\s\S]*<\/main>$/);
      expect(c.title).not.toBe('');
      expect(c.description).not.toBe('');
      expect(c.url).toBe(`https://www.konjir.com${p.path}`);
      // Inline styles became classes: the CSP allows none.
      expect(c.main).not.toMatch(/\sstyle=/);
      expect(c.path.startsWith('/konnect/app/')).toBe(false);
    }
    expect(pageContent('/konnect/app/oauth/')).toBeUndefined();
  });

  test('the site is Konjir\'s page, konnect\'s section and the privacy policy, each page ending with the shared footer', () => {
    expect(PAGES.map((p) => p.path)).toStrictEqual(['/', '/konnect/', '/konnect/guide/', '/privacy/']);
    for (const p of PAGES) expect(pageContent(p.path)!.footer).toBeNull();
  });

  test('the org page presents Konjir and konnect, and leads to konnect\'s page', () => {
    const c = pageContent('/')!;
    expect(c.description).toMatch(/^Konjir makes konnect, /);
    expect(c.main).toContain('href="/konnect/"');
    expect(c.main.match(/<article\b/g)).toHaveLength(1);
  });

  test('konnect\'s section has its own Open Graph image, the others the org page\'s', () => {
    expect(pageContent('/konnect/guide/')!.og.url).toBe('https://www.konjir.com/og/konnect.jpg');
    expect(pageContent('/privacy/')!.og.url).toBe('https://www.konjir.com/og/www.jpg');
    expect(servedFile('/og/konnect.jpg')!.body.slice(0, 2)).toStrictEqual(new Uint8Array([0xff, 0xd8]));
  });

  test('konnect, the one product, is a section of the site, and no page sends anyone to a konnect of Konjir\'s, which runs none', () => {
    expect(PRODUCTS.map((p) => [p.section, p.href])).toStrictEqual([['konnect', '/konnect/']]);
    for (const p of PAGES.filter((p) => p.path !== '/privacy/')) expect([p.path, pageContent(p.path)!.main.includes('konnect.konjir.com')]).toStrictEqual([p.path, false]);
  });
});

describe('the Markdown renderer', () => {
  test('renders its subset and refuses raw HTML', () => {
    const r = render('# A & B\n\nLead with `code` and **bold** [a link](/konnect/).\n\n## Two words\n\n- one\n- two\n');
    expect(r.title).toStrictEqual({ text: 'A &amp; B', html: 'A &amp; B' });
    expect(r.lead).toBe('Lead with code and bold a link.');
    expect(r.toc).toStrictEqual([{ id: 'two-words', html: 'Two words' }]);
    expect(r.html).toContain('<a href="/konnect/">a link</a>');
    expect(() => render('# T\n\n<script>x</script>\n')).toThrow(/doesn't handle/);
  });

  test('decode undoes HTML\'s escapes', () => {
    expect(decode('A &amp; B &quot;c&quot; &#8217; &#x2019;')).toBe('A & B "c" ’ ’');
  });
});
