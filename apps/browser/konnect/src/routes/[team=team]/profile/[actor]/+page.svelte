<!-- A person of the team (the Expo app's profile/[actor].tsx): their picture, whether they're here, a Message button, and their agents. An agent's page is the agent screen. -->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { Avatar, Icon, presenceOf } from '@konjir/browser-ui';
  import { handleOf } from '#lib/names.ts';
  import { membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, memberHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const actor = $derived(page.params.actor!);
  const members = membersQuery(() => data.team);
  const m = $derived(members.data?.members.find((x) => x.actor === actor));
  const agents = $derived((members.data?.members ?? []).filter((x) => x.kind === 'agent' && x.owner === actor));
  $effect(() => { if (m?.kind === 'agent') void goto(memberHref(data.team, actor, 'agent'), { replace: true }); });
</script>

<svelte:head><title>{actor} · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, 'dms')} title={actor} testid="profile">
  {#if members.data && !m}<p class="k-hint">Not a member of {data.team} now.</p>{/if}
  {#if m}
    <div class="who">
      <Avatar name={m.actor} size={72} presence={m.here ? 'here' : undefined} />
      <div>
        <h2 class="k-title">{m.actor}</h2>
        <p class="k-body">{m.you ? 'You' : m.here ? 'Signed in now' : 'Not signed in'}{m.login ? ` · @${m.login} on GitHub` : ''}</p>
      </div>
    </div>
    {#if !m.you}<a class="kb fill" href={conversationHref(data.team, 'dm', m.actor)} data-testid="message">Message {m.actor}</a>{/if}
  {/if}
  {#if agents.length}
    <section class="k-section">
      <h2 class="k-section-title">{m?.you ? 'Your agents' : 'Their agents'}</h2>
      <div class="k-card">
        {#each agents as a (a.actor)}
          <a class="k-row" href={memberHref(data.team, a.actor, 'agent')} data-testid="profile-agent-{a.actor}">
            <Avatar name={a.owner ?? a.actor} agent size={28} presence={presenceOf(a.state)} />
            <span class="k-row-label">@{handleOf(a)}</span><span class="k-row-detail">{a.state ?? 'not running'}</span><span class="chev"><Icon name="chevron" size={16} /></span>
          </a>
        {/each}
      </div>
    </section>
  {/if}
</Screen>

<style>
  .who { display: flex; align-items: center; gap: 16px; }
  .who .k-title { font-size: var(--fs-3xl); }
  .who p { margin: 0; }
  .kb { align-self: flex-start; }
</style>
