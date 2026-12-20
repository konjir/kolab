<!-- New message (the Expo app's new.tsx): pick a person, an agent or a channel, and the conversation opens. People and their agents are grouped, as in Home's Chats. -->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import DirectoryList from '#lib/DirectoryList.svelte';
  import { directoryOf } from '#lib/people.ts';
  import { channelsQuery, conversationsQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, teamHome } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const channels = channelsQuery(() => data.team);
  const conversations = conversationsQuery(() => data.team);
  let q = $state('');
  const term = $derived(q.trim().toLowerCase().replace(/^[@#]/, ''));
  // `#…` asks for a channel, `@…` for a person or an agent.
  const directory = $derived(q.trim().startsWith('#')
    ? { groups: [], former: [] }
    : directoryOf({ me: me.data?.actor ?? '', members: members.data?.members ?? [], conversations: conversations.data?.conversations ?? [], query: q }));
  const shownChannels = $derived(q.trim().startsWith('@') ? [] : (channels.data?.channels ?? []).filter((c) => c.channel.includes(term)));
</script>

<svelte:head><title>New message · {data.team} · konnect</title></svelte:head>

<Screen back={teamHome(data.team)} title="New message" testid="new">
  <!-- svelte-ignore a11y_autofocus -->
  <input class="k-input to" bind:value={q} placeholder="To: a person, an agent or #channel" aria-label="To" data-testid="to" autocomplete="off" spellcheck="false" autofocus />
  {#if members.data && (directory.groups.length || directory.former.length)}
    <section class="k-section">
      <h2 class="k-section-title">People and their agents</h2>
      <div class="k-card"><DirectoryList team={data.team} me={me.data?.actor ?? ''} {directory} members={members.data.members} compact /></div>
    </section>
  {/if}
  {#if shownChannels.length}
    <section class="k-section">
      <h2 class="k-section-title">Channels</h2>
      <div class="k-card">
        {#each shownChannels as c (c.channel)}
          <a class="k-row" href={conversationHref(data.team, 'channel', c.channel)} data-testid="to-channel-{c.channel}"><Icon name="channel" /><span class="k-row-label">{c.channel}</span></a>
        {/each}
      </div>
    </section>
  {/if}
</Screen>

<style>
  .to { height: 44px; font-size: 16px; }
</style>
