<!--
  Delete channel… (docs/plans/konnect-channel-and-chat-removal.md, "Confirmation in the app"),
  from a channel's details: what will go, counted by konnect (konjir_delete_channel without
  confirm), and Delete once the channel's name is typed. A channel kept for the week says until
  when an owner can restore it; one its maker deletes with nobody else's words in it goes at once,
  and says so. Deleted, the team's home opens, with a toast whose Undo restores it (an owner's
  delete; Deleted channels does the same all week).
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { keys, onTeamUpdate } from '@konjir/konnect-client/query';
  import type { ChannelDeletion } from '@konjir/types';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { deletionCounts, shortDay } from './channel-name.ts';
  import { conversationHref, teamHome } from './routes.ts';
  import { session } from './session.svelte.ts';
  import { toast } from './toast.svelte.ts';

  interface Props { team: string; channel: string; open: boolean }
  let { team, channel, open = $bindable() }: Props = $props();
  const qc = useQueryClient();
  let dialog = $state<HTMLDialogElement>();
  let preview = $state<ChannelDeletion>();
  let typed = $state('');
  let busy = $state(false);
  let problem = $state<string>();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      typed = ''; preview = undefined; problem = undefined;
      dialog.showModal();
      void (async () => {
        try { preview = await (await session.api(team)).deleteChannel(channel); } catch (e) { problem = e instanceof Error ? e.message : String(e); }
      })();
    }
    if (!open && dialog.open) dialog.close();
  });
  const what = $derived(preview ? deletionCounts(preview.messages, preview.holds) : '');
  const ready = $derived(!!preview && typed.trim().replace(/^#/, '') === channel && !busy);

  async function restore() {
    await (await session.api(team)).restoreChannel(channel);
    onTeamUpdate(qc, team)();
    toast.show(`Restored #${channel}.`, { testid: 'toast-restored' });
  }
  async function remove(e: SubmitEvent) {
    e.preventDefault();
    if (!ready) return;
    busy = true; problem = undefined;
    try {
      const done = await (await session.api(team)).deleteChannel(channel, channel);
      open = false;
      qc.removeQueries({ queryKey: keys.conversation(team, 'channel', channel) });
      onTeamUpdate(qc, team)();
      await goto(teamHome(team));
      if (done.at_once) toast.show(`Deleted #${channel}, for good.`, { testid: 'toast-deleted' });
      else toast.show(`Deleted #${channel}.`, { testid: 'toast-deleted', ms: 12_000, action: { label: 'Undo', run: async () => { await restore(); await goto(conversationHref(team, 'channel', channel)); } } });
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="delete-channel-title" data-testid="delete-channel-dialog" onclose={() => { open = false; }} onclick={(e) => { if (e.target === dialog) open = false; }}>
  <form class="inner" onsubmit={remove}>
    <h2 id="delete-channel-title">Delete #{channel}?</h2>
    {#if preview}
      <p class="what" data-testid="delete-channel-counts">
        {what} will be deleted for everyone.
        {#if preview.at_once}Nobody else has written in it, so it goes at once and can't be restored.{:else}A team owner can restore it until {shortDay(preview.restorable_until!)}.{/if}
      </p>
      <label class="type">
        <span>Type <strong>{channel}</strong> to delete it</span>
        <input class="k-input" bind:value={typed} aria-label="The channel's name, to delete it" data-testid="delete-channel-name" autocomplete="off" autocapitalize="off" spellcheck="false" />
      </label>
    {:else if !problem}
      <p class="what">Counting what's in it…</p>
    {/if}
    {#if problem}<p class="k-problem" role="alert" data-testid="delete-channel-problem">{problem}</p>{/if}
    <div class="actions">
      <button type="button" class="kb line small" onclick={() => { open = false; }}>Cancel</button>
      <button type="submit" class="kb small danger" disabled={!ready} data-testid="delete-channel-confirm">{busy ? 'Deleting…' : 'Delete channel'}</button>
    </div>
  </form>
</dialog>

<style>
  .sheet { box-sizing: border-box; width: min(440px, calc(100vw - 24px)); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .inner { display: flex; flex-direction: column; gap: 14px; padding: 18px; }
  h2 { font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .what { margin: 0; color: var(--ink); }
  .type { display: flex; flex-direction: column; gap: 6px; font-size: var(--fs-sm); color: var(--ink-muted); }
  .type strong { color: var(--ink); font-family: var(--font-mono); }
  .type .k-input { font-family: var(--font-mono); }
  .actions { display: flex; justify-content: flex-end; gap: 8px; }
  .kb.danger { --kb-fill: var(--boundary); --kb-line: var(--boundary); color: var(--on-accent); }
  .kb.danger:disabled { --kb-fill: var(--surface-sunken); --kb-line: var(--line-strong); color: var(--ink-muted); opacity: 1; }
  @media (max-width: 520px) {
    .sheet { width: 100vw; max-width: 100vw; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
  }
</style>
