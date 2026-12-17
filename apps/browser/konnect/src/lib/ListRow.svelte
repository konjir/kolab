<!--
  A row of a list of conversations, Slack's way (the Expo app's ListRow): a picture at the left,
  the name, bold while something is unread, a line of what was said last under it, and the time
  and a badge at the right. `tone` colours that line: `alert` for what needs you.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Badge } from '@konjir/browser-ui';

  interface Props {
    href?: string;
    leading: Snippet;
    title: string;
    subtitle?: string;
    tone?: 'alert';
    time?: string;
    unread?: boolean;
    badge?: number;
    badgeMore?: boolean;
    current?: boolean;
    testid?: string;
    label?: string;
  }
  let { href, leading, title, subtitle, tone, time, unread = false, badge = 0, badgeMore = false, current = false, testid, label }: Props = $props();
</script>

<svelte:element this={href ? 'a' : 'div'} {href} class="lr" class:unread class:current data-testid={testid} aria-current={current ? 'page' : undefined} aria-label={label}>
  {@render leading()}
  <span class="text">
    <span class="top">
      <span class="title">{title}</span>
      {#if time}<span class="time">{time}</span>{/if}
    </span>
    {#if subtitle || badge}
      <span class="top">
        <span class="sub" class:alert={tone === 'alert'}>{subtitle ?? ''}</span>
        <Badge count={badge} more={badgeMore} />
      </span>
    {/if}
  </span>
</svelte:element>

<style>
  .lr { display: flex; align-items: center; gap: 12px; min-height: 56px; box-sizing: border-box; padding: 8px 14px; color: var(--ink); text-decoration: none; }
  a.lr:hover { background: var(--accent-soft); color: var(--ink); }
  .lr.current { background: var(--accent-soft-strong); box-shadow: inset 3px 0 var(--accent); color: var(--ink); }
  .lr.current .title { color: var(--ink); font-weight: 600; }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .top { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-md); font-weight: 500; color: var(--ink-muted); }
  .unread .title { font-weight: 700; color: var(--ink); }
  .time { font-size: var(--fs-xs); color: var(--ink-muted); flex: none; }
  .sub { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); color: var(--ink-muted); }
  .sub.alert { color: var(--boundary); font-weight: 600; }
</style>
