<!-- One of the items' glyphs (glyphs.ts), drawn as konnect's own icons are (@konjir/browser-ui's Icon). -->
<script lang="ts">
  import { GLYPHS, type GlyphName } from './glyphs.ts';

  interface Props { name: GlyphName; size?: number; label?: string }
  let { name, size = 16, label }: Props = $props();
</script>

<svg class="kj-icon ki-glyph" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linecap="round" stroke-linejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
  {#each GLYPHS[name] as d (d)}<path {d}></path>{/each}
</svg>

<style>
  .ki-glyph { display: block; flex: none; }
</style>
