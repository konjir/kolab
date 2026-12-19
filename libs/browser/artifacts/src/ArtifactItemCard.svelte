<!-- An artifact a message refers to on a line of its own, as references draw it (items.ts): its card, at the version the link names. -->
<script lang="ts">
  import type { ItemCardProps } from '@konjir/browser-items';
  import ArtifactCard from './ArtifactCard.svelte';

  let { item, ref }: ItemCardProps = $props();
</script>

<ArtifactCard id={item.id} version={ref.version} />
