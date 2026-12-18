import type { ChannelPurgeHook } from '@konjir/engine';
import type { Pins } from '@konjir/pins';
import { PINS, PinTools } from './tools.js';

/**
 * Pins in konnect's server (docs/plans/konnect-pins.md): everything of theirs here is in this
 * folder, over the module that does the work (libs/pins). They have tools alone, no routes: the app
 * and the command line both call them over /mcp. The server meets them in a few places, each one
 * line, so a fork that doesn't want pins takes those out with this folder: its module (makePins)
 * and its sweep (startPinSweep) in startServer, and its providers (pinProviders) and its channel-purge
 * hook (pinPurgeHook) in KonnectServerModule.
 */
export { engineHost, makePins } from './host.js';
export { PINS, PinTools, pinFail } from './tools.js';

export const pinProviders = (pins: Pins) => [{ provide: PINS, useValue: pins }, PinTools];

/**
 * What pins keep of a channel, which go with it when it is purged (Konnect.onChannelPurged, migration
 * 0076): its pins, counted as `pins` in what a deletion says. A deleted channel's pins are neither
 * listed nor changed meanwhile (its conversation can't be read), and come back with it on a restore.
 */
export const pinPurgeHook = (pins: Pins): ChannelPurgeHook => ({
  name: 'pins',
  count: (q, team, channel) => pins.inChannel(q, team, channel),
  purge: (tx, team, channel) => pins.purgeChannel(tx, team, channel),
});

/**
 * Deletes pins whose end date has passed (Pins.sweep), every `ms` (a minute). Each sweep's work is
 * idempotent, so two servers at once only repeat a little. Gives back what stops it.
 */
export function startPinSweep(pins: Pins, ms = 60_000, log: (e: unknown) => void = () => undefined): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    pins.sweep().catch(log).finally(() => { running = false; });
  };
  const timer = setInterval(tick, ms);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
