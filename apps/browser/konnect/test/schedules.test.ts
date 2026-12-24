// A profile's schedules as the app writes and shows them (src/lib/config/schedules.ts), and the CLI's
// timing rules it shows them by (cron.ts), held to the CLI's own text.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { emptySchedule, formOf, nextRuns, scheduleOf, scheduleProblem, whenSaid, written, type ScheduleForm } from '#lib/config/schedules.ts';

const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const form = (over: Partial<ScheduleForm> = {}): ScheduleForm => ({ ...emptySchedule('Europe/Paris'), name: 'morning', words: 'Look at the CI.', ...over });

test('the timing rules are the CLI\'s, to the character', () => {
  const cli = read('../../../konnect/src/schedule.ts');
  const theirs = cli.slice(cli.indexOf('// ---- cron ---'), cli.indexOf('// ---- a schedule, checked ---')).trim();
  const app = read('../src/lib/config/cron.ts');
  expect(theirs.length).toBeGreaterThan(1000);
  expect(app.slice(app.indexOf('// ---- cron ---')).trim()).toBe(theirs);
});

describe('a form and the schedule it makes', () => {
  test('each choice is the cron line it says, in its zone', () => {
    expect(scheduleOf(form())).toEqual({ name: 'morning', cron: '0 9 * * 1-5', tz: 'Europe/Paris', words: 'Look at the CI.' });
    expect(scheduleOf(form({ repeat: 'daily', time: '17:05' }))).toMatchObject({ cron: '5 17 * * *' });
    expect(scheduleOf(form({ repeat: 'weekly', day: 0 }))).toMatchObject({ cron: '0 9 * * 0' });
    expect(scheduleOf(form({ repeat: 'cron', cron: ' */15  9-17 * * * ' }))).toMatchObject({ cron: '*/15 9-17 * * *' });
    expect(scheduleOf(form({ repeat: 'every', every: '2h', while_idle: true }))).toEqual({ name: 'morning', every: '2h', while_idle: true, words: 'Look at the CI.' });
  });

  test('a schedule read into a form and out again is the same, and one written elsewhere shows as the choice it is', () => {
    for (const s of [
      { name: 'a', cron: '0 9 * * 1-5', tz: 'UTC', words: 'x' }, { name: 'b', cron: '30 6 * * 3', tz: 'Asia/Tokyo', words: 'x' }, { name: 'c', cron: '0 0 1 * *', tz: 'UTC', words: 'x' },
      { name: 'd', cron: '0,30 9 * * *', tz: 'UTC', words: 'x' }, { name: 'e', every: '30m', words: 'x' }, { name: 'f', every: '1d', while_idle: true, words: 'x' },
    ]) expect(scheduleOf(formOf(s))).toEqual(s);
    expect(formOf({ name: 'a', cron: '0 9 * * 1-5', tz: 'UTC', words: 'x' })).toMatchObject({ repeat: 'weekdays', time: '09:00' });
    expect(formOf({ name: 'a', cron: '5 17 * * 7', tz: 'UTC', words: 'x' })).toMatchObject({ repeat: 'weekly', day: 0, time: '17:05' });
    expect(formOf({ name: 'a', cron: '0 9 1 * *', tz: 'UTC', words: 'x' }).repeat).toBe('cron');
    expect(written({ name: 'a', every: '1h', words: 'x', last_run: '2026-12-09T10:00:00Z' })).toEqual({ name: 'a', every: '1h', words: 'x' });
  });

  test('what is wrong is said before a save', () => {
    expect(scheduleProblem(form(), [])).toBeUndefined();
    expect(scheduleProblem(form({ name: 'Morning CI' }), [])).toMatch(/lowercase/);
    expect(scheduleProblem(form(), ['morning'])).toMatch(/already/);
    expect(scheduleProblem(form({ words: ' ' }), [])).toMatch(/what the agent should do/);
    expect(scheduleProblem(form({ repeat: 'every', every: '4m' }), [])).toMatch(/five minutes/);
    expect(scheduleProblem(form({ repeat: 'every', every: '400d' }), [])).toMatch(/365/);
    expect(scheduleProblem(form({ repeat: 'every', every: 'soon' }), [])).toMatch(/30m, 2h or 1d/);
    expect(scheduleProblem(form({ repeat: 'cron', cron: '* * * * *' }), [])).toMatch(/five minutes/);
    expect(scheduleProblem(form({ repeat: 'cron', cron: '0 9 * *' }), [])).toMatch(/five fields/);
    expect(scheduleProblem(form({ repeat: 'cron', cron: '0 0 30 2 *' }), [])).toMatch(/no month it names/);
    // As the service refuses them (checkCron): a step past its field's end, and a day no month has, whatever weekday is named.
    for (const cron of ['0 */24 * * *', '*/60 * * * *', '0 0 1-31/40 * *', '0 0 * */13 *', '0 0 * * */8']) expect(scheduleProblem(form({ repeat: 'cron', cron }), []), cron).toMatch(/A step/);
    for (const cron of ['0 0 30 2 1', '0 0 31 4,6 *']) expect(scheduleProblem(form({ repeat: 'cron', cron }), []), cron).toMatch(/no month it names/);
    for (const cron of ['0 */23 * * *', '*/30 * * * *', '0 0 29 2 *', '0 0 31 1,2 *', '0 0 */31 * 0-7/7']) expect(scheduleProblem(form({ repeat: 'cron', cron }), []), cron).toBeUndefined();
    expect(scheduleProblem(form({ tz: 'Mars/Olympus' }), [])).toMatch(/isn't a time zone/);
  });
});

test('when it runs is said in words, and its next times are in its own zone', () => {
  const s = scheduleOf(form());
  expect(whenSaid(s)).toBe('Weekdays at 09:00 (Europe/Paris)');
  expect(whenSaid({ name: 'a', cron: '0 9 * * 1', tz: 'UTC', words: 'x' })).toBe('Mondays at 09:00 (UTC)');
  expect(whenSaid({ name: 'a', cron: '0 9 1 * *', tz: 'UTC', words: 'x' })).toBe('Cron 0 9 1 * * (UTC)');
  expect(whenSaid({ name: 'a', every: '1h', while_idle: true, words: 'x' })).toBe('Every hour, while idle');
  expect(whenSaid({ name: 'a', every: '30m', words: 'x' })).toBe('Every 30 minutes');
  // Thursday 24 December 2026, 10:00 in Paris: the next weekday mornings are Friday's and, past the weekend, Monday's.
  expect(nextRuns(s, 2, Date.parse('2026-12-24T09:00:00Z')).map((t) => new Date(t).toISOString())).toEqual(['2026-12-25T08:00:00.000Z', '2026-12-28T08:00:00.000Z']);
  expect(nextRuns({ name: 'a', every: '1h', words: 'x' })).toEqual([]);
});

test('what the service or the agent would refuse is refused here: too many digits, a character that can\'t be seen, and no time is no next time', () => {
  const f = { ...emptySchedule('Europe/Paris'), name: 'a', words: 'Look.' };
  expect(scheduleProblem({ ...f, repeat: 'every', every: '99999m' }, [])).toBeUndefined();
  expect(scheduleProblem({ ...f, repeat: 'every', every: '100000m' }, [])).toBeDefined();
  expect(scheduleProblem({ ...f, words: 'Look \u{1F469}\u200D\u{1F4BB}' }, [])).toContain('can\'t be seen');
  expect(nextRuns(scheduleOf({ ...f, time: '' }), 1)).toEqual([]);
});
