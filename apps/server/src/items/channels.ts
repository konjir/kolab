import { CHANNEL_KIND, channelPath, type Item, type ItemProvider } from '@konjir/items';
import type { Konnect } from '@konjir/engine';

/**
 * Channels as items (docs/plans/konnect-references.md): konnect's core kind. Every member reads
 * every channel of their team, so a channel is the item, or not one of the team's (unknown). A
 * message points at one by its name, `#deploy`, or its app link, `<origin>/<team>/c/channel/deploy`.
 */
export function channelItems(konnect: Konnect, at: { readonly origin: string }): ItemProvider {
  const itemOf = (team: string, c: { name: string; made_by: string | null; made_at: string }): Item => ({
    kind: 'channel', id: c.name, title: c.name, href: `${at.origin}${channelPath(team, c.name)}`, ref: `#${c.name}`,
    where: null, by: c.made_by, at: c.made_at, glyph: 'channel',
  });
  return {
    ...CHANNEL_KIND,
    async search(token, q) {
      const { team, channels } = await konnect.teamChannels(token, { query: q.query, limit: q.limit + 1 });
      // The conversation's own channel first, when it is one that matches.
      const here = q.in?.startsWith('#') ? q.in.slice(1).toLowerCase() : undefined;
      const ordered = here ? [...channels.filter((c) => c.name === here), ...channels.filter((c) => c.name !== here)] : channels;
      return ordered.slice(0, q.limit).map((c) => itemOf(team, c));
    },
    async resolve(token, ids) {
      const { team, channels } = await konnect.teamChannels(token, { names: ids, limit: 500 });
      return new Map(channels.map((c) => [c.name, itemOf(team, c)]));
    },
  };
}
