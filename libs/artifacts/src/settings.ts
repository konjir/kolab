/**
 * The artifacts module's settings, which an admin of the installation changes
 * (konjir_admin_set_setting; docs/plans/konnect-artifacts.md, "Limits" and "Admin settings").
 */
import { checkScriptSources, DEFAULT_SCRIPT_SOURCES } from './frame.js';
import { KINDS, type ArtifactKind } from './kinds.js';
import type { SettingDefinition, SettingsRegistry } from './host.js';

const MB = 1024 * 1024;

const wholeBytes = (min: number, max: number) => (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Error(`a whole number of bytes from ${min} to ${max}`);
  return v;
};

export interface ArtifactSettings {
  maxVersionBytes: SettingDefinition<number>;
  teamQuotaBytes: SettingDefinition<number | null>;
  publicKinds: SettingDefinition<ArtifactKind[]>;
  scriptSources: SettingDefinition<string[]>;
}

/** Defines the module's keys in the installation's settings, once, and gives them back to read. */
export function defineArtifactSettings(settings: SettingsRegistry): ArtifactSettings {
  return {
    maxVersionBytes: settings.define({
      key: 'artifacts.max_version_bytes',
      about: 'The largest version of an artifact, in bytes: every upload passes through the server, so this bounds what one request holds (25 MB).',
      default: 25 * MB,
      check: wholeBytes(1024, 1024 * MB),
    }),
    teamQuotaBytes: settings.define<number | null>({
      key: 'artifacts.team_quota_bytes',
      about: 'The most bytes one team\'s artifacts may take in all, every version counted, or null for no limit (the default).',
      default: null,
      check: (v) => (v === null ? null : wholeBytes(MB, 1024 * 1024 * MB)(v)),
    }),
    publicKinds: settings.define<ArtifactKind[]>({
      key: 'artifacts.public_kinds',
      about: `Which kinds of artifact may have a public link (every kind by default): leave out file, for one, so this installation isn't a file host. The kinds: ${KINDS.join(', ')}.`,
      default: [...KINDS],
      check: (v) => {
        if (!Array.isArray(v) || v.some((k) => !(KINDS as readonly string[]).includes(k as string))) throw new Error(`a list of kinds, from ${KINDS.join(', ')}`);
        return [...new Set(v as ArtifactKind[])];
      },
    }),
    scriptSources: settings.define<string[]>({
      key: 'artifacts.script_sources',
      about: 'Where an HTML artifact may load scripts from, besides its own page: https origins (or origins with a path). By default the CDNs Claude\'s artifacts use.',
      default: [...DEFAULT_SCRIPT_SOURCES],
      check: checkScriptSources,
    }),
  };
}
