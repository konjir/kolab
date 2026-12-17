<!--
  Making an artifact from nothing (docs/plans/konnect-artifacts.md, "Making one"): a button of its
  own, beside the composer's attach button, and with its words in the bar of an artifacts list.
  It only asks: the app opens PublishDialog with an empty draft.
-->
<script lang="ts">
  import Glyph from './Glyph.svelte';

  interface Props {
    onclick: () => void;
    /** Its words beside the icon (a bar's), not only its icon (the composer's). */
    words?: boolean;
    disabled?: boolean;
  }
  let { onclick, words = false, disabled = false }: Props = $props();
</script>

<button type="button" class="ka-tool ka-new" class:words aria-label={words ? undefined : 'New artifact'} title="New artifact" {disabled} {onclick} data-testid="new-artifact">
  <Glyph name="create" size={20} />{#if words}<span>New artifact</span>{/if}
</button>

<style>
  .ka-new:not(.words) { width: var(--tap, 36px); height: var(--tap, 36px); padding: 0; }
  .ka-new.words { color: var(--ink); }
</style>
