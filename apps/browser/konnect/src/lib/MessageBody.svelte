<!--
  A message's words and what it carries, as a conversation shows it (MessageList) and an Activity
  card does (MessageCard): each reference on a line of its own a card, every other a chip inside its
  sentence; an agent's words as Markdown, a person's as they wrote them; then its attachments.
  Read from the registry of references (@konjir/browser-items) the page provides. The measure of a
  line is `--msg-measure` (80ch unless the place it is in says otherwise).
-->
<script lang="ts">
  import { ItemRef, RefText, itemsContext } from '@konjir/browser-items';
  import Markdown from './Markdown.svelte';
  import type { ShownMsg } from './thread.ts';

  interface Props {
    m: ShownMsg;
    /** Whether an agent sent it: its words are Markdown. */
    agent: boolean;
    /** Saves a code block of an agent's message as an artifact. */
    onSaveCode?: (code: string, language: string) => void;
  }
  let { m, agent, onSaveCode }: Props = $props();
  const items = itemsContext();
  const parts = $derived(items.message(m.message, { messageId: m.id, ownPending: m.pending ? (m.uploads ?? []) : [] }));
  const blocks = $derived(items.references.layout(parts.words));
</script>

<div class="mb">
{#each blocks as b, bi (bi)}
  {#if b.type === 'card'}<div class="ref-card"><ItemRef ref={b.ref} card /></div>
  {:else if agent}<Markdown source={b.text} refs={items.references} {onSaveCode} />
  {:else}<p class="body"><RefText text={b.text} /></p>{/if}
{/each}
{#each parts.attachments as a, ai (ai)}
  {@const Attached = a.view.attachments!.component}
  <Attached refs={a.refs} messageId={m.id} ownPending={m.pending ? (m.uploads ?? []) : []} />
{/each}
</div>

<style>
  .mb { display: contents; }
  .body { margin: 0; max-width: var(--msg-measure, 80ch); white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--fs-md); line-height: 1.45; }
  .ref-card + :global(.md), .ref-card + .body { margin-top: 6px; }
  .ref-card { display: flex; flex-direction: column; align-items: flex-start; max-width: min(460px, 100%); }
  .mb :global(.md) { max-width: var(--msg-measure, 80ch); font-size: var(--fs-md); line-height: 1.45; }
</style>
