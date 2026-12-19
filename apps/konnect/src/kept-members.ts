/**
 * The team's members as `konnect mcp` keeps them (docs/plans/konnect-streamline.md, 1.8), so that
 * konnect_receive, konnect_history and konnect_team_list don't each ask the service for the list.
 * A list is kept for a minute; a message from someone it doesn't name has it read again sooner,
 * but not again within a few seconds of the last read, so a sender who is no member (one removed
 * since, or a name no member can have) costs nothing more. A member the kept list doesn't name is
 * framed as a teammate, never as more, so a list read a little before someone joined never gives
 * them more standing than they have.
 */
import type { Member } from './names.js';

/** How long a list is kept. */
export const KEEP_MEMBERS_MS = 60_000;
/** How soon after a read a sender the list doesn't name has it read again. */
export const REREAD_AFTER_MS = 5_000;

export class KeptMembers {
  private kept: { members: Member[]; at: number } | undefined;
  private reading: Promise<Member[]> | undefined;

  constructor(
    private readonly read: () => Promise<Member[]>,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The kept list while it is under a minute old; else the team's, read again. A failed read keeps nothing. */
  async members(): Promise<Member[]> {
    if (this.kept && this.now() - this.kept.at < KEEP_MEMBERS_MS) return this.kept.members;
    return this.fresh();
  }

  /**
   * `have`, read through members(), when it names every one of `actors`; else the team's list read
   * again, unless it was read in the last few seconds or can't be read now, when `have` stands.
   */
  async knowing(actors: Iterable<string>, have: Member[]): Promise<Member[]> {
    const named = new Set(have.map((m) => m.actor));
    if ([...actors].every((a) => named.has(a))) return have;
    if (this.kept && this.now() - this.kept.at < REREAD_AFTER_MS) return this.kept.members;
    return this.fresh().catch(() => have);
  }

  private fresh(): Promise<Member[]> {
    this.reading ??= this.read().then(
      (members) => { this.kept = { members, at: this.now() }; this.reading = undefined; return members; },
      (e: unknown) => { this.reading = undefined; throw e; },
    );
    return this.reading;
  }
}
