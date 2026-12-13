<script lang="ts" module>
  export type Tone = 'clean' | 'stale' | 'question' | 'boundary';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';

  /** A status: its glyph and its word, never color alone (design system: status marks). */
  let { tone, children }: { tone: Tone; children: Snippet } = $props();
</script>

<span class="pill {tone}">
  <span class="g"><svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
    {#if tone === 'clean'}<circle cx="5" cy="5" r="4" />
    {:else if tone === 'stale'}<circle cx="5" cy="5" r="4" /><path d="M5 1a4 4 0 0 1 0 8Z" fill="currentColor" stroke="none" />
    {:else if tone === 'question'}<path d="M3.2 3.6a1.9 1.9 0 1 1 2.6 1.7c-.5.3-.8.6-.8 1.2" /><circle cx="5" cy="8.4" r=".6" fill="currentColor" stroke="none" />
    {:else}<circle cx="5" cy="5" r="4" /><path d="M2.2 7.8L7.8 2.2" />{/if}
  </svg></span>
  {@render children()}
</span>
