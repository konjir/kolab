/** A channel's name, as konnect checks it (konjir_make_channel). */
export const CHANNEL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * A channel's name field (New channel, Browse) made valid as it is typed: lower case, a space or
 * `_` becomes `-` (one, however many), any other character dropped, a `#` before it left off, and
 * 40 characters at most. A `-` at its end stays, as the next word is typed after it.
 */
export function channelFieldOf(typed: string): string {
  return typed.toLowerCase().replace(/^[\s#]+/, '').replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^-+/, '').replace(/-{2,}/g, '-').slice(0, 40);
}

/** The name a field's words make: channelFieldOf's, without a `-` at its end. */
export const channelNameOf = (typed: string): string => channelFieldOf(typed).replace(/-+$/, '');

/** "24 Dec": a day this year, else with its year. */
export function shortDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** "312 messages, 4 files and 2 artifacts": what a deletion takes, each count only when there is some, and the messages always. */
export function deletionCounts(messages: number, holds: Record<string, number>): string {
  const n = (k: number, one: string) => `${k.toLocaleString()} ${one}${k === 1 ? '' : 's'}`;
  const NAMES: Record<string, string> = { files: 'file', artifacts: 'artifact' };
  const parts = [n(messages, 'message'), ...Object.entries(holds).filter(([, k]) => k > 0).map(([name, k]) => n(k, NAMES[name] ?? name.replace(/s$/, '')))];
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
