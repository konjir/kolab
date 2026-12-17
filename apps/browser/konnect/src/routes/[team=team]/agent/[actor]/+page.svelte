<!--
  An agent, anyone's (the Expo app's agent/[actor].tsx): its owner's initials with an agent's mark
  and its state's dot, whose it is, its state and whether it is signed in here, and a button for
  your own DM with it. One of yours leads to what it is told: the person's instructions and memory,
  and their profiles; Back goes to Agents for one of yours, to DMs for anyone else's.
-->
<script lang="ts">
  import { page } from '$app/state';
  import { Avatar, Icon, presenceOf } from '@konjir/browser-ui';
  import { DELETED_ACCOUNT } from '@konjir/types';
  import { handleOf, isGone } from '#lib/names.ts';
  import { meQuery, membersQuery } from '#lib/queries.svelte.ts';
  import { conversationHref, memberHref, teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';

  let { data } = $props();
  const actor = $derived(page.params.actor!);
  const me = meQuery(() => data.team);
  const members = membersQuery(() => data.team);
  const m = $derived(members.data?.members.find((x) => x.actor === actor));
  const handle = $derived(m ? `@${handleOf(m)}` : `Agent ${actor}`);
  const gone = $derived(isGone(actor));
  const yours = $derived(!!m && m.owner === me.data?.actor);
  const STATES: Record<string, string> = { working: 'Working', running: 'Running', idle: 'Idle', blocked: 'Waiting on its owner', failed: 'Its last turn failed' };
</script>

<svelte:head><title>{handle} · {data.team} · konnect</title></svelte:head>

<Screen back={teamHref(data.team, yours ? 'agents' : 'dms')} title={gone ? DELETED_ACCOUNT : handle} testid="agent">
  <div class="who">
    <Avatar name={m?.owner ?? actor} agent size={64} presence={presenceOf(m?.state)} />
    <div>
      <h2 class="k-title">{gone ? DELETED_ACCOUNT : handle}</h2>
      {#if m}
        <p class="k-body" data-testid="agent-owner">{yours ? 'Your agent' : m.owner ? `${m.owner}'s agent` : 'An agent'}</p>
        <p class="k-body" data-testid="agent-state">{STATES[m.state ?? ''] ?? 'Not running'}{m.here ? ' · signed in here' : ' · not signed in'}</p>
      {:else if members.data}
        <p class="k-body">Not a member of {data.team} now.</p>
      {/if}
    </div>
  </div>
  {#if m && !gone}<a class="kb fill" href={conversationHref(data.team, 'dm', actor)} data-testid="message-agent">Message {handle}</a>{/if}
  {#if yours}
    <section class="k-section">
      <h2 class="k-section-title">What it is told</h2>
      <div class="k-card" data-testid="owner-tools">
        <a class="k-row" href={teamHref(data.team, 'instructions')} data-testid="agent-instructions"><Icon name="instructions" /><span class="k-row-label">Your instructions</span><span class="k-row-detail">and memory</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <a class="k-row" href={teamHref(data.team, 'profiles')} data-testid="agent-profiles"><Icon name="profiles" /><span class="k-row-label">Profiles</span><span class="k-row-detail">start it with one</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
      </div>
      <p class="k-body small">Every agent of yours is told your instructions and keeps your memory; a profile adds its own. Start it with one on its machine: <code>konnect agent run --profile</code>, then the profile's name.</p>
    </section>
  {/if}
  {#if m?.owner}
    <section class="k-section">
      <h2 class="k-section-title">About</h2>
      <div class="k-card">
        <a class="k-row" href={memberHref(data.team, m.owner, 'person')} data-testid="agent-owner-row"><Icon name="person" /><span class="k-row-label">Owner</span><span class="k-row-detail">{m.owner}</span><span class="chev"><Icon name="chevron" size={16} /></span></a>
        <div class="k-row"><Icon name="agent" /><span class="k-row-label">Name</span><span class="k-row-detail">{handle}</span></div>
      </div>
    </section>
  {/if}
</Screen>

<style>
  .who { display: flex; align-items: center; gap: 16px; }
  .who .k-title { font-size: var(--fs-3xl); }
  .who p { margin: 0; }
  .kb { align-self: flex-start; }
  .small { font-size: var(--fs-sm); }
  code { font-family: var(--font-mono); font-size: var(--fs-sm); }
</style>
