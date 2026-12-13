<!--
  Checks of konnect's machinery, for its end-to-end tests and for trying it by hand, out of the
  app's own screens (`/dev`, one of the root's own addresses, KONNECT_ROOT_ADDRESSES): who is signed
  in, a signed-in call to Kolab's /mcp, the person's teams, and Kit 3's `goto`, which rejects an
  address that isn't one of the app's routes.
-->
<script lang="ts">
  import { goto } from '$app/navigation';
  import { session } from '#lib/session.svelte.ts';
  import { myTeamsQuery } from '#lib/queries.svelte.ts';
  import { teamHome } from '#lib/routes.ts';

  const teams = myTeamsQuery();
  let channels = $state<string[] | undefined>(undefined);
  let checked = $state(0);
  let address = $state('');
  let refused = $state('');

  /** A signed-in call to Kolab's /mcp: who this is, and the team's channels. */
  async function call() {
    await session.check();
    if (!session.me) return;
    try { channels = (await (await session.api()).channels()).channels.map((c) => c.channel); } catch { channels = undefined; }
    checked++;
  }

  /** goto, saying what it refused rather than throwing. */
  async function tryGoto() {
    refused = '';
    try { await goto(address); } catch (e) { refused = `goto refused ${address}: ${e instanceof Error ? e.message : String(e)}`; }
  }
</script>

<svelte:head><title>Checks · konnect</title></svelte:head>
<div class="k-screen"><div class="k-screen-body">
  <h1 class="k-title">Checks</h1>
  <p class="k-body">
    {#if session.me}<span data-testid="who">{session.me.actor} in {session.me.kolab}</span>{:else if session.me === null}<a href="/sign-in?next=%2Fdev" data-testid="sign-in-link">Sign in</a>{:else}Asking Kolab…{/if}
  </p>
  {#if teams.data}
    <ul data-testid="teams">
      {#each teams.data.teams as t (t.kolab)}<li><a href={teamHome(t.kolab)}>{t.kolab}</a> <span data-testid="unread-{t.kolab}">{t.unread}</span></li>{/each}
    </ul>
  {/if}
  <p>
    <button type="button" class="kb line small" onclick={call} data-testid="call">Ask Kolab again</button>
    {#if channels}<span data-testid="channels" data-checked={checked}>{channels.length} channel{channels.length === 1 ? '' : 's'}</span>{/if}
  </p>
  <form onsubmit={(e) => { e.preventDefault(); void tryGoto(); }}>
    <input class="k-input" bind:value={address} aria-label="Address" data-testid="goto-address" />
    <button type="submit" class="kb line small" data-testid="goto">goto</button>
  </form>
  {#if refused}<p role="alert" data-testid="refused">{refused}</p>{/if}
  {#if session.me}<button type="button" class="kb line small" onclick={() => session.signOut()}>Sign out</button>{/if}
</div></div>
