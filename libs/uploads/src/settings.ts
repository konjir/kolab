/**
 * The uploads module's settings, which an admin of the installation changes
 * (konjir_admin_set_setting; docs/plans/konnect-uploads.md, "Limits").
 */
import type { SettingDefinition, SettingsRegistry } from './host.js';

const MB = 1024 * 1024;

const whole = (min: number, max: number, what: string) => (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Error(`a whole number of ${what} from ${min} to ${max}`);
  return v;
};

export interface UploadSettings {
  maxBytes: SettingDefinition<number>;
  teamQuotaBytes: SettingDefinition<number | null>;
  perMessage: SettingDefinition<number>;
}

/** The most uploads.max_bytes may be: an upload is held whole in memory between its request and the store. */
export const MAX_UPLOAD_BYTES = 100 * MB;

/** Defines the module's keys in the installation's settings, once, and gives them back to read. */
export function defineUploadSettings(settings: SettingsRegistry): UploadSettings {
  return {
    maxBytes: settings.define({
      key: 'uploads.max_bytes',
      about: 'The largest file a message may carry, in bytes: an upload is held in the server\'s memory until it is stored, so this bounds what one request holds (25 MB; 100 MB at most).',
      default: 25 * MB,
      check: whole(1024, MAX_UPLOAD_BYTES, 'bytes'),
    }),
    teamQuotaBytes: settings.define<number | null>({
      key: 'uploads.team_quota_bytes',
      about: 'The most bytes one team\'s uploads may take in all, pending ones counted (10 GB), or null for no limit.',
      default: 10 * 1024 * MB,
      check: (v) => (v === null ? null : whole(MB, 1024 * 1024 * MB, 'bytes')(v)),
    }),
    perMessage: settings.define({
      key: 'uploads.per_message',
      about: 'The most files one message may carry (10).',
      default: 10,
      check: whole(1, 50, 'files'),
    }),
  };
}
