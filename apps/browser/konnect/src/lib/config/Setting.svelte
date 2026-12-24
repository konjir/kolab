<!--
  One setting of a profile: its name, what it does in a sentence, its control, and what is rarer
  behind "More about this". When a change to it reaches a running agent is said by the group it is in.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props { testid: string; name: string; says: string; children: Snippet; more?: Snippet; /** Changed, and not saved yet. */ edited?: boolean }
  let { testid, name, says, children, more, edited = false }: Props = $props();
</script>

<div class="setting" id="setting-{testid}" data-testid="setting-{testid}">
  <h3 tabindex="-1">{name}</h3>{#if edited}<span class="edited" data-testid="edited-{testid}">Not saved yet</span>{/if}
  <p class="says">{says}</p>
  {@render children()}
  {#if more}<details data-testid="more-{testid}"><summary>More about this<span class="sr-only">: {name}</span></summary><div class="more">{@render more()}</div></details>{/if}
</div>

<style>
  .setting { position: relative; display: flex; flex-direction: column; gap: 8px; scroll-margin-top: 72px; }
  .edited { position: absolute; top: 1px; right: 0; font-size: var(--fs-xs); font-weight: 600; color: var(--stale); }
  .setting + :global(.setting) { margin-top: 16px; }
  h3 { font-size: var(--fs-md); font-weight: 600; }
  .says { margin: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  details { font-size: var(--fs-sm); color: var(--ink-muted); }
  summary { width: fit-content; padding: 2px 0; font-weight: 600; color: var(--accent); cursor: pointer; }
  .more { display: flex; flex-direction: column; gap: 6px; padding: 4px 0 4px 14px; }
  .more > :global(p) { margin: 0; }
  .more :global(code) { font-family: var(--font-mono); overflow-wrap: anywhere; }
</style>
