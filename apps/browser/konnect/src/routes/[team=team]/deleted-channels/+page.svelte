<!--
  Deleted channels, for the team's owners (the team menu; docs/plans/konnect-channel-and-chat-removal.md,
  "A week to change your mind"): each channel deleted in the last week, who deleted it and when it
  will be purged, with Restore, which brings it back whole, and Delete now, which purges it at once
  after asking (konjir_list_deleted_channels, konjir_restore_channel, konjir_purge_channel).
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import { onTeamUpdate } from '@konjir/konnect-client/query';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { ask } from '#lib/ask.svelte.ts';
  import { shortDay } from '#lib/channel-name.ts';
  import { displayName } from '#lib/names.ts';
  import { meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const qc = useQueryClient();
  const members = membersQuery(() => data.team);
  const me = meQuery(() => data.team);
  const by = (actor: string) => (actor === me.data?.actor ? 'you' : displayName(actor, members.data?.members));
  const deleted = createQuery(() => ({
    queryKey: [data.team, 'deleted-channels'],
    queryFn: async () => (await session.api(data.team)).deletedChannels(),
    enabled: !!session.cache.person,
    retry: false,
  }));
  let busy = $state('');
  let problem = $state('');
  let said = $state('');
  let restored = $state('');
  async function run(channel: string, f: () => Promise<unknown>, done: string) {
    busy = channel; problem = ''; said = ''; restored = '';
    try { await f(); said = done; onTeamUpdate(qc, data.team)(); } catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = ''; }
  }
  const restore = (channel: string) => run(channel, async () => { await (await session.api(data.team)).restoreChannel(channel); restored = channel; }, `Restored #${channel}.`);
  async function purge(channel: string) {
    const yes = await ask({ title: `Delete #${channel} now?`, message: 'Its messages, files and artifacts are deleted for good, and nobody can restore it.', yes: 'Delete now', destructive: true });
    if (yes) await run(channel, async () => (await session.api(data.team)).purgeChannel(channel), `Deleted #${channel} for good.`);
  }
</script>

<svelte:head><title>Deleted channels · {data.team} · konnect</title></svelte:head>

<Screen back={teamHome(data.team)} title="Deleted channels" testid="deleted-channels">
  <p class="k-body">A deleted channel can be restored, whole, for a week. Then it and everything in it is deleted for good.</p>
  {#if said}<p class="k-notice" role="status" data-testid="deleted-channels-said"><Icon name="check" /><span>{said}{#if restored} <a href={conversationHref(data.team, 'channel', restored)}>Open it</a>{/if}</span></p>{/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
  <section class="k-section">
    <h2 class="k-section-title">Deleted · {deleted.data?.length ?? 0}</h2>
    <div class="k-card">
      {#if deleted.isPending}<p class="k-hint">Reading…</p>{/if}
      {#if deleted.error}<p class="k-hint">{deleted.error.message}</p>{/if}
      {#if deleted.data && !deleted.data.length}<p class="k-hint" data-testid="deleted-channels-none">No channel was deleted in the last week.</p>{/if}
      {#each deleted.data ?? [] as c (c.channel)}
        <div class="k-row item" data-testid="deleted-channel-{c.channel}">
          <Icon name="channel" />
          <span class="text">
            <span class="k-row-label">#{c.channel}</span>
            <span class="sub">{c.messages.toLocaleString()} message{c.messages === 1 ? '' : 's'} · deleted by {by(c.deleted_by)} · purged {shortDay(c.purge_after)}</span>
          </span>
          <span class="acts">
            <button type="button" class="kb fill small" disabled={!!busy} onclick={() => restore(c.channel)} data-testid="restore-{c.channel}">{busy === c.channel ? 'Restoring…' : 'Restore'}</button>
            <button type="button" class="k-text-button" disabled={!!busy} onclick={() => purge(c.channel)} data-testid="purge-{c.channel}">Delete now</button>
          </span>
        </div>
      {/each}
    </div>
  </section>
</Screen>

<style>
  .item { flex-wrap: wrap; }
  .text { flex: 1; min-width: 12em; display: flex; flex-direction: column; gap: 2px; }
  .sub { font-size: var(--fs-sm); color: var(--ink-muted); }
  .acts { display: flex; align-items: center; gap: 4px; margin-left: auto; }
  a { color: var(--accent); font-weight: 600; }
</style>
