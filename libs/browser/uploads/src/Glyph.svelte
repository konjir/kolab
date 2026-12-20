<!-- One of the module's icons (glyphs.ts), drawn as konnect's own are (@konjir/browser-ui's Icon). -->
<script lang="ts">
  import { GLYPHS, type GlyphName } from './glyphs.ts';

  interface Props { name: GlyphName; size?: number; label?: string }
  let { name, size = 18, label }: Props = $props();
</script>

<svg class="kj-icon ku-glyph" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linecap="round" stroke-linejoin="round" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}>
  {#each GLYPHS[name] as d (d)}<path {d}></path>{/each}
</svg>

<style>
  .ku-glyph { display: block; flex: none; }
</style>
