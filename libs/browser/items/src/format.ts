/** How items are put in words: a row's line, a reference's name before it is read, and the picker's hint. */
import type { Item } from '@konjir/items';

/** How long ago, as briefly as a row has room for: now, 4m, 3h, 2d, else the date. */
export function agoShort(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86_400) return `${Math.round(s / 3600)}h`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)}d`;
  const d = new Date(t);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

/** An item's line under its title: `Document · v3 · #general · @bo/builder · 3d` (what it has of those). */
export function metaOf(item: Item, nameOf: (actor: string) => string = (a) => a, now = Date.now()): string {
  if (item.kind === 'channel') return 'Channel';
  return [item.detail, item.where?.label, item.by ? nameOf(item.by) : undefined, agoShort(item.at, now)].filter(Boolean).join(' · ');
}

/** A reference's kind as people say it, where nothing else names it: a bare link, or one the reader can't open. */
export function kindWord(kind: string): string {
  return kind === 'upload' ? 'File' : kind === 'artifact' ? 'Artifact' : kind === 'channel' ? 'Channel' : kind.charAt(0).toUpperCase() + kind.slice(1);
}

/**
 * Who can open an item picked into a message to `to` (a conversation as sending names it: `#x`, or
 * a member) when that is fewer than read it: an item in a direct conversation other than this one.
 * One in a channel needs no hint: the team reads its channels.
 */
export function hintOf(item: Item, to: string | undefined): string | undefined {
  const w = item.where;
  if (!w || w.label.startsWith('#') || (to !== undefined && w.to === to)) return undefined;
  return / and /.test(w.label) ? `Only ${w.label} can open this` : `Only you and ${w.label} can open this`;
}
