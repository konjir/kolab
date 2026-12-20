<!--
  The brand's horizon along the bottom edge of an app's window: five bands, the sky from its zenith
  to the field (libs/brand), 3, 2, 1, 2 and 3 pixels tall, as konnect's Expo app laid it over the
  bottom of the screen; `slim`, a pixel each, under screens that are worked in rather than looked
  at. It sits above a phone's home indicator (the safe area under it), covers nothing a pointer
  needs, and assistive technology skips it. Its height is --kj-horizon-h, for the layout above it.
-->
<script lang="ts">
  let { slim = false }: { slim?: boolean } = $props();
</script>

<div class="kj-app-horizon" class:slim aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>

<style>
  :global(:root) { --kj-horizon-h: 11px; }
  :global(:root:has(.kj-app-horizon.slim)) { --kj-horizon-h: 5px; }
  .kj-app-horizon { position: fixed; left: 0; right: 0; bottom: env(safe-area-inset-bottom, 0px); z-index: 50; pointer-events: none; display: flex; flex-direction: column; }
  i { display: block; }
  i:nth-child(1) { height: 3px; background: var(--sky-zenith); }
  i:nth-child(2) { height: 2px; background: var(--sky-veil); }
  i:nth-child(3) { height: 1px; background: var(--sky-glow); }
  i:nth-child(4) { height: 2px; background: var(--sky-horizon); }
  i:nth-child(5) { height: 3px; background: var(--sky-field); }
  .slim i { height: 1px; }
</style>
