/**
 * A profile's schedules as the app writes them: the times most people want (every so often, daily,
 * on weekdays, weekly) as choices, and a cron line for the rest. What is kept is what konnect's CLI
 * keeps (`konnect profile schedule set`): a cron line with its zone, or `every`. One kept as cron
 * that is one of the choices is shown as that choice, whoever wrote it. The checks are the
 * service's, said before a save rather than after it.
 */
import { MAX_SCHEDULES, MAX_SCHEDULE_EVERY_S, MAX_SCHEDULE_WORDS, MIN_SCHEDULE_EVERY_S, NOTE_NAME, SCHEDULE_EVERY, textLength, type ProfileSchedule } from '@konjir/types';
import { cronTooOften, nextCron, parseCron, validZone } from './cron.ts';

/** A schedule as it is written: without when it last ran, which is the service's to say. */
export type Schedule = Omit<ProfileSchedule, 'last_run'>;
export const written = ({ last_run: _, ...s }: ProfileSchedule): Schedule => s;

export const REPEATS = ['daily', 'weekdays', 'weekly', 'every', 'cron'] as const;
export type Repeat = (typeof REPEATS)[number];
export const REPEAT_NAMES: Record<Repeat, string> = { daily: 'Every day', weekdays: 'Weekdays', weekly: 'Weekly', every: 'Every so often', cron: 'Cron' };
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** One schedule as its form holds it while it is written. */
export interface ScheduleForm {
  name: string; repeat: Repeat;
  /** `HH:MM`, with daily, weekdays and weekly. */
  time: string;
  /** 0 is Sunday, with weekly. */
  day: number;
  tz: string;
  every: string; while_idle: boolean;
  cron: string;
  words: string;
}

/** The time zone this browser is in. */
export const hereZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

export const emptySchedule = (tz = hereZone()): ScheduleForm => ({ name: '', repeat: 'weekdays', time: '09:00', day: 1, tz, every: '1h', while_idle: false, cron: '0 9 * * 1-5', words: '' });

const two = (n: number) => String(n).padStart(2, '0');
/** What a cron line is among the choices, when it is one. */
function asChoice(cron: string): Pick<ScheduleForm, 'repeat' | 'time' | 'day'> | undefined {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-7])$/.exec(cron.trim().split(/\s+/).join(' '));
  if (!m || Number(m[1]) > 59 || Number(m[2]) > 23) return undefined;
  const time = `${two(Number(m[2]))}:${two(Number(m[1]))}`;
  if (m[3] === '*') return { repeat: 'daily', time, day: 1 };
  if (m[3] === '1-5') return { repeat: 'weekdays', time, day: 1 };
  return { repeat: 'weekly', time, day: Number(m[3]) % 7 };
}

/** A schedule, as its form shows it. */
export function formOf(s: Schedule): ScheduleForm {
  const base = { ...emptySchedule(s.tz ?? hereZone()), name: s.name, words: s.words };
  if (s.every !== undefined) return { ...base, repeat: 'every', every: s.every, while_idle: !!s.while_idle };
  return { ...base, cron: s.cron ?? base.cron, ...(asChoice(s.cron ?? '') ?? { repeat: 'cron' as const }) };
}

/** What the form says, as a schedule; unchecked (scheduleProblem checks it). */
export function scheduleOf(f: ScheduleForm): Schedule {
  const name = f.name.trim(), words = f.words.trim();
  if (f.repeat === 'every') return { name, every: f.every.trim(), ...(f.while_idle ? { while_idle: true } : {}), words };
  // No time chosen is no line, and so no next time, rather than midnight.
  const [h, m] = /^\d{2}:\d{2}$/.test(f.time) ? f.time.split(':').map(Number) : [];
  const days = { daily: '*', weekdays: '1-5', weekly: String(f.day), cron: '' }[f.repeat];
  return { name, cron: f.repeat === 'cron' ? f.cron.trim().split(/\s+/).join(' ') : h === undefined ? '' : `${m} ${h} * * ${days}`, tz: f.tz.trim(), words };
}

/** What the service refuses in a schedule's words: control characters, and what hides or reorders text (some emoji are joined by one). */
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

/** `30m`, `2h` or `1d` in seconds, when it is one: at most five digits, which is what the agent reads (everyMs, apps/konnect/src/schedule.ts). */
export function everySeconds(every: string): number | undefined {
  const m = SCHEDULE_EVERY.exec(every);
  return m && m[1]!.length <= 5 ? Number(m[1]) * { m: 60, h: 3600, d: 86_400 }[m[2] as 'm' | 'h' | 'd'] : undefined;
}

/**
 * What the service refuses in a cron line that is one (checkCron, libs/engine/src/konnect.ts): a step
 * past its field's end, and a day of the month that no month named has, whatever weekday is named too.
 */
function cronRefused(line: string, cron: NonNullable<ReturnType<typeof parseCron>>): string | undefined {
  const most = [59, 23, 31, 12, 7];
  if (line.split(' ').some((field, i) => field.split(',').some((item) => Number(item.split('/')[1] ?? 1) > most[i]!))) return 'A step in that cron line is more than its field goes to: hours take up to */23.';
  const longest = Math.max(...[...cron.month].map((m) => [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!));
  return Math.min(...cron.dom) > longest ? 'That cron line names a day that no month it names has.' : undefined;
}

/** What is wrong with a schedule's form, the first thing, or nothing. `others`: the names of the profile's other schedules. */
export function scheduleProblem(f: ScheduleForm, others: readonly string[], now = Date.now()): string | undefined {
  const s = scheduleOf(f);
  if (!NOTE_NAME.test(s.name)) return 'A schedule\'s name is lowercase letters, digits and -, starting with a letter or digit, at most 40.';
  if (others.includes(s.name)) return `This profile has a schedule ${s.name} already.`;
  if (others.length >= MAX_SCHEDULES) return `A profile has at most ${MAX_SCHEDULES} schedules.`;
  if (s.every !== undefined) {
    const secs = everySeconds(s.every);
    if (secs === undefined) return 'Every so often is a number and m, h or d: 30m, 2h or 1d.';
    if (secs < MIN_SCHEDULE_EVERY_S) return 'A schedule leaves at least five minutes between runs.';
    if (secs > MAX_SCHEDULE_EVERY_S) return 'A schedule runs at least once in 365 days.';
  } else {
    if (f.repeat !== 'cron' && !/^\d{2}:\d{2}$/.test(f.time)) return 'Choose a time.';
    const cron = parseCron(s.cron);
    if (!cron) return 'A cron line is five fields, minute hour day month weekday, in numbers: 0 9 * * 1-5.';
    const refused = cronRefused(s.cron!, cron);
    if (refused) return refused;
    if (cronTooOften(cron)) return 'A schedule leaves at least five minutes between runs: */5 is the most often.';
    if (!validZone(s.tz)) return `${s.tz ? `${s.tz} isn't a time zone` : 'Name a time zone'}: use one such as Europe/Paris or America/Chicago.`;
    if (nextCron(cron, s.tz, now) === undefined) return 'That cron line names no time that ever comes.';
  }
  if (!s.words) return 'Say what the agent should do when it runs.';
  if (UNSEEN.test(s.words)) return 'What to do holds a character that can\'t be seen, which the service refuses. It may be inside an emoji: take that out.';
  if (textLength(s.words) > MAX_SCHEDULE_WORDS) return `What to do is at most ${MAX_SCHEDULE_WORDS.toLocaleString('en-US')} characters.`;
  return undefined;
}

const UNITS = { m: 'minute', h: 'hour', d: 'day' } as const;
/** When a schedule runs, in words: "Weekdays at 09:00 (Europe/Paris)", "Every 2 hours, while idle". */
export function whenSaid(s: Schedule): string {
  if (s.every !== undefined) {
    const m = SCHEDULE_EVERY.exec(s.every);
    const every = m ? `Every ${m[1] === '1' ? '' : `${m[1]} `}${UNITS[m[2] as 'm' | 'h' | 'd']}${m[1] === '1' ? '' : 's'}` : `Every ${s.every}`;
    return `${every}${s.while_idle ? ', while idle' : ''}`;
  }
  const c = asChoice(s.cron ?? '');
  const zone = s.tz ? ` (${s.tz})` : '';
  if (!c) return `Cron ${s.cron}${zone}`;
  return `${c.repeat === 'daily' ? 'Every day' : c.repeat === 'weekdays' ? 'Weekdays' : `${DAYS[c.day]}s`} at ${c.time}${zone}`;
}

/** The next `n` times a cron schedule comes, or none for `every`, which counts from when its agent last ran it. */
export function nextRuns(s: Schedule, n = 1, now = Date.now()): number[] {
  const cron = s.cron === undefined ? undefined : parseCron(s.cron);
  if (!cron || cronTooOften(cron) || !validZone(s.tz)) return [];
  const out: number[] = [];
  for (let at = now; out.length < n;) {
    const next = nextCron(cron, s.tz, at);
    if (next === undefined) break;
    out.push(next);
    at = next;
  }
  return out;
}

/** An instant as the person's own clock has it: "Mon, 28 Dec, 09:00". */
export const clockSaid = (t: number) => new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
