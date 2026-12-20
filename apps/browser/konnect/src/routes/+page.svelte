<!--
  konnect's start (the installed app's start_url): signed in, the team last open here, else the one
  the sign-in is in; signed out, the way to sign in.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { teamHome } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';
  import Welcome from '#lib/Welcome.svelte';

  $effect(() => {
    const me = session.me;
    if (!me) return;
    void goto(teamHome(localStorage.getItem('konnect.team') ?? me.team), { replace: true });
  });
</script>

<svelte:head><title>konnect</title></svelte:head>

{#if session.me === null}
  <Welcome testid="sign-in-screen">
    <a class="kb fill" href="/sign-in" data-testid="sign-in-link">Sign in</a>
    {#if session.error}<p class="k-problem" role="alert">konnect couldn't be asked: {session.error}</p>{/if}
  </Welcome>
{:else if session.me === undefined && session.error}
  <Welcome><p class="k-problem" role="alert">konnect couldn't be asked: {session.error}</p></Welcome>
{/if}
