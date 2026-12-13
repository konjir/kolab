<script lang="ts">
  /** The button that reads a list's next page, while it has one. */
  let { more, busy, what }: { more?: () => void; busy: boolean; what: string } = $props();
</script>

{#if more}<div class="edit-row"><button type="button" class="btn" disabled={busy} onclick={more}>{busy ? 'Reading…' : `More ${what}`}</button></div>{/if}
