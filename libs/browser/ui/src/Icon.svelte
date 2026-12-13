<script lang="ts">
  import { ICONS, type IconName } from './icons.ts';

  interface Props {
    name: IconName;
    /** Its width and height, in CSS pixels. */
    size?: number;
    /** Said for it; without one it is decoration, hidden from assistive technology. */
    label?: string;
    /** The stroke's width on the icon's 24-point grid. */
    weight?: number;
  }
  let { name, size = 20, label, weight = 1.8 }: Props = $props();
</script>

<svg
  class="kj-icon"
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="none"
  stroke="currentColor"
  stroke-width={weight}
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
>
  {#each ICONS[name] as d (d)}<path {d}></path>{/each}
</svg>

<style>
  .kj-icon { display: block; flex: none; }
</style>
