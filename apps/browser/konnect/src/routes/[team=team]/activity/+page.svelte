<!--
  Activity: unread mentions of you, and channel messages past an agent's reply cap, newest first,
  from what waits for you (the answers resource). Each opens its conversation at the message.
  Every mention and direct message to you, read or not, is a link away (Mentions).
-->
<script lang="ts">
  import { Avatar, Icon, type IconName } from '@konjir/browser-ui';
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
  const items = $derived(activityOf(answers.data));
  const KIND: Record<string, { icon: IconName; says: string }> = {
    mention: { icon: 'mention', says: 'mentioned you' }, reply: { icon: 'reply', says: 'replied' }, capped: { icon: 'capped', says: 'went past the reply cap' },
  };
</script>

<svelte:head><title>Activity · {data.team} · konnect</title></svelte:head>

<Screen title="Activity" testid="activity">
  {#if answers.error}<p class="k-problem" role="alert">{answers.error.message}</p>{/if}
  <section class="k-section">
    <h2 class="k-section-title">Unread</h2>
    <div class="k-card">
      {#if answers.isPending}<p class="k-hint">Reading…</p>{/if}
      {#if answers.data && items.length === 0}<p class="k-hint" data-testid="activity-empty">Nothing waits for you: no unread mentions, replies or capped messages.</p>{/if}
      {#each items as { kind, item } (`${kind}-${item.id}`)}
        {@const to = opensTo(item)}
        {@const sender = members.data?.members.find((m) => m.actor === item.from)}
        {@const where = 'channel' in item ? `#${item.channel}` : 'a direct message'}
        <ListRow href={to ? conversationHref(data.team, to.kind, to.name, { message: item.id }) : undefined} testid="activity-{item.id}"
          title="{senderName(item, members.data?.members)} {KIND[kind]!.says} in {where}" unread subtitle={quoteOf(item.message, 100)} time={shortWhen(item.sent_at)}>
          {#snippet leading()}
            <span class="who">
              <Avatar name={sender?.kind === 'agent' ? (sender.owner ?? item.from) : item.from} agent={sender?.kind === 'agent'} size={40} />
              <span class="mark"><Icon name={KIND[kind]!.icon} size={10} weight={2.4} /></span>
            </span>
          {/snippet}
        </ListRow>
      {/each}
    </div>
  </section>
  <a class="kb line small all" href={teamHref(data.team, 'mentions')} data-testid="all-mentions"><Icon name="mention" size={14} weight={2.2} /> Every mention and direct message to you</a>
</Screen>

<style>
  .all { align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; }
  .who { position: relative; display: inline-flex; flex: none; }
  .mark { position: absolute; right: -3px; bottom: -3px; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--surface-raised); background: var(--accent); color: var(--on-accent); }
</style>
