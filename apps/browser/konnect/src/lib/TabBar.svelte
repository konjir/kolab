<!-- The five tabs on a phone's width, along the bottom (the Expo app's (tabs)/_layout.web.tsx). -->
<script lang="ts">
  import { page } from '$app/state';
  import { Icon, type IconName } from '@konjir/browser-ui';
  import { tabOf, teamHome, teamHref, type Tab } from './routes.ts';

  interface Props { team: string; badge?: number }
  let { team, badge = 0 }: Props = $props();
  const tabs = $derived<{ href: string; title: string; icon: IconName; id: Tab }[]>([
    { href: teamHome(team), title: 'Home', icon: 'home', id: 'home' },
    { href: teamHref(team, 'dms'), title: 'DMs', icon: 'dms', id: 'dms' },
    { href: teamHref(team, 'activity'), title: 'Activity', icon: 'activity', id: 'activity' },
    { href: teamHref(team, 'agents'), title: 'Agents', icon: 'agent', id: 'agents' },
    { href: teamHref(team, 'you'), title: 'You', icon: 'you', id: 'you' },
  ]);
  const current = $derived(tabOf(team, page.url.pathname));
</script>

<nav class="tabbar" aria-label="{team}'s tabs">
  {#each tabs as t (t.id)}
    {@const here = current === t.id}
    <a href={t.href} class:here aria-current={here ? 'page' : undefined} data-testid="tab-{t.id}">
      <span class="ic"><Icon name={t.icon} size={24} weight={here ? 2.2 : 1.8} />{#if t.id === 'activity' && badge > 0}<span class="dot"></span>{/if}</span>
      <span>{t.title}</span>
    </a>
  {/each}
</nav>

<style>
  /* The safe area under it is the shell's (the team's layout), above the horizon. */
  .tabbar { display: flex; flex: none; border-top: 1px solid var(--line); background: var(--surface-raised); padding: 4px 0 2px; }
  a { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-height: 48px; padding: 2px 0; color: var(--ink-muted); font-size: var(--fs-xs); font-weight: 600; text-decoration: none; }
  a.here, a:hover { color: var(--accent); }
  .ic { position: relative; }
  .dot { position: absolute; top: -1px; right: -3px; width: 9px; height: 9px; border-radius: 50%; background: var(--boundary); }
</style>
