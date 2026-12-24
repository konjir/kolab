<!-- konnect's question before something that can't simply be taken back (ask.svelte.ts): a title, what it does, the action and Cancel, which has the focus, so Enter alone never confirms. -->
<script lang="ts">
  import { asking } from './ask.svelte.ts';

  let dialog = $state<HTMLDialogElement>();
  const q = $derived(asking.current);
  $effect(() => {
    if (!dialog) return;
    if (q && !dialog.open) dialog.showModal();
    if (!q && dialog.open) dialog.close();
  });
  // Closed by the browser (Escape) is no. The event comes a moment after the close: by then another
  // question may be showing, which it doesn't answer.
  const closed = () => { if (!dialog?.open) q?.answer(false); };
</script>

<dialog bind:this={dialog} class="ask" data-testid="ask" aria-labelledby="ask-title" onclose={closed}>
  {#if q}
    <h2 id="ask-title">{q.title}</h2>
    <p>{q.message}</p>
    <div class="buttons">
      <button type="button" class="kb fill" class:destructive={q.destructive} data-testid="ask-yes" onclick={() => q.answer(true)}>{q.yes}</button>
      <!-- svelte-ignore a11y_autofocus (where a dialog's focus starts, rather than on the action) -->
      <button type="button" class="kb line" autofocus data-testid="ask-cancel" onclick={() => q.answer(false)}>Cancel</button>
    </div>
  {/if}
</dialog>

<style>
  .ask { box-sizing: border-box; width: min(420px, calc(100vw - 32px)); padding: 20px; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .ask::backdrop { background: rgba(10, 9, 6, 0.55); }
  h2 { font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; }
  p { margin: 10px 0 18px; color: var(--ink-muted); }
  .buttons { display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap; }
  .destructive { --kb-fill: var(--boundary); --kb-line: var(--boundary); }
</style>
