/**
 * The installation's own settings (migration 0073; docs/plans/konnect-artifacts.md, "Admin
 * settings"): values an admin of this konnect sets for every team, kept in the database so every
 * server of the installation reads the same ones.
 *
 * A module of konnect's defines its keys (`define`), each with its default, a check of what may be
 * set and a line saying what it is; nothing else may be set. A key with no row has its default. An
 * admin lists them (`list`) and sets one (`set`, `null` restoring the default), as the admin verbs
 * konjir_admin_settings and konjir_admin_set_setting do; who set one is the audit log's
 * (setting.changed), which the caller writes.
 *
 * Values are read through a short cache (`cacheMs`, 10 seconds), so a change reaches every server
 * within it, and at once on the server that made it.
 */
import type { Db } from '@konjir/db';

/** One setting a module defines. */
export interface SettingDefinition<T = unknown> {
  key: string;
  /** What it is, for the admin verbs' list. */
  about: string;
  default: T;
  /** Says what is wrong with a value, or returns it as kept (normalised). */
  check(value: unknown): T;
}

/** A setting as the admin verbs list it. */
export interface SettingView {
  key: string; about: string; value: unknown; default: unknown; set_at: string | null;
}

/** A value an admin can't set: the key isn't defined, or the value isn't one it takes. */
export class SettingError extends Error { override name = 'SettingError'; }

const KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

export class Settings {
  private readonly defined = new Map<string, SettingDefinition>();
  private cache: { at: number; rows: Map<string, { value: unknown; set_at: string }> } | undefined;
  cacheMs = 10_000;

  constructor(private readonly db: Db, private readonly now: () => number = Date.now) {}

  /**
   * Defines a key, by the module that reads it. The same module defining it again (a second server
   * over one konnect, as tests start) gets the first definition back; another default or meaning
   * under a key already taken is refused, so two modules never share one by accident.
   */
  define<T>(d: SettingDefinition<T>): SettingDefinition<T> {
    if (!KEY.test(d.key)) throw new Error(`a setting's key is dotted lowercase words, such as artifacts.max_version_bytes, not ${d.key}`);
    const had = this.defined.get(d.key);
    if (had && had.about === d.about && JSON.stringify(had.default) === JSON.stringify(d.default)) return had as SettingDefinition<T>;
    if (had) throw new Error(`setting ${d.key} is defined twice, differently`);
    d.check(d.default);
    this.defined.set(d.key, d as SettingDefinition);
    return d;
  }

  /** A setting's value: the one set, else its default. */
  async get<T>(d: SettingDefinition<T> | string): Promise<T> {
    const def = typeof d === 'string' ? this.defined.get(d) : d;
    if (!def) throw new Error(`no setting ${String(d)} is defined`);
    const row = (await this.rows()).get(def.key);
    if (row === undefined) return def.default as T;
    // A value kept by an older check that this one refuses falls back to the default, never breaks a read.
    try { return def.check(row.value) as T; } catch { return def.default as T; }
  }

  /** Every defined setting, by key, with its value, its default and who set it. */
  async list(): Promise<SettingView[]> {
    const rows = await this.rows(true);
    return [...this.defined.values()].sort((a, b) => a.key.localeCompare(b.key)).map((d) => {
      const r = rows.get(d.key);
      return { key: d.key, about: d.about, value: r ? r.value : d.default, default: d.default, set_at: r?.set_at ?? null };
    });
  }

  /** Sets a key, or with `null` restores its default. Returns the value now in force. */
  async set(key: string, value: unknown): Promise<{ key: string; value: unknown; was: unknown }> {
    const d = this.defined.get(key);
    if (!d) throw new SettingError(`no setting ${key}: konjir_admin_settings lists them`);
    const was = await this.get(d);
    if (value === null) {
      await this.db.query(`delete from installation_setting where key = $1`, [key]);
    } else {
      let kept: unknown;
      try { kept = d.check(value); } catch (e) { throw new SettingError(`${key}: ${(e as Error).message}`); }
      await this.db.query(
        `insert into installation_setting(key, value) values ($1, $2::jsonb)
         on conflict (key) do update set value = excluded.value, set_at = now()`,
        [key, JSON.stringify(kept)]);
    }
    this.cache = undefined;
    return { key, value: await this.get(d), was };
  }

  private async rows(fresh = false) {
    if (!fresh && this.cache && this.now() - this.cache.at < this.cacheMs) return this.cache.rows;
    const r = await this.db.query<{ key: string; value: unknown; set_at: Date | string }>(
      `select key, value, set_at from installation_setting`);
    const rows = new Map(r.rows.map((x) => [x.key, { value: x.value, set_at: new Date(x.set_at).toISOString() }]));
    this.cache = { at: this.now(), rows };
    return rows;
  }
}
