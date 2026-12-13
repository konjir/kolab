<script lang="ts">
  import { teamHome } from '#lib/routes.ts';
  import { session } from '#lib/session.svelte.ts';
  import { keys } from '@konjir/kolab-client/query';
  import { createQuery } from '@tanstack/svelte-query';

  let channels = $state<string[] | undefined>(undefined);
  let checked = $state(0);

  // Every team the person is a member of: one sign-in covers them all (Lee, 2026-12-12).
  const teams = createQuery(() => ({
    queryKey: keys.myTeams(),
    queryFn: async () => (await session.api()).myTeams(),
    enabled: !!session.me,
  }));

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
{#if session.me}
  {#if teams.data}
    <ul data-testid="teams">
      {#each teams.data.teams as t (t.kolab)}
        <li><a href={teamHome(t.kolab)}>{t.kolab}</a>{#if t.unread} <span class="unread" data-testid="unread-{t.kolab}">{t.unread}{t.unread_more ? '+' : ''}</span>{/if}</li>
      {/each}
    </ul>
  {:else if teams.isError}
    <p role="alert">Kolab couldn't list your teams: {teams.error?.message}</p>
  {/if}
  <p>
    <button type="button" onclick={call} data-testid="call">Ask Kolab again</button>
    {#if channels}<span data-testid="channels" data-checked={checked}>{channels.length} channel{channels.length === 1 ? '' : 's'}</span>{/if}
  </p>
{:else if session.me === null}
  <p><a href="/sign-in">Sign in</a> to see your teams.</p>
{/if}
{#if session.error}<p role="alert">Kolab couldn't be asked: {session.error}</p>{/if}

<style>
  .unread { font-size: 0.8rem; padding: 0 0.4rem; border-radius: 1rem; background: var(--accent); color: var(--bg, #fff); }
</style>
