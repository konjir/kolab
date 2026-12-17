<script lang="ts">
  import '@konjir/browser-ui/brand.css';
  import '@konjir/browser-ui/base.css';
  import '@konjir/browser-artifacts/artifacts.css';
  import '../app.css';
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { updated } from '$app/state';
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
  // The theme chosen here, or the system's, on <html> from the start.
  $effect(() => { document.documentElement.dataset.theme = theme.current; });
  afterNavigate(({ from }) => navigated(from?.url));
  onMount(() => {
    void session.check();
    badge.opened();
    const front = () => { if (document.visibilityState === 'visible') badge.opened(); };
    document.addEventListener('visibilitychange', front);
    const stop = followTappedPushes();
    return () => { stop(); document.removeEventListener('visibilitychange', front); };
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
<Horizon />

<style>
  .frame { display: flex; flex-direction: column; height: 100%; }
  main { flex: 1; min-height: 0; }
</style>
