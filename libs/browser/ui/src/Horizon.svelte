<!--
  The brand's horizon along the bottom edge of an app's window: five bands, the sky from its zenith
  to the field (libs/brand), 3, 2, 1, 2 and 3 pixels tall, as konnect's Expo app laid it over the
  bottom of the screen. It covers nothing a pointer needs, and assistive technology skips it.
-->
<div class="kj-app-horizon" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>

<style>
  .kj-app-horizon { position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; pointer-events: none; display: flex; flex-direction: column; }
  i { display: block; }
  i:nth-child(1) { height: 3px; background: var(--sky-zenith); }
  i:nth-child(2) { height: 2px; background: var(--sky-veil); }
  i:nth-child(3) { height: 1px; background: var(--sky-glow); }
  i:nth-child(4) { height: 2px; background: var(--sky-horizon); }
  i:nth-child(5) { height: 3px; background: var(--sky-field); }
</style>
