<!--
  One pin in the Pins panel (docs/plans/konnect-pins.md, "The Pins panel"): its label, the message
  as the conversation draws it (its sender, time, words, references and files), cut to about six
  lines with Show more, who pinned it and when, and when it ends; then Go to message, and, for
  whoever can send here, Edit label, Change end date and Unpin.
-->
<script lang="ts">
  import { Avatar } from '@konjir/browser-ui';
  import { ItemRef, RefText, agoShort, itemsContext } from '@konjir/browser-items';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { DELETED_ACCOUNT, isDeletedActor } from '@konjir/types';
  import type { Pin } from './api.ts';
  import { pinsUi } from './context.svelte.ts';
  import Glyph from './Glyph.svelte';
  import { changed } from './queries.svelte.ts';
  import { untilShort } from './words.ts';

  interface Props { pin: Pin; to: string; can: boolean; onJump: (message: string) => void }
  let { pin, to, can, onJump }: Props = $props();
  const ui = pinsUi();
  const items = itemsContext();
  const qc = useQueryClient();
  const m = $derived(pin.message);
  const sender = $derived(ui.host.memberOf(m.from));
  const agent = $derived(sender?.kind === 'agent');
  const gone = $derived(!!m.from_deleted || isDeletedActor(m.from));
  const name = $derived(gone ? DELETED_ACCOUNT : ui.host.nameOf(m.from));
  const parts = $derived(items.message(m.message, { messageId: m.id, ownPending: [] }));
  const blocks = $derived(items.references.layout(parts.words));
  const Markdown = $derived(ui.host.markdown);
  const when = $derived(new Date(m.sent_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));

  // Cut to about six lines: Show more, while it's longer than that. The clip keeps its height, so
  // what is watched is the wrapper inside it, which grows with what loads late (an image, a
  // reference's card) as well as with the words.
  let clip = $state<HTMLElement>();
  let inner = $state<HTMLElement>();
  let long = $state(false);
  let more = $state(false);
  $effect(() => {
    const el = clip;
    const content = inner;
    if (!el || !content) return;
    const fit = () => { long = content.offsetHeight > el.clientHeight + 2; };
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    watch.observe(content);
    fit();
    return () => watch.disconnect();
  });

  let editAt = $state<HTMLElement>();
  let busy = $state(false);
  async function unpin() {
    busy = true; ui.problem = undefined;
    try { await ui.host.api.unpin(pin.message_id); void changed(qc, ui.host.team); }
    catch (e) { ui.problem = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }
</script>

<article class="kp-card" data-testid="pin" data-message={pin.message_id}>
  {#if pin.label}<h3 class="label"><Glyph name="pin" size={14} />{pin.label}</h3>{/if}
  <header>
    <Avatar name={gone ? '?' : agent ? (sender?.owner ?? m.from) : m.from} {agent} size={24} />
    <span class="from">{name}</span>
    <time datetime={m.sent_at}>{when}</time>
  </header>
  <div class="clip" class:open={more} bind:this={clip}><div class="grows" bind:this={inner}>
    {#each blocks as b, bi (bi)}
      {#if b.type === 'card'}<div class="ref-card"><ItemRef ref={b.ref} card /></div>
      {:else if agent && Markdown}<Markdown source={b.text} refs={items.references} />
      {:else}<p class="body"><RefText text={b.text} /></p>{/if}
    {/each}
    {#each parts.attachments as a, ai (ai)}
      {@const Attached = a.view.attachments!.component}
      <Attached refs={a.refs} messageId={m.id} ownPending={[]} />
    {/each}
  </div></div>
  {#if long || more}
    <button type="button" class="show" onclick={() => { more = !more; }} aria-expanded={more}>{more ? 'Show less' : 'Show more'}</button>
  {/if}
  <p class="meta">
    <span>Pinned by {ui.host.nameOf(pin.pinned_by)} · {agoShort(pin.pinned_at, ui.now)}</span>{#if pin.until}<span class="until" data-testid="pin-ends"><Glyph name="clock" size={12} />until {untilShort(pin.until, ui.now)}</span>{/if}
  </p>
  <div class="actions">
    <button type="button" class="act" onclick={() => onJump(pin.message_id)} data-testid="pin-jump"><Glyph name="jump" size={16} />Go to message</button>
    {#if can}
      <button type="button" class="act" bind:this={editAt} onclick={() => ui.edit({ to, message: pin.message_id, pin, anchor: editAt })} data-testid="pin-edit"><Glyph name="edit" size={16} />Edit label</button>
      <button type="button" class="act" onclick={() => ui.edit({ to, message: pin.message_id, pin, anchor: editAt, focus: 'until' })} data-testid="pin-until"><Glyph name="clock" size={16} />Change end date</button>
      <button type="button" class="act" disabled={busy} onclick={unpin} data-testid="pin-unpin"><Glyph name="unpin" size={16} />Unpin</button>
    {/if}
  </div>
</article>

<style>
  .kp-card { display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; border-bottom: 1px solid var(--line); }
  .label { display: flex; align-items: center; gap: 6px; margin: 0; font-size: var(--fs-md); font-weight: 700; color: var(--ink); overflow-wrap: anywhere; }
  .label :global(.kp-glyph) { color: var(--accent); }
  header { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .from { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); font-weight: 700; }
  time { flex: none; font-size: var(--fs-xs); color: var(--ink-muted); }
  /* About six lines of a message, at its own size and leading. */
  .clip { max-height: calc(6 * 1.45 * var(--fs-md, 15px)); overflow: hidden; font-size: var(--fs-md); line-height: 1.45; }
  .clip.open { max-height: none; }
  .grows { display: flow-root; }
  .clip :global(.md) { font-size: var(--fs-md); line-height: 1.45; }
  .body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .ref-card { display: flex; flex-direction: column; align-items: flex-start; }
  .ref-card + .body, .ref-card + :global(.md) { margin-top: 6px; }
  .show { align-self: flex-start; min-height: 28px; padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: var(--fs-sm); font-weight: 600; cursor: pointer; }
  .show:hover { text-decoration: underline; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; margin: 0; font-size: var(--fs-xs); color: var(--ink-muted); }
  .until { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
  /* Two to a row, so the four line up however wide the panel is. */
  .actions { display: grid; grid-template-columns: repeat(2, max-content); gap: 0 12px; margin: 2px -8px 0; }
  .act { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 8px; border: 0; border-radius: var(--r-sm); background: none; color: var(--ink-muted); font: inherit; font-size: var(--fs-sm); cursor: pointer; }
  .act:hover:not(:disabled) { background: var(--accent-soft); color: var(--ink); }
  .act:disabled { opacity: 0.5; cursor: default; }
  @media (hover: none) { .act { min-height: var(--tap); } }
</style>
