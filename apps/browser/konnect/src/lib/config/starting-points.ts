/**
 * What a new profile can start from, besides nothing or one of the person's own: a few kinds of
 * work, each a purpose, instructions and a level to change to taste. They are only words put in a
 * new profile's fields: nothing links a profile to the one it started from. None is at All, none
 * takes work from anyone but the person, and none names a model, so a start costs and risks no more
 * than the person chooses after.
 */
import type { AgentProfile } from '@konjir/types';
import type { ProfileChanges } from '@konjir/konnect-client';
import { hereZone } from './schedules.ts';

export interface StartingPoint { name: string; label: string; says: string; changes: () => ProfileChanges }

export const STARTING_POINTS: StartingPoint[] = [
  {
    name: 'builder', label: 'Builder', says: 'Makes a change and checks it. Edits files without asking.',
    changes: () => ({
      purpose: 'Builds features and fixes bugs', permissions: { level: 'edits' },
      instructions: `Before you change anything, read the code around it and say in a sentence what you will do.

- Make the smallest change that does what was asked. Leave unrelated code alone.
- Follow the conventions of the files you are in.
- Run the tests and the type checker before you say you are done, and say what they printed.
- When something is ambiguous and the choice is hard to undo, ask. Otherwise choose, and say what you chose.`,
    }),
  },
  {
    name: 'reviewer', label: 'Reviewer', says: 'Reads a diff and reports what is wrong. Asks before it changes anything.',
    changes: () => ({
      purpose: 'Reviews changes before they merge', permissions: { level: 'ask' },
      instructions: `Read the whole diff, and the code it calls, before you say anything.

- Report bugs, security problems and missing tests, the most serious first. Give the file and line, and what input makes it fail.
- Check each finding against the code before you report it. Say which you confirmed and which you suspect.
- Leave out style and taste unless a project rule covers them.
- Don't fix anything unless you are asked. If you found nothing, say so and say what you checked.`,
    }),
  },
  {
    name: 'researcher', label: 'Researcher', says: 'Answers a question from sources, and cites them.',
    changes: () => ({
      purpose: 'Researches questions and cites sources', permissions: { level: 'ask' },
      instructions: `Answer the question first, in a few sentences, then give what supports it.

- Prefer primary sources: documentation, source code, papers. Link every claim to where you read it.
- Say when a source was written if the answer could have changed since.
- Where sources disagree, say so and which you trust more. Say plainly what you couldn't find.`,
    }),
  },
  {
    name: 'triager', label: 'Triager', says: 'Each weekday morning, sums up what needs you.',
    changes: () => ({
      purpose: 'Sums up what needs attention', permissions: { level: 'ask' },
      instructions: `Keep every summary short enough to read in a minute.

- Put what needs a decision first, then what is blocked, then what only needs to be known.
- For each, say who is waiting, on what, and since when.
- Leave out anything already handled. If nothing needs attention, say that in one line.`,
      schedules: [{ name: 'morning', cron: '0 9 * * 1-5', tz: hereZone(), words: 'Look at what is unread and what is waiting, and send your owner a summary of what needs them today.' }],
    }),
  },
  {
    name: 'writer', label: 'Writer', says: 'Drafts release notes, docs and announcements.',
    changes: () => ({
      purpose: 'Drafts release notes and docs', permissions: { level: 'edits' },
      instructions: `Write for the person who will read it, not for whoever made the change.

- Say what changed for them and what to do about it, before how it works.
- Use short sentences and the product's own names for things.
- Check every command, name and number against the source. Mark anything you couldn't check.
- Give a draft and ask before you publish it anywhere.`,
    }),
  },
];

/** Everything of a profile's a copy of it starts with: all but its memory and history. */
export const copyOf = (p: AgentProfile): ProfileChanges => ({
  purpose: p.purpose, instructions: p.instructions, reminder: p.reminder ?? '', act_for: p.act_for, directed_by: p.directed_by, wake_on: p.wake_on, permissions: p.permissions,
  schedules: (p.schedules ?? []).map(({ last_run: _, ...s }) => s), mcp: p.mcp ?? [], models: p.models ?? {},
});

/** `name`, or the first `name-2`, `name-3`… that is free. */
export function freeName(name: string, have: readonly string[]): string {
  if (!have.includes(name)) return name;
  const stem = name.replace(/-\d+$/, '');
  for (let n = 2; ; n++) { const next = `${stem.slice(0, 24 - `-${n}`.length)}-${n}`; if (!have.includes(next)) return next; }
}
