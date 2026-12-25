/**
 * What Agents says of each thing its agents follow, in a few words at the end of its row, so a
 * person sees what is written and what isn't before they open anything: the team's guidance, their
 * own instructions and memory, and their profiles. Pure, so tested.
 */
import type { AgentConfig, AgentNoteLine, AgentProfileLine, TeamGuidance } from '@konjir/types';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The team's guidance: who wrote it, or that there is none. `by`: the writer as a row names them ("you", a person's name). */
export function guidanceSaid(guidance: Pick<TeamGuidance, 'text' | 'set_by'> | undefined, by: (actor: string) => string): string | undefined {
  if (!guidance) return undefined;
  if (!guidance.text) return guidance.set_by ? 'Cleared' : 'None yet';
  return guidance.set_by ? `Written by ${by(guidance.set_by)}` : 'Written';
}

/** The person's own instructions: how long they are, or that they aren't written. */
export function instructionsSaid(instructions: AgentConfig['instructions'] | undefined): string | undefined {
  if (!instructions) return undefined;
  const lines = instructions.text.split('\n').filter((l) => l.trim()).length;
  return lines ? count(lines, 'line') : instructions.version ? 'Empty' : 'Not written yet';
}

/** The person's own memory: how many notes it holds (a profile's notes aren't theirs). */
export function memorySaid(notes: readonly Pick<AgentNoteLine, 'profile'>[] | undefined): string | undefined {
  if (!notes) return undefined;
  const own = notes.filter((n) => n.profile === '').length;
  return own ? count(own, 'note') : 'No notes yet';
}

/** The person's profiles, by name: "researcher", "researcher and reviewer", "researcher, reviewer and 2 more", or that there are none. */
export function profilesSaid(profiles: readonly Pick<AgentProfileLine, 'name'>[] | undefined): string | undefined {
  if (!profiles) return undefined;
  const names = profiles.map((p) => p.name);
  if (!names.length) return 'None yet';
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}
