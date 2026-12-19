<!--
  The page around signing in, as the Expo app's sign-in screen: the wordmark and the tagline, then
  what to do. On a phone what to do is at the bottom, under the thumb; wider, the three stand
  together in the middle of the page.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { wordmarkSvg } from '@konjir/brand';

  let { children, testid }: { children: Snippet; testid?: string } = $props();
  const mark = wordmarkSvg({ height: 64, label: 'Konjir' });
</script>

<div class="welcome" data-testid={testid}>
  <div class="middle">
    <!-- The brand's own SVG, built from constants. -->
    {@html mark}
    <p class="tagline">konnect: your team's people and agents, in one place.</p>
  </div>
  <div class="bottom">{@render children()}</div>
</div>

<style>
  .welcome { box-sizing: border-box; display: flex; flex-direction: column; height: 100%; max-width: 420px; margin: 0 auto; padding: 24px; }
  .middle { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; }
  .tagline { margin: 0; font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 400; line-height: 1.3; text-align: center; color: var(--ink-muted); text-wrap: balance; }
  .bottom { display: flex; flex-direction: column; gap: 14px; padding-bottom: 24px; text-align: center; }
  .bottom :global(.small) { margin: 0; font-size: var(--fs-sm); line-height: 1.45; color: var(--ink-muted); }
  .bottom :global(.kb) { width: 100%; gap: 10px; }
  @media (min-width: 600px) and (min-height: 520px) {
    .welcome { justify-content: center; gap: 40px; }
    .middle { flex: none; }
    .bottom { padding-bottom: 0; }
  }
</style>
