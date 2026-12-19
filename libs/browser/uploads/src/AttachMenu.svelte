<!--
  The composer's attach button (docs/plans/konnect-uploads.md, "The app"): Choose file, and Take
  photo on a phone, each attaching what is chosen to the message being written (`onFiles`). The
  app adds items of its own below them (`more`), such as posting a file as an artifact.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Glyph from './Glyph.svelte';

  interface Props {
    onFiles: (files: File[]) => void;
    /** The app's own items, each given `close`. */
    more?: Snippet<[() => void]>;
    disabled?: boolean;
  }
  let { onFiles, more, disabled = false }: Props = $props();
  let open = $state(false);
  let root = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();
  let pop = $state<HTMLElement>();
  let chooser = $state<HTMLInputElement>();
  let camera = $state<HTMLInputElement>();
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const close = () => { open = false; };
  const picked = (e: Event & { currentTarget: HTMLInputElement }) => {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    if (files.length) onFiles(files);
  };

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
    // Opened, its first item takes the focus, so the keyboard goes on from there.
    pop?.querySelector<HTMLElement>('button, a')?.focus();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', key, true); };
  });
</script>

<div class="ku-menu" bind:this={root}>
  <button bind:this={trigger} type="button" class="ku-attach" aria-label="Attach" title="Attach" aria-haspopup="true" aria-expanded={open} {disabled}
    data-testid="attach" onclick={() => { open = !open; }}><Glyph name="attach" size={20} /></button>
  {#if open}
    <div class="pop" bind:this={pop} data-testid="attach-menu">
      <button type="button" class="ku-item" onclick={() => { close(); chooser?.click(); }} data-testid="attach-file"><Glyph name="upload" />Choose file</button>
      {#if phone}
        <button type="button" class="ku-item" onclick={() => { close(); camera?.click(); }} data-testid="attach-photo"><Glyph name="camera" />Take photo</button>
      {/if}
      {#if more}<div class="sep"></div>{@render more(close)}{/if}
    </div>
  {/if}
</div>
<input bind:this={chooser} type="file" multiple class="hidden" tabindex="-1" aria-hidden="true" onchange={picked} data-testid="attach-input" />
<input bind:this={camera} type="file" accept="image/*" capture="environment" class="hidden" tabindex="-1" aria-hidden="true" onchange={picked} />

<style>
  /* It sits in the composer, at the foot of the window: its menu opens upward. Sizes are the app's (--tap, the brand's radii and type). */
  .hidden { display: none; }
  .ku-menu { position: relative; display: inline-flex; }
  .ku-attach { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--tap, 36px); height: var(--tap, 36px); padding: 0; border: 0; border-radius: var(--r-md); background: none; color: var(--ink-muted); cursor: pointer; }
  .ku-attach:hover:not(:disabled), .ku-attach[aria-expanded='true'] { background: var(--accent-soft); color: var(--ink); }
  .ku-attach:disabled { opacity: 0.4; cursor: default; }
  .pop { position: absolute; bottom: calc(100% + 8px); left: 0; z-index: 20; display: flex; flex-direction: column; min-width: 220px; max-width: min(340px, calc(100vw - 24px)); padding: 6px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink); box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25); transform-origin: bottom left; }
  .sep { height: 1px; margin: 4px 2px; background: var(--line); }
  /* The app's items are drawn as these are, when they take the class. */
  .pop :global(.ku-item) { display: flex; align-items: center; gap: 10px; width: 100%; min-height: var(--tap, 36px); box-sizing: border-box; padding: 6px 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink); font: inherit; font-size: var(--fs-sm); text-align: left; cursor: pointer; }
  .pop :global(.ku-item:hover) { background: var(--accent-soft); }
  @keyframes rise { from { opacity: 0; transform: translateY(4px); } }
  @media (prefers-reduced-motion: no-preference) { .pop { animation: rise 120ms cubic-bezier(0.2, 0, 0, 1); } }
</style>
