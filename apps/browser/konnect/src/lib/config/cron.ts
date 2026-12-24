/**
 * When a schedule fires, as konnect's CLI works it out (apps/konnect/src/schedule.ts): its cron
 * lines, read and followed in their time zone, so the app can check one as it is typed and say when
 * it next comes. An app never imports from another, so this is a copy: test/schedules.test.ts holds
 * everything from the first rule down to the CLI's own text, so the two can't drift.
 */
import { MAX_SCHEDULE_CRON, MIN_SCHEDULE_EVERY_S } from '@konjir/types';

/** The least a schedule waits between firings. */
const MIN_EVERY_MS = MIN_SCHEDULE_EVERY_S * 1000;

// ---- cron ----------------------------------------------------------------------------------------

export interface Cron { minute: Set<number>; hour: Set<number>; dom: Set<number>; month: Set<number>; dow: Set<number>; domAny: boolean; dowAny: boolean }

const field = (text: string, lo: number, hi: number): Set<number> | undefined => {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) return undefined;
    const from = m[1] === '*' ? lo : Number(m[2]);
    const to = m[1] === '*' ? hi : m[3] !== undefined ? Number(m[3]) : m[4] !== undefined ? hi : from;
    const step = m[4] !== undefined ? Number(m[4]) : 1;
    if (from < lo || to > hi || from > to || step < 1) return undefined;
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return out.size ? out : undefined;
};

/** A cron line of five fields: numbers, `*`, lists, ranges and steps. Sunday is 0 or 7. Undefined for anything else. */
export function parseCron(line: unknown): Cron | undefined {
  if (typeof line !== 'string' || line.length > MAX_SCHEDULE_CRON) return undefined;
  const f = line.trim().split(/\s+/);
  if (f.length !== 5) return undefined;
  const minute = field(f[0], 0, 59), hour = field(f[1], 0, 23), dom = field(f[2], 1, 31), month = field(f[3], 1, 12), days = field(f[4], 0, 7);
  if (!minute || !hour || !dom || !month || !days) return undefined;
  const dow = new Set([...days].map((d) => d % 7));
  return { minute, hour, dom, month, dow, domAny: f[2] === '*', dowAny: f[4] === '*' };
}

/**
 * Whether two of the line's times can come less than five minutes apart: its minutes, in order,
 * each gap within the hour and the one from the last minute to the first of the next hour. The
 * service's own rule, whatever the hours and days are.
 */
export function cronTooOften(cron: Cron): boolean {
  const m = [...cron.minute].sort((a, b) => a - b);
  for (let i = 0; i < m.length; i++) if ((i + 1 < m.length ? m[i + 1] : m[0] + 60) - m[i] < MIN_EVERY_MS / 60_000) return true;
  return false;
}

/** Whether `tz` is a time zone this machine knows. */
export function validZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

interface Parts { year: number; month: number; day: number; hour: number; minute: number; dow: number }
const formats = new Map<string, Intl.DateTimeFormat>();
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** The clock on the wall in `tz` at the instant `t`. */
export function wallClock(t: number, tz: string): Parts {
  let f = formats.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }); formats.set(tz, f); }
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(t))) p[x.type] = x.value;
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute), dow: DAYS.indexOf(p.weekday) };
}
const sameWall = (a: Parts, b: Parts) => a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;

/**
 * The first instant after `after` whose minute on the wall in `tz` the cron line names, or
 * undefined when none comes within four years (the 30th of February). Only instants that happen
 * are looked at, so a wall time a clock skips is never found; one a clock repeats is found the
 * first time, and its second passing is passed over.
 */
export function nextCron(cron: Cron, tz: string, after: number): number | undefined {
  let t = Math.floor(after / 60_000) * 60_000 + 60_000;
  const end = t + 4 * 366 * 86_400_000;
  for (let i = 0; i < 500_000 && t < end; i++) {
    const p = wallClock(t, tz);
    const day = cron.domAny || cron.dowAny ? cron.dom.has(p.day) && cron.dow.has(p.dow) : cron.dom.has(p.day) || cron.dow.has(p.dow);
    if (!cron.month.has(p.month) || !day) {
      // Towards the next midnight there, stopping short of it: a day may be an hour shorter or longer than the clock says.
      const left = 1440 - (p.hour * 60 + p.minute);
      t += (left > 180 ? left - 120 : 60 - p.minute) * 60_000;
      continue;
    }
    if (!cron.hour.has(p.hour)) { t += (60 - p.minute) * 60_000; continue; }
    if (!cron.minute.has(p.minute)) { t += 60_000; continue; }
    // The same wall time an hour (or, in a few zones, half an hour) ago: this is its second passing.
    if (sameWall(p, wallClock(t - 3_600_000, tz)) || sameWall(p, wallClock(t - 1_800_000, tz))) { t += 60_000; continue; }
    return t;
  }
  return undefined;
}
