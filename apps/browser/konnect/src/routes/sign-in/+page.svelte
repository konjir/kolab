<script lang="ts">
  import { page } from '$app/state';
  import { session } from '#lib/session.svelte.ts';

  // Kolab sends the page back here with signin_error when the sign-in didn't finish.
  const error = $derived(page.url.searchParams.get('signin_error'));
  const href = $derived(session.signInHref(page.url.searchParams.get('next') ?? '/'));
</script>

<svelte:head><title>Sign in · konnect</title></svelte:head>
<h1>Sign in</h1>
{#if error}<p role="alert" data-testid="signin-error">{error}</p>{/if}
{#if session.me}
  <p>You're signed in as {session.me.actor}, in {session.me.kolab}.</p>
{:else if href}
  <p>konnect signs you in with Kolab: one sign-in for konnect and Kolab's own pages.</p>
  <p><a href={href} data-testid="sign-in-with-kolab" data-sveltekit-reload>Sign in with Kolab</a></p>
{:else}
  <p>konnect doesn't know where Kolab is.</p>
{/if}
