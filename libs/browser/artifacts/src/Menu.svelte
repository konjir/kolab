<!--
  A button and what it opens beneath it (or above it, `placement` 'up', for one near the foot of
  the window, such as the composer's): a menu or a popover. Opened, its first item takes the focus.
  It closes on a choice (`close`, given to its contents), a click outside, or Escape, which goes no
  further (the panel's Escape is the panel's own) and gives the focus back to the button.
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
    /** Whether it opens below the button or above it. */
    placement?: 'down' | 'up';
    testid?: string;
    open?: boolean;
    /** The button's class, beside the module's own. */
    class?: string;
    disabled?: boolean;
  }
  let { button, label, children, align = 'end', placement = 'down', testid, open = $bindable(false), class: cls = '', disabled = false }: Props = $props();
  let root = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();
  let pop = $state<HTMLElement>();
  const close = () => { open = false; };

  $effect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (root && !root.contains(e.target as Node)) open = false; };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      open = false;
      trigger?.focus();
    };
    pop?.querySelector<HTMLElement>('button:not(:disabled), a, input')?.focus();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', key, true); };
  });
</script>

<div class="ka-menu" bind:this={root}>
  <button bind:this={trigger} type="button" class="ka-tool {cls}" aria-label={label} title={label} aria-haspopup="true" aria-expanded={open} {disabled}
    data-testid={testid} onclick={() => { open = !open; }}>{@render button()}</button>
  {#if open}
    <div class="pop" class:start={align === 'start'} class:up={placement === 'up'} bind:this={pop} data-testid={testid ? `${testid}-menu` : undefined}>{@render children(close)}</div>
  {/if}
</div>

<style>
  .ka-menu { position: relative; display: inline-flex; }
  .pop { position: absolute; top: calc(100% + 6px); right: 0; z-index: 20; display: flex; flex-direction: column; min-width: 220px; max-width: min(340px, calc(100vw - 24px)); max-height: 60vh; overflow-y: auto; padding: 6px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25); }
  .pop.start { right: auto; left: 0; }
  .pop.up { top: auto; bottom: calc(100% + 6px); }
  @keyframes rise { from { opacity: 0; transform: translateY(4px); } }
  @keyframes drop { from { opacity: 0; transform: translateY(-4px); } }
  @media (prefers-reduced-motion: no-preference) { .pop { animation: drop 120ms cubic-bezier(0.2, 0, 0, 1); } .pop.up { animation-name: rise; } }
</style>
