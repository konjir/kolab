<!-- A channel's details, opened from its title (the Expo app's details/[name].tsx): following it (every channel is public), and what notifies you. -->
<script lang="ts">
  import { page } from '$app/state';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { channelsQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, searchHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const name = $derived(page.params.name!);
  const qc = useQueryClient();
  const channels = channelsQuery(() => data.team);
  const channel = $derived(channels.data?.channels.find((c) => c.channel === name));
  let busy = $state(false);
  let problem = $state('');
  async function follow(on: boolean) {
    busy = true; problem = '';
    try { const k = await session.api(data.team); await (on ? k.follow(name) : k.unfollow(name)); await qc.invalidateQueries({ queryKey: keys.channels(data.team) }); }
    catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = false; }
  }
</script>

<svelte:head><title>#{name} · {data.team} · konnect</title></svelte:head>

<Screen back={conversationHref(data.team, 'channel', name)} title="#{name}" testid="channel-details">
  {#if channels.data && !channel}<p class="k-hint">{data.team} has no channel #{name}.</p>{/if}
  {#if channel}
    <p class="k-body">{channel.made_by ? `Made by ${channel.made_by}` : `Made with ${data.team}`} · {new Date(channel.made_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
    <section class="k-section">
      <h2 class="k-section-title">You</h2>
      <div class="k-card">
        <label class="k-row"><Icon name="channel" /><span class="k-row-label">Following</span>
          <input type="checkbox" class="k-switch" checked={channel.following} disabled={busy} data-testid="follow" onchange={(e) => follow(e.currentTarget.checked)} /></label>
        <a class="k-row" href={teamHref(data.team, 'notifications')}><Icon name="notifications" /><span class="k-row-label">Notifications</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <a class="k-row" href={searchHref(data.team, '', `#${name}`)}><Icon name="search" /><span class="k-row-label">Search in #{name}</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
      </div>
    </section>
    <p class="k-body">Following a channel puts what's unread there on Home, bold, and in your notifications.</p>
  {/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</Screen>
