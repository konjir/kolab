<script lang="ts">
  import { page } from '$app/state';
  import { teamHome, teamHref } from '#lib/routes.ts';
  import { listenTo } from '#lib/kolab.ts';
  import { session } from '#lib/session.svelte.ts';
  import { onTeamUpdate } from '@konjir/kolab-client/query';
  import { useQueryClient } from '@tanstack/svelte-query';

  let { data, children } = $props();
  const qc = useQueryClient();
  let live = $state(false);
  // The live stream, while the signed-in person's team's screens are open: each update re-reads its queries.
  $effect(() => {
    const team = data.team;
    if (session.me?.kolab !== team) return;
    const stop = listenTo(onTeamUpdate(qc, team), (open) => { live = open; });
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
{@render children()}

<style>
  .live { color: var(--accent); }
  .tabs { display: flex; gap: 1rem; padding-bottom: 0.5rem; border-bottom: 1px solid var(--line); margin-bottom: 1rem; }
</style>
