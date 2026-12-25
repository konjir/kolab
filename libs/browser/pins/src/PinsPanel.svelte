<!--
  The Pins panel (docs/plans/konnect-pins.md, "The Pins panel"): a conversation's pins, newest
  first, each a PinCard. On a desk it is the side panel beside the conversation, where the artifact
  viewer opens; on a phone (`sheet`), a sheet over the whole screen. Escape closes it, unless
  something over it (a dialog) takes the Escape first. Where the app gives `onReply`, each pin of a
  conversation the person can send in has Reply, which answers its message the app's way.
-->
<script lang="ts">
  import { itemsContext } from '@konjir/browser-items';
  import { useQueryClient } from '@tanstack/svelte-query';
  import type { PinnedMessage } from './api.ts';
  import { pinsUi } from './context.svelte.ts';
  import Glyph from './Glyph.svelte';
  import PinCard from './PinCard.svelte';
  import { pinsQuery } from './queries.svelte.ts';

  interface Props {
    /** The conversation: `#general`, or a member. */
    to: string;
    /** A phone's: a sheet over the screen, not a panel beside it. */
    sheet?: boolean;
    onClose: () => void;
    /** Goes to a pinned message. */
    onJump: (message: string) => void;
    /** Answers a pinned message, the app's way (its conversation's composer); none where the app has no way to. */
    onReply?: (message: PinnedMessage) => void;
  }
  let { to, sheet = false, onClose, onJump, onReply }: Props = $props();
  const ui = pinsUi();
  const items = itemsContext();
  const qc = useQueryClient();
  const list = pinsQuery(() => to);
  const pins = $derived(list.data?.pins ?? []);
  const can = $derived(!!list.data?.can_pin);
  const where = $derived(to.startsWith('#') ? to : `your conversation with ${ui.host.nameOf(to)}`);
  // What the pinned messages point at, read in one batch ahead of their chips.
  $effect(() => { items.prefetch(qc, pins.map((p) => p.message.message)); });

  let dialog = $state<HTMLDialogElement>();
  $effect(() => { if (sheet && dialog && !dialog.open) dialog.showModal(); });
  $effect(() => {
    if (sheet) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });
</script>

{#snippet body()}
  <header class="head">
    <Glyph name="pin" size={18} />
    <h2>Pins <span class="where">in {where}</span></h2>
    <button type="button" class="close" aria-label="Close pins" title="Close" onclick={onClose} data-testid="pins-close"><Glyph name="close" size={20} /></button>
  </header>
  <div class="list">
    {#if list.isError}
      <p class="state" role="alert">Couldn't read the pins: {list.error?.message}</p>
    {:else if list.isPending}
      <p class="state" role="status">Reading…</p>
    {:else if !pins.length}
      <div class="state empty" data-testid="pins-empty">
        <p class="big">Nothing is pinned here yet.</p>
        <p>{can ? 'Pin a message to keep it in view for everyone here: point at it and choose Pin, or press P with it focused.' : 'Whoever can send here can pin a message, to keep it in view.'}</p>
      </div>
    {:else}
      {#each pins as p (p.id)}<PinCard pin={p} {to} {can} {onJump} onReply={can ? onReply : undefined} />{/each}
    {/if}
  </div>
{/snippet}

{#if sheet}
  <dialog bind:this={dialog} class="kp-panel sheet" aria-label="Pins in {where}" data-testid="pins-panel" onclose={onClose}>{@render body()}</dialog>
{:else}
  <aside class="kp-panel" aria-label="Pins in {where}" data-testid="pins-panel">{@render body()}</aside>
{/if}

<style>
  .kp-panel { display: flex; flex-direction: column; box-sizing: border-box; min-height: 0; background: var(--surface); color: var(--ink); }
  aside.kp-panel { flex: none; width: 380px; max-width: 40vw; height: 100%; border-left: 1px solid var(--line); }
  .sheet { width: 100vw; max-width: 100vw; height: 100dvh; max-height: 100dvh; margin: 0; padding: 0 0 env(safe-area-inset-bottom, 0px); border: 0; }
  .sheet[open] { display: flex; }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .head { display: flex; align-items: center; gap: 8px; flex: none; min-height: 56px; box-sizing: border-box; padding: 0 8px 0 16px; border-bottom: 1px solid var(--line); }
  .sheet .head { padding-top: env(safe-area-inset-top, 0px); }
  .head > :global(.kp-glyph) { color: var(--accent); }
  h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-lg); font-weight: 700; }
  .where { font-weight: 400; color: var(--ink-muted); font-size: var(--fs-md); }
  .close { display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--tap); height: var(--tap); padding: 0; border: 0; border-radius: 50%; background: none; color: var(--ink-muted); cursor: pointer; }
  .close:hover { background: var(--accent-soft); color: var(--ink); }
  .list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .state { margin: 0; padding: 24px 16px; color: var(--ink-muted); font-size: var(--fs-sm); }
  .empty { display: flex; flex-direction: column; gap: 6px; text-align: center; padding: 40px 24px; }
  .empty p { margin: 0; }
  .empty .big { color: var(--ink); font-size: var(--fs-md); font-weight: 600; }
  @keyframes slide { from { opacity: 0; transform: translateX(16px); } }
  @keyframes rise { from { opacity: 0; transform: translateY(24px); } }
  @media (prefers-reduced-motion: no-preference) {
    aside.kp-panel { animation: slide 180ms cubic-bezier(0.2, 0, 0, 1); }
    .sheet[open] { animation: rise 180ms cubic-bezier(0.2, 0, 0, 1); }
  }
</style>
