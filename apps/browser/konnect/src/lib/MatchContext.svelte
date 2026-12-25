<!--
  The conversation around a message of a list, under it (match-context.svelte.ts): one row of
  Activity's grid, the message marked; or why it can't be shown. The keyboard on its cards: ← and →
  the card before and after, Home and End its ends, Escape back to the message, Enter the
  conversation at that card (one of the person's agents' opens for its owner to read), R answers it
  (`onReply`: the list's dock). Tab moves on.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import type { Msg } from '@konjir/konnect-client';
  import type { Member } from '@konjir/types';
  import type { GridRow } from './activity-grid.ts';
  import type { ActivityStore } from './activity-store.svelte.ts';
  import ActivityRowView, { type RowApi } from './ActivityRow.svelte';
  import { goingTo } from './go-to-message.ts';
  import { contextId, type ContextState } from './match-context.svelte.ts';
  import { conversationHref } from './routes.ts';

  interface Props {
    team: string;
    row: GridRow;
    state: ContextState;
    store: ActivityStore;
    members: readonly Member[] | undefined;
    /** The row of the list another card of it has, if any, and the way there. */
    rowOf?: (message: string) => string | undefined;
    onToRow?: (row: string) => void;
    onReplies: (row: GridRow, m: Msg) => void;
    /** Answers a card's message, from the list's dock. */
    onReply?: (row: GridRow, m: Msg) => void;
    /** The id of the message being answered from this row. */
    answering?: string;
  }
  let { team, row, state: how, store, members, rowOf = () => undefined, onToRow = () => undefined, onReplies, onReply, answering }: Props = $props();

  let api: RowApi | undefined;
  let stop = $state<string>();
  function onkeydown(e: KeyboardEvent) {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-card]');
    if (!card || card !== e.target || !api) return;
    const ids = api.ids();
    const at = ids.indexOf(card.dataset.card!);
    const cardTo = (j: number) => { const id = ids[Math.max(0, Math.min(ids.length - 1, j))]; if (id && id !== ids[at]) { stop = id; void api!.focus(id); } };
    switch (e.key) {
      case 'ArrowLeft': cardTo(at + 1); break;
      case 'ArrowRight': cardTo(at - 1); break;
      case 'Home': cardTo(ids.length - 1); break;
      case 'End': cardTo(0); break;
      case 'Escape':
        stop = row.anchor;
        void api.back(true);
        // On the message already, Escape is what the list is in's: a dialog closes.
        if (card.dataset.card === row.anchor) return;
        break;
      case 'Enter': {
        const c = row.conversation;
        const href = conversationHref(team, c.kind, c.kind === 'channel' ? c.name : c.with, { message: card.dataset.card!, ...(c.kind === 'dm' && c.as ? { as: c.as } : {}) });
        goingTo(href);
        void goto(href);
        break;
      }
      case 'r': case 'R': if (e.metaKey || e.ctrlKey || e.altKey || !onReply) return; api.reply(card.dataset.card!); break;
      default: return;
    }
    e.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="ctx" id={contextId(row)} data-testid="context-row-{row.anchor}" data-state={how} {onkeydown}>
  {#if how === 'gone'}
    <p class="k-hint ctx-note" data-testid="context-gone">This conversation can't be read any more, or the message is no longer in it.</p>
  {:else if how === 'failed'}
    <p class="k-problem ctx-note" role="alert">Couldn't read the conversation around this. Hide it and show it again to try once more.</p>
  {:else}
    {#if how === 'reading'}<p class="k-hint ctx-note reading" role="status">Reading…</p>{/if}
    <ActivityRowView {team} {row} {store} {members} me={undefined} tabStop={stop ?? row.anchor} {rowOf} {onToRow} {onReplies} {onReply} {answering}
      onCardFocus={(_, card) => { stop = card; }} register={(_, a) => { api = a; }} />
  {/if}
</div>

<style>
  .ctx { border-top: 1px solid var(--line); }
  .ctx-note { margin: 0; padding: 10px 16px 0; font-size: var(--fs-sm); }
  .ctx :global(.arow) { border-bottom: 0; }
</style>
