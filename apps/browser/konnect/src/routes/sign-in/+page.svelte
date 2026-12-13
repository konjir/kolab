<script lang="ts">
  import { page } from '$app/state';
  import { session } from '#lib/session.svelte.ts';
  import Welcome from '#lib/Welcome.svelte';

  // Kolab sends the page back here with signin_error when the sign-in didn't finish.
  const error = $derived(page.url.searchParams.get('signin_error'));
  const href = $derived(session.signInHref(page.url.searchParams.get('next') ?? '/'));
</script>

<svelte:head><title>Sign in · konnect</title></svelte:head>
<Welcome testid="sign-in">
  {#if error}<p class="k-problem" role="alert" data-testid="signin-error">{error}</p>{/if}
  {#if session.me}
    <p class="small">You're signed in as {session.me.actor}, in {session.me.kolab}.</p>
    <a class="kb line" href="/">Open konnect</a>
  {:else if href}
    <a class="kb fill" href={href} data-testid="sign-in-with-kolab" data-sveltekit-reload>Sign in with Kolab</a>
    <p class="small">Kolab's page opens: sign in there with GitHub, then pick a team. One sign-in covers konnect and Kolab's own pages.</p>
  {:else}
    <p class="k-problem">konnect doesn't know where Kolab is.</p>
  {/if}
</Welcome>
