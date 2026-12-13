<!-- Where a write goes: "Every team", the base, or "<team> only", the person's layer for this team, read over the base (the Expo app's LayerSwitch). -->
<script lang="ts">
  import type { ConfigLayer } from '@konjir/types';
  import { layerLabel } from '../agent-config.ts';
  import Choice from './Choice.svelte';

  interface Props { team: string; value: ConfigLayer; onchange: (l: ConfigLayer) => void; testid?: string; layers?: readonly ConfigLayer[]; label?: string }
  let { team, value, onchange, testid = 'layer', layers = ['base', 'team'], label = 'Where it goes' }: Props = $props();
</script>

<div role="radiogroup" aria-label={label} class="group">
  {#each layers as l (l)}
    <Choice testid="{testid}-{l}" label={layerLabel(l, team)} chosen={value === l} onchoose={() => onchange(l)} />
  {/each}
</div>

<style>
  .group > :global(* + *) { border-top: 1px solid var(--line); }
</style>
