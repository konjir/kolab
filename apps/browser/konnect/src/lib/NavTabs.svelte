<!--
  Home's two lists as tabs, Chats and Channels (Home.svelte): a segmented control that is a tablist
  as WAI-ARIA's tabs pattern has it. One Tab stop, the chosen tab; the arrow keys, Home and End move
  between the tabs and choose as they go. A tab not chosen carries a dot while something in its list
  is unread, in the boundary's color when it is for you (a direct message, a mention), so nothing
  waits unseen behind it. Each tab controls the panel whose id is `${id}-${tab}-panel`, which Home
  draws.
-->
<script lang="ts" generics="T extends string">
  interface Tab {
    id: T;
    title: string;
    /** Something unread in its list: `alert` when it is for the person, `plain` otherwise. */
    unread?: 'alert' | 'plain';
    /** Said with the dot, to a screen reader: "3 unread". */
    unreadLabel?: string;
  }

  interface Props { id: string; tabs: readonly Tab[]; selected: T; onselect: (tab: T) => void; label: string }
  let { id, tabs, selected, onselect, label }: Props = $props();

  const buttons: HTMLButtonElement[] = $state([]);

  function onkeydown(e: KeyboardEvent, i: number) {
    const n = tabs.length;
    const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onselect(tabs[to].id);
    buttons[to]?.focus();
  }
</script>

<div class="tabs" role="tablist" aria-label={label}>
  {#each tabs as t, i (t.id)}
    {@const on = t.id === selected}
    {@const dot = !on ? t.unread : undefined}
    <button
      bind:this={buttons[i]}
      type="button"
      role="tab"
      id="{id}-{t.id}-tab"
      aria-controls="{id}-{t.id}-panel"
      aria-selected={on}
      tabindex={on ? 0 : -1}
      class:on
      data-testid="nav-tab-{t.id}"
      data-unread={dot}
      onclick={() => onselect(t.id)}
      onkeydown={(e) => onkeydown(e, i)}
    >
      <span>{t.title}</span>
      {#if dot}<span class="dot {dot}" data-testid="nav-tab-{t.id}-unread"></span><span class="sr">, {t.unreadLabel ?? 'unread'}</span>{/if}
    </button>
  {/each}
</div>

<style>
  /* A sunken track with the chosen tab raised out of it: the same in both themes, on desk and phone. */
  .tabs { display: flex; gap: 2px; padding: 2px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-sunken); }
  button { position: relative; flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-width: 0; min-height: calc(var(--tap) - 6px); padding: 0 10px; border: 1px solid transparent; border-radius: calc(var(--r-md) - 2px); background: none; color: var(--ink-muted); font-size: var(--fs-sm); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; cursor: pointer; }
  button:hover:not(.on) { background: var(--accent-soft); color: var(--ink); }
  button.on { background: var(--surface-raised); border-color: var(--line-strong); color: var(--ink); box-shadow: 0 1px 2px rgb(0 0 0 / 0.12); }
  .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; }
  .dot.alert { background: var(--boundary); }
  .dot.plain { background: var(--ink-muted); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (prefers-reduced-motion: no-preference) { button { transition: background-color 0.15s var(--ease), color 0.15s var(--ease); } }
</style>
