<!-- One choice of a card's set (the Expo app's ChoiceRow): a radio drawn as a row, ticked when chosen. -->
<script lang="ts">
  import { Icon } from '@konjir/browser-ui';

  interface Props { label: string; detail?: string; chosen: boolean; testid: string; disabled?: boolean; onchoose: () => void }
  let { label, detail, chosen, testid, disabled = false, onchoose }: Props = $props();
</script>

<button type="button" class="k-row" role="radio" aria-checked={chosen} data-testid={testid} {disabled} onclick={onchoose}>
  <span class="k-row-label">{label}{#if detail}<span class="detail">{detail}</span>{/if}</span>
  {#if chosen}<span class="tick"><Icon name="check" /></span>{/if}
</button>

<style>
  .detail { display: block; font-size: var(--fs-sm); font-weight: 400; color: var(--ink-muted); }
  .tick { color: var(--accent); }
  .k-row:disabled { cursor: default; opacity: 0.6; }
</style>
