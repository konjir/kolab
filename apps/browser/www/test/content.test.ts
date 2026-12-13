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

  test('Kolab\'s footer points its in-page links at Kolab\'s page from the section\'s other pages', () => {
    expect(pageContent('/kolab/')!.footer).toContain('href="#circle"');
    expect(pageContent('/kolab/hands-on/')!.footer).toContain('href="/kolab/#circle"');
    expect(pageContent('/konnect/')!.footer).toBeNull();
  });

  test('only a page with a demo loads its script', () => {
    expect(PAGES.filter((p) => pageContent(p.path)!.demo).map((p) => p.path)).toStrictEqual(['/kolab/']);
  });

  test('konnect\'s section has its own Open Graph image, the others the org page\'s', () => {
    expect(pageContent('/konnect/guide/')!.og.url).toBe('https://www.konjir.com/og/konnect.jpg');
    expect(pageContent('/kolab/')!.og.url).toBe('https://www.konjir.com/og/www.jpg');
    expect(servedFile('/og/konnect.jpg')!.body.slice(0, 2)).toStrictEqual(new Uint8Array([0xff, 0xd8]));
  });

  test('each product is a section of the site and an app on its own subdomain', () => {
    expect(PRODUCTS.map((p) => [p.href, p.app])).toStrictEqual([
      ['/kolab/', 'https://kolab.konjir.com/'],
      ['/konnect/', 'https://konnect.konjir.com/'],
    ]);
  });
});

describe('the Markdown renderer', () => {
  test('renders its subset and refuses raw HTML', () => {
    const r = render('# A & B\n\nLead with `code` and **bold** [a link](/kolab/).\n\n## Two words\n\n- one\n- two\n');
    expect(r.title).toStrictEqual({ text: 'A &amp; B', html: 'A &amp; B' });
    expect(r.lead).toBe('Lead with code and bold a link.');
    expect(r.toc).toStrictEqual([{ id: 'two-words', html: 'Two words' }]);
    expect(r.html).toContain('<a href="/kolab/">a link</a>');
    expect(() => render('# T\n\n<script>x</script>\n')).toThrow(/doesn't handle/);
  });

  test('decode undoes HTML\'s escapes', () => {
    expect(decode('A &amp; B &quot;c&quot; &#8217; &#x2019;')).toBe('A & B "c" ’ ’');
  });
});
