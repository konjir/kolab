import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { check, readSiteSources } from '../site-sources.ts';

// A site in a temporary directory: one section with a page, a footer, an article and an image,
// fonts/ with its manifest, and a favicon. `over` replaces or adds files, by path.
function site(over: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'www-sources-'));
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const files: Record<string, string> = {
    'content/konnect/main.html': '<main><h1 style="color: red;">konnect</h1><p class="lead" style="color: red">Chat.</p><p style="margin:0">More.</p></main>',
    'content/konnect/footer.html': '<footer><a href="#top">Top</a></footer>',
    'content/konnect/guide.md': '# Guide\n\nWords.\n',
    'content/konnect/og.jpg': 'jpeg',
    'content/notes.txt': 'a file beside the sections, which is no section',
    'fonts/fonts.css': '',
    'fonts/source.json': JSON.stringify({ href: null, files: { 'fonts.css': sha('') } }),
    'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    ...over,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return { content: join(dir, 'content'), fonts: join(dir, 'fonts'), favicon: join(dir, 'favicon.svg') };
}

describe('the sources', () => {
  test('are read by section, their inline styles becoming classes, one for each distinct style', () => {
    const s = readSiteSources(site());
    expect(Object.keys(s.mains)).toStrictEqual(['konnect/main.html']);
    // The same style is one class, joined to a class the element has; none is left inline.
    expect(s.mains['konnect/main.html']).toBe('<main><h1 class="s1">konnect</h1><p class="lead s1">Chat.</p><p class="s2">More.</p></main>');
    expect(s.css).toContain('.kj .s1,.kj.s1{color: red}');
    expect(s.css).toContain('.kj .s2,.kj.s2{margin:0}');
    expect(s.footers).toStrictEqual({ konnect: '<footer><a href="#top">Top</a></footer>' });
    expect(s.articles).toStrictEqual({ 'konnect/guide.md': '# Guide\n\nWords.\n' });
    expect(Object.keys(s.files).sort()).toStrictEqual(['/favicon.svg', '/og/konnect.jpg']);
    expect(Buffer.from(s.files['/og/konnect.jpg'].base64, 'base64').toString()).toBe('jpeg');
  });

  test('a page that isn\'t one <main>, or a footer that isn\'t one <footer>, is refused', () => {
    expect(() => readSiteSources(site({ 'content/konnect/main.html': '<div>konnect</div>' }))).toThrow('konnect/main.html must be one <main>…</main>');
    expect(() => readSiteSources(site({ 'content/konnect/main.html': '<main>a</main><main>b</main>' }))).toThrow('must be one <main>');
    expect(() => readSiteSources(site({ 'content/konnect/footer.html': '<p>foot</p>' }))).toThrow('konnect/footer.html must be one <footer>…</footer>');
  });

  test('a font file that isn\'t the one its manifest names is refused, and so is a missing favicon', () => {
    expect(() => readSiteSources(site({ 'fonts/fonts.css': '@font-face{}' }))).toThrow("doesn't match source.json");
    const s = site();
    expect(() => readSiteSources({ ...s, favicon: join(s.fonts, 'none.svg') })).toThrow('no favicon at');
  });

  test('a font\'s licence is served beside it', () => {
    const licence = 'SIL Open Font License';
    const sha = createHash('sha256').update(licence).digest('hex');
    const empty = createHash('sha256').update('').digest('hex');
    const s = readSiteSources(site({ 'fonts/face-OFL.txt': licence, 'fonts/source.json': JSON.stringify({ files: { 'fonts.css': empty, 'face-OFL.txt': sha } }) }));
    expect(Buffer.from(s.files['/assets/fonts/face-OFL.txt'].base64, 'base64').toString()).toBe(licence);
  });
});

describe('what a static page under the CSP can\'t have is refused, not guessed at', () => {
  test.each([
    ['a template hole', '<main><p>{{name}}</p></main>', 'an unhandled template hole'],
    ['an event handler, in any case', '<main><p OnClick="go()">x</p></main>', 'an event handler attribute'],
    ['a script', '<main><script>go()</script></main>', 'a <script>'],
    ['a style element', '<main><style>p{}</style></main>', 'a <script>, <style>'],
    ['a form', '<main><form></form></main>', '<form>'],
    ['an iframe', '<main><iframe></iframe></main>', '<iframe>'],
    ['a javascript: URL', '<main><a href="JavaScript:go()">x</a></main>', 'a javascript: URL'],
    ['an image from another site', '<main><svg><path src="https://example.com/a.png"/></svg></main>', "a resource that isn't this site's own"],
    ['a resource from a protocol-relative address', '<main><svg><path src="//example.com/a.png"/></svg></main>', "a resource that isn't this site's own"],
    ['an href on something that isn\'t a link', '<main><p href="/x">x</p></main>', 'an href on anything but <a>'],
    ['a style that loads something', '<main><p style="background: url(/a.png)">x</p></main>', 'a style with url()'],
    ['a style that could close its rule', '<main><p style="color: red } body { color: blue">x</p></main>', 'a style with url(), @import, expression() or a brace'],
    ['a custom element', '<main><my-widget></my-widget></main>', "an element the build doesn't know, <my-widget>"],
    ['an image element, which the build serves none for', '<main><img src="/a.png"></main>', "an element the build doesn't know, <img>"],
  ])('%s', (_what, html, why) => {
    expect(() => check(html, 'konnect/main.html')).toThrow(why);
    expect(() => readSiteSources(site({ 'content/konnect/main.html': html }))).toThrow(`konnect/main.html has ${why.startsWith('an element') ? why : ''}`);
  });

  test('a page of plain HTML and the SVG the pages draw with is taken, with links to other sites and to its own ids', () => {
    const html = '<main><h2 id="a">A</h2><p><a href="https://github.com/konjir/kolab">source</a> <a href="#a">up</a> <a href="/konnect/">konnect</a></p><svg viewBox="0 0 1 1"><linearGradient id="g"><stop offset="0"/></linearGradient><path d="M0 0"/></svg></main>';
    expect(() => check(html, 'konnect/main.html')).not.toThrow();
    expect(readSiteSources(site({ 'content/konnect/main.html': html })).mains['konnect/main.html']).toBe(html);
  });
});
