/**
 * A profile's schedules (docs/plans/konnect-feature-gaps.md, phase 8): each a time and words, what
 * its agent is to do when it fires. A time is a cron line in a zone, or `every <n>m|h|d`, five
 * minutes at least; `every … while idle` is the heartbeat. They are part of the profile: written
 * with it, as one list, and kept in its versions. A schedule fires in the agent's own konnect,
 * which alone says when one last ran (`last_run`); this app only works out when the next is due,
 * with the device's own calendar (Intl) and nothing else.
 *
 * An older server's profile has no `schedules` at all: the section doesn't show.
 */
import { MAX_SCHEDULES, MAX_SCHEDULE_WORDS, MIN_SCHEDULE_EVERY_S, NOTE_NAME, SCHEDULE_EVERY, textLength, type ProfileSchedule } from '@konjir/types';

export type { ProfileSchedule };
export { MAX_SCHEDULES, MAX_SCHEDULE_WORDS };
export const MIN_EVERY_MINUTES = MIN_SCHEDULE_EVERY_S / 60;
/** The server's and the command line's own: a cron line's length, and the longest `every`, a year of 365 days. */
export const MAX_SCHEDULE_CRON = 100;
export const MAX_SCHEDULE_EVERY_S = 365 * 86_400;

/** A schedule as it is written: without what only the agent's konnect sets. */
export const specOf = ({ name, cron, tz, every, while_idle, words }: ProfileSchedule): ProfileSchedule =>
  (every !== undefined ? { name, every, ...(while_idle ? { while_idle: true } : {}), words } : { name, cron, tz, words });

export const sameSchedules = (a: readonly ProfileSchedule[] | undefined, b: readonly ProfileSchedule[] | undefined) =>
  JSON.stringify((a ?? []).map(specOf)) === JSON.stringify((b ?? []).map(specOf));

// ---- every ----

const UNIT_MINUTES = { m: 1, h: 60, d: 1_440 } as const;
export type EveryUnit = keyof typeof UNIT_MINUTES;
const UNIT_WORDS: Record<EveryUnit, [string, string]> = { m: ['minute', 'minutes'], h: ['hour', 'hours'], d: ['day', 'days'] };

/** `30m` as its count and unit, or nothing when it isn't one. */
export function everyOf(every: string | undefined): { n: number; unit: EveryUnit; minutes: number } | undefined {
  const m = SCHEDULE_EVERY.exec(every ?? '');
  if (!m) return undefined;
  const [n, unit] = [Number(m[1]), m[2] as EveryUnit];
  if (!Number.isFinite(n)) return undefined;
  return { n, unit, minutes: n * UNIT_MINUTES[unit] };
}

// ---- cron ----

/** A cron line's five fields, each as the values it allows; `domAny` and `dowAny` say a field was `*`. */
export interface Cron { minutes: number[]; hours: number[]; days: number[]; months: number[]; weekdays: number[]; domAny: boolean; dowAny: boolean }

type FieldRange = [string, number, number];
const FIELDS: [FieldRange, FieldRange, FieldRange, FieldRange, FieldRange] = [['minute', 0, 59], ['hour', 0, 23], ['day of the month', 1, 31], ['month', 1, 12], ['day of the week', 0, 7]];

function fieldOf(text: string, [what, lo, hi]: FieldRange): number[] | string {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(?:(\*)|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) return `The ${what} "${text}" isn't one a cron line takes: a number, a range (1-5), a list (1,3,5), * or a step (*/15).`;
    const step = m[4] === undefined ? 1 : Number(m[4]);
    const from = m[1] ? lo : Number(m[2]);
    const to = m[1] ? hi : m[3] !== undefined ? Number(m[3]) : m[4] !== undefined ? hi : from;
    if (step < 1 || from < lo || to > hi || from > to) return `The ${what} is ${lo} to ${hi}.`;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return [...out].sort((a, b) => a - b);
}

/** A five-field cron line read, or what is wrong with it. Numbers alone: no names, no `@daily`. */
export function parseCron(line: string): Cron | string {
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 5 || !line.trim()) return 'A cron line has five fields: minute, hour, day of the month, month, day of the week.';
  const [p0, p1, p2, p3, p4] = parts as [string, string, string, string, string];
  const [minutes, hours, days, months, dow] = [fieldOf(p0, FIELDS[0]), fieldOf(p1, FIELDS[1]), fieldOf(p2, FIELDS[2]), fieldOf(p3, FIELDS[3]), fieldOf(p4, FIELDS[4])];
  for (const r of [minutes, hours, days, months, dow]) if (typeof r === 'string') return r;
  if (typeof minutes === 'string' || typeof hours === 'string' || typeof days === 'string' || typeof months === 'string' || typeof dow === 'string') return 'Not a cron line.';
  // Sunday is 0 and 7.
  const weekdays = [...new Set(dow.map((d) => d % 7))].sort((a, b) => a - b);
  return { minutes, hours, days, months, weekdays, domAny: p2 === '*', dowAny: p4 === '*' };
}

export function zoneProblem(tz: string | undefined): string | undefined {
  if (!tz) return 'A time needs its zone, such as America/New_York.';
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return undefined; } catch { return `${tz} isn't a time zone: one is named like America/New_York, Europe/Paris or UTC.`; }
}

export const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

// ---- when the next one is due ----

const formatters = new Map<string, Intl.DateTimeFormat>();
/** What the wall clock says in `tz` at `ms`, as the same reading taken for UTC. */
function wallAt(ms: number, tz: string): number {
  let f = formatters.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); formatters.set(tz, f); }
  const p: Record<string, number> = {};
  for (const { type, value } of f.formatToParts(new Date(ms))) if (type !== 'literal') p[type] = Number(value);
  return Date.UTC(p.year ?? 1970, (p.month ?? 1) - 1, p.day ?? 1, (p.hour ?? 0) % 24, p.minute ?? 0, p.second ?? 0);
}

/**
 * The moments at which the wall clock in `tz` reads `wall` (a reading taken as UTC), earliest
 * first: none for a time a clock change skips, two for one it repeats.
 */
export function instantsOf(wall: number, tz: string): number[] {
  const out = new Set<number>();
  for (const near of [wall - 86_400_000, wall + 86_400_000]) {
    const t = wall - (wallAt(near, tz) - near);
    if (wallAt(t, tz) === wall) out.add(t);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * When a cron line in a zone next fires after `after`, or nothing when it never does (the 31st of
 * February) or the zone isn't one. A time the zone's clock skips that day doesn't fire, and one
 * it repeats fires once, the first time.
 */
export function nextCron(cron: Cron, tz: string, after: Date): Date | undefined {
  if (zoneProblem(tz)) return undefined;
  const now = after.getTime();
  const today = wallAt(now, tz);
  const start = Date.UTC(new Date(today).getUTCFullYear(), new Date(today).getUTCMonth(), new Date(today).getUTCDate());
  // Eight years of days reaches the next 29 February from anywhere.
  for (let i = 0; i < 366 * 8; i++) {
    const day = new Date(start + i * 86_400_000);
    if (!cron.months.includes(day.getUTCMonth() + 1)) continue;
    const dom = cron.days.includes(day.getUTCDate());
    const dow = cron.weekdays.includes(day.getUTCDay());
    // As cron reads them: with both named, either will do.
    if (!(cron.domAny ? (cron.dowAny || dow) : cron.dowAny ? dom : dom || dow)) continue;
    for (const h of cron.hours) {
      for (const m of cron.minutes) {
        const at = instantsOf(day.getTime() + h * 3_600_000 + m * 60_000, tz)[0];
        if (at !== undefined && at > now) return new Date(at);
      }
    }
  }
  return undefined;
}

/** When a schedule is next due, as far as this device can tell. */
export function nextOf(s: ProfileSchedule, now: Date): { at?: Date; says: string } {
  if (s.every !== undefined) {
    const e = everyOf(s.every);
    if (!e) return { says: 'Not a time konnect reads.' };
    if (s.while_idle) return { says: `Next: once its agent has been idle ${durationWords(e.n, e.unit)}.` };
    const last = s.last_run ? new Date(s.last_run).getTime() : NaN;
    // Its agent's konnect counts from when it starts, or from when it first sees a schedule made meanwhile.
    if (Number.isNaN(last)) return { says: `Next: ${durationWords(e.n, e.unit)} after its agent starts or first sees it.` };
    const at = new Date(last + e.minutes * 60_000);
    return at.getTime() > now.getTime() ? { at, says: `Next: ${whenWords(at, now)}.` } : { says: `Next: ${durationWords(e.n, e.unit)} after its agent next starts.` };
  }
  const cron = parseCron(s.cron ?? '');
  if (typeof cron === 'string') return { says: 'Not a cron line konnect reads.' };
  const at = nextCron(cron, s.tz ?? '', now);
  return at ? { at, says: `Next: ${whenWords(at, now)}.` } : { says: 'It never comes due.' };
}

/** When it last ran, in words. */
export const lastOf = (s: Pick<ProfileSchedule, 'last_run'>, now: Date): string => {
  const d = s.last_run ? new Date(s.last_run) : undefined;
  return d && !Number.isNaN(d.getTime()) ? `Last ran ${whenWords(d, now)}.` : 'Hasn\'t run yet.';
};

/** A moment on this device's own clock: "today at 09:00", "Mon 14 Dec at 09:00". */
export function whenWords(d: Date, now: Date): string {
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `today at ${time}`;
  const date = d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  return `${date} at ${time}`;
}

// ---- in plain words ----

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
export const dayName = (d: number) => DAYS[d] ?? '';
const two = (n: number) => String(n).padStart(2, '0');
const durationWords = (n: number, unit: EveryUnit) => `${n} ${UNIT_WORDS[unit][n === 1 ? 0 : 1]}`;
const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** A zone as a person says it: "New York time", "UTC". */
export function zoneWords(tz: string): string {
  if (/^(UTC|GMT|Etc\/UTC|Etc\/GMT)$/i.test(tz)) return 'UTC';
  return `${(tz.split('/').pop() ?? tz).replace(/_/g, ' ')} time`;
}

/** The days a simple cron line names, as words: "Every day", "Every weekday", "Every Monday and Friday". */
function daysWords(c: Cron): string | undefined {
  if (!c.domAny || c.months.length !== 12) return undefined;
  if (c.dowAny || c.weekdays.length === 7) return 'Every day';
  if (c.weekdays.join() === '1,2,3,4,5') return 'Every weekday';
  if (c.weekdays.join() === '0,6') return 'Every weekend day';
  return `Every ${list(DAY_ORDER.filter((d) => c.weekdays.includes(d)).map(dayName))}`;
}

/** When a schedule fires, in plain words: "Every weekday at 09:00, New York time", "Every 30 minutes while idle". */
export function whenOf(s: ProfileSchedule): string {
  if (s.every !== undefined) {
    const e = everyOf(s.every);
    if (!e) return `Every ${s.every}`;
    return `Every ${e.n === 1 ? UNIT_WORDS[e.unit][0] : durationWords(e.n, e.unit)}${s.while_idle ? ' while idle' : ''}`;
  }
  const c = parseCron(s.cron ?? '');
  const zone = s.tz ? `, ${zoneWords(s.tz)}` : '';
  if (typeof c === 'string') return `Cron ${s.cron ?? ''}${zone}`;
  const days = daysWords(c);
  const [hour, minute] = [c.hours[0], c.minutes[0]];
  if (days && c.hours.length === 1 && c.minutes.length === 1 && hour !== undefined && minute !== undefined) return `${days} at ${two(hour)}:${two(minute)}${zone}`;
  return `Cron ${s.cron}${zone}`;
}

// ---- the form ----

/** A schedule as its form holds it. `was` is the name it had when opened, none for a new one. */
export interface ScheduleForm {
  was?: string; name: string; kind: 'every' | 'at' | 'cron';
  n: string; unit: EveryUnit; idle: boolean;
  time: string; days: number[]; tz: string; cron: string; words: string;
}

export const newForm = (): ScheduleForm => ({ name: '', kind: 'at', n: '30', unit: 'm', idle: false, time: '09:00', days: [1, 2, 3, 4, 5], tz: deviceZone(), cron: '', words: '' });

/** A schedule opened in its form: a time on some days where its cron line is that simple, else the line itself. */
export function formOf(s: ProfileSchedule): ScheduleForm {
  const base = { ...newForm(), was: s.name, name: s.name, words: s.words };
  if (s.every !== undefined) {
    const e = everyOf(s.every);
    return { ...base, kind: 'every', n: e ? String(e.n) : s.every.replace(/[mhd]$/, ''), unit: e?.unit ?? 'm', idle: !!s.while_idle };
  }
  const c = parseCron(s.cron ?? '');
  const tz = s.tz ?? deviceZone();
  const [hour, minute] = typeof c === 'string' ? [] : [c.hours[0], c.minutes[0]];
  if (typeof c !== 'string' && c.domAny && c.months.length === 12 && c.hours.length === 1 && c.minutes.length === 1 && hour !== undefined && minute !== undefined) {
    return { ...base, kind: 'at', time: `${two(hour)}:${two(minute)}`, days: c.dowAny ? [0, 1, 2, 3, 4, 5, 6] : c.weekdays, tz, cron: s.cron ?? '' };
  }
  return { ...base, kind: 'cron', tz, cron: s.cron ?? '' };
}

/** Sorted numbers as a cron field writes them: a run of three or more as a range (1-5), the rest listed. */
function runsOf(sorted: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (sorted[j + 1] === (sorted[j] ?? NaN) + 1) j++;
    if (j - i >= 2) out.push(`${sorted[i]}-${sorted[j]}`); else for (let k = i; k <= j; k++) out.push(String(sorted[k]));
    i = j + 1;
  }
  return out.join(',');
}

/**
 * What is wrong with a cron line, or nothing: one the server takes is at most MAX_SCHEDULE_CRON
 * characters, comes due some day, and leaves five minutes at least between any two firings, the
 * last minute of an hour and the first of the next among them.
 */
export function cronProblem(line: string): string | undefined {
  if (line.trim().length > MAX_SCHEDULE_CRON) return `A cron line is at most ${MAX_SCHEDULE_CRON} characters.`;
  const c = parseCron(line);
  if (typeof c === 'string') return c;
  const m = c.minutes;
  const gaps = m.map((v, i) => (i + 1 < m.length ? (m[i + 1] ?? 0) - v : (m[0] ?? 0) + 60 - v));
  if (m.length > 1 && gaps.some((g) => g < MIN_EVERY_MINUTES)) return `A schedule fires every ${MIN_EVERY_MINUTES} minutes at the most often: leave five minutes at least between the minutes it names (*/5, or 0,15,30,45).`;
  if (!nextCron(c, 'UTC', new Date())) return 'That date never comes (the 30th of February, say): the schedule would never fire.';
  return undefined;
}


export function scheduleOf(f: ScheduleForm, others: readonly string[]): ProfileSchedule | string {
  const name = f.name.trim();
  if (!NOTE_NAME.test(name)) return 'A schedule\'s name is lowercase letters, digits and -, starting with a letter or digit, at most 40.';
  if (others.includes(name)) return `This profile already has a schedule ${name}.`;
  const words = f.words.replace(/\r\n?/g, '\n').trim();
  if (!words) return 'Say what its agent is to do when it fires.';
  if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(words)) return 'What it says holds a character that can\'t be shown: take it out, and keep to words, new lines and tabs.';
  if (textLength(words) > MAX_SCHEDULE_WORDS) return `What it says is at most ${MAX_SCHEDULE_WORDS.toLocaleString()} characters.`;
  if (f.kind === 'every') {
    const e = everyOf(`${f.n.trim()}${f.unit}`);
    if (!e) return 'How often is a whole number: every 30 minutes, say.';
    if (e.minutes < MIN_EVERY_MINUTES) return `A schedule fires every ${MIN_EVERY_MINUTES} minutes at the most often.`;
    if (e.minutes * 60 > MAX_SCHEDULE_EVERY_S) return 'A schedule fires once a year (365 days) at the least often.';
    return { name, every: `${e.n}${e.unit}`, ...(f.idle ? { while_idle: true } : {}), words };
  }
  const zone = zoneProblem(f.tz.trim());
  if (f.kind === 'at') {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(f.time.trim());
    if (!m) return 'The time is hours and minutes on a 24-hour clock: 09:00, or 17:30.';
    if (!f.days.length) return 'Choose at least one day.';
    if (zone) return zone;
    const days = [...new Set(f.days)].sort((a, b) => a - b);
    return { name, cron: `${Number(m[2])} ${Number(m[1])} * * ${days.length === 7 ? '*' : runsOf(days)}`, tz: f.tz.trim(), words };
  }
  const wrong = cronProblem(f.cron);
  if (wrong) return wrong;
  if (zone) return zone;
  return { name, cron: f.cron.trim().split(/\s+/).join(' '), tz: f.tz.trim(), words };
}

/** What is wrong with a profile's schedules as a list, or nothing: what the server holds a profile to. */
export function schedulesProblem(all: readonly ProfileSchedule[]): string | undefined {
  if (all.length > MAX_SCHEDULES) return `A profile holds at most ${MAX_SCHEDULES} schedules.`;
  for (const [i, s] of all.entries()) {
    const f = s.every !== undefined ? scheduleOf({ ...formOf(s), kind: 'every' }, all.filter((_, j) => j !== i).map((o) => o.name)) : scheduleOf({ ...formOf(s), kind: 'cron', cron: s.cron ?? '' }, all.filter((_, j) => j !== i).map((o) => o.name));
    if (typeof f === 'string') return `Schedule ${s.name}: ${f}`;
  }
  return undefined;
}

// ---- what bounds it ----

export const SCHEDULE_COST = 'Every time a schedule fires is a turn your model is paid for.';
export const HEARTBEAT_SAYS = 'A heartbeat: it fires only when its agent has had nothing to do for that long, so its words say what to go and look at.';

/**
 * Whether a machine of the person's is there to fire this profile's schedules when its agent isn't
 * running: one that hosts an agent of the profile's own name (`reviewer`, or `reviewer-2` as
 * --count names them), which is all the list of machines can tell. An agent started with the
 * profile under another name isn't seen here.
 */
export function machineFor(profile: string, hosts: readonly { name: string; agents: readonly string[]; running: readonly string[] }[] | null | undefined): string | undefined {
  const named = (a: string) => a === profile || (a.startsWith(`${profile}-`) && /^\d+$/.test(a.slice(profile.length + 1)));
  return (hosts ?? []).find((h) => [...h.agents, ...h.running].some(named))?.name;
}

export function machineSays(profile: string, hosts: Parameters<typeof machineFor>[1]): string {
  const on = machineFor(profile, hosts);
  const general = 'A schedule fires while its agent runs, or on a machine that hosts it and remembers it (You, then Machines).';
  if (hosts === null || hosts === undefined) return general;
  return on
    ? `${general} ${on} hosts an agent named ${profile}.`
    : `${general} No machine of yours hosts an agent named ${profile} in this team: these schedules have no machine, and fire only while you run such an agent yourself.`;
}
