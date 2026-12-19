<script lang="ts">
  import { THEMES, type Theme } from '@konjir/brand';
  import { otherTheme } from './brand.ts';
  import { theme } from './theme.svelte.ts';

  // The theme switch, a radio group of the two themes: click to pick, an arrow key to swap, the
  // checked one the tab stop. Rendered on a server it shows Predawn. In an app that hydrates,
  // these handlers run it; on a page that doesn't (www), header.js runs the same markup through
  // its data-theme-choice attributes.
  const LABELS: Record<Theme, { label: string; title: string }> = {
    light: { label: 'Daybreak, the light theme', title: 'Daybreak' },
    dark: { label: 'Predawn, the dark theme', title: 'Predawn' },
  };
  let group: HTMLDivElement;

  function onkeydown(e: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    theme.set(otherTheme(theme.current));
    group.querySelector<HTMLButtonElement>(`[data-theme-choice="${theme.current}"]`)?.focus();
  }
</script>

<div role="radiogroup" aria-label="Theme" class="kb line kj-theme" bind:this={group}>
  {#each [...THEMES].reverse() as t (t)}
    <button
      type="button"
      role="radio"
      class="tt"
      aria-label={LABELS[t].label}
      title={LABELS[t].title}
      aria-checked={theme.current === t ? 'true' : 'false'}
      tabindex={theme.current === t ? 0 : -1}
      data-theme-choice={t}
      onclick={() => theme.set(t)}
      {onkeydown}
    >
      {#if t === 'light'}
        <svg viewBox="0 0 37 37" width="22" height="22" aria-hidden="true"><circle class="sun" cx="18.5" cy="18.5" r="11.7"></circle></svg>
      {:else}
        <svg viewBox="65.5 17 37 37" width="22" height="22" aria-hidden="true"><path class="moon" d="M84.60 18.60 A19.68 19.68 0 0 1 76.40 52.40 A29.60 29.60 0 0 0 84.60 18.60Z" stroke-width="0.6" stroke-linejoin="round"></path></svg>
      {/if}
    </button>
  {/each}
</div>

<style>
  .kj-theme { --kb-h: 44px; --kb-line: var(--line-strong); padding: 0 4px; gap: 0; cursor: default; }
  .tt { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0; border: 0; background: transparent; border-radius: 999px; cursor: pointer; }
  .tt svg { display: block; transition: opacity 0.4s ease-out; }
  .tt[aria-checked='false'] svg { opacity: 0.38; }
  .tt:hover svg { opacity: 1; }
  .tt:focus-visible { outline: none; }
  .sun { fill: var(--sun); }
  .moon { fill: var(--moon); stroke: var(--moon); }
</style>
