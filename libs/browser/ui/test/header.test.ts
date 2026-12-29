import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { createRawSnippet } from 'svelte';
import { describe, expect, test } from 'vitest';
import { Header, brandCss, chosenTheme, otherTheme } from '../src/index.ts';
import { THEME_STORAGE_KEY } from '../src/brand.ts';

const snippet = (html: string) => createRawSnippet(() => ({ render: () => html }));

describe('Header', () => {
  test('an app: its product marked beside the wordmark, its own links in the menu, and the theme switch', () => {
    const { body } = render(Header, { props: { product: 'konnect', home: '/hub', children: snippet('<a href="/hub">hub</a>') } });
    expect(body).toMatch(/<a href="\/hub" class="product kj-product[^"]*" aria-current="true">konnect<\/a>/);
    expect(body).toContain('<a href="/hub">hub</a>');
    expect(body).toContain('kj-wordmark');
    expect(body).toContain('<details class="menu');
  });

  test('a page of the site: the switcher, the section\'s links, one marked as the page, and what the page adds at the end', () => {
    const { body } = render(Header, {
      props: {
        product: 'konnect',
        products: [{ name: 'konnect', href: '/konnect/' }, { name: 'Other', href: '/other/' }],
        path: '/konnect/guide/',
        links: [{ href: '/konnect/', text: 'Overview' }, { href: '/konnect/guide/', text: 'Guide' }],
        end: snippet('<a href="https://konnect.konjir.com/">Sign in</a>'),
      },
    });
    // The product is current, but the page is the section link's, so only that says "page".
    expect(body).toMatch(/href="\/konnect\/" class="product kj-product[^"]*" aria-current="true">konnect</);
    expect(body).toMatch(/href="\/other\/" class="product[^"]*">Other</);
    expect(body).toMatch(/href="\/konnect\/guide\/" class="current[^"]*" aria-current="page">Guide</);
    expect(body.match(/aria-current="page"/g)).toHaveLength(1);
    expect(body).toMatch(/Theme[\s\S]*Sign in/);
  });

  test('rendered on a server the theme switch shows Predawn checked, Daybreak not, as radios', () => {
    const { body } = render(Header, { props: {} });
    expect(body).toMatch(/role="radio"[^>]*aria-label="Daybreak, the light theme"[^>]*aria-checked="false"[^>]*tabindex="-1"[^>]*data-theme-choice="light"/);
    expect(body).toMatch(/role="radio"[^>]*aria-label="Predawn, the dark theme"[^>]*aria-checked="true"[^>]*tabindex="0"[^>]*data-theme-choice="dark"/);
    // Nothing inline: the site's CSP allows only its own style sheets.
    expect(body).not.toMatch(/\sstyle=/);
  });
});

describe('the theme', () => {
  test('the stored choice wins, else the system decides', () => {
    expect(chosenTheme('light', false)).toBe('light');
    expect(chosenTheme('dark', true)).toBe('dark');
    expect(chosenTheme(null, true)).toBe('light');
    expect(chosenTheme('sepia', false)).toBe('dark');
    expect(otherTheme('dark')).toBe('light');
  });

  test('header.js, which a page that doesn\'t hydrate runs, keeps the theme under the key the apps do', () => {
    expect(readFileSync(new URL('../src/header.js', import.meta.url), 'utf8')).toContain(`var KEY = '${THEME_STORAGE_KEY}'`);
  });

  test('src/brand.css says what @konjir/brand says (npm run brand -w @konjir/browser-ui)', () => {
    expect(readFileSync(new URL('../src/brand.css', import.meta.url), 'utf8')).toBe(brandCss());
  });
});
