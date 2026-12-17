import { Items, ItemKinds, type ItemProvider } from '@konjir/items';
import type { Konnect } from '@konjir/engine';
import { channelItems } from './channels.js';
import { ITEMS, ItemTools } from './tools.js';

/**
 * The team's items in konnect's server (docs/plans/konnect-references.md): konjir_find_items and
 * konjir_read_items over each kind's provider. Channels are the core's; each module brings its own
 * (artifactItems, uploadItems), added in KonnectServerModule, one line each: a fork without a
 * module leaves its line out, and has no items of that kind.
 */
export { channelItems } from './channels.js';
export { ITEMS, ItemTools } from './tools.js';

/** The items of these kinds, channels first, read against the installation's origin and each session's team. */
export function makeItems(konnect: Konnect, at: { readonly origin: string }, providers: ItemProvider[]): Items {
  const kinds = new ItemKinds<ItemProvider>([channelItems(konnect, at), ...providers]);
  return new Items(kinds, async (token) => ({ origin: at.origin, team: (await konnect.whoIs(token)).team }),
    // A search `in` a channel there isn't, or with someone who has left, puts nothing first: never a failure.
    (token, where) => konnect.conversationTo(token, where).then(() => true, () => false));
}

export const itemProviders = (items: Items) => [{ provide: ITEMS, useValue: items }, ItemTools];
