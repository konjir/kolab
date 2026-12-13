<script lang="ts">
  import { teamHome } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';

  let channels = $state<string[] | undefined>(undefined);
  let checked = $state(0);

  /** A signed-in call to Kolab's /mcp: who this is, and the team's channels. */
  async function call() {
    await session.check();
    if (!session.me) return;
    try {
      channels = (await (await session.api()).channels()).channels.map((c) => c.channel);
    } catch { channels = undefined; }
    checked++;
  }
</script>

<svelte:head><title>konnect</title></svelte:head>

<h1>Your teams</h1>
<ul>
  <li><a href={teamHome('hub')}>hub</a></li>
  <li><a href={teamHome('ops')}>ops</a></li>
</ul>
{#if session.me}
  <ul>
    <li><a href={teamHome(session.me.kolab)} data-testid="my-team">{session.me.kolab}</a> ({session.me.role})</li>
  </ul>
  <p>
    <button type="button" onclick={call} data-testid="call">Ask Kolab again</button>
    {#if channels}<span data-testid="channels" data-checked={checked}>{channels.length} channel{channels.length === 1 ? '' : 's'}</span>{/if}
  </p>
{:else if session.me === null}
  <p><a href="/sign-in">Sign in</a> to see your teams.</p>
{/if}
{#if session.error}<p role="alert">Kolab couldn't be asked: {session.error}</p>{/if}
