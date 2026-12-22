<!--
  Clear conversation… (docs/plans/konnect-channel-and-chat-removal.md, "Deleting a conversation
  with an agent"), from a DM's header menu or its row in Chats: a short confirmation, with nothing
  to type, since nothing is lost. The conversation then starts empty for the person; the messages
  stay for the agent (and its owner), and Show earlier messages brings them back. With the person's
  own agent, "Also start it fresh", ticked, clears it for the agent too (konjir_clear_conversation
  agent_too).
-->
<script lang="ts">
  import { onTeamUpdate } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { session } from './session.svelte.ts';
  import { toast } from './toast.svelte.ts';

  interface Props {
    team: string;
    /** The agent's actor id. */
    with: string;
    /** How the agent is shown: `@ann/kj`, say. */
    label: string;
    /** Whether the agent is the person's own, so it may be started fresh too. */
    own: boolean;
    open: boolean;
    oncleared?: () => void;
  }
  let { team, with: other, label, own, open = $bindable(), oncleared }: Props = $props();
  const qc = useQueryClient();
  let dialog = $state<HTMLDialogElement>();
  let agentToo = $state(true);
  let busy = $state(false);
  let problem = $state<string>();

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) { agentToo = true; problem = undefined; dialog.showModal(); }
    if (!open && dialog.open) dialog.close();
  });
  async function clear(e: SubmitEvent) {
    e.preventDefault();
    busy = true; problem = undefined;
    try {
      await (await session.api(team)).clearConversation(other, own && agentToo);
      open = false;
      onTeamUpdate(qc, team)();
      oncleared?.();
      toast.show(`Cleared your conversation with ${label}.`, { testid: 'toast-cleared' });
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="clear-title" data-testid="clear-conversation-dialog" onclose={() => { open = false; }} onclick={(e) => { if (e.target === dialog) open = false; }}>
  <form class="inner" onsubmit={clear}>
    <h2 id="clear-title">Clear your conversation with {label}?</h2>
    <p class="what">It starts empty for you. Nothing is deleted: {own ? 'the messages stay in konnect' : `${label} and its owner keep every message`}, and Show earlier messages brings them back.</p>
    {#if own}
      <label class="fresh">
        <input type="checkbox" class="k-switch" bind:checked={agentToo} data-testid="clear-agent-too" />
        <span><strong>Also start {label} fresh</strong><br /><span class="sub">Its next turn starts without this conversation in front of it.</span></span>
      </label>
    {/if}
    {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
    <div class="actions">
      <button type="submit" class="kb fill small" disabled={busy} data-testid="clear-conversation-confirm">{busy ? 'Clearing…' : 'Clear'}</button>
      <!-- autofocus is read as the button is made: made again when `own` changes. -->
      {#key own}
        <!-- svelte-ignore a11y_autofocus (where a dialog's focus starts, rather than on the action) -->
        <button type="button" class="kb line small" autofocus={!own} onclick={() => { open = false; }}>Cancel</button>
      {/key}
    </div>
  </form>
</dialog>

<style>
  .sheet { box-sizing: border-box; width: min(440px, calc(100vw - 24px)); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .inner { display: flex; flex-direction: column; gap: 14px; padding: 18px; }
  h2 { font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .what { margin: 0; color: var(--ink); }
  .fresh { display: flex; align-items: flex-start; gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); cursor: pointer; }
  .fresh .sub { font-size: var(--fs-sm); color: var(--ink-muted); }
  .actions { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 520px) {
    .sheet { width: 100vw; max-width: 100vw; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
  }
</style>
