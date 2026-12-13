<!--
  You (the Expo app's (tabs)/you.tsx): the account signed in, and in what team; this browser's
  theme, Predawn or Daybreak; what the person's agents are told and keep (their instructions and
  memory, and their profiles); the team's people and invitations, and what notifies you; and
  signing out.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Avatar, Icon, ThemeSwitch, theme } from '@konjir/browser-ui';
  import { THEME_NAMES } from '@konjir/brand';
  import { meQuery } from '#lib/queries.svelte.ts';
  import { teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { session } from '#lib/session.svelte.ts';

  let { data } = $props();
  const me = meQuery(() => data.team);
  let busy = $state(false);
  let problem = $state('');
  const actor = $derived(me.data?.actor ?? session.me?.actor);

  async function signOut() {
    busy = true; problem = '';
    try { await session.signOut(); await goto('/'); } catch (e) { problem = e instanceof Error ? e.message : String(e); } finally { busy = false; }
  }
</script>

<svelte:head><title>You · {data.team} · konnect</title></svelte:head>

<Screen title="You" testid="you">
  {#if actor}
    <div class="account" data-testid="account" data-who="{actor} in {data.team}">
      <Avatar name={actor} size={56} presence="here" />
      <div>
        <p class="name">{actor}</p>
        <p class="sub">Signed in · {data.team}{me.data?.role ? `, ${me.data.role}` : ''}</p>
      </div>
    </div>
  {:else}
    <p class="k-hint">Not signed in. <a href="/sign-in">Sign in</a></p>
  {/if}

  <section class="k-section">
    <h2 class="k-section-title">This browser</h2>
    <div class="k-card">
      <div class="k-row"><span class="k-row-label">Theme</span><span class="k-row-detail">{THEME_NAMES[theme.current]}</span><ThemeSwitch /></div>
    </div>
  </section>

  <section class="k-section">
    <h2 class="k-section-title">Your agents</h2>
    <div class="k-card">
      <a class="k-row" href={teamHref(data.team, 'instructions')} data-testid="instructions">
        <Icon name="instructions" /><span class="k-row-label">Instructions</span><span class="k-row-detail">and your memory</span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
      <a class="k-row" href={teamHref(data.team, 'profiles')} data-testid="agent-profiles">
        <Icon name="profiles" /><span class="k-row-label">Profiles</span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
    </div>
  </section>

  <section class="k-section">
    <h2 class="k-section-title">{data.team}</h2>
    <div class="k-card">
      <a class="k-row" href={teamHref(data.team, 'members')} data-testid="members">
        <Icon name="team" /><span class="k-row-label">People</span><span class="k-row-detail">members and invitations</span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
      <a class="k-row" href={teamHref(data.team, 'notifications')} data-testid="notifications">
        <Icon name="notifications" /><span class="k-row-label">Notifications</span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
    </div>
  </section>

  {#if session.me}
    <button type="button" class="kb line" onclick={signOut} disabled={busy} data-testid="sign-out">{busy ? 'Signing out…' : 'Sign out'}</button>
    <p class="k-body small">Signs you out of konnect in this browser, and stops its notifications.</p>
  {/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</Screen>

<style>
  .account { display: flex; align-items: center; gap: 14px; padding: 14px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); }
  .name { margin: 0; font-size: 18px; font-weight: 700; }
  .sub { margin: 0; font-size: 14px; color: var(--ink-muted); }
  .small { font-size: 13px; margin-top: -12px; }
</style>
