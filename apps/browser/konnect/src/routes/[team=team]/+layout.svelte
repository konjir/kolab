<script lang="ts">
  import { page } from '$app/state';
  import { teamHome, teamHref } from '#lib/routes.ts';
  import { listenTo } from '#lib/kolab.ts';
  import { session } from '#lib/session.svelte.ts';
  import { McpHttpError } from '@konjir/kolab-client/mcp';
  import { keys, onTeamUpdate } from '@konjir/kolab-client/query';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';

  let { data, children } = $props();
  const qc = useQueryClient();
  let live = $state(false);
  // One sign-in covers every team the person is in (Lee, 2026-12-12): who they are here, asked in this team.
  const me = createQuery(() => ({
    queryKey: keys.me(data.team),
    queryFn: async () => (await session.api(data.team)).whoami(),
    enabled: !!session.me,
    retry: (n: number, e: Error) => !(e instanceof McpHttpError && e.status === 403) && n < 1,
  }));
  // A team the person isn't a member of: Kolab refuses it (403), and nothing of it shows.
  const refused = $derived(me.error instanceof McpHttpError && me.error.status === 403 ? me.error.message : undefined);
  // The live stream, while the team's screens are open and the person is a member: each update re-reads its queries.
  $effect(() => {
    const team = data.team;
    if (!session.me || refused || !me.data) return;
    const stop = listenTo(team, onTeamUpdate(qc, team), (open) => { live = open; });
    return () => { stop(); live = false; };
  });
  const tabs = $derived([
    { href: teamHome(data.team), label: 'Home' },
    { href: teamHref(data.team, 'dms'), label: 'DMs' },
    { href: teamHref(data.team, 'activity'), label: 'Activity' },
    { href: teamHref(data.team, 'search'), label: 'Search' },
    { href: teamHref(data.team, 'you'), label: 'You' },
    { href: teamHref(data.team, 'notifications'), label: 'Notifications' },
  ]);
</script>

<nav class="tabs" aria-label="{data.team}'s screens">
  <strong data-testid="team">{data.team}</strong>
  <span class="live" data-testid="live" data-open={live} title={live ? 'Live' : 'Not live'}>{live ? '●' : '○'}</span>
  {#each tabs as t (t.href)}
    <a href={t.href} aria-current={page.url.pathname === t.href ? 'page' : undefined}>{t.label}</a>
  {/each}
</nav>
{#if refused}
  <p role="alert" data-testid="not-member">You aren't a member of {data.team}. <a href="/">Your teams</a></p>
{:else}
  {@render children()}
{/if}

<style>
  .live { color: var(--accent); }
  .tabs { display: flex; gap: 1rem; padding-bottom: 0.5rem; border-bottom: 1px solid var(--line); margin-bottom: 1rem; }
</style>
