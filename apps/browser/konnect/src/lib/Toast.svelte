<!--
  The toast toast.svelte.ts shows: at the foot of the screen, above a phone's tab bar, and a composer
  docked over it (`--toast-lift`, ActivityReply's) (on a desk, at the sidebar's foot), one line and its action. A status region, so a screen reader says it; its action is a button, and the toast
  stays while it is pointed at or focused.
-->
<script lang="ts">
  import { toast } from './toast.svelte.ts';
  let busy = $state(false);
  /** Why the toast's action failed, for that toast alone: the next one says its own words. */
  let problem = $state<{ id: number; text: string }>();
  async function act() {
    const t = toast.current;
    const a = t?.action;
    if (!t || !a) return;
    busy = true; problem = undefined;
    // Done, it goes, unless the action showed a toast of its own ("Restored #x"), which stays.
    try { await a.run(); toast.dismiss(t.id); } catch (e) { problem = { id: t.id, text: e instanceof Error ? e.message : String(e) }; } finally { busy = false; }
  }
  // Held while pointed at or focused, as the header says.
  let pointed = false;
  let focused = false;
  const sync = () => { if (pointed || focused) toast.hold(); else toast.release(); };
  /** Watches the toast for the pointer and focus. */
  const holding = (el: HTMLElement) => {
    const on: [string, (e: Event) => void][] = [
      ['pointerenter', () => { pointed = true; sync(); }],
      ['pointerleave', () => { pointed = false; sync(); }],
      ['focusin', () => { focused = true; sync(); }],
      ['focusout', (e) => { focused = el.contains((e as FocusEvent).relatedTarget as Node | null); sync(); }],
    ];
    for (const [name, f] of on) el.addEventListener(name, f);
    return () => { for (const [name, f] of on) el.removeEventListener(name, f); };
  };
  // A toast gone takes its pointer and focus with it, though no leave or blur is told for it.
  $effect(() => { void toast.current?.id; pointed = false; focused = false; });
</script>

<div class="toasts" role="status" aria-live="polite">
  {#if toast.current}
    {@const t = toast.current}
    <div class="toast" data-testid={t.testid ?? 'toast'} {@attach holding}>
      <span class="text">{problem?.id === t.id ? problem.text : t.text}</span>
      {#if t.action}<button type="button" class="act" disabled={busy} onclick={act} data-testid="toast-action">{t.action.label}</button>{/if}
      <button type="button" class="close" aria-label="Dismiss" onclick={() => toast.dismiss()}>×</button>
    </div>
  {/if}
</div>

<style>
  .toasts { position: fixed; left: 0; right: 0; bottom: calc(76px + var(--toast-lift, 0px) + env(safe-area-inset-bottom, 0px)); z-index: 50; display: flex; justify-content: center; padding: 0 12px; pointer-events: none; }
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
