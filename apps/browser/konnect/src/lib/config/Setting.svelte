<!--
  One setting of a profile: its name, what it does in a sentence, its control, and what is rarer
  behind "More about this". When a change to it reaches a running agent is said by the group it is in.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props { testid: string; name: string; says: string; children: Snippet; more?: Snippet }
  let { testid, name, says, children, more }: Props = $props();
</script>

<div class="setting" data-testid="setting-{testid}">
  <h3>{name}</h3>
  <p class="says">{says}</p>
  {@render children()}
  {#if more}<details data-testid="more-{testid}"><summary>More about this<span class="sr-only">: {name}</span></summary><div class="more">{@render more()}</div></details>{/if}
</div>

<style>
  .setting { display: flex; flex-direction: column; gap: 8px; }
  .setting + :global(.setting) { margin-top: 16px; }
  h3 { font-size: var(--fs-md); font-weight: 600; }
  .says { margin: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  details { font-size: var(--fs-sm); color: var(--ink-muted); }
  summary { width: fit-content; padding: 2px 0; font-weight: 600; color: var(--accent); cursor: pointer; }
  .more { display: flex; flex-direction: column; gap: 6px; padding: 4px 0 4px 14px; }
  .more > :global(p) { margin: 0; }
  .more :global(code) { font-family: var(--font-mono); overflow-wrap: anywhere; }
</style>
