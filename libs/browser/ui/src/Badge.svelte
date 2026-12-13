<script lang="ts">
  /** A count in a pill: what is unread and for you (a mention, or a direct message). Nothing at 0. */
  interface Props { count: number; more?: boolean; label?: string }
  let { count, more = false, label }: Props = $props();
</script>

{#if count > 0}
  <span class="kj-badge" aria-label={label ?? `${count}${more ? '+' : ''} unread`}>{count}{more ? '+' : ''}</span>
{/if}

<style>
  .kj-badge { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; background: var(--boundary); color: var(--on-accent); font: 700 12px/1 var(--font-sans); flex: none; }
</style>
