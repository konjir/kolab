<script lang="ts">
  import '@konjir/browser-ui/brand.css';
  import '@konjir/browser-ui/base.css';
  import '@konjir/browser-artifacts/artifacts.css';
  import '../app.css';
  import { onMount } from 'svelte';
  import { afterNavigate, goto } from '$app/navigation';
  import { page, updated } from '$app/state';
  import { Horizon, theme } from '@konjir/browser-ui';
  import { PERSIST } from '@konjir/konnect-client/query';
  import { QueryClientProvider, createQuery } from '@tanstack/svelte-query';
  import { PersistQueryClientProvider } from '@tanstack/svelte-query-persist-client';
  import { keys } from '@konjir/konnect-client/query';
  import Ask from '#lib/Ask.svelte';
  import { navigated } from '#lib/back.ts';
  import { badgeFollower, badgeOf } from '#lib/badge.ts';
  import { followTappedPushes, reloadToNewest } from '#lib/pwa.ts';
  import { session } from '#lib/session.svelte.ts';

  let { children } = $props();
  // The app badge: cleared when konnect opens or comes to the front, lowered as the person's unread drops (badge.ts).
  const badge = badgeFollower();
  const teams = createQuery(() => ({
    queryKey: keys.myTeams(),
    queryFn: async () => (await session.api()).myTeams(),
    enabled: !!session.me,
  }), () => session.cache.client);
  $effect(() => badge.unread(session.me && teams.data ? badgeOf(teams.data) : undefined));
  // The theme chosen here, or the system's, on <html> from the start; the browser's own chrome (an
  // installed app's title bar, a phone's status bar) takes the page's surface in it.
  $effect(() => {
    document.documentElement.dataset.theme = theme.current;
    const surface = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
    if (!surface) return;
    for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) { m.content = surface; m.removeAttribute('media'); }
  });
  afterNavigate(({ from }) => navigated(from?.url));
  // An account deleted while its person had gone on to another screen (the request can't be called
  // back): they are brought to Delete account's last screen, the only one that says so, from
  // wherever a navigation under way then lands them. Until it has been shown (session.deletedSeen):
  // where they go from there is theirs.
  $effect(() => {
    if (session.deleted && page.url.pathname !== '/delete-account' && !session.deletedSeen) void goto('/delete-account', { replace: true });
  });
  onMount(() => {
    void session.check();
    badge.opened();
    const front = () => { if (document.visibilityState === 'visible') { badge.opened(); session.retry(); } };
    const online = () => session.retry();
    document.addEventListener('visibilitychange', front);
    window.addEventListener('online', online);
    const stop = followTappedPushes();
    return () => { stop(); document.removeEventListener('visibilitychange', front); window.removeEventListener('online', online); };
  });
</script>

<div class="frame">
  {#if updated.current}
    <p class="updated" role="status" data-testid="updated">
      A new version of konnect is ready. <button type="button" class="kb line small" onclick={() => reloadToNewest()}>Reload</button>
    </p>
  {/if}
  {#if session.ended}
    <p class="ended" role="alert" data-testid="ended">Your session with konnect has ended. <a href="/sign-in">Sign in again</a></p>
  {/if}

  {#snippet screens()}<main>{@render children()}</main>{/snippet}

  <!-- The signed-in person's cache (session.svelte.ts), kept in IndexedDB; nobody's is kept while nobody is signed in. -->
  {#key session.cache}
    {#if session.cache.persister}
      <PersistQueryClientProvider client={session.cache.client} persistOptions={{ persister: session.cache.persister, ...PERSIST }}>
        {@render screens()}
      </PersistQueryClientProvider>
    {:else}
      <QueryClientProvider client={session.cache.client}>{@render screens()}</QueryClientProvider>
    {/if}
  {/key}
</div>
<Ask />
<!-- The horizon at full height where konnect is looked at (signing in), a slim one under a team's screens. -->
<Horizon slim={!!page.params.team} />

<style>
  .frame { display: flex; flex-direction: column; height: 100%; }
  main { flex: 1; min-height: 0; }
</style>
