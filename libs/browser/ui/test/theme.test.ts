import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { describe, expect, test } from 'vitest';
import { ThemeSwitch, brandCss, chosenTheme, otherTheme } from '../src/index.ts';

describe('ThemeSwitch', () => {
  test('rendered on a server the theme switch shows Predawn checked, Daybreak not, as radios', () => {
    const { body } = render(ThemeSwitch, { props: {} });
    expect(body).toMatch(/role="radio"[^>]*aria-label="Daybreak, the light theme"[^>]*aria-checked="false"[^>]*tabindex="-1"[^>]*data-theme-choice="light"/);
    expect(body).toMatch(/role="radio"[^>]*aria-label="Predawn, the dark theme"[^>]*aria-checked="true"[^>]*tabindex="0"[^>]*data-theme-choice="dark"/);
    // Nothing inline: a Content-Security-Policy that allows only the page's own style sheets lets it through.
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

  test('src/brand.css says what @konjir/brand says (npm run brand -w @konjir/browser-ui)', () => {
    expect(readFileSync(new URL('../src/brand.css', import.meta.url), 'utf8')).toBe(brandCss());
  });
});
