<!--
  The toast toast.svelte.ts shows: at the foot of the screen, above a phone's tab bar (on a desk,
  at the sidebar's foot), one line and its action. A status region, so a screen reader says it; its action is a button, and the toast
  stays while it is pointed at or focused.
-->
<script lang="ts">
  import { toast } from './toast.svelte.ts';
  let busy = $state(false);
  let problem = $state<string>();
  async function act() {
    const a = toast.current?.action;
    if (!a) return;
    busy = true; problem = undefined;
    try { await a.run(); toast.dismiss(); } catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = false; }
  }
</script>

<div class="toasts" role="status" aria-live="polite">
  {#if toast.current}
    {@const t = toast.current}
    <div class="toast" data-testid={t.testid ?? 'toast'}>
      <span class="text">{problem ?? t.text}</span>
      {#if t.action}<button type="button" class="act" disabled={busy} onclick={act} data-testid="toast-action">{t.action.label}</button>{/if}
      <button type="button" class="close" aria-label="Dismiss" onclick={() => toast.dismiss()}>×</button>
    </div>
  {/if}
</div>

<style>
  .toasts { position: fixed; left: 0; right: 0; bottom: calc(76px + env(safe-area-inset-bottom, 0px)); z-index: 50; display: flex; justify-content: center; padding: 0 12px; pointer-events: none; }
  .toast { pointer-events: auto; display: flex; align-items: center; gap: 6px; max-width: min(520px, 100%); box-sizing: border-box; padding: 6px 6px 6px 16px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--ink); color: var(--surface); box-shadow: 0 10px 30px rgb(0 0 0 / 0.3); font-size: var(--fs-sm); font-weight: 500; }
  .text { flex: 1; min-width: 0; }
  .act { min-height: var(--tap); padding: 0 12px; border: 0; border-radius: var(--r-md); background: none; color: var(--surface); font: inherit; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
  .act:hover:not(:disabled) { background: color-mix(in srgb, var(--surface) 14%, transparent); }
  .act:disabled { opacity: 0.6; }
  .close { width: var(--tap); height: var(--tap); border: 0; border-radius: 50%; background: none; color: var(--surface); font-size: var(--fs-lg); line-height: 1; cursor: pointer; opacity: 0.75; }
  .close:hover { opacity: 1; }
  /* On a desk, at the sidebar's foot, above its tabs: clear of the composer, where the eye just was on Home. */
  @media (min-width: 1000px) { .toasts { left: 10px; right: auto; bottom: 72px; width: 280px; padding: 0; justify-content: flex-start; } .toast { width: 100%; } }
  @media (prefers-reduced-motion: no-preference) { .toast { animation: k-rise 160ms var(--ease); } }
</style>
