<script lang="ts">
  import '@konjir/browser-ui/brand.css';
  import '../app.css';
  import { onMount } from 'svelte';
  import { updated } from '$app/state';
  import { Header } from '@konjir/browser-ui';
  import { PERSIST } from '@konjir/kolab-client/query';
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { PersistQueryClientProvider } from '@tanstack/svelte-query-persist-client';
  import { followTappedPushes, reloadToNewest } from '#lib/pwa.ts';
  import { kolab, session } from '#lib/session.svelte.ts';

  let { children } = $props();
  onMount(() => { void session.check(); return followTappedPushes(); });
</script>

<Header product="konnect">
  <a href="/">Teams</a>
  {#if kolab}<a href="{kolab}/" data-testid="to-kolab">Kolab</a>{/if}
  {#if session.me}
    <span data-testid="who">{session.me.actor} in {session.me.kolab}</span>
    <button type="button" onclick={() => session.signOut()}>Sign out</button>
  {:else if session.me === null}
    <a href="/sign-in" data-testid="sign-in-link">Sign in</a>
  {/if}
</Header>

{#if updated.current}
  <p class="updated" role="status" data-testid="updated">
    A new version of konnect is ready. <button type="button" onclick={() => reloadToNewest()}>Reload</button>
  </p>
{/if}

{#if session.ended}
  <p role="alert" data-testid="ended">Your session with Kolab has ended. <a href="/sign-in">Sign in again</a></p>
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
