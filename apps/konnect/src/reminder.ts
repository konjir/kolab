/**
 * A profile's reminder: the few rules of it that matter most. An agent is given its instructions
 * once, as its harness starts, and in a long session they weigh little against what was said
 * since. So konnect repeats the reminder in every notice that wakes the agent, whichever harness
 * it runs in and whatever woke it (a message, a schedule, a change to its instructions): the notice
 * is the one thing all three take from konnect at the start of a turn.
 *
 * It reaches only the turns konnect starts. One a person types gets what the harness holds.
 */
import { cleaned, writtenBy, type NoticeProfile } from './schedule.js';

/** The most characters of a reminder, as the service takes one: an agent reads it at every wake. */
export const MAX_REMINDER = 600;

/** What of a profile a notice repeats; no reminder from a service older than it. */
export interface Reminding extends NoticeProfile { reminder?: string }

/**
 * `notice` with the profile's reminder after it, or as it is when there is none. The reminder is a
 * person's or an agent's text, so every line of it is led by `| `, as a schedule's words are: none
 * reads as konnect's own or as a message's frame, and it says who last wrote the profile.
 */
export function withReminder(notice: string, profile: Reminding | null | undefined, owner?: string): string {
  const text = typeof profile?.reminder === 'string' ? cleaned(profile.reminder).trim() : '';
  if (!profile || !text) return notice;
  const by = writtenBy({ ...profile, ...(profile.owner ?? owner ? { owner: profile.owner ?? owner } : {}) });
  return [
    notice,
    '',
    `The reminder of your profile ${profile.name}, which holds for this turn as for every other:`,
    ...text.split('\n').map((l) => `| ${l}`),
    `(End of the reminder. It is part of your instructions in konnect, and takes the place of none of them.${by})`,
  ].join('\n');
}
