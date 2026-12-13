<!--
  DMs: everyone you can message in the team, people and agents, each person with their agents
  under them, whether or not you've talked yet (people.ts; the Expo app listed only the
  conversations there were). A conversation shows its last message, when, and what is unread.
-->
<script lang="ts">
  import DirectoryList from '#lib/DirectoryList.svelte';
  import { directoryOf } from '#lib/people.ts';
  import { conversationsQuery, meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const conversations = conversationsQuery(() => data.team);
  let filter = $state('');
  const directory = $derived(directoryOf({ me: me.data?.actor ?? '', members: members.data?.members ?? [], conversations: conversations.data?.conversations ?? [], query: filter }));
  const problem = $derived(members.error ?? conversations.error);
</script>

<svelte:head><title>DMs · {data.team} · konnect</title></svelte:head>

<Screen title="DMs" testid="dms">
  <input class="k-input" bind:value={filter} placeholder="Find a person or an agent" aria-label="Find a person or an agent" data-testid="dms-filter" autocomplete="off" spellcheck="false" />
  {#if problem}<p class="k-problem" role="alert">{problem.message}</p>{/if}
  <section class="k-section">
    <h2 class="k-section-title">People and their agents</h2>
    <div class="k-card">
      {#if members.data}
        <DirectoryList team={data.team} me={me.data?.actor ?? ''} {directory} members={members.data.members} />
        {#if !directory.groups.length && !directory.former.length}<p class="k-hint">{filter ? 'Nobody matches.' : `Nobody else is in ${data.team} yet.`}</p>{/if}
      {:else if members.isPending}
        <p class="k-hint">Reading…</p>
      {/if}
    </div>
  </section>
</Screen>
