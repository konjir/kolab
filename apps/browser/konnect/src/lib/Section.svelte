<script lang="ts">
  import type { Snippet } from 'svelte';

  /** A titled card of rows. */
  interface Props { title: string; children: Snippet; testid?: string }
  let { title, children, testid }: Props = $props();
</script>

<section class="k-section" data-testid={testid}>
  <h2 class="k-section-title">{title}</h2>
  <div class="k-card">{@render children()}</div>
</section>
