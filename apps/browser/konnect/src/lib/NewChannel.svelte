<!--
  New channel (docs/plans/konnect-channel-and-chat-removal.md, "Adding a channel"), opened by the +
  on Home's Channels tab: a popover by the + on a desk, a sheet on a phone. One field, made valid
  as it is typed (channelFieldOf), `#name` shown as it will be, and whether it is free asked of
  konnect as the typing pauses (konjir_check_channel_name): a channel of that name is offered to
  open, a deleted one says until when its name is kept. Create makes it, follows it, and opens it.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import type { ChannelNameCheck } from '@konjir/types';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { CHANNEL_NAME, channelFieldOf, channelNameOf, shortDay } from './channel-name.ts';
  import { desk } from './desk.svelte.ts';
  import { conversationHref } from './routes.ts';
  import { session } from './session.svelte.ts';

  interface Props { team: string; open: boolean; anchor?: HTMLElement }
  let { team, open = $bindable(), anchor }: Props = $props();
  const qc = useQueryClient();
  let dialog = $state<HTMLDialogElement>();
  let field = $state<HTMLInputElement>();
  let typed = $state('');
  let check = $state<ChannelNameCheck>();
  let busy = $state(false);
  let problem = $state<string>();
  let place = $state<{ top: number; left: number }>();

  const name = $derived(channelNameOf(typed));
  const valid = $derived(CHANNEL_NAME.test(name));
  const known = $derived(check?.channel === name ? check : undefined);

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      typed = ''; check = undefined; problem = undefined;
      const r = anchor?.getBoundingClientRect();
      place = r && desk.current ? { top: r.bottom + 8, left: Math.max(12, Math.min(r.right - 340, innerWidth - 352)) } : undefined;
      dialog.showModal();
      field?.focus();
    }
    if (!open && dialog.open) dialog.close();
  });
  // Asked as the typing pauses; the answer for another name is let go.
  $effect(() => {
    const n = name;
    if (!open || !CHANNEL_NAME.test(n)) return;
    const t = setTimeout(async () => {
      try { const c = await (await session.api(team)).checkChannelName(n); if (c.channel === channelNameOf(typed)) check = c; } catch { /* Create says why */ }
    }, 200);
    return () => clearTimeout(t);
  });

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (!valid || known?.free === false) return;
    busy = true; problem = undefined;
    try {
      await (await session.api(team)).makeChannel(name);
      await qc.invalidateQueries({ queryKey: keys.channels(team) });
      open = false;
      await goto(conversationHref(team, 'channel', name));
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="sheet" class:pop={!!place} style:top={place ? `${place.top}px` : undefined} style:left={place ? `${place.left}px` : undefined}
  aria-labelledby="new-channel-title" data-testid="new-channel-sheet" onclose={() => { open = false; }} onclick={(e) => { if (e.target === dialog) open = false; }}>
  <form class="inner" onsubmit={create}>
    <header class="head">
      <h2 id="new-channel-title">New channel</h2>
      <button type="button" class="close" aria-label="Close" onclick={() => { open = false; }}><Icon name="close" size={18} /></button>
    </header>
    <label class="field">
      <span class="hash" aria-hidden="true">#</span>
      <input bind:this={field} class="k-input" bind:value={() => typed, (v) => { typed = channelFieldOf(v); }} placeholder="deploy" aria-label="The new channel's name" data-testid="new-channel-name"
        autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="40" enterkeyhint="go" />
    </label>
    <p class="say" role="status" data-testid="new-channel-check">
      {#if !typed.trim()}
        Lowercase letters, digits and dashes; a space becomes a dash.
      {:else if !valid}
        A channel's name starts with a letter or a digit.
      {:else if known?.taken === 'channel'}
        <span class="clash">#{name} already exists</span> · <a href={conversationHref(team, 'channel', name)} onclick={() => { open = false; }} data-testid="new-channel-open">open it</a>
      {:else if known?.taken === 'deleted'}
        <span class="clash">#{name} was deleted</span>; its name is kept{known.restorable_until ? ` until ${shortDay(known.restorable_until)}` : ''}, while it can be restored.
      {:else}
        It will be <strong class="as">#{name}</strong>{known?.free ? '' : '…'}
      {/if}
    </p>
    {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
    <div class="actions">
      <button type="submit" class="kb fill small" disabled={!valid || busy || known?.free === false} data-testid="new-channel-create">{busy ? 'Creating…' : 'Create'}</button>
      <button type="button" class="kb line small" onclick={() => { open = false; }}>Cancel</button>
    </div>
  </form>
</dialog>

<style>
  .sheet { box-sizing: border-box; width: min(400px, 100vw); margin: auto; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--r-lg); background: var(--surface); color: var(--ink); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
  .sheet::backdrop { background: rgba(10, 9, 6, 0.55); }
  .sheet.pop { position: fixed; width: 340px; margin: 0; border-radius: var(--r-md); box-shadow: 0 12px 36px rgba(0, 0, 0, 0.3); }
  .sheet.pop::backdrop { background: transparent; }
  .inner { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; }
  .head { display: flex; align-items: center; justify-content: space-between; }
  h2 { font-family: var(--font-display); font-size: var(--fs-xl); font-weight: 600; letter-spacing: -0.01em; }
  .close { display: inline-flex; align-items: center; justify-content: center; width: var(--tap); height: var(--tap); margin-right: -8px; border: 0; border-radius: 50%; background: none; color: var(--ink-muted); cursor: pointer; }
  .close:hover { background: var(--accent-soft); color: var(--ink); }
  .field { position: relative; display: flex; }
  .hash { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--ink-muted); font-family: var(--font-mono); pointer-events: none; }
  .field .k-input { flex: 1; min-width: 0; padding-left: 26px; font-family: var(--font-mono); }
  .say { min-height: 2.9em; margin: 0; font-size: var(--fs-sm); color: var(--ink-muted); }
  .say a { color: var(--accent); font-weight: 600; }
  .clash { color: var(--boundary); font-weight: 600; }
  .as { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; }
  @media (max-width: 520px) {
    .sheet { width: 100vw; max-width: 100vw; margin: auto 0 0; padding-bottom: env(safe-area-inset-bottom, 0px); border-radius: var(--r-xl) var(--r-xl) 0 0; border-bottom: 0; }
  }
</style>
