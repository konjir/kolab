<!--
  A button and what it opens beneath it: a menu or a popover. It closes on a choice (`close`, given
  to its contents), a click outside, or Escape, which goes no further (the panel's Escape is the
  panel's own).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** The button's contents. */
    button: Snippet;
    /** Said for the button. */
    label: string;
    children: Snippet<[() => void]>;
    /** Which edge it lines up with. */
    align?: 'start' | 'end';
    testid?: string;
    open?: boolean;
    /** The button's class, beside the module's own. */
    class?: string;
    disabled?: boolean;
  }
  let { button, label, children, align = 'end', testid, open = $bindable(false), class: cls = '', disabled = false }: Props = $props();
  let root = $state<HTMLElement>();
  const close = () => { open = false; };

  $effect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (root && !root.contains(e.target as Node)) open = false; };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      open = false;
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', key, true); };
  });
</script>

<div class="ka-menu" bind:this={root}>
  <button type="button" class="ka-tool {cls}" aria-label={label} title={label} aria-haspopup="true" aria-expanded={open} {disabled}
    data-testid={testid} onclick={() => { open = !open; }}>{@render button()}</button>
  {#if open}
    <div class="pop" class:start={align === 'start'} data-testid={testid ? `${testid}-menu` : undefined}>{@render children(close)}</div>
  {/if}
</div>

<style>
  .ka-menu { position: relative; display: inline-flex; }
  .pop { position: absolute; top: calc(100% + 6px); right: 0; z-index: 20; display: flex; flex-direction: column; min-width: 220px; max-width: min(340px, calc(100vw - 24px)); max-height: 60vh; overflow-y: auto; padding: 6px; border: 1px solid var(--line-strong); border-radius: var(--r-md, 8px); background: var(--surface-raised); color: var(--ink); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25); }
  .pop.start { right: auto; left: 0; }
</style>
