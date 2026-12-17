<!-- A channel's details, opened from its title (the Expo app's details/[name].tsx): following it (every channel is public), what notifies you, and its pins (@konjir/browser-pins), each going to its message; at its foot, Delete channel… for those who may (DeleteChannel.svelte). -->
<script lang="ts">
  import { page } from '$app/state';
  import { Icon } from '@konjir/browser-ui';
  import { PinGlyph, livePins, pinTitle, pinsHref, pinsQuery, pinsUi } from '@konjir/browser-pins';
  import { keys } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { channelsQuery, meQuery, membersQuery, myTeamsQuery } from '#lib/queries.svelte.ts';
  import DeleteChannel from '#lib/DeleteChannel.svelte';
  import { mayOfferDelete } from '#lib/channel-removal.ts';
  import { conversationHref, searchHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const name = $derived(page.params.name!);
  const qc = useQueryClient();
  const channels = channelsQuery(() => data.team);
  const channel = $derived(channels.data?.channels.find((c) => c.channel === name));
  const pinUi = pinsUi();
  const pinList = pinsQuery(() => (channel ? `#${name}` : undefined));
  const pins = $derived(livePins(pinList.data?.pins ?? [], pinUi.now));
  const here = $derived(conversationHref(data.team, 'channel', name));
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const mine = myTeamsQuery();
  const owns = $derived(!!members.data?.members.find((m) => m.you)?.owns_team || !!mine.data?.teams.find((t) => t.team === data.team)?.owner);
  const offerDelete = $derived(!!channel && mayOfferDelete(channel, me.data?.actor ?? '', owns, members.data?.members));
  let deleting = $state(false);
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
    <section class="k-section" data-testid="details-pins">
      <h2 class="k-section-title">Pins</h2>
      <div class="k-card">
        {#each pins as p (p.id)}
          <a class="k-row" href={conversationHref(data.team, 'channel', name, { message: p.message_id })} data-testid="details-pin"><PinGlyph name="pin" size={20} /><span class="k-row-label">{pinTitle(p)}</span><span class="k-row-detail">{pinUi.host.nameOf(p.pinned_by)}</span></a>
        {:else}
          <p class="k-row none">{pinList.isPending ? 'Reading…' : 'Nothing is pinned here yet.'}</p>
        {/each}
        {#if pins.length}
          <a class="k-row" href={pinsHref(new URL(here, 'http://x'), `#${name}`)}><Icon name="instructions" /><span class="k-row-label">All pins, with their messages</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        {/if}
      </div>
    </section>
    <p class="k-body">Following a channel puts what's unread there on Home, bold, and in your notifications.</p>
    {#if offerDelete}
      <div class="k-card">
        <button type="button" class="k-row destructive" onclick={() => { deleting = true; }} data-testid="delete-channel"><Icon name="delete" /><span class="k-row-label">Delete channel…</span></button>
      </div>
      <DeleteChannel team={data.team} channel={name} bind:open={deleting} />
    {/if}
  {/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</Screen>

<style>
  .k-row :global(.kp-glyph) { color: var(--accent); }
  .none { color: var(--ink-muted); font-size: var(--fs-sm); }
</style>
