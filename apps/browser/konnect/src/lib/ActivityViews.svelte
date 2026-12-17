<!--
  Activity's two views, side by side in its header: the grid (`/<team>/activity`) and the list of
  mentions (`/<team>/mentions`). Choosing one remembers it for the person (activity-view.ts).
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import { chooseView, type ActivityView } from './activity-view.ts';
  import { teamHref } from './routes.ts';

  interface Props { team: string; actor: string | undefined; here: ActivityView }
  let { team, actor, here }: Props = $props();
</script>

<nav class="views" aria-label="Show Activity as">
  <a href={teamHref(team, 'activity')} class:here={here === 'grid'} aria-current={here === 'grid' ? 'page' : undefined}
    onclick={() => chooseView(actor, 'grid')} data-testid="view-grid"><Icon name="cards" size={16} weight={2} />Grid</a>
  <a href={teamHref(team, 'mentions')} class:here={here === 'list'} aria-current={here === 'list' ? 'page' : undefined}
    onclick={() => chooseView(actor, 'list')} data-testid="view-list"><Icon name="instructions" size={16} weight={2} />List</a>
</nav>

<style>
  .views { display: inline-flex; flex: none; padding: 2px; border: 1px solid var(--line-strong); border-radius: var(--r-full); background: var(--surface-raised); }
  a { display: inline-flex; align-items: center; gap: 6px; min-height: calc(var(--tap) - 6px); padding: 0 12px; border-radius: var(--r-full); color: var(--ink-muted); font-size: var(--fs-sm); font-weight: 600; text-decoration: none; }
  a:hover { color: var(--ink); background: var(--accent-soft); }
  a.here { background: var(--accent-soft-strong); color: var(--ink); }
  a:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
</style>
