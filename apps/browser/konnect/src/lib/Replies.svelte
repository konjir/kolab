<!--
  A message's replies, over the screen it was on (replies.svelte.ts): a dialog, and a phone's sheet,
  with the message they answer and each reply under it (RepliesList). A reply with replies of its
  own shows those in its place, and Back returns. Going anywhere (a reply opened in its
  conversation, a reference) closes it.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { Icon } from '@konjir/browser-ui';
  import { goingTo } from './go-to-message.ts';
  import { replies } from './replies.svelte.ts';
  import RepliesList from './RepliesList.svelte';

  let { team }: { team: string } = $props();
  let dialog = $state<HTMLDialogElement>();
  let title = $state<HTMLElement>();
  const of = $derived(replies.of);

  $effect(() => {
    if (!dialog) return;
    if (!of) { if (dialog.open) dialog.close(); return; }
    if (!dialog.open) dialog.showModal();
    // A level down or back, what had the focus is gone: from the top again.
    void tick().then(() => title?.focus());
  });
  $effect(() => { void page.url.href; untrack(() => replies.close()); });
  $effect(() => () => replies.close());
  function onclick(e: MouseEvent) {
    if (e.target === dialog) return replies.close();
    // A link followed in this window, to a message perhaps (Open, a quote): the conversation under this may be at it already.
    const a = (e.target as Element).closest('a[href]');
    if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) goingTo(a.getAttribute('href')!);
  }
</script>

<dialog bind:this={dialog} class="replies" aria-labelledby="replies-title" data-testid="replies" onclose={() => { if (!dialog?.open) replies.close(); }} {onclick}>
  {#if of}
    <div class="inner">
      <header>
        {#if replies.deeper}<button type="button" class="tool" onclick={() => replies.back()} aria-label="Back" title="Back" data-testid="replies-back"><Icon name="back" size={18} /></button>{/if}
        <h2 id="replies-title" tabindex="-1" bind:this={title}>Replies</h2>
        <button type="button" class="tool" onclick={() => replies.close()} aria-label="Close" title="Close" data-testid="replies-close"><Icon name="close" size={18} /></button>
      </header>
      {#key of.m.id}<RepliesList {team} {of} />{/key}
    </div>
  {/if}
</dialog>

<style>
  .replies { box-sizing: border-box; width: min(720px, calc(100vw - 24px)); max-height: min(760px, calc(100dvh - 48px)); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); overflow: hidden; }
  .replies::backdrop { background: rgba(10, 9, 6, 0.55); }
  .inner { display: flex; flex-direction: column; max-height: inherit; }
  header { flex: none; display: flex; align-items: center; gap: 6px; min-height: var(--tap); padding: 8px 10px 8px 18px; border-bottom: 1px solid var(--line); }
  h2 { flex: 1; min-width: 0; outline: none; font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; }
  .tool { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); padding: 0; border: 0; border-radius: var(--r-md); background: none; color: var(--ink-muted); cursor: pointer; }
  .tool:first-child { margin-left: -12px; }
  .tool:hover { background: var(--accent-soft); color: var(--ink); }
  .tool:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  @media (max-width: 599px) {
    .replies { width: 100vw; max-width: 100vw; max-height: 88dvh; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
  }
</style>
