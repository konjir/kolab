<script lang="ts">
  import '@konjir/browser-ui/brand.css';
  import '../app.css';
  import { page, updated } from '$app/state';
  import { Header } from '@konjir/browser-ui';
  import { onMount } from 'svelte';
  import { konnectHere } from '@konjir/kolab-client';
  import { PAGES } from '#lib/pages.ts';
  import { session } from '#lib/session.svelte.ts';

  let { children } = $props();
  const konnect = konnectHere();
  onMount(() => { void session.check(); });
</script>

<Header product="Kolab">
  {#each PAGES as p (p.href)}
    <a href={p.href} aria-current={page.url.pathname === p.href ? 'page' : undefined}>{p.label}</a>
  {/each}
  {#if konnect}<a href="{konnect}/" data-testid="to-konnect">konnect</a>{/if}
  {#if session.me}
    <span data-testid="who">{session.me.actor} in {session.me.kolab}</span>
    <button type="button" onclick={() => session.signOut()}>Sign out</button>
  {:else if session.me === null}
    <a href={session.signInHref()} data-testid="sign-in-link" data-sveltekit-reload>Sign in</a>
  {/if}
</Header>

{#if updated.current}
  <p class="updated" role="status">A new version of Kolab is ready. <button type="button" onclick={() => location.reload()}>Reload</button></p>
{/if}

<main>{@render children()}</main>
