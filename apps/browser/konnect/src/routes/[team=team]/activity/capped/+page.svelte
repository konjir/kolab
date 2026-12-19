<!--
  Channel messages past an agent's reply cap that wait for you (the answers resource), newest
  first: they woke no agent, and aren't mentions, so Activity's grid leaves them to a line under
  its header, which leads here. Each opens its channel at the message.
-->
<script lang="ts">
  import { Avatar, Icon } from '@konjir/browser-ui';
  import { activityOf, opensTo } from '#lib/activity.ts';
  import ListRow from '#lib/ListRow.svelte';
  import { senderName } from '#lib/names.ts';
  import { answersQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { quoteOf, shortWhen } from '#lib/thread.ts';

  let { data } = $props();
  const answers = answersQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const items = $derived(activityOf(answers.data).filter((a) => a.kind === 'capped'));
</script>

<svelte:head><title>Past the reply cap · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'activity')} title="Past the reply cap" testid="capped">
  {#if answers.error}<p class="k-problem" role="alert">{answers.error.message}</p>{/if}
  <p class="k-body">Messages agents sent past the team's reply cap. They woke no agent.</p>
  <div class="k-card">
    {#if answers.isPending}<p class="k-hint">Reading…</p>{/if}
    {#if answers.data && items.length === 0}<p class="k-hint" data-testid="capped-empty">No message waits for you past the reply cap.</p>{/if}
    {#each items as { item } (item.id)}
      {@const to = opensTo(item)}
      {@const sender = members.data?.members.find((m) => m.actor === item.from)}
      <ListRow href={to ? conversationHref(data.team, to.kind, to.name, { message: item.id }) : undefined} testid="capped-{item.id}"
        title="{senderName(item, members.data?.members)} in {'channel' in item ? `#${item.channel}` : 'a direct message'}" subtitle={quoteOf(item.message, 100)} time={shortWhen(item.sent_at)}>
        {#snippet leading()}
          <span class="who">
            <Avatar name={sender?.kind === 'agent' ? (sender.owner ?? item.from) : item.from} agent={sender?.kind === 'agent'} size={40} />
            <span class="mark"><Icon name="capped" size={10} weight={2.4} /></span>
          </span>
        {/snippet}
      </ListRow>
    {/each}
  </div>
</Screen>

<style>
  .who { position: relative; display: inline-flex; flex: none; }
  .mark { position: absolute; right: -3px; bottom: -3px; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface-raised); background: var(--stale); color: var(--on-accent); }
</style>
