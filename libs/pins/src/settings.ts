/**
 * The pins module's settings, which an admin of the installation changes
 * (konjir_admin_set_setting; docs/plans/konnect-pins.md).
 */
import type { SettingDefinition, SettingsRegistry } from './host.js';

export interface PinSettings {
  perConversation: SettingDefinition<number>;
}

/** Defines the module's keys in the installation's settings, once, and gives them back to read. */
export function definePinSettings(settings: SettingsRegistry): PinSettings {
  return {
    perConversation: settings.define({
      key: 'pins.per_conversation',
      about: 'The most pins one conversation (a channel, or a direct conversation) holds at once (50).',
      default: 50,
      check: (v) => {
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 500) throw new Error('a whole number of pins from 1 to 500');
        return v;
      },
    }),
  };
}
