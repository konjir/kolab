<!-- The page around signing in, as the Expo app's sign-in screen: the wordmark and the tagline in the middle, what to do at the bottom. -->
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
  .welcome { box-sizing: border-box; display: flex; flex-direction: column; height: 100%; max-width: 480px; margin: 0 auto; padding: 24px; }
  .middle { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; }
  .tagline { margin: 0; font-size: 19px; font-weight: 500; line-height: 1.3; text-align: center; color: var(--ink-muted); }
  .bottom { display: flex; flex-direction: column; gap: 14px; padding-bottom: 24px; text-align: center; }
  .bottom :global(.small) { margin: 0; font-size: 13px; line-height: 1.45; color: var(--ink-muted); }
  .bottom :global(.kb) { width: 100%; }
</style>
