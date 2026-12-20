<script lang="ts">
  import { page } from '$app/state';
  import { session } from '#lib/session.svelte.ts';
  import Welcome from '#lib/Welcome.svelte';

  // The server sends the page back here with signin_error when the sign-in didn't finish.
  const error = $derived(page.url.searchParams.get('signin_error'));
  const href = $derived(session.signInHref(page.url.searchParams.get('next') ?? '/'));
</script>

<svelte:head><title>Sign in · konnect</title></svelte:head>
<Welcome testid="sign-in">
  {#if error}<p class="k-problem" role="alert" data-testid="signin-error">{error}</p>{/if}
  {#if session.me}
    <p class="small">You're signed in as {session.me.actor}, in {session.me.team}.</p>
    <a class="kb line" href="/">Open konnect</a>
  {:else if href}
    <a class="kb fill" href={href} data-testid="sign-in-button" data-sveltekit-reload>
      <!-- GitHub's mark, drawn in the button's own color. -->
      <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"></path></svg>
      Continue with GitHub
    </a>
    <p class="small">Then pick a team. One sign-in covers all your teams.</p>
  {:else}
    <p class="k-problem">konnect doesn't know where its server is.</p>
  {/if}
</Welcome>
