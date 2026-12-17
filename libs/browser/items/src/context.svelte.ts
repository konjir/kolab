/**
 * The registry of what a message can point at, in konnect's app (docs/plans/konnect-references.md):
 * the app's team layout gives it once (provideItems), with one ItemView a module, and every piece
 * below reads it. Channels are the core's, and always here; a module's kind (artifacts', uploads',
 * a fork's own) is here only if its module registered it, so a fork without a module draws its
 * links as words and its picker has no heading for it.
 */
import { createContext, type Component } from 'svelte';
import type { QueryClient } from '@tanstack/svelte-query';
import { CHANNEL_KIND, ItemKinds, READ_MAX, channelPath, type Item, type ItemKind, type ItemRead } from '@konjir/items';
import { References, type Ref } from './references.ts';

/** What a card is given: the item, read live, and the reference as the message wrote it. */
export interface ItemCardProps { item: Item; ref: Ref }

/**
 * What a message's own attachments are, for a kind whose items a message can carry (uploads': the
 * files sent with it): `take` finds them in the text and gives back the words without their lines,
 * and `component` draws them under the words.
 */
export interface Attachments<T = any> {
  take(text: string): { words: string; refs: T } | undefined;
  component: Component<{ refs: T; messageId: string; ownPending: readonly string[] }>;
}

/** One kind as the app draws it: registered by its module. */
export interface ItemView {
  /** Its links, as the server reads them (`@konjir/artifacts/kinds`' ARTIFACT_LINK, …). */
  kind: ItemKind;
  /** Its heading in the picker: `Artifacts`, `Files`. */
  heading: string;
  /** Its card, for a reference on a line of its own; without one, a chip. */
  card?: Component<ItemCardProps>;
  /** A plain click on its chip: true once done (the desk's panel); otherwise the chip's link is followed. */
  open?(item: Item, ref: Ref): boolean;
  /** Drawn over the page when its chip is clicked, in place of following the link (an image's lightbox). */
  overlay?(item: Item): Component<{ item: Item; close: () => void }> | undefined;
  /** The attachments a message carries of this kind. */
  attachments?: Attachments;
}

/** A search for the picker (konjir_find_items). */
export interface FindQuery { query: string; in?: string; kinds?: string[]; limit?: number }

/** What the registry needs of the app. */
export interface ItemsHost {
  /** The team shown. */
  readonly team: string;
  /**
   * The page's origin: the installation's, as a first guess. The server writes links at its public
   * address, which a page may be served under another name for (`vite dev`, a test's localhost),
   * so the registry learns the installation's own from the server (Items.origin).
   */
  readonly origin: string;
  /** The modules' kinds, in the order the picker's headings take (after Channels). */
  readonly views: readonly ItemView[];
  /** The team's channels' names: a `#name` among them is a channel's reference. */
  readonly channels: readonly string[];
  /** konjir_read_items. */
  read(links: string[]): Promise<ItemRead[]>;
  /** konjir_find_items. */
  find(q: FindQuery): Promise<{ items: Item[]; kinds: string[] }>;
  /** Goes to an address of the app's, keeping the scroll where it is. */
  go(href: string): void;
  /** A member as people read them. */
  nameOf(actor: string): string;
}

/** Each query's key: the team's first, so the app's live updates read them again. */
export const itemKeys = {
  all: (team: string) => [team, 'items'] as const,
  read: (team: string, link: string) => [team, 'items', 'read', link] as const,
  find: (team: string, query: string, where?: string) => [team, 'items', 'find', query, where ?? ''] as const,
};

/** How long a read reference is taken as current: the live stream reads them again on any change. */
export const READ_STALE_MS = 60_000;

const CHANNELS: ItemView = { kind: CHANNEL_KIND, heading: 'Channels' };

/**
 * Reads links in batches: every link asked for in one turn of the event loop goes in one
 * konjir_read_items (READ_MAX at a time), so a page of messages is one call however many chips it
 * draws. Each link's answer is its own, for the cache to keep by link.
 */
export function batchReads(read: (links: string[]) => Promise<ItemRead[]>): (link: string) => Promise<ItemRead> {
  type Waiter = { resolve: (r: ItemRead) => void; reject: (e: unknown) => void };
  let waiting = new Map<string, Waiter[]>();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const now = waiting;
    waiting = new Map();
    const links = [...now.keys()];
    for (let i = 0; i < links.length; i += READ_MAX) {
      const chunk = links.slice(i, i + READ_MAX);
      read(chunk).then(
        (results) => chunk.forEach((l, j) => {
          const r = results[j]?.link === l ? results[j]! : results.find((x) => x.link === l) ?? { link: l, state: 'unknown' as const };
          for (const w of now.get(l)!) w.resolve(r);
        }),
        (e) => chunk.forEach((l) => { for (const w of now.get(l)!) w.reject(e); }),
      );
    }
  };
  return (link) => new Promise<ItemRead>((resolve, reject) => {
    const w = waiting.get(link);
    if (w) w.push({ resolve, reject });
    else waiting.set(link, [{ resolve, reject }]);
    if (!scheduled) { scheduled = true; setTimeout(flush, 0); }
  });
}

/** The registry: the kinds, how a text's references are read, and how each is drawn and opened. */
export class Items {
  readonly kinds: ItemKinds;
  readonly load: (link: string) => Promise<ItemRead>;
  private cached?: { key: string; channels: readonly string[]; refs: References };
  /** The installation's origin, by team, as the server gave it; '' where it gave none. */
  private origins = $state<Record<string, string>>({});
  private asked = new Set<string>();

  constructor(readonly host: ItemsHost) {
    this.kinds = new ItemKinds([CHANNEL_KIND, ...host.views.map((v) => v.kind)]);
    this.load = batchReads((links) => host.read(links));
  }

  get team(): string { return this.host.team; }

  /**
   * The installation's origin, which its links start with: as the server gives it (the address of
   * a channel, asked once a team), and the page's until it has.
   */
  get origin(): string {
    const team = this.host.team;
    if (!this.asked.has(team)) {
      this.asked.add(team);
      this.host.find({ query: '', kinds: ['channel'], limit: 1 }).then(({ items }) => {
        let o = '';
        try { o = items[0] ? new URL(items[0].href).origin : ''; } catch { /* none */ }
        this.origins[team] = o;
      }, () => { this.asked.delete(team); });
    }
    return this.origins[team] || this.host.origin;
  }

  /** The references of the team shown, as its channels stand. */
  get references(): References {
    const origin = this.origin;
    const key = `${origin} ${this.host.team}`;
    const channels = this.host.channels;
    if (this.cached?.key !== key || this.cached.channels !== channels) {
      this.cached = { key, channels, refs: new References(this.kinds, { origin, team: this.host.team }, channels) };
    }
    return this.cached.refs;
  }

  /** How a kind is drawn: channels', or its module's. */
  view(kind: string): ItemView | undefined {
    return kind === 'channel' ? CHANNELS : this.host.views.find((v) => v.kind.kind === kind);
  }

  /** The picker's heading for a kind. */
  heading(kind: string): string { return this.view(kind)?.heading ?? kind; }

  /** Where an item opens in the app: its link's path (the app is served on the origin its links name). */
  hrefOf(item: Pick<Item, 'kind' | 'id' | 'href'>): string {
    if (item.kind === 'channel') return channelPath(this.team, item.id);
    try { const u = new URL(item.href); return `${u.pathname}${u.search}`; } catch { return item.href; }
  }

  /** A message's words without its attachments' lines, and the attachments, by the kinds that have them. */
  message(text: string): { words: string; attachments: { view: ItemView; refs: unknown }[] } {
    let words = text;
    const attachments: { view: ItemView; refs: unknown }[] = [];
    for (const view of this.host.views) {
      const got = view.attachments?.take(words);
      if (!got) continue;
      words = got.words;
      attachments.push({ view, refs: got.refs });
    }
    return { words, attachments };
  }

  /** Reads the references in these texts (a page of messages) ahead of their chips, in one batch: those read lately aren't read again. */
  prefetch(qc: QueryClient, texts: readonly string[]): void {
    const refs = this.references;
    const links = new Set<string>();
    for (const t of texts) for (const l of refs.links(this.message(t).words)) links.add(l);
    for (const link of links) {
      void qc.prefetchQuery({ queryKey: itemKeys.read(this.team, link), queryFn: () => this.load(link), staleTime: READ_STALE_MS });
    }
  }
}

const [get, set, has] = createContext<Items>();

/** Gives every component below this one the registry, over the app's ItemsHost. */
export const provideItems = (host: ItemsHost): Items => set(new Items(host));
/** The registry, from a component below provideItems. */
export const itemsContext = (): Items => {
  if (!has()) throw new Error('@konjir/browser-items: provideItems(…) was not called above this component');
  return get();
};
/** The registry, or undefined where the app gave none. */
export const maybeItems = (): Items | undefined => (has() ? get() : undefined);
