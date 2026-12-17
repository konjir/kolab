<!-- Every channel of the team, each with a switch to follow it, and making one (the Expo app's browse.tsx). Every channel is public. The team's artifacts are a row away. -->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Icon } from '@konjir/browser-ui';
  import { keys } from '@konjir/konnect-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';
  import { channelsQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { Glyph, artifactsHref } from '@konjir/browser-artifacts';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
  const qc = useQueryClient();
  const channels = channelsQuery(() => data.team);
  let name = $state('');
  let busy = $state('');
  let problem = $state('');
  async function run(what: string, f: () => Promise<unknown>) {
    busy = what; problem = '';
    try { await f(); await qc.invalidateQueries({ queryKey: keys.channels(data.team) }); }
    catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = ''; }
  }
  function make(e: SubmitEvent) {
    e.preventDefault();
    const n = name.trim().toLowerCase().replace(/^#/, '');
    if (!NAME.test(n)) { problem = 'A channel\'s name is up to 40 lowercase letters, digits and \'-\', starting with a letter or digit.'; return; }
    void run('make', async () => { await (await session.api(data.team)).makeChannel(n); name = ''; await goto(conversationHref(data.team, 'channel', n)); });
  }
</script>

<svelte:head><title>Browse channels · {data.team} · konnect</title></svelte:head>

<Screen back={teamHome(data.team)} title="Browse channels" testid="browse">
  <form class="make" onsubmit={make}>
    <input class="k-input" bind:value={name} placeholder="Name a new channel" aria-label="A new channel's name" data-testid="new-channel" autocomplete="off" spellcheck="false" />
    <button type="submit" class="kb line" disabled={busy === 'make'} data-testid="make-channel">Create</button>
  </form>
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
  <section class="k-section">
    <h2 class="k-section-title">Channels · {channels.data?.channels.length ?? 0}</h2>
    <div class="k-card">
      {#if channels.isPending}<p class="k-hint">Reading…</p>{/if}
      {#each channels.data?.channels ?? [] as c (c.channel)}
        <div class="k-row">
          <Icon name="channel" />
          <a class="k-row-label" href={conversationHref(data.team, 'channel', c.channel)}>{c.channel}</a>
          <span class="k-row-detail">{c.following ? 'Following' : ''}</span>
          <input type="checkbox" class="k-switch" aria-label="Follow #{c.channel}" checked={c.following} disabled={busy === c.channel} data-testid="channel-{c.channel}"
            onchange={(e) => { const on = e.currentTarget.checked; void run(c.channel, async () => { const k = await session.api(data.team); await (on ? k.follow(c.channel) : k.unfollow(c.channel)); }); }} />
        </div>
      {/each}
    </div>
  </section>
  <section class="k-section">
    <h2 class="k-section-title">Artifacts</h2>
    <div class="k-card">
      <a class="k-row" href={artifactsHref(data.team)} data-testid="browse-artifacts"><Glyph name="artifacts" size={20} /><span class="k-row-label">Every artifact in {data.team}</span><Icon name="chevron" size={16} /></a>
    </div>
  </section>
</Screen>

<style>
  .make { display: flex; gap: 8px; align-items: center; }
  .make .k-input { flex: 1; min-width: 0; height: 44px; font-family: var(--font-mono); }
</style>
