<!--
  You (the Expo app's (tabs)/you.tsx): the account signed in, and in what team; this browser's
  theme, Predawn or Daybreak; what notifies you; Kolab's own pages (people, invitations, access);
  and signing out, of konnect and Kolab's pages at once.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { Avatar, Icon, ThemeSwitch, theme } from '@konjir/browser-ui';
  import { THEME_NAMES } from '@konjir/brand';
  import { meQuery } from '#lib/queries.svelte.ts';
  import { teamHref } from '#lib/routes.ts';
  import Screen from '#lib/Screen.svelte';
  import { kolab, session } from '#lib/session.svelte.ts';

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
    <h2 class="k-section-title">{data.team}</h2>
    <div class="k-card">
      <a class="k-row" href={teamHref(data.team, 'notifications')} data-testid="notifications">
        <Icon name="notifications" /><span class="k-row-label">Notifications</span><span class="chev"><Icon name="chevron" size={16} /></span>
      </a>
      {#if kolab}
        <a class="k-row" href="{kolab}/" data-testid="to-kolab" data-sveltekit-reload>
          <Icon name="settings" /><span class="k-row-label">Kolab</span><span class="k-row-detail">people, invitations, access</span><span class="chev"><Icon name="open" size={16} /></span>
        </a>
      {/if}
    </div>
  </section>

  {#if session.me}
    <button type="button" class="kb line" onclick={signOut} disabled={busy} data-testid="sign-out">{busy ? 'Signing out…' : 'Sign out'}</button>
    <p class="k-body small">Signs you out of konnect and Kolab's pages in this browser, and stops its notifications.</p>
  {/if}
  {#if problem}<p class="k-problem" role="alert">{problem}</p>{/if}
</Screen>

<style>
  .account { display: flex; align-items: center; gap: 14px; padding: 14px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-raised); }
  .name { margin: 0; font-size: 18px; font-weight: 700; }
  .sub { margin: 0; font-size: 14px; color: var(--ink-muted); }
  .small { font-size: 13px; margin-top: -12px; }
</style>
