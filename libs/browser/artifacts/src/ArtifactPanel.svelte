<!--
  The desk's panel (docs/plans/konnect-artifacts.md, "Desk"): the artifact open beside the
  conversation, which narrows to fit. It takes 45% of the window's width at first; its edge drags
  (or, focused, moves with the arrow keys) to resize it, and the width is remembered. Escape
  closes it, unless something in it (a menu) or over it (a dialog) takes the Escape first. Full
  screen hides the conversation (`full`, for the app's layout).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import ArtifactView from './ArtifactView.svelte';

  interface Props {
    id: string;
    version: number | null;
    onVersion: (version: number | null) => void;
    onClose: () => void;
    onDeleted: () => void;
    full?: boolean;
    /** The width beside it the layout keeps for itself (a sidebar and the conversation), at least. */
    keep?: number;
  }
  let { id, version, onVersion, onClose, onDeleted, full = $bindable(false), keep = 380 }: Props = $props();

  const KEY = 'konnect.artifact-panel-width';
  const MIN = 320;
  let root = $state<HTMLElement>();
  let width = $state<number>(Number(globalThis.localStorage?.getItem(KEY)) || 0);
  let dragging = $state(false);

  const room = () => (root?.parentElement?.clientWidth ?? globalThis.innerWidth ?? 1200);
  const clamp = (w: number) => Math.round(Math.max(MIN, Math.min(w, room() - keep)));
  $effect(() => {
    if (!root) return;
    untrack(() => { width = clamp(width || room() * 0.45); });
    const fit = () => { width = clamp(width); };
    const watch = new ResizeObserver(fit);
    if (root.parentElement) watch.observe(root.parentElement);
    return () => watch.disconnect();
  });
  const remember = () => { try { localStorage.setItem(KEY, String(width)); } catch { /* private mode */ } };

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging = true;
  }
  function move(e: PointerEvent) {
    if (!dragging || !root) return;
    width = clamp(root.getBoundingClientRect().right - e.clientX);
  }
  function up() {
    if (!dragging) return;
    dragging = false;
    remember();
  }
  function key(e: KeyboardEvent) {
    const by = e.shiftKey ? 96 : 32;
    if (e.key === 'ArrowLeft') width = clamp(width + by);
    else if (e.key === 'ArrowRight') width = clamp(width - by);
    else return;
    e.preventDefault();
    remember();
  }

  $effect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (full) full = false;
      else onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });
</script>

<aside class="ka-panel" class:full class:dragging bind:this={root} style:width={full ? undefined : `${width}px`} data-testid="artifact-panel" aria-label="Artifact">
  {#if !full}
    <!-- A focusable separator is a control (WAI-ARIA's window splitter), which Svelte's check doesn't know. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="edge" role="separator" aria-orientation="vertical" aria-label="Resize the panel" aria-valuenow={width} aria-valuemin={MIN}
      tabindex="0" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onkeydown={key} data-testid="artifact-panel-edge"></div>
  {/if}
  <ArtifactView {id} {version} layout="panel" bind:full {onVersion} {onClose} {onDeleted} />
</aside>

<style>
  .ka-panel { position: relative; flex: none; min-width: 0; height: 100%; border-left: 1px solid var(--line); background: var(--surface); }
  .ka-panel.full { flex: 1; border-left: 0; }
  @keyframes slide { from { opacity: 0; transform: translateX(16px); } }
  @media (prefers-reduced-motion: no-preference) { .ka-panel { animation: slide 180ms cubic-bezier(0.2, 0, 0, 1); } }
  .edge { position: absolute; top: 0; bottom: 0; left: -4px; z-index: 6; width: 8px; cursor: col-resize; touch-action: none; }
  .edge:hover, .edge:focus-visible, .dragging .edge { background: color-mix(in srgb, var(--accent) 35%, transparent); outline: none; }
  /* A frame under the pointer would take its moves: none while the edge is dragged. */
  .dragging :global(iframe) { pointer-events: none; }
</style>
