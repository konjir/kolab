<!--
  A message's replies, over the screen it was on (replies.svelte.ts): a dialog, and a phone's sheet,
  with the message they answer and each reply under it (RepliesList). A reply with replies of its
  own shows those in its place, and Back returns. Going anywhere (a reply opened in its
  conversation, a reference) closes it.

  Reply, on the message, on each reply and on a card of a reply's context, answers it from here:
  the composer docked at the dialog's foot (ReplyDock), which says what became of it in a line of
  its own, a toast being under the dialog. An answer to the message shown comes in at the list's
  end; closing the dialog puts the reply away, its words kept for the conversation.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { Icon } from '@konjir/browser-ui';
  import type { Msg } from '@konjir/konnect-client';
  import { keys } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { activityStore } from './activity-store.svelte.ts';
  import { goingTo } from './go-to-message.ts';
  import { meQuery, membersQuery } from './queries.svelte.ts';
  import { replies } from './replies.svelte.ts';
  import RepliesList from './RepliesList.svelte';
  import type { ReplyTo } from './reply-dock.svelte.ts';
  import ReplyDock from './ReplyDock.svelte';
  import { session } from './session.svelte.ts';

  let { team }: { team: string } = $props();
  const qc = useQueryClient();
  let dialog = $state<HTMLDialogElement>();
  let title = $state<HTMLElement>();
  const of = $derived(replies.of);

  // Answering from here: the dock at the dialog's foot, its words the person's Activity store's.
  const members = membersQuery(() => team);
  const me = meQuery(() => team);
  const store = $derived(activityStore(session.me?.actor ?? session.cache.person ?? '', team, () => session.api(team)));
  const reply = $derived(store.replyAt('replies'));
  let dock = $state<ReturnType<typeof ReplyDock>>();
  /** `row`: where it is answered from: the message shown (`asked`), a reply's own line (`line:<id>`), or a card of a reply's context (its row of the grid's). */
  async function answer(row: string, m: Msg) {
    if (!of) return;
    reply.open({ row, conversation: of.conversation, m });
    await tick();
    dock?.focus();
  }
  // Shown no longer, nothing is being answered here: what was written stays its conversation's. So
  // too for the reply left behind when the team, or the person, is another (its store is kept).
  $effect(() => { const r = reply; if (!of) untrack(() => r.close()); });
  $effect(() => { const r = reply; return () => r.close(); });
  /** Back from the dock to what it answers: its card in a context open here, else its own Reply. */
  function backTo(to: ReplyTo) {
    (dialog?.querySelector<HTMLElement>(`[data-row="${CSS.escape(to.row)}"][data-card="${CSS.escape(to.m.id)}"]`)
      ?? dialog?.querySelector<HTMLElement>(`[data-answers="${CSS.escape(to.m.id)}"]`) ?? title)?.focus();
  }
  // Sent: its conversation's contexts read on to it, and the replies to what it answers read again;
  // one to the message shown is scrolled to. The focus, which went with the composer, goes back to
  // what was answered, unless the person moved it since.
  async function replied(to: ReplyTo, sent: Msg) {
    void store.sent(to.conversation, sent);
    await tick();
    if (dialog?.open && (!document.activeElement || document.activeElement === document.body || document.activeElement === dialog)) backTo(to);
    await qc.invalidateQueries({ queryKey: keys.replies(team, to.m.id) });
    await tick();
    if (replies.of?.m.id === to.m.id) dialog?.querySelector(`[data-testid="reply-line"][data-id="${CSS.escape(sent.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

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

<dialog bind:this={dialog} class="replies" class:answering={!!reply.to} aria-labelledby="replies-title" data-testid="replies" onclose={() => { if (!dialog?.open) replies.close(); }} {onclick}>
  {#if of}
    <div class="inner">
      <header>
        {#if replies.deeper}<button type="button" class="tool" onclick={() => replies.back()} aria-label="Back" title="Back" data-testid="replies-back"><Icon name="back" size={18} /></button>{/if}
        <h2 id="replies-title" tabindex="-1" bind:this={title}>Replies</h2>
        <button type="button" class="tool" onclick={() => replies.close()} aria-label="Close" title="Close" data-testid="replies-close"><Icon name="close" size={18} /></button>
      </header>
      {#key of.m.id}<RepliesList {team} {of} answering={reply.to} onAnswer={(row, m) => void answer(row, m)} />{/key}
      <ReplyDock bind:this={dock} {team} {reply} members={members.data?.members} me={me.data?.actor ?? session.me?.actor} notice="line" onSent={(to, sent) => void replied(to, sent)} onBack={backTo} />
    </div>
  {/if}
</dialog>

<style>
  .replies { box-sizing: border-box; width: min(720px, calc(100vw - 24px)); max-height: min(760px, calc(100dvh - 48px)); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); overflow: hidden; }
  .replies::backdrop { background: rgba(10, 9, 6, 0.55); }
  .inner { display: flex; flex-direction: column; max-height: inherit; min-height: inherit; }
  /* While a reply is written, tall enough for what the composer offers over itself (names, the # picker), which the dialog's edge would cut. */
  .replies.answering { min-height: min(560px, calc(100dvh - 48px)); }
  header { flex: none; display: flex; align-items: center; gap: 6px; min-height: var(--tap); padding: 8px 10px 8px 18px; border-bottom: 1px solid var(--line); }
  h2 { flex: 1; min-width: 0; outline: none; font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; }
  .tool { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); padding: 0; border: 0; border-radius: var(--r-md); background: none; color: var(--ink-muted); cursor: pointer; }
  .tool:first-child { margin-left: -12px; }
  .tool:hover { background: var(--accent-soft); color: var(--ink); }
  .tool:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  @media (max-width: 599px) {
    .replies { width: 100vw; max-width: 100vw; max-height: 88dvh; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
    .replies.answering { min-height: min(560px, 88dvh); }
    /* Inside the padding that clears the home indicator, so the dock at its foot is whole. */
    .inner { max-height: calc(88dvh - env(safe-area-inset-bottom, 0px)); min-height: 0; }
    .replies.answering .inner { min-height: calc(min(560px, 88dvh) - env(safe-area-inset-bottom, 0px)); }
  }
</style>
