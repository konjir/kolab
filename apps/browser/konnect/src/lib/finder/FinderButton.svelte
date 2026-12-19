<!--
  The finder's one way in on Home (docs/plans/konnect-streamline.md, 3): a button that looks like a
  field, the magnifier inside it, "Find or search", and the shortcut, ⌘K on a Mac and Ctrl K
  elsewhere, which the team's layout listens for. Nobody types in the sidebar, so it never rearranges.
-->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';
  import { onMac, openFinder } from './finder.svelte.ts';

  const mac = onMac();
</script>

<button type="button" class="find" data-testid="finder-open" aria-haspopup="dialog" aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'} onclick={openFinder}>
  <Icon name="search" size={18} />
  <span class="words">Find or search</span>
  <kbd class="keys" aria-hidden="true">{mac ? '⌘K' : 'Ctrl K'}</kbd>
</button>

<style>
  .find { display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: 100%; height: 40px; padding: 0 10px 0 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--surface-raised); color: var(--ink-muted); font: inherit; font-size: var(--fs-md); text-align: left; cursor: pointer; }
  .find:hover { border-color: var(--accent); color: var(--ink); }
  .find:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .words { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .keys { flex: none; padding: 1px 6px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-sunken); font-family: var(--font-sans); font-size: var(--fs-xs); color: var(--ink-muted); }
  @media (pointer: coarse) { .find { height: 44px; } .keys { display: none; } }
</style>
